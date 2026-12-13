//! Modrinth modpack index (modrinth.index.json) schema and extraction engine.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::{Cursor, Read, Seek};
use std::path::{Path, PathBuf};
use zip::ZipArchive;
use crate::ModpackError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModrinthIndex {
    #[serde(rename = "formatVersion")]
    pub format_version: u32,
    pub game: String,
    #[serde(rename = "versionId")]
    pub version_id: String,
    pub name: String,
    pub summary: Option<String>,
    pub files: Vec<ModrinthFileEntry>,
    pub dependencies: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModrinthFileEntry {
    pub path: String,
    pub hashes: HashMap<String, String>,
    pub env: Option<ModrinthEnv>,
    pub downloads: Vec<String>,
    #[serde(rename = "fileSize")]
    pub file_size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModrinthEnv {
    pub client: Option<String>,
    pub server: Option<String>,
}

/// Largest single file accepted from a modpack archive.
pub const MAX_ENTRY_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// Limits for the whole archive: all unpacked overrides together, entry count, and small text files.
const MAX_TOTAL_BYTES: u64 = 4 * 1024 * 1024 * 1024;
const MAX_ENTRIES: usize = 50_000;
const MAX_TEXT_BYTES: u64 = 16 * 1024 * 1024;

/// Safely extracts a zip entry preventing Zip-Slip directory traversal vulnerabilities.
pub fn safe_extract_entry<R: Read>(
    entry_name: &str,
    reader: R,
    base_dir: &Path,
) -> Result<PathBuf, ModpackError> {
    safe_extract_entry_limited(entry_name, reader, base_dir, MAX_ENTRY_BYTES)
}

/// [`safe_extract_entry`] with a size limit of `max_bytes` (at most [`MAX_ENTRY_BYTES`]) for this entry.
fn safe_extract_entry_limited<R: Read>(
    entry_name: &str,
    reader: R,
    base_dir: &Path,
    max_bytes: u64,
) -> Result<PathBuf, ModpackError> {
    let max_bytes = max_bytes.min(MAX_ENTRY_BYTES);
    let normalized = entry_name.replace('\\', "/");
    let safe_rel = Path::new(&normalized);

    for comp in safe_rel.components() {
        // `..`, a leading `/` and a drive prefix such as `C:` would all leave `base_dir` (a joined absolute
        // path replaces the base).
        if matches!(
            comp,
            std::path::Component::ParentDir | std::path::Component::RootDir | std::path::Component::Prefix(_)
        ) {
            return Err(ModpackError::InvalidArchive(format!(
                "Zip-Slip path traversal detected in entry: {}",
                entry_name
            )));
        }
    }

    // Names Windows would turn into something else (a data stream, a device, a different file name).
    if normalized.split('/').any(focusite_core::instance_path::is_unsafe_component) {
        return Err(ModpackError::InvalidArchive(format!("Unsafe file name in entry: {}", entry_name)));
    }

    let target_path = base_dir.join(safe_rel);

    if !target_path.starts_with(base_dir) {
        return Err(ModpackError::InvalidArchive(format!(
            "Entry destination escapes base directory: {}",
            entry_name
        )));
    }

    if let Some(parent) = target_path.parent() {
        std::fs::create_dir_all(parent)?;
    }

    // Stop a decompression bomb: one entry may not expand past the limit.
    let mut out = File::create(&target_path)?;
    let written = std::io::copy(&mut reader.take(max_bytes + 1), &mut out)?;
    if written > max_bytes {
        drop(out);
        let _ = std::fs::remove_file(&target_path);
        return Err(ModpackError::InvalidArchive(format!(
            "Entry is larger than the {} MiB left for it: {}",
            max_bytes / (1024 * 1024),
            entry_name
        )));
    }
    Ok(target_path)
}

/// Where a pack archive comes from: bytes in memory, or a file that is read in place (a pack can be a few GiB,
/// and holding it whole in memory for the import is not needed). Both `&[u8]` and `&File` are `Copy`, so one
/// import can look into the same archive several times.
pub trait ZipSource {
    type Reader: Read + Seek;
    fn into_reader(self) -> Self::Reader;
}

impl<'a> ZipSource for &'a [u8] {
    type Reader = Cursor<&'a [u8]>;
    fn into_reader(self) -> Self::Reader {
        Cursor::new(self)
    }
}

impl<'a> ZipSource for &'a Vec<u8> {
    type Reader = Cursor<&'a [u8]>;
    fn into_reader(self) -> Self::Reader {
        Cursor::new(self.as_slice())
    }
}

impl<'a> ZipSource for &'a File {
    type Reader = &'a File;
    fn into_reader(self) -> Self::Reader {
        self
    }
}

pub fn open_zip<S: ZipSource>(source: S) -> Result<ZipArchive<S::Reader>, ModpackError> {
    let zip = ZipArchive::new(source.into_reader())
        .map_err(|e| ModpackError::InvalidArchive(format!("Failed to open zip archive: {}", e)))?;
    if zip.len() > MAX_ENTRIES {
        return Err(ModpackError::InvalidArchive(format!("Archive has more than {} entries", MAX_ENTRIES)));
    }
    Ok(zip)
}

/// Reads a small text file from the archive (at most 16 MiB); `None` when the archive has no such file.
pub(crate) fn read_text<R: Read + Seek>(zip: &mut ZipArchive<R>, name: &str) -> Result<Option<String>, ModpackError> {
    let Ok(file) = zip.by_name(name) else { return Ok(None) };
    let mut content = String::new();
    file.take(MAX_TEXT_BYTES).read_to_string(&mut content)?;
    Ok(Some(content))
}

/// Extracts every file under one of `prefixes` into `dir` (prefix stripped), within the archive limits.
/// Called before each file with `(done, total)`; an `Err` stops the extraction.
pub type ExtractProgress<'a> = &'a mut dyn FnMut(usize, usize) -> Result<(), ModpackError>;

pub fn extract_overrides<R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    prefixes: &[&str],
    dir: &Path,
    on_file: ExtractProgress,
) -> Result<Vec<PathBuf>, ModpackError> {
    extract_overrides_counted(zip, prefixes, dir, on_file).map(|(files, _)| files)
}

/// Like [`extract_overrides`], and also returns how many entries were skipped because their destination lies behind
/// a symlink or junction below `dir`: writing there would leave the folder. Nothing is written for a skipped entry.
pub fn extract_overrides_counted<R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    prefixes: &[&str],
    dir: &Path,
    on_file: ExtractProgress,
) -> Result<(Vec<PathBuf>, usize), ModpackError> {
    extract_overrides_limited(zip, prefixes, dir, on_file, MAX_TOTAL_BYTES)
}

