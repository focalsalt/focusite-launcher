//! Minecraft World/Save (level.dat) NBT Parser and Manager.

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use base64::prelude::*;
use flate2::write::GzEncoder;
use flate2::Compression;
use serde::{Deserialize, Serialize};
use crate::CoreError;

/// Serializes an i64 seed as a string so 64-bit seeds survive JavaScript's 2^53 number limit.
mod opt_i64_as_string {
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(v: &Option<i64>, s: S) -> Result<S::Ok, S::Error> {
        match v {
            Some(v) => s.serialize_str(&v.to_string()),
            None => s.serialize_none(),
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<i64>, D::Error> {
        Option::<String>::deserialize(d)?.map(|s| s.parse().map_err(serde::de::Error::custom)).transpose()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorldSummary {
    pub folder_name: String,
    pub name: String,
    /// `None` when the world files do not hold one.
    #[serde(with = "opt_i64_as_string")]
    pub seed: Option<i64>,
    pub game_mode: u8, // 0: Survival, 1: Creative, 2: Adventure, 3: Spectator
    pub is_hardcore: bool,
    pub last_played: i64, // ms timestamp
    pub version_name: String,
    pub icon_base64: Option<String>,
}

#[derive(Deserialize)]
struct LevelDatRoot {
    #[serde(rename = "Data")]
    data: LevelData,
}

#[derive(Deserialize)]
struct LevelData {
    #[serde(rename = "LevelName")]
    level_name: Option<String>,
    /// Before 1.16.
    #[serde(rename = "RandomSeed")]
    random_seed: Option<i64>,
    #[serde(rename = "WorldGenSettings")]
    world_gen_settings: Option<WorldGenSettings>,
    #[serde(rename = "GameType")]
    game_type: Option<i32>,
    #[serde(rename = "hardcore")]
    hardcore: Option<u8>,
    #[serde(rename = "LastPlayed")]
    last_played: Option<i64>,
    #[serde(rename = "Version")]
    version: Option<LevelVersion>,
}

#[derive(Deserialize)]
struct WorldGenSettings {
    seed: Option<i64>,
}

/// `data/minecraft/world_gen_settings.dat`, where newer versions keep the settings instead of level.dat.
#[derive(Deserialize)]
struct WorldGenFile {
    data: WorldGenSettings,
}

#[derive(Deserialize)]
struct LevelVersion {
    #[serde(rename = "Name")]
    name: Option<String>,
}

/// The file's bytes, gunzipped when they are gzip (Minecraft writes NBT files gzipped).
fn read_nbt_bytes(path: &Path) -> Result<Vec<u8>, CoreError> {
    Ok(crate::limits::read_nbt_file(path)?)
}

/// level.dat's `WorldGenSettings.seed`, else the pre-1.16 `RandomSeed`, else the separate settings file.
fn world_seed(folder: &Path, data: &LevelData) -> Option<i64> {
    data.world_gen_settings
        .as_ref()
        .and_then(|w| w.seed)
        .or(data.random_seed)
        .or_else(|| {
            let bytes = read_nbt_bytes(&folder.join("data").join("minecraft").join("world_gen_settings.dat")).ok()?;
            fastnbt::from_bytes::<WorldGenFile>(&bytes).ok()?.data.seed
        })
}

/// Parses a level.dat file from the specified path.
pub fn parse_level_dat(folder_path: &Path) -> Result<WorldSummary, CoreError> {
    let dat_path = folder_path.join("level.dat");
    if !dat_path.exists() {
        return Err(CoreError::NotFound(format!(
            "level.dat not found at {}",
            dat_path.display()
        )));
    }

    let decompressed = read_nbt_bytes(&dat_path)?;

    let root: LevelDatRoot = fastnbt::from_bytes(&decompressed)
        .map_err(|e| CoreError::InvalidManifest(format!("Failed to parse level.dat NBT: {}", e)))?;

    let folder_name = folder_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("unknown")
        .to_string();

    let seed = world_seed(folder_path, &root.data);
    let name = root.data.level_name.unwrap_or_else(|| folder_name.clone());
    let game_mode = root.data.game_type.unwrap_or(0).clamp(0, 3) as u8;
    let is_hardcore = root.data.hardcore.unwrap_or(0) != 0;
    let last_played = root.data.last_played.unwrap_or(0);
    let version_name = root
        .data
        .version
        .and_then(|v| v.name)
        .unwrap_or_else(|| "Unknown".to_string());

    // Check for world icon: icon.png
    let icon_path = folder_path.join("icon.png");
    let icon_base64 = if icon_path.exists() {
        if let Ok(icon_data) = fs::read(&icon_path) {
            let b64 = format!("data:image/png;base64,{}", BASE64_STANDARD.encode(&icon_data));
            Some(b64)
        } else {
            None
        }
    } else {
        None
    };

    Ok(WorldSummary {
        folder_name,
        name,
        seed,
        game_mode,
        is_hardcore,
        last_played,
        version_name,
        icon_base64,
    })
}

/// The folder that holds an instance's worlds: `minecraft/saves`, or `saves` right under the instance for
/// layouts that have no `minecraft` folder. Used by the world list and by the folder watcher, so both agree.
pub fn saves_dir(instance_dir: &Path) -> PathBuf {
    let p1 = instance_dir.join("minecraft").join("saves");
    if p1.is_dir() {
        p1
    } else {
        instance_dir.join("saves")
    }
}

/// Lists all worlds in an instance's saves folder.
pub fn list_instance_worlds(instance_dir: &Path) -> Result<Vec<WorldSummary>, CoreError> {
    let saves_dir = saves_dir(instance_dir);

    if !saves_dir.is_dir() {
        return Ok(Vec::new());
    }

    let mut worlds = Vec::new();
    let entries = fs::read_dir(&saves_dir)?;

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() && path.join("level.dat").exists() {
            if let Ok(summary) = parse_level_dat(&path) {
                worlds.push(summary);
            }
        }
    }

    // Sort by last played descending
    worlds.sort_by_key(|w| std::cmp::Reverse(w.last_played));
    Ok(worlds)
}

/// Renames a Minecraft world by safely updating LevelName in level.dat.
pub fn rename_world(instance_dir: &Path, folder_name: &str, new_name: &str) -> Result<(), CoreError> {
    let world_dir = resolve_world_dir(instance_dir, folder_name)?;
    let dat_path = world_dir.join("level.dat");

    let decompressed = crate::limits::read_nbt_file(&dat_path)?;

    // Parse into generic fastnbt::Value
    let mut value: fastnbt::Value = fastnbt::from_bytes(&decompressed)
        .map_err(|e| CoreError::InvalidManifest(format!("NBT parse error: {}", e)))?;

    if let fastnbt::Value::Compound(ref mut map) = value {
        if let Some(fastnbt::Value::Compound(ref mut data_map)) = map.get_mut("Data") {
            data_map.insert("LevelName".to_string(), fastnbt::Value::String(new_name.to_string()));
        }
    }

    // Re-serialize with gzip
    let serialized = fastnbt::to_bytes(&value)
        .map_err(|e| CoreError::InvalidManifest(format!("NBT serialize error: {}", e)))?;

    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(&serialized)?;
    let compressed = encoder.finish()?;

    // Safe atomic replacement
    let temp_path = world_dir.join("level.dat.tmp");
    fs::write(&temp_path, compressed)?;
    fs::rename(temp_path, dat_path)?;

    Ok(())
}

/// Safely deletes a world directory.
pub fn delete_world(instance_dir: &Path, folder_name: &str) -> Result<(), CoreError> {
    let world_dir = resolve_world_dir(instance_dir, folder_name)?;
    fs::remove_dir_all(world_dir)?;
    Ok(())
}

/// Whether `path` (a file that may not exist yet) lies inside the world folder. A backup saved there would be
/// packed into every later backup, so each one would be bigger than the last.
pub fn path_is_inside_world(instance_dir: &Path, folder_name: &str, path: &Path) -> Result<bool, CoreError> {
    let world = resolve_world_dir(instance_dir, folder_name)?.canonicalize()?;
    let parent = match path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p.canonicalize()?,
        _ => std::env::current_dir()?.canonicalize()?,
    };
    Ok(parent.starts_with(world))
}

/// Backs up a world folder into a ZIP archive. Callers keep the archive out of the world folder (see
/// [`path_is_inside_world`]); should it be there anyway it is not packed into itself. Symlinks and junctions
/// are not followed (a link back up the tree would never end, and one to another folder would pull in files
/// that are not part of the world). A failed backup leaves no file.
pub fn backup_world(instance_dir: &Path, folder_name: &str, output_zip: &Path) -> Result<(), CoreError> {
    let result = backup_world_inner(instance_dir, folder_name, output_zip);
    if result.is_err() {
        let _ = fs::remove_file(output_zip);
    }
    result
}

fn backup_world_inner(instance_dir: &Path, folder_name: &str, output_zip: &Path) -> Result<(), CoreError> {
    let world_dir = resolve_world_dir(instance_dir, folder_name)?;
    let file = File::create(output_zip)?;
    let output_canon = output_zip.canonicalize().ok();
    let mut zip = zip::ZipWriter::new(file);

    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    fn add_dir_to_zip<W: Write + std::io::Seek>(
        zip: &mut zip::ZipWriter<W>,
        base_dir: &Path,
        current_dir: &Path,
        options: zip::write::SimpleFileOptions,
        output_canon: Option<&Path>,
    ) -> Result<(), CoreError> {
        let entries = fs::read_dir(current_dir)?;
        for entry in entries.flatten() {
            let path = entry.path();
            if crate::instance_path::is_link(&path) {
                continue;
            }
            // The archive being written: compare the name first, so only a candidate costs a path lookup.
            if output_canon.is_some_and(|o| o.file_name() == path.file_name() && path.canonicalize().ok().as_deref() == Some(o)) {
                continue;
            }
            let rel_path = path.strip_prefix(base_dir).unwrap_or(&path);
            let name = rel_path.to_string_lossy().replace('\\', "/");

            if path.is_dir() {
                zip.add_directory(&name, options)
                    .map_err(|e| CoreError::Io(std::io::Error::other(e)))?;
                add_dir_to_zip(zip, base_dir, &path, options, output_canon)?;
            } else if path.is_file() {
                zip.start_file(&name, options)
                    .map_err(|e| CoreError::Io(std::io::Error::other(e)))?;
                let mut f = File::open(&path)?;
                std::io::copy(&mut f, zip)?;
            }
        }
        Ok(())
    }

    add_dir_to_zip(&mut zip, &world_dir, &world_dir, options, output_canon.as_deref())?;
    zip.finish()
        .map_err(|e| CoreError::Io(std::io::Error::other(e)))?;

    Ok(())
}

/// One entry of a world's `datapacks` folder.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatapackEntry {
    pub file_name: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    /// `pack.png` as a `data:` URI.
    pub icon: Option<String>,
}

fn dir_size(dir: &Path) -> u64 {
    fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .map(|e| match e.metadata() {
                    Ok(m) if m.is_dir() => dir_size(&e.path()),
                    Ok(m) => m.len(),
                    Err(_) => 0,
                })
                .sum()
        })
        .unwrap_or(0)
}

