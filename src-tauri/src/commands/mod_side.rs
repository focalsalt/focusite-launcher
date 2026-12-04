//! Describes each mod of an instance: name and versions from the file; side from the file, then Modrinth by hash.

use std::collections::HashMap;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::SystemTime;

use focusite_core::mod_side::{modrinth_side, read_jar_icon, read_jar_info, resolve_side, JarInfo, ModSide, SideSource};
use focusite_modpacks::workshop::MODRINTH_API_BASE;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use sha1::{Digest, Sha1};

use super::instance::{get_instances_dir, is_mod_file, read_instance_config, validate_safe_id};

/// Keeps the `ids` query of one project request well within URL limits.
const BATCH: usize = 100;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModSideEntry {
    pub filename: String,
    pub name: Option<String>,
    pub version: Option<String>,
    pub mc_version: Option<String>,
    pub side: ModSide,
    pub source: Option<SideSource>,
    /// `data:` URI from the jar, else the Modrinth icon URL.
    pub icon: Option<String>,
    /// The side may still change once Modrinth has answered.
    pub pending: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModSidesDto {
    /// Some mods may read as unknown only because Modrinth could not be asked.
    pub modrinth_failed: bool,
}

/// Mods are sent to the UI in groups this size while the jars are being read.
const SCAN_BATCH: usize = 8;

#[derive(Clone)]
struct Scanned {
    info: JarInfo,
    /// Only computed when Modrinth still has a say.
    sha1: Option<String>,
    icon: Option<String>,
}

/// What Modrinth said about one file; `side` is `None` when it does not know the file or the pair is unusable.
#[derive(Clone)]
struct Remote {
    side: Option<ModSide>,
    icon_url: Option<String>,
}

type ScanKey = (PathBuf, u64, Option<SystemTime>, String);

static SCANS: LazyLock<Mutex<HashMap<ScanKey, Scanned>>> = LazyLock::new(Default::default);
/// Answers by SHA-1, including "Modrinth does not know this file". Kept until the app closes.
static MODRINTH: LazyLock<Mutex<HashMap<String, Remote>>> = LazyLock::new(Default::default);

fn file_sha1(path: &Path) -> std::io::Result<String> {
    let mut hasher = Sha1::new();
    std::io::copy(&mut File::open(path)?, &mut hasher)?;
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

fn scan_jar(path: PathBuf, loader: &str) -> Scanned {
    let meta = std::fs::metadata(&path).ok();
    let key = (
        path.clone(),
        meta.as_ref().map_or(0, |m| m.len()),
        meta.and_then(|m| m.modified().ok()),
        loader.to_string(),
    );
    if let Some(hit) = SCANS.lock().ok().and_then(|c| c.get(&key).cloned()) {
        return hit;
    }
    let mut info = read_jar_info(&path, loader);
    let icon = info.icon_path.as_deref().and_then(|p| read_jar_icon(&path, p));
    // `.zip` mods get no side label, and a single-sided declaration is final: neither is hashed or sent anywhere.
    let name = path.to_string_lossy();
    let is_jar = name.strip_suffix(".disabled").unwrap_or(&name).ends_with(".jar");
    if !is_jar {
        info.side = None;
    }
    let final_side = matches!(info.side, Some(ModSide::Client | ModSide::Server));
    let sha1 = if is_jar && !final_side { file_sha1(&path).ok() } else { None };
    let scanned = Scanned { info, sha1, icon };
    if let Ok(mut cache) = SCANS.lock() {
        cache.insert(key, scanned.clone());
    }
    scanned
}

#[derive(Deserialize)]
struct VersionRef {
    project_id: String,
}

#[derive(Deserialize)]
struct Project {
    id: String,
    #[serde(default)]
    client_side: String,
    #[serde(default)]
    server_side: String,
    #[serde(default)]
    icon_url: Option<String>,
}

async fn query_modrinth(hashes: &[String]) -> Result<HashMap<String, Remote>, reqwest::Error> {
    let versions: HashMap<String, VersionRef> = super::http()
        .post(format!("{MODRINTH_API_BASE}/version_files"))
        .json(&serde_json::json!({ "hashes": hashes, "algorithm": "sha1" }))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;

    let mut ids: Vec<&str> = versions.values().map(|v| v.project_id.as_str()).collect();
    ids.sort_unstable();
    ids.dedup();
    let mut remotes: HashMap<String, Remote> = HashMap::new();
    if !ids.is_empty() {
        let ids = serde_json::to_string(&ids).unwrap_or_default();
        let projects: Vec<Project> = super::http()
            .get(format!("{MODRINTH_API_BASE}/projects"))
            .query(&[("ids", ids)])
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        for p in projects {
            let side = modrinth_side(&p.client_side, &p.server_side);
            remotes.insert(p.id, Remote { side, icon_url: p.icon_url });
        }
    }
    Ok(hashes
        .iter()
        .map(|h| {
            let remote = versions
                .get(h)
                .and_then(|v| remotes.get(&v.project_id).cloned())
                .unwrap_or(Remote { side: None, icon_url: None });
            (h.clone(), remote)
        })
        .collect())
}

fn entry(filename: String, s: Scanned, remote: Option<&Remote>, pending: bool) -> ModSideEntry {
    let JarInfo { side, name, version, mc_version, .. } = s.info;
    let (side, source) = resolve_side(side, remote.and_then(|r| r.side));
    let icon = s.icon.or_else(|| remote.and_then(|r| r.icon_url.clone()));
    ModSideEntry { filename, name, version, mc_version, side, source, icon, pending }
}

/// Streams each mod's details to `on_batch` as they are known: first what the jars say (mods Modrinth
/// may still refine are marked `pending`), then the final entry of each of those.
#[tauri::command]
pub async fn get_mod_sides(instance_id: String, on_batch: Channel<Vec<ModSideEntry>>) -> Result<ModSidesDto, String> {
    validate_safe_id(&instance_id)?;
    let tx = on_batch.clone();
    let pending = super::blocking(move || {
        let inst_dir = get_instances_dir().join(&instance_id);
        // An instance without a readable config still gets its jars read, just without a loader preference.
        let loader = read_instance_config(&inst_dir).map(|c| c.loader).unwrap_or_default();
        let mods_dir = inst_dir.join("minecraft").join("mods");
        if !mods_dir.exists() {
            return Ok(Vec::new());
        }
        let files: Vec<(String, PathBuf)> = std::fs::read_dir(&mods_dir)
            .map_err(super::ctx("E_MODS_READ_FAILED"))?
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_file())
            .filter_map(|e| {
                let filename = e.file_name().to_string_lossy().to_string();
                is_mod_file(&filename).then(|| (filename, e.path()))
            })
            .collect();
        let mut pending = Vec::new();
        for chunk in files.chunks(SCAN_BATCH) {
            let mut batch = Vec::with_capacity(chunk.len());
            for (filename, path) in chunk {
                let scanned = scan_jar(path.clone(), &loader);
                let cache = MODRINTH.lock().map_err(|e| e.to_string())?;
                let remote = scanned.sha1.as_ref().map(|h| cache.get(h));
                // `Some(None)`: Modrinth has not been asked about this file yet.
                let waiting = matches!(remote, Some(None));
                batch.push(entry(filename.clone(), scanned.clone(), remote.flatten(), waiting));
                if waiting {
                    pending.push((filename.clone(), scanned));
                }
            }
            let _ = tx.send(batch);
        }
        Ok(pending)
    })
    .await?;

    let mut modrinth_failed = false;
    for chunk in pending.chunks(BATCH) {
        // After a failure the rest would fail the same way: they settle from their jars alone.
        if !modrinth_failed {
            let hashes: Vec<String> = chunk.iter().filter_map(|(_, s)| s.sha1.clone()).collect();
            match query_modrinth(&hashes).await {
                Ok(found) => MODRINTH.lock().map_err(|e| e.to_string())?.extend(found),
                Err(e) => {
                    tracing::warn!("Modrinth side lookup failed: {e}");
                    modrinth_failed = true;
                }
            }
        }
        let batch = {
            let cache = MODRINTH.lock().map_err(|e| e.to_string())?;
            chunk
                .iter()
                .map(|(filename, s)| entry(filename.clone(), s.clone(), s.sha1.as_ref().and_then(|h| cache.get(h)), false))
                .collect::<Vec<_>>()
        };
        let _ = on_batch.send(batch);
    }
    Ok(ModSidesDto { modrinth_failed })
}