/// Unpacks within the limits. When it fails part-way, the files this call created are removed again (files that
/// were already there stay, even when overwritten), so a refused pack does not leave half of itself behind.
fn extract_overrides_limited<R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    prefixes: &[&str],
    dir: &Path,
    on_file: ExtractProgress,
    max_total: u64,
) -> Result<(Vec<PathBuf>, usize), ModpackError> {
    let mut created = Vec::new();
    let result = extract_overrides_inner(zip, prefixes, dir, on_file, max_total, &mut created);
    if result.is_err() {
        for path in created {
            let _ = std::fs::remove_file(path);
        }
    }
    result
}

fn extract_overrides_inner<R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    prefixes: &[&str],
    dir: &Path,
    on_file: ExtractProgress,
    max_total: u64,
    created: &mut Vec<PathBuf>,
) -> Result<(Vec<PathBuf>, usize), ModpackError> {
    let mut total_bytes: u64 = 0;
    let mut extracted = Vec::new();
    let mut skipped = 0;
    let wanted: usize = zip
        .file_names()
        .flatten()
        .filter(|n| prefixes.iter().any(|p| n.strip_prefix(p).is_some_and(|r| !r.is_empty() && !r.ends_with('/'))))
        .count();
    // The sizes the archive declares are checked before anything is written; the real sizes are limited below.
    let mut declared: u64 = 0;
    for i in 0..zip.len() {
        let Ok(f) = zip.by_index_raw(i) else { continue };
        let Ok(n) = f.name() else { continue };
        if prefixes.iter().any(|p| n.starts_with(p)) {
            declared = declared.saturating_add(f.size());
        }
    }
    if declared > max_total {
        return Err(ModpackError::InvalidArchive(format!(
            "Archive declares more than {} MiB of files",
            max_total / (1024 * 1024)
        )));
    }
    for i in 0..zip.len() {
        let mut file = zip
            .by_index(i)
            .map_err(|e| ModpackError::InvalidArchive(e.to_string()))?;
        let name = file.name().map(|n| n.to_string()).map_err(|e| ModpackError::InvalidArchive(e.to_string()))?;
        let Some(rel_path) = prefixes.iter().find_map(|p| name.strip_prefix(p)) else { continue };
        if rel_path.is_empty() || file.is_dir() {
            continue;
        }
        on_file(extracted.len(), wanted)?;
        let target = dir.join(rel_path.replace('\\', "/"));
        if focusite_core::instance_path::has_link_below(dir, &target).unwrap_or(false) {
            skipped += 1;
            continue;
        }
        // An entry may not use more than what is left of the total, so the disk never holds more than the limit.
        if !target.exists() {
            created.push(target.clone());
        }
        let path = safe_extract_entry_limited(rel_path, &mut file, dir, max_total - total_bytes)?;
        total_bytes += std::fs::metadata(&path)?.len();
        extracted.push(path);
    }
    Ok((extracted, skipped))
}