/// The `datapacks` folder of a world (may not exist yet).
pub fn world_datapacks_dir(instance_dir: &Path, folder_name: &str) -> Result<PathBuf, CoreError> {
    Ok(resolve_world_dir(instance_dir, folder_name)?.join("datapacks"))
}

/// Lists datapacks of a world: `.zip` files and folders that contain a `pack.mcmeta`.
pub fn list_world_datapacks(instance_dir: &Path, folder_name: &str) -> Result<Vec<DatapackEntry>, CoreError> {
    let dir = world_datapacks_dir(instance_dir, folder_name)?;
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in fs::read_dir(&dir)?.flatten() {
        let path = entry.path();
        let file_name = entry.file_name().to_string_lossy().to_string();
        if path.is_dir() {
            if path.join("pack.mcmeta").is_file() {
                let icon = crate::mod_side::read_pack_icon(&path);
                out.push(DatapackEntry { file_name, is_dir: true, size_bytes: dir_size(&path), icon });
            }
        } else if file_name.to_lowercase().ends_with(".zip") {
            let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
            let icon = crate::mod_side::read_pack_icon(&path);
            out.push(DatapackEntry { file_name, is_dir: false, size_bytes, icon });
        }
    }
    out.sort_by_key(|a| a.file_name.to_lowercase());
    Ok(out)
}

