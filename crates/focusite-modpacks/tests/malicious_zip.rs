//! Hostile archives through the public unpack functions: what a pack from a stranger can and cannot do.

use focusite_modpacks::curseforge::{read_curseforge_manifest, unpack_curseforge_overrides};
use focusite_modpacks::mrpack::{read_mrpack_index, unpack_mrpack};
use focusite_modpacks::ModpackError;
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use zip::write::SimpleFileOptions;

const INDEX: &str = r#"{"formatVersion":1,"game":"minecraft","versionId":"1","name":"n","files":[],"dependencies":{"minecraft":"1.21.4"}}"#;
const CF_MANIFEST: &str = r#"{"minecraft":{"version":"1.21.4","modLoaders":[]},"manifestType":"minecraftModpack","manifestVersion":1,"name":"n","version":"1","author":"a","files":[],"overrides":"overrides"}"#;

fn zip_of(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut zw = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let o = SimpleFileOptions::default();
    for (name, data) in entries {
        zw.start_file(*name, o).unwrap();
        zw.write_all(data).unwrap();
    }
    zw.finish().unwrap().into_inner()
}

/// A fresh `<root>/minecraft` folder; the sibling `<root>` is where an escape would show up.
fn sandbox(tag: &str) -> (PathBuf, PathBuf) {
    let root = std::env::temp_dir().join(format!("fc_mal_{}_{}", tag, std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let mc = root.join("minecraft");
    std::fs::create_dir_all(&mc).unwrap();
    (root, mc)
}

fn files_under(dir: &Path) -> Vec<String> {
    fn walk(d: &Path, out: &mut Vec<String>) {
        for e in std::fs::read_dir(d).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() { walk(&p, out) } else { out.push(p.display().to_string()) }
        }
    }
    let mut out = Vec::new();
    walk(dir, &mut out);
    out
}

fn is_invalid(res: Result<impl Sized, ModpackError>) -> bool {
    matches!(res, Err(ModpackError::InvalidArchive(_)))
}

#[test]
fn paths_that_climb_or_point_elsewhere_write_nothing() {
    for bad in [
        "overrides/../../evil.txt",
        "overrides/..\\..\\evil.txt",
        "overrides//etc/evil.txt",
        "overrides/C:/evil.txt",
        "overrides/C:\\evil.txt",
        "overrides/\\\\server\\share\\evil.txt",
    ] {
        let (root, mc) = sandbox("slip");
        let pack = zip_of(&[("modrinth.index.json", INDEX.as_bytes()), (bad, b"EVIL")]);
        let res = unpack_mrpack(&pack, &mc);
        // Either refused, or written safely below the minecraft folder: never next to it.
        if res.is_ok() {
            assert!(files_under(&mc).iter().all(|f| Path::new(f).starts_with(&mc)), "{bad}");
        }
        assert!(!root.join("evil.txt").exists() && !root.parent().unwrap().join("evil.txt").exists(), "{bad}");
        let outside: Vec<_> = files_under(&root).into_iter().filter(|f| !Path::new(f).starts_with(&mc)).collect();
        assert!(outside.is_empty(), "{bad}: {outside:?}");
        let _ = std::fs::remove_dir_all(root);
    }
}

#[test]
fn windows_special_names_are_refused() {
    for bad in ["overrides/mods/a.jar:hidden", "overrides/config/CON", "overrides/config/aux.txt", "overrides/config/trail.", "overrides/config/trail ", "overrides/a<b.txt"] {
        let (root, mc) = sandbox("names");
        let pack = zip_of(&[("modrinth.index.json", INDEX.as_bytes()), (bad, b"EVIL")]);
        assert!(is_invalid(unpack_mrpack(&pack, &mc)), "{bad}");
        assert!(files_under(&mc).is_empty(), "{bad} left files behind");
        let _ = std::fs::remove_dir_all(root);
    }
}

#[test]
fn a_refused_pack_does_not_leave_the_files_before_the_bad_one() {
    let (root, mc) = sandbox("cleanup");
    std::fs::create_dir_all(mc.join("config")).unwrap();
    std::fs::write(mc.join("config/keep.cfg"), b"mine").unwrap();
    let pack = zip_of(&[
        ("modrinth.index.json", INDEX.as_bytes()),
        ("overrides/mods/new.jar", b"NEW"),
        ("overrides/config/keep.cfg", b"overwritten"),
        ("overrides/config/CON", b"EVIL"),
    ]);
    assert!(is_invalid(unpack_mrpack(&pack, &mc)));
    assert!(!mc.join("mods/new.jar").exists(), "a file this unpack created is removed again");
    // A file that was there before stays (its content may have been replaced; it is not deleted).
    assert!(mc.join("config/keep.cfg").is_file());
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn too_many_entries_are_refused_before_unpacking() {
    let (root, mc) = sandbox("many");
    let mut zw = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let o = SimpleFileOptions::default();
    zw.start_file("modrinth.index.json", o).unwrap();
    zw.write_all(INDEX.as_bytes()).unwrap();
    for i in 0..50_001 {
        zw.start_file(format!("overrides/f{i}"), o).unwrap();
    }
    let pack = zw.finish().unwrap().into_inner();
    assert!(is_invalid(read_mrpack_index(&pack)));
    assert!(is_invalid(unpack_mrpack(&pack, &mc)));
    assert!(files_under(&mc).is_empty());
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn broken_or_missing_metadata_is_an_error_not_a_panic() {
    let (root, mc) = sandbox("meta");
    assert!(read_mrpack_index(&b"not a zip"[..]).is_err());
    assert!(is_invalid(read_mrpack_index(&zip_of(&[("overrides/a", b"x")]))));
    assert!(read_mrpack_index(&zip_of(&[("modrinth.index.json", b"{ nope")])).is_err());
    // A metadata file bigger than the 16 MiB read limit is cut off and so fails to parse.
    let mut big = INDEX.as_bytes()[..INDEX.len() - 1].to_vec();
    big.extend(vec![b' '; 17 * 1024 * 1024]);
    big.push(b'}');
    assert!(read_mrpack_index(&zip_of(&[("modrinth.index.json", &big)])).is_err());
    assert!(read_curseforge_manifest(&zip_of(&[("modrinth.index.json", INDEX.as_bytes())])).is_err());
    assert!(files_under(&mc).is_empty());
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn curseforge_overrides_folder_named_by_the_pack_cannot_escape() {
    for overrides in ["../", "../../x", "/", "C:/", "..\\.."] {
        let (root, mc) = sandbox("cf");
        let manifest = CF_MANIFEST.replace(r#""overrides":"overrides""#, &format!(r#""overrides":{}"#, serde_json::to_string(overrides).unwrap()));
        let pack = zip_of(&[
            ("manifest.json", manifest.as_bytes()),
            ("../evil.txt", b"EVIL"),
            ("../../x/evil2.txt", b"EVIL"),
            ("evil3.txt", b"EVIL"),
            ("overrides/ok.txt", b"ok"),
        ]);
        let (parsed, _) = read_curseforge_manifest(&pack).unwrap();
        let _ = unpack_curseforge_overrides(&pack, &parsed, &mc);
        let outside: Vec<_> = files_under(&root).into_iter().filter(|f| !Path::new(f).starts_with(&mc)).collect();
        assert!(outside.is_empty(), "overrides={overrides:?}: {outside:?}");
        let _ = std::fs::remove_dir_all(root);
    }
}

#[test]
fn a_normal_pack_still_unpacks() {
    let (root, mc) = sandbox("ok");
    let pack = zip_of(&[
        ("modrinth.index.json", INDEX.as_bytes()),
        ("overrides/config/a.toml", b"x=1"),
        ("overrides/mods/Some Mod-1.2+fabric_3.jar", b"jar"),
        ("client-overrides/options.txt", b"o"),
    ]);
    let (index, files) = unpack_mrpack(&pack, &mc).unwrap();
    assert_eq!(index.name, "n");
    assert_eq!(files.len(), 3);
    assert!(mc.join("mods/Some Mod-1.2+fabric_3.jar").is_file());
    let _ = std::fs::remove_dir_all(root);
}

/// Sets the declared uncompressed size of every entry (local headers and central directory) to `size`.
fn lie_about_size(zip: &mut [u8], size: u32) {
    let mut i = 0;
    while i + 30 < zip.len() {
        if &zip[i..i + 4] == b"PK\x03\x04" {
            zip[i + 22..i + 26].copy_from_slice(&size.to_le_bytes());
        } else if &zip[i..i + 4] == b"PK\x01\x02" {
            zip[i + 24..i + 28].copy_from_slice(&size.to_le_bytes());
        }
        i += 1;
    }
}

fn pack_with_big_entries(n: usize) -> Vec<u8> {
    let zeros = vec![0u8; 1024 * 1024];
    let mut zw = zip::ZipWriter::new(Cursor::new(Vec::new()));
    zw.start_file("modrinth.index.json", SimpleFileOptions::default()).unwrap();
    zw.write_all(INDEX.as_bytes()).unwrap();
    let o = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for k in 0..n {
        zw.start_file(format!("overrides/big{k}.bin"), o).unwrap();
        zw.write_all(&zeros).unwrap();
    }
    zw.finish().unwrap().into_inner()
}

#[test]
fn an_entry_that_unpacks_to_more_than_it_declares_is_refused_and_leaves_nothing() {
    // The sizes in the headers say 10 bytes, the data is 1 MiB of zeros: a decompression bomb in disguise.
    let (root, mc) = sandbox("lie_small");
    let mut pack = pack_with_big_entries(1);
    lie_about_size(&mut pack, 10);
    let res = unpack_mrpack(&pack, &mc);
    assert!(res.is_err(), "a pack whose sizes do not match its data must not unpack");
    assert!(files_under(&mc).is_empty(), "nothing may remain: {:?}", files_under(&mc));
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn declared_sizes_over_the_total_limit_are_refused_before_any_write() {
    // Two entries that declare 4 GiB - 1 each (8 GiB together) while holding 1 MiB: refused up front.
    let (root, mc) = sandbox("lie_big");
    let mut pack = pack_with_big_entries(2);
    lie_about_size(&mut pack, u32::MAX);
    assert!(is_invalid(unpack_mrpack(&pack, &mc)));
    assert!(files_under(&mc).is_empty());
    let _ = std::fs::remove_dir_all(root);
}

/// 3 entries of 1.5 GiB each (4.5 GiB, over the 4 GiB total): the real limit, with real data. Takes about two
/// minutes to build, so it only runs on request: `cargo test -p focusite-modpacks --test malicious_zip -- --ignored`.
#[test]
#[ignore]
fn four_and_a_half_gib_of_declared_files_is_refused_before_any_write() {
    let (root, mc) = sandbox("gib");
    let gib = 1024u64 * 1024 * 1024;
    let o = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).large_file(true);
    let mut zw = zip::ZipWriter::new(Cursor::new(Vec::new()));
    zw.start_file("modrinth.index.json", SimpleFileOptions::default()).unwrap();
    zw.write_all(INDEX.as_bytes()).unwrap();
    let chunk = vec![0u8; 1024 * 1024];
    for k in 0..3 {
        zw.start_file(format!("overrides/b{k}.bin"), o).unwrap();
        for _ in 0..(gib * 3 / 2 / chunk.len() as u64) {
            zw.write_all(&chunk).unwrap();
        }
    }
    let pack = zw.finish().unwrap().into_inner();
    assert!(is_invalid(unpack_mrpack(&pack, &mc)));
    assert!(files_under(&mc).is_empty());
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn a_pack_file_unpacks_from_disk_without_being_read_into_memory() {
    // The same archive through `&File`: what the launcher does for a pack of a few GiB.
    let (root, mc) = sandbox("file");
    let pack = zip_of(&[
        ("modrinth.index.json", INDEX.as_bytes()),
        ("overrides/config/a.toml", b"x=1"),
        ("overrides/config/CON", b"EVIL"),
    ]);
    let path = root.join("p.mrpack");
    std::fs::write(&path, &pack).unwrap();
    let file = std::fs::File::open(&path).unwrap();
    assert_eq!(read_mrpack_index(&file).unwrap().name, "n");
    assert!(focusite_modpacks::mrpack::archive_unpacked_size(&file).unwrap() > 0);
    // Used again after the first reads: each read seeks for itself.
    assert!(is_invalid(unpack_mrpack(&file, &mc)));
    assert!(files_under(&mc).is_empty());

    let good = zip_of(&[("modrinth.index.json", INDEX.as_bytes()), ("overrides/config/a.toml", b"x=1")]);
    std::fs::write(&path, &good).unwrap();
    let file = std::fs::File::open(&path).unwrap();
    assert_eq!(unpack_mrpack(&file, &mc).unwrap().1.len(), 1);
    assert_eq!(std::fs::read(mc.join("config/a.toml")).unwrap(), b"x=1");
    drop(file);
    let _ = std::fs::remove_dir_all(root);
}