/// Reads `modrinth.index.json` without unpacking anything.
pub fn read_mrpack_index<S: ZipSource>(archive: S) -> Result<ModrinthIndex, ModpackError> {
    let mut zip = open_zip(archive)?;
    let content = read_text(&mut zip, "modrinth.index.json")?
        .ok_or_else(|| ModpackError::InvalidArchive("Missing modrinth.index.json".into()))?;
    Ok(serde_json::from_str(&content)?)
}

/// Extracts a .mrpack archive into an instance directory.
/// Overrides (`overrides/` or `client-overrides/`) are unpacked into `minecraft_dir`.
/// Returns parsed `ModrinthIndex` and the list of extracted override file paths.
pub fn unpack_mrpack<S: ZipSource + Copy>(
    archive_bytes: S,
    minecraft_dir: &Path,
) -> Result<(ModrinthIndex, Vec<PathBuf>), ModpackError> {
    unpack_mrpack_with(archive_bytes, minecraft_dir, &mut |_, _| Ok(())).map(|(index, files, _)| (index, files))
}

/// Like [`unpack_mrpack`], reporting progress per extracted file; the last value is the number of skipped linked entries.
pub fn unpack_mrpack_with<S: ZipSource + Copy>(
    archive_bytes: S,
    minecraft_dir: &Path,
    on_file: ExtractProgress,
) -> Result<(ModrinthIndex, Vec<PathBuf>, usize), ModpackError> {
    let index = read_mrpack_index(archive_bytes)?;
    let mut zip = open_zip(archive_bytes)?;
    let (extracted, skipped) = extract_overrides_counted(&mut zip, &["overrides/", "client-overrides/"], minecraft_dir, on_file)?;
    Ok((index, extracted, skipped))
}

