//! Version manifest commands fetching real Mojang metadata.

use focusite_core::manifest::{LoaderKind, LoaderVersionInfo, VersionManifest, VersionManifestV2};
use focusite_download::mirror::{MirrorManager, MirrorProvider};

#[tauri::command]
pub async fn get_version_manifest(mirror: Option<String>) -> Result<VersionManifestV2, String> {
    let mirror_enabled = super::settings::is_bmclapi_mirror_enabled();
    let base_url = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
    let provider = match mirror.as_deref() {
        Some("bmclapi") => MirrorProvider::Bmclapi,
        Some("official") => MirrorProvider::Official,
        _ => {
            if mirror_enabled {
                MirrorProvider::Bmclapi
            } else {
                MirrorProvider::Official
            }
        }
    };
    let target_url = MirrorManager::rewrite_url(base_url, provider);

    // A mirror that fails falls back to the official server.
    match VersionManifestV2::fetch_remote(&target_url).await {
        Ok(v2) => Ok(v2),
        Err(_) if target_url != base_url => VersionManifestV2::fetch_remote(base_url)
            .await
            .map_err(|e| format!("E_VERSION_LIST_FAILED: {}", e)),
        Err(e) => Err(format!("E_VERSION_LIST_FAILED: {}", e)),
    }
}

#[tauri::command]
pub async fn get_version_detail(
    version_url: String,
    mirror: Option<String>,
) -> Result<VersionManifest, String> {
    let mirror_enabled = super::settings::is_bmclapi_mirror_enabled();
    let provider = match mirror.as_deref() {
        Some("bmclapi") => MirrorProvider::Bmclapi,
        Some("official") => MirrorProvider::Official,
        _ => {
            if mirror_enabled {
                MirrorProvider::Bmclapi
            } else {
                MirrorProvider::Official
            }
        }
    };
    let target_url = MirrorManager::rewrite_url(&version_url, provider);

    match VersionManifest::fetch_remote(&target_url).await {
        Ok(m) => Ok(m),
        Err(_) if target_url != version_url => VersionManifest::fetch_remote(&version_url)
            .await
            .map_err(|e| format!("E_VERSION_DETAIL_FAILED: {}", e)),
        Err(e) => Err(format!("E_VERSION_DETAIL_FAILED: {}", e)),
    }
}

#[tauri::command]
pub async fn get_loader_versions(
    loader: String,
    mc_version: String,
    mirror: Option<String>,
) -> Result<Vec<LoaderVersionInfo>, String> {
    let kind = match LoaderKind::from_str_loose(&loader) {
        Some(k) => k,
        None => return Ok(vec![]),
    };

    // The setting decides; the argument stays for callers that still pass it.
    let _ = mirror;
    LoaderVersionInfo::fetch_remote_loaders(kind, &mc_version, super::settings::is_bmclapi_mirror_enabled())
        .await
        .map_err(|e| format!("E_LOADER_VERSIONS_FAILED: {1}: {0}: {2}", loader, mc_version, e))
}