/// Whether a running game has this world open. The game keeps a byte-range lock on `session.lock`
/// while a world is loaded, and on Windows that makes the file unreadable for everyone else.
pub fn world_in_use(instance_dir: &Path, folder_name: &str) -> Result<bool, CoreError> {
    use std::io::Read;
    let lock = resolve_world_dir(instance_dir, folder_name)?.join("session.lock");
    let Ok(mut file) = fs::File::open(&lock) else {
        // shortcut: a missing file means never opened; a file that cannot be opened is treated as in use.
        return Ok(lock.exists());
    };
    Ok(file.read_to_end(&mut Vec::new()).is_err())
}

/// Deletes one datapack (file or folder) from a world's `datapacks` folder.
pub fn delete_world_datapack(instance_dir: &Path, folder_name: &str, pack_name: &str) -> Result<(), CoreError> {
    let trimmed = pack_name.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.contains(':')
    {
        return Err(CoreError::InvalidManifest(format!("Invalid datapack name: '{}'", pack_name)));
    }
    let dir = world_datapacks_dir(instance_dir, folder_name)?;
    let target = dir.join(trimmed);
    if !target.exists() {
        return Err(CoreError::NotFound(format!("Datapack {} not found", trimmed)));
    }
    let canon_dir = dir.canonicalize().map_err(CoreError::Io)?;
    let canon_target = target.canonicalize().map_err(CoreError::Io)?;
    if !canon_target.starts_with(&canon_dir) || canon_target == canon_dir {
        return Err(CoreError::InvalidManifest("Path traversal detected outside of datapacks".into()));
    }
    if canon_target.is_dir() {
        fs::remove_dir_all(canon_target)?;
    } else {
        fs::remove_file(canon_target)?;
    }
    Ok(())
}