/// Total unpacked size of all entries, from the zip's central directory (nothing is extracted).
pub fn archive_unpacked_size<S: ZipSource>(archive_bytes: S) -> Result<u64, ModpackError> {
    let mut zip = open_zip(archive_bytes)?;
    let mut total = 0u64;
    for i in 0..zip.len() {
        total = total.saturating_add(zip.by_index(i).map(|f| f.size()).unwrap_or(0));
    }
    Ok(total)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    #[test]
    fn test_absolute_and_drive_entries_are_rejected() {
        let dir = std::env::temp_dir().join(format!("fc_abs_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        for bad in ["/etc/x", "C:/x.txt", "C:\\x.txt", "../x", "a/../../x"] {
            assert!(safe_extract_entry(bad, std::io::empty(), &dir).is_err(), "{bad}");
        }
        assert!(safe_extract_entry("a/b.txt", std::io::empty(), &dir).is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_windows_special_names_are_rejected() {
        let dir = std::env::temp_dir().join(format!("fc_names_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        for bad in ["a.jar:hidden", "mods/CON", "mods/nul.txt", "COM1", "config/trail.", "config/trail ", "a/b<c.txt", "a/b|c.txt"] {
            assert!(safe_extract_entry(bad, &b"x"[..], &dir).is_err(), "{bad}");
        }
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0, "nothing may be created for a rejected name");
        assert!(safe_extract_entry("config/ok-1.2+3.json", &b"x"[..], &dir).is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn zip_with(entries: &[(&str, u64)]) -> Vec<u8> {
        let mut buf = Vec::new();
        let mut zip = zip::ZipWriter::new(Cursor::new(&mut buf));
        let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).large_file(true);
        for (name, size) in entries {
            zip.start_file(*name, options).unwrap();
            let chunk = vec![0u8; 1024 * 1024];
            let mut left = *size;
            while left > 0 {
                let n = left.min(chunk.len() as u64) as usize;
                zip.write_all(&chunk[..n]).unwrap();
                left -= n as u64;
            }
        }
        zip.finish().unwrap();
        buf
    }

    #[test]
    fn declared_total_over_the_limit_is_refused_before_any_write() {
        const MIB: u64 = 1024 * 1024;
        // Four 1 MiB files of zeros pack to a few KiB but declare 4 MiB, over a 3 MiB total.
        let bytes = zip_with(&[("overrides/a.bin", MIB), ("overrides/b.bin", MIB), ("overrides/c.bin", MIB), ("overrides/d.bin", MIB)]);
        assert!(bytes.len() < MIB as usize);
        let dir = std::env::temp_dir().join(format!("fc_total_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut zip = open_zip(&bytes).unwrap();
        let res = extract_overrides_limited(&mut zip, &["overrides/"], &dir, &mut |_, _| Ok(()), 3 * MIB);
        assert!(res.is_err());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0, "nothing may be written");
        // Within the limit it works.
        let mut zip = open_zip(&bytes).unwrap();
        assert_eq!(extract_overrides_limited(&mut zip, &["overrides/"], &dir, &mut |_, _| Ok(()), 4 * MIB).unwrap().0.len(), 4);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_entry_is_cut_off_at_the_size_left_for_it() {
        // The reader has no end, whatever the archive declared: the write stops at the limit and the file goes.
        let dir = std::env::temp_dir().join(format!("fc_left_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let res = safe_extract_entry_limited("a.bin", std::io::repeat(0), &dir, 1024);
        assert!(res.is_err());
        assert!(!dir.join("a.bin").exists());
        assert!(safe_extract_entry_limited("b.bin", &[0u8; 1024][..], &dir, 1024).is_ok());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_entry_over_limit_is_rejected_and_removed() {
        struct Endless;
        impl Read for Endless {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                buf.fill(0);
                Ok(buf.len())
            }
        }
        let dir = std::env::temp_dir().join(format!("fc_bomb_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(safe_extract_entry("big.bin", Endless, &dir).is_err());
        assert!(!dir.join("big.bin").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_parse_mrpack_index() {
        let json = r#"{
            "formatVersion": 1,
            "game": "minecraft",
            "versionId": "1.0.0",
            "name": "Focusite Pack",
            "files": [],
            "dependencies": {
                "minecraft": "1.20.4",
                "fabric-loader": "0.15.7"
            }
        }"#;

        let index: ModrinthIndex = serde_json::from_str(json).unwrap();
        assert_eq!(index.format_version, 1);
        assert_eq!(index.name, "Focusite Pack");
        assert_eq!(index.dependencies.get("minecraft").unwrap(), "1.20.4");
    }

    #[test]
    fn test_safe_extract_zip_slip_rejection() {
        let temp_dir = std::env::temp_dir().join("focusite_test_zip_slip");
        let _ = std::fs::create_dir_all(&temp_dir);

        let malicious_entry = "../outside.txt";
        let dummy_data = b"malicious content";
        let res = safe_extract_entry(malicious_entry, &dummy_data[..], &temp_dir);
        assert!(res.is_err());
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_unpack_mrpack_in_memory() {
        let temp_dir = std::env::temp_dir().join(format!("focusite_mrpack_test_{}", uuid::Uuid::new_v4()));
        let mc_dir = temp_dir.join("minecraft");
        std::fs::create_dir_all(&mc_dir).unwrap();

        // Create in-memory zip
        let mut buf = Vec::new();
        {
            let mut zip = zip::ZipWriter::new(Cursor::new(&mut buf));
            let options = SimpleFileOptions::default();

            zip.start_file("modrinth.index.json", options).unwrap();
            let index_json = r#"{
                "formatVersion": 1,
                "game": "minecraft",
                "versionId": "1.0.0",
                "name": "Test Memory Pack",
                "files": [],
                "dependencies": {
                    "minecraft": "1.21.4"
                }
            }"#;
            zip.write_all(index_json.as_bytes()).unwrap();

            zip.start_file("overrides/config/options.txt", options).unwrap();
            zip.write_all(b"fov:70\n").unwrap();

            zip.finish().unwrap();
        }

        let (index, overrides) = unpack_mrpack(&buf, &mc_dir).unwrap();
        assert_eq!(index.name, "Test Memory Pack");
        assert_eq!(overrides.len(), 1);
        assert!(mc_dir.join("config/options.txt").is_file());

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}

#[cfg(all(test, windows))]
mod link_tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    #[test]
    fn entries_behind_a_junction_are_skipped_and_nothing_is_written_outside() {
        let root = std::env::temp_dir().join(format!("focusite_mrpack_links_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let mc_dir = root.join("minecraft");
        let outside = root.join("outside");
        std::fs::create_dir_all(&mc_dir).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let out = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(mc_dir.join("mods")).arg(&outside).output().unwrap();
        assert!(out.status.success(), "mklink failed");

        let mut buf = Vec::new();
        {
            let mut zip = zip::ZipWriter::new(Cursor::new(&mut buf));
            let options = SimpleFileOptions::default();
            zip.start_file("overrides/mods/a.jar", options).unwrap();
            zip.write_all(b"jar").unwrap();
            zip.start_file("overrides/config/b.txt", options).unwrap();
            zip.write_all(b"cfg").unwrap();
            zip.finish().unwrap();
        }

        let mut zip = open_zip(&buf).unwrap();
        let (files, skipped) = extract_overrides_counted(&mut zip, &["overrides/"], &mc_dir, &mut |_, _| Ok(())).unwrap();
        assert_eq!(skipped, 1);
        assert_eq!(files.len(), 1);
        assert!(mc_dir.join("config/b.txt").is_file());
        assert_eq!(std::fs::read_dir(&outside).unwrap().count(), 0);
        let _ = std::fs::remove_dir_all(&root);
    }
}
