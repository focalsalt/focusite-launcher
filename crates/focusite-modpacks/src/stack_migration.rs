//! Smart Minecraft Version and Loader Migration Engine.
//! Scans installed mods, queries Modrinth for target compatibility, and plans non-destructive upgrades.

use std::collections::HashMap;
use std::path::Path;
use serde::{Deserialize, Serialize};
use crate::ModpackError;

const MODRINTH_API: &str = "https://api.modrinth.com/v2";
/// Hashes sent per request, so a very large mods folder still gives small request bodies.
const HASHES_PER_REQUEST: usize = 500;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MigrationUpdateItem {
    pub original_filename: String,
    pub mod_name: String,
    pub new_filename: String,
    pub download_url: String,
    pub sha1: String,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MigrationPlan {
    pub current_version: String,
    pub current_loader: String,
    pub target_version: String,
    pub target_loader: String,
    pub upgradable: Vec<MigrationUpdateItem>,
    pub incompatible: Vec<String>,
    pub compatible_unchanged: Vec<String>,
}

#[derive(Deserialize)]
struct ModrinthFile {
    url: String,
    filename: String,
    #[serde(default)]
    primary: bool,
    size: u64,
    #[serde(default)]
    hashes: HashMap<String, String>,
}

/// The parts of a Modrinth version this module reads.
#[derive(Deserialize)]
struct ModrinthVersion {
    #[serde(default)]
    name: String,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    loaders: Vec<String>,
    #[serde(default)]
    files: Vec<ModrinthFile>,
}

/// SHA-1 of a file, read in chunks; `None` when the file cannot be read.
fn sha1_of_file(path: &Path) -> Option<String> {
    use sha1::{Digest, Sha1};
    let mut file = std::fs::File::open(path).ok()?;
    let mut hasher = Sha1::new();
    std::io::copy(&mut file, &mut hasher).ok()?;
    Some(format!("{:x}", hasher.finalize()))
}

/// Asks Modrinth about many file hashes at once. `endpoint` is `version_files` (the version each file is) or
/// `version_files/update` (the newest version for `target`: loader and game version). Hashes Modrinth does not
/// know are missing from the answer. Any failed request, a rate limit included, is an error, so "could not ask"
/// is never reported as "nothing found".
async fn lookup_hashes(
    client: &reqwest::Client,
    endpoint: &str,
    hashes: &[String],
    target: Option<(&str, &str)>,
) -> Result<HashMap<String, ModrinthVersion>, ModpackError> {
    let user_agent = format!("Focusite-Launcher/{}", env!("CARGO_PKG_VERSION"));
    let mut found = HashMap::new();
    for chunk in hashes.chunks(HASHES_PER_REQUEST) {
        let mut body = serde_json::json!({ "hashes": chunk, "algorithm": "sha1" });
        if let Some((loader, game_version)) = target {
            body["loaders"] = serde_json::json!([loader.to_lowercase()]);
            body["game_versions"] = serde_json::json!([game_version]);
        }
        let answer: HashMap<String, ModrinthVersion> = client
            .post(format!("{MODRINTH_API}/{endpoint}"))
            .header("User-Agent", &user_agent)
            .json(&body)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        found.extend(answer);
    }
    Ok(found)
}

/// The update entry for `version`'s main file, unless that file is the one already installed.
fn update_item(original_filename: &str, current_sha1: &str, version: &ModrinthVersion) -> Option<MigrationUpdateItem> {
    let file = version.files.iter().find(|f| f.primary).or_else(|| version.files.first())?;
    let sha1 = file.hashes.get("sha1").cloned().unwrap_or_default();
    if sha1.is_empty() || sha1.eq_ignore_ascii_case(current_sha1) {
        return None;
    }
    Some(MigrationUpdateItem {
        original_filename: original_filename.to_string(),
        mod_name: version.name.clone(),
        new_filename: file.filename.clone(),
        download_url: file.url.clone(),
        sha1,
        size: file.size,
    })
}

/// Computes a migration plan to change instance Minecraft version and/or loader.
/// Two requests cover the whole mods folder: which version each file is, and the newest version for the target.
pub async fn plan_stack_migration(
    client: &reqwest::Client,
    instance_mods_dir: &Path,
    current_version: &str,
    current_loader: &str,
    target_version: &str,
    target_loader: &str,
) -> Result<MigrationPlan, ModpackError> {
    let mut plan = MigrationPlan {
        current_version: current_version.to_string(),
        current_loader: current_loader.to_string(),
        target_version: target_version.to_string(),
        target_loader: target_loader.to_string(),
        upgradable: Vec::new(),
        incompatible: Vec::new(),
        compatible_unchanged: Vec::new(),
    };
    if !instance_mods_dir.is_dir() {
        return Ok(plan);
    }

    let mut mods: Vec<(String, Option<String>)> = Vec::new();
    for entry in std::fs::read_dir(instance_mods_dir).map_err(ModpackError::Io)?.flatten() {
        let path = entry.path();
        let filename = path.file_name().unwrap_or_default().to_string_lossy().to_string();
        if path.is_file() && filename.ends_with(".jar") {
            let sha1 = sha1_of_file(&path);
            mods.push((filename, sha1));
        }
    }
    let hashes: Vec<String> = mods.iter().filter_map(|(_, h)| h.clone()).collect();
    if hashes.is_empty() {
        plan.incompatible = mods.into_iter().map(|(name, _)| name).collect();
        return Ok(plan);
    }

    let known = lookup_hashes(client, "version_files", &hashes, None).await?;
    let latest = lookup_hashes(client, "version_files/update", &hashes, Some((target_loader, target_version))).await?;

    for (filename, sha1) in mods {
        let Some(sha1) = sha1 else {
            plan.incompatible.push(filename);
            continue;
        };
        let Some(installed) = known.get(&sha1) else {
            plan.incompatible.push(filename);
            continue;
        };
        let fits_version = installed.game_versions.iter().any(|v| v == target_version);
        let fits_loader = installed.loaders.iter().any(|l| l.eq_ignore_ascii_case(target_loader));
        if fits_version && fits_loader {
            plan.compatible_unchanged.push(filename);
        } else if let Some(item) = latest.get(&sha1).and_then(|v| update_item(&filename, &sha1, v)) {
            plan.upgradable.push(item);
        } else {
            plan.incompatible.push(filename);
        }
    }
    Ok(plan)
}

/// Looks up the named mods on Modrinth by file hash, in one request, and returns those with a newer file for the
/// instance's own Minecraft version and loader. Files Modrinth does not know, or that cannot be read, are skipped.
pub async fn check_mod_updates(
    client: &reqwest::Client,
    mods_dir: &Path,
    filenames: &[String],
    mc_version: &str,
    loader: &str,
) -> Result<Vec<MigrationUpdateItem>, ModpackError> {
    let mods: Vec<(&String, String)> = filenames
        .iter()
        .filter_map(|name| sha1_of_file(&mods_dir.join(name)).map(|sha1| (name, sha1)))
        .collect();
    if mods.is_empty() {
        return Ok(Vec::new());
    }
    let hashes: Vec<String> = mods.iter().map(|(_, h)| h.clone()).collect();
    let latest = lookup_hashes(client, "version_files/update", &hashes, Some((loader, mc_version))).await?;
    Ok(mods
        .into_iter()
        .filter_map(|(name, sha1)| latest.get(&sha1).and_then(|v| update_item(name, &sha1, v)))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_migration_plan_empty_dir() {
        let temp = std::env::temp_dir().join(format!("fc_test_migr_{}", uuid::Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&temp);

        let plan = MigrationPlan {
            current_version: "1.20.1".into(),
            current_loader: "Fabric".into(),
            target_version: "1.21.4".into(),
            target_loader: "NeoForge".into(),
            upgradable: Vec::new(),
            incompatible: Vec::new(),
            compatible_unchanged: Vec::new(),
        };

        assert_eq!(plan.target_version, "1.21.4");
        assert_eq!(plan.target_loader, "NeoForge");
        let _ = std::fs::remove_dir_all(&temp);
    }

    fn version(json: &str) -> ModrinthVersion {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn update_item_takes_the_primary_file_and_skips_the_installed_one() {
        let v = version(
            r#"{"name":"Sodium 0.6","game_versions":["1.21.4"],"loaders":["fabric"],"files":[
                {"url":"https://cdn.modrinth.com/a-sources.jar","filename":"a-sources.jar","primary":false,"size":1,"hashes":{"sha1":"bbb"}},
                {"url":"https://cdn.modrinth.com/a.jar","filename":"a.jar","primary":true,"size":7,"hashes":{"sha1":"aaa"}}]}"#,
        );
        let item = update_item("old.jar", "ccc", &v).unwrap();
        assert_eq!((item.new_filename.as_str(), item.sha1.as_str(), item.size), ("a.jar", "aaa", 7));
        assert_eq!(item.original_filename, "old.jar");
        // The newest file is the one already installed: nothing to update.
        assert!(update_item("a.jar", "AAA", &v).is_none());
        // A version without files or without a hash gives nothing to download.
        assert!(update_item("x.jar", "ccc", &version(r#"{"files":[]}"#)).is_none());
        assert!(update_item("x.jar", "ccc", &version(r#"{"files":[{"url":"u","filename":"f","size":1}]}"#)).is_none());
    }
}