fn validate_world_folder_name(folder_name: &str) -> Result<(), CoreError> {
    let trimmed = folder_name.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.contains(':')
        || trimmed.starts_with('.')
    {
        return Err(CoreError::InvalidManifest(format!(
            "Invalid world folder name (traversal or reserved characters): '{}'",
            folder_name
        )));
    }
    Ok(())
}

fn resolve_world_dir(instance_dir: &Path, folder_name: &str) -> Result<PathBuf, CoreError> {
    validate_world_folder_name(folder_name)?;

    let saves_dir = {
        let p1 = instance_dir.join("minecraft").join("saves");
        if p1.is_dir() {
            p1
        } else {
            instance_dir.join("saves")
        }
    };

    if !saves_dir.is_dir() {
        return Err(CoreError::NotFound("Saves directory not found".into()));
    }

    let target = saves_dir.join(folder_name);
    if !target.is_dir() {
        return Err(CoreError::NotFound(format!("World directory {} not found", folder_name)));
    }

    let canon_saves = saves_dir
        .canonicalize()
        .map_err(CoreError::Io)?;
    let canon_target = target
        .canonicalize()
        .map_err(CoreError::Io)?;

    if !canon_target.starts_with(&canon_saves) {
        return Err(CoreError::InvalidManifest("Path traversal detected outside of saves".into()));
    }

    Ok(canon_target)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Serialize)]
    struct Seed {
        seed: i64,
    }
    #[derive(Serialize)]
    struct Settings {
        #[serde(rename = "WorldGenSettings")]
        world_gen_settings: Seed,
    }
    #[derive(Serialize)]
    struct Level<T: Serialize> {
        #[serde(rename = "Data")]
        data: T,
    }
    #[derive(Serialize)]
    struct Separate {
        data: Seed,
    }

    fn gz(bytes: Vec<u8>) -> Vec<u8> {
        let mut enc = GzEncoder::new(Vec::new(), Compression::default());
        enc.write_all(&bytes).unwrap();
        enc.finish().unwrap()
    }

    #[test]
    fn seed_from_level_dat_or_separate_file() {
        let root = std::env::temp_dir().join(format!("seed_test_{}", std::process::id()));
        let new = root.join("new");
        let separate = root.join("separate");
        fs::create_dir_all(separate.join("data").join("minecraft")).unwrap();
        fs::create_dir_all(&new).unwrap();
        let level = Level { data: Settings { world_gen_settings: Seed { seed: -123 } } };
        fs::write(new.join("level.dat"), gz(fastnbt::to_bytes(&level).unwrap())).unwrap();
        assert_eq!(parse_level_dat(&new).unwrap().seed, Some(-123));

        #[derive(Serialize)]
        struct Empty {
            #[serde(rename = "LevelName")]
            name: String,
        }
        let level = Level { data: Empty { name: "w".into() } };
        fs::write(separate.join("level.dat"), gz(fastnbt::to_bytes(&level).unwrap())).unwrap();
        assert_eq!(parse_level_dat(&separate).unwrap().seed, None);
        let file = Separate { data: Seed { seed: 42 } };
        fs::write(separate.join("data").join("minecraft").join("world_gen_settings.dat"), gz(fastnbt::to_bytes(&file).unwrap())).unwrap();
        assert_eq!(parse_level_dat(&separate).unwrap().seed, Some(42));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn test_datapack_list_and_delete() {
        let root = std::env::temp_dir().join(format!("dp_test_{}", std::process::id()));
        let world = root.join("saves").join("w1");
        let dp = world.join("datapacks");
        fs::create_dir_all(dp.join("folder_pack")).unwrap();
        fs::write(dp.join("folder_pack").join("pack.mcmeta"), b"{}").unwrap();
        fs::create_dir_all(dp.join("not_a_pack")).unwrap();
        fs::write(dp.join("a.zip"), b"zip").unwrap();
        fs::write(dp.join("ignored.txt"), b"x").unwrap();

        let list = list_world_datapacks(&root, "w1").unwrap();
        let names: Vec<_> = list.iter().map(|e| e.file_name.as_str()).collect();
        assert_eq!(names, vec!["a.zip", "folder_pack"]);

        assert!(delete_world_datapack(&root, "w1", "../level.dat").is_err());
        assert!(delete_world_datapack(&root, "w1", "a.zip").is_ok());
        assert!(delete_world_datapack(&root, "w1", "folder_pack").is_ok());
        assert_eq!(list_world_datapacks(&root, "w1").unwrap().len(), 0);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn test_world_folder_name_validation() {
        assert!(validate_world_folder_name("New_World").is_ok());
        assert!(validate_world_folder_name("My Survival (1.20)").is_ok());

        assert!(validate_world_folder_name("../sneaky").is_err());
        assert!(validate_world_folder_name("foo/bar").is_err());
        assert!(validate_world_folder_name("foo\\bar").is_err());
        assert!(validate_world_folder_name("..").is_err());
        assert!(validate_world_folder_name(".hidden").is_err());
        assert!(validate_world_folder_name("C:world").is_err());
        assert!(validate_world_folder_name("   ").is_err());
    }

    #[test]
    fn test_resolve_world_dir_path_traversal() {
        let temp = std::env::temp_dir().join(format!("fc_test_world_{}", uuid::Uuid::new_v4()));
        let saves = temp.join("minecraft").join("saves");
        let valid_world = saves.join("LegitWorld");
        fs::create_dir_all(&valid_world).unwrap();

        // Valid resolve
        let resolved = resolve_world_dir(&temp, "LegitWorld");
        assert!(resolved.is_ok());

        // Traversal attempt
        let traversal = resolve_world_dir(&temp, "../../etc");
        assert!(traversal.is_err());

        let not_found = resolve_world_dir(&temp, "NonExistentWorld");
        assert!(not_found.is_err());

        let _ = fs::remove_dir_all(&temp);
    }

    fn zip_names(path: &Path) -> Vec<String> {
        let mut z = zip::ZipArchive::new(File::open(path).unwrap()).unwrap();
        (0..z.len()).map(|i| z.by_index(i).unwrap().name().unwrap().to_string()).collect()
    }

    fn world_fixture(name: &str) -> (PathBuf, PathBuf) {
        let temp = std::env::temp_dir().join(format!("fc_backup_{}_{}", name, uuid::Uuid::new_v4()));
        let world = temp.join("minecraft").join("saves").join("W");
        fs::create_dir_all(world.join("region")).unwrap();
        fs::write(world.join("level.dat"), b"x").unwrap();
        fs::write(world.join("region").join("r.0.0.mca"), b"y").unwrap();
        (temp, world)
    }

    #[test]
    fn backup_written_inside_the_world_does_not_contain_itself() {
        // Any name: the file being written is skipped by identity, not by sort order or extension.
        for name in ["backup.zip", "zz.zip"] {
            let (temp, world) = world_fixture("self");
            let out = world.join(name);
            backup_world(&temp, "W", &out).unwrap();
            let names = zip_names(&out);
            assert!(names.iter().any(|n| n == "level.dat"), "{names:?}");
            assert!(!names.iter().any(|n| n.ends_with(".zip")), "{name} packed itself: {names:?}");
            let _ = fs::remove_dir_all(&temp);
        }
        let (temp, _) = world_fixture("self");
        let _ = fs::remove_dir_all(&temp);
    }

    #[test]
    fn a_path_inside_the_world_is_recognised() {
        let (temp, world) = world_fixture("inside");
        assert!(path_is_inside_world(&temp, "W", &world.join("b.zip")).unwrap());
        assert!(path_is_inside_world(&temp, "W", &world.join("region").join("b.zip")).unwrap());
        assert!(!path_is_inside_world(&temp, "W", &temp.join("b.zip")).unwrap());
        // A sibling folder that only shares the name prefix is outside.
        let sibling = world.parent().unwrap().join("W2");
        fs::create_dir_all(&sibling).unwrap();
        assert!(!path_is_inside_world(&temp, "W", &sibling.join("b.zip")).unwrap());
        let _ = fs::remove_dir_all(&temp);
    }

    #[test]
    fn failed_backup_leaves_no_file() {
        let (temp, _world) = world_fixture("fail");
        let out = temp.join("out.zip");
        assert!(backup_world(&temp, "Missing", &out).is_err());
        assert!(!out.exists());
        let _ = fs::remove_dir_all(&temp);
    }

    #[cfg(windows)]
    #[test]
    fn backup_does_not_follow_a_junction() {
        backup_skips_links("junction", |link, target| {
            let out = std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(link).arg(target).output().unwrap();
            assert!(out.status.success(), "mklink failed");
        });
    }

    #[cfg(unix)]
    #[test]
    fn backup_does_not_follow_a_symlink() {
        backup_skips_links("symlink", |link, target| std::os::unix::fs::symlink(target, link).unwrap());
    }

    fn backup_skips_links(name: &str, make_link: fn(&Path, &Path)) {
        let (temp, world) = world_fixture(name);
        let outside = temp.join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.txt"), b"s").unwrap();
        // A link pointing back up the tree would make a copy loop; one to another folder pulls in foreign files.
        for (link, target) in [("loop", &temp), ("other", &outside)] {
            make_link(&world.join(link), target);
        }
        let out = temp.join("out.zip");
        backup_world(&temp, "W", &out).unwrap();
        let names = zip_names(&out);
        assert!(names.iter().all(|n| !n.starts_with("loop") && !n.starts_with("other")), "{names:?}");
        assert!(names.iter().any(|n| n == "region/r.0.0.mca"));
        let _ = fs::remove_dir_all(&temp);
    }
}
