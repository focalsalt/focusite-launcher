//! Workshop commands for Modrinth browsing, dependency resolution, and stack migration.

use super::ui_language::tr;
use std::path::{Path, PathBuf};
use std::time::Duration;
use focusite_download::chunked::DownloadTask;
use focusite_download::mirror::{MirrorManager, MirrorProvider};
use focusite_download::Downloader;
use focusite_modpacks::stack_migration::{
    fetch_version, lookup_installed, plan_stack_migration, sha1_of_file, FetchedVersion, InstalledVersion,
    MigrationPlan, MigrationUpdateItem,
};
use focusite_modpacks::workshop::{
    get_project_detail, list_categories, list_project_versions, resolve_install_plan,
    search_projects, InstallPlan, SearchFilters, WorkshopCategory, WorkshopProjectDetail,
    WorkshopProjectSummary, WorkshopVersionItem,
};
use sha1::{Digest, Sha1};
use tauri::{AppHandle, Manager};
use tracing::{info, warn};

use super::import_support::{JobSession, WORKSHOP_PROGRESS_EVENT};
use super::instance::{
    instance_root, is_instance_busy, read_instance_config, validate_safe_id,
};

/// Validates that a file name has no path traversal and uses safe mod/pack extensions.
pub fn sanitize_safe_package_filename(filename: &str) -> Result<String, String> {
    let trimmed = filename.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.contains(':')
        || trimmed.starts_with('.')
    {
        return Err(format!("E_FILE_NAME_ILLEGAL: {}", filename));
    }

    if !(trimmed.ends_with(".jar") || trimmed.ends_with(".zip") || trimmed.ends_with(".mrpack")) {
        return Err(format!("E_FILE_TYPE_BLOCKED: {}", trimmed));
    }

    Ok(trimmed.to_string())
}

/// Validates that a download URL uses HTTPS from approved reputable CDN domains. Plain HTTP is refused:
/// a file without a published hash could otherwise be swapped in transit.
pub fn validate_download_url(url_str: &str) -> Result<(), String> {
    let parsed = url::Url::parse(url_str).map_err(super::ctx("E_DOWNLOAD_URL_INVALID"))?;
    if parsed.scheme() != "https" {
        return Err("E_DOWNLOAD_NOT_HTTPS".into());
    }
    let host = parsed.host_str().unwrap_or("");
    let allowed_exact = [
        "cdn.modrinth.com",
        "edge.forgecdn.net",
        "mediafilez.forgecdn.net",
        "bmclapi2.bangbang93.com",
        "piston-data.mojang.com",
        "launcher.mojang.com",
    ];
    let is_allowed = allowed_exact.contains(&host)
        || host.ends_with(".modrinth.com")
        || host.ends_with(".curseforge.com")
        || host.ends_with(".forgecdn.net");

    if !is_allowed {
        return Err(format!("E_DOWNLOAD_UNTRUSTED: {}", host));
    }
    Ok(())
}

/// Computes a safe window label for a specific instance and project type workshop:
/// `workshop-{hash12}-{project_type}`
pub fn get_instance_workshop_window_label(instance_id: &str, project_type: &str) -> String {
    let mut hasher = Sha1::new();
    hasher.update(instance_id.as_bytes());
    let hash_str = format!("{:x}", hasher.finalize());
    let short_hash = &hash_str[..12];
    let safe_type = project_type
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect::<String>();
    format!("workshop-{}-{}", short_hash, safe_type)
}

#[tauri::command]
pub async fn open_instance_workshop_window(
    app: AppHandle,
    instance_id: String,
    project_type: String, // "mod" | "resourcepack" | "shader" | "datapack"
    world: Option<String>, // the world a data pack is installed into
) -> Result<(), String> {
    validate_safe_id(&instance_id)?;
    let mut win_label = get_instance_workshop_window_label(&instance_id, &project_type);
    if let Some(w) = world.as_deref() {
        // Each world gets its own window; the name also has to be a valid world folder.
        focusite_core::world::world_datapacks_dir(&instance_root(&instance_id)?, w)
            .map_err(super::ctx("E_DATAPACKS_FOLDER_MISSING"))?;
        let hash = format!("{:x}", Sha1::digest(w.as_bytes()));
        win_label = format!("{}-{}", win_label, &hash[..8]);
    }

    if let Some(existing) = app.get_webview_window(&win_label) {
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }

    let inst_dir = instance_root(&instance_id)?;
    let inst_name = if let Ok(cfg) = read_instance_config(&inst_dir) {
        cfg.name
    } else {
        instance_id.clone()
    };

    let encoded_id =
        url::form_urlencoded::byte_serialize(instance_id.as_bytes()).collect::<String>();
    let encoded_type =
        url::form_urlencoded::byte_serialize(project_type.as_bytes()).collect::<String>();

    let type_label = match project_type.as_str() {
        "resourcepack" => tr!("材質包工作坊", "Resource Pack Workshop"),
        "shader" => tr!("光影包工作坊", "Shader Workshop"),
        "datapack" => tr!("資料包工作坊", "Datapack Workshop"),
        _ => tr!("模組工作坊", "Mod Workshop"),
    };

    let encoded_world = url::form_urlencoded::byte_serialize(world.as_deref().unwrap_or("").as_bytes()).collect::<String>();
    let url_str = format!(
        "index.html#/workshop?instanceId={}&type={}&world={}",
        encoded_id, encoded_type, encoded_world
    );

    // Open at the main window's current size.
    let (width, height) = app
        .get_webview_window("main")
        .and_then(|m| {
            let sf = m.scale_factor().ok()?;
            let size = m.inner_size().ok()?;
            let (w, h) = (size.width as f64 / sf, size.height as f64 / sf);
            (w >= 760.0 && h >= 500.0).then_some((w, h))
        })
        .unwrap_or((1280.0, 720.0));

    let builder = tauri::WebviewWindowBuilder::new(
        &app,
        &win_label,
        tauri::WebviewUrl::App(url_str.into()),
    )
    .title(format!("Focusite {} — {}", type_label, inst_name))
    .inner_size(width, height)
    .min_inner_size(760.0, 500.0)
    .decorations(false)
    .resizable(true)
    // Stay hidden until the page has painted (the frontend calls show), so there is no white flash.
    .visible(false)
    .background_color(tauri::window::Color(10, 15, 29, 255));

    // Must match the main window exactly, otherwise WebView2 fails with HRESULT 0x8007139F.
    #[cfg(windows)]
    let builder = builder.additional_browser_args(crate::get_webview2_browser_arguments());

    builder.build().map_err(super::ctx("E_WORKSHOP_WINDOW_FAILED"))?;
    Ok(())
}

#[tauri::command]
pub async fn workshop_search_projects(
    query: String,
    project_type: String,
    game_version: Option<String>,
    loader: Option<String>,
    filters: Option<SearchFilters>,
    offset: Option<usize>,
    limit: Option<usize>,
) -> Result<Vec<WorkshopProjectSummary>, String> {
    let client = super::http().clone();
    search_projects(
        &client,
        &query,
        &project_type,
        game_version.as_deref(),
        loader.as_deref(),
        &filters.unwrap_or_default(),
        offset.unwrap_or(0),
        limit.unwrap_or(20),
    )
    .await
    .map_err(super::ctx("E_WORKSHOP_SEARCH_FAILED"))
}

#[tauri::command]
pub async fn workshop_list_categories(project_type: String) -> Result<Vec<WorkshopCategory>, String> {
    list_categories(super::http(), &project_type)
        .await
        .map_err(super::ctx("E_WORKSHOP_CATEGORIES_FAILED"))
}

#[tauri::command]
pub async fn workshop_get_project(project_id: String) -> Result<WorkshopProjectDetail, String> {
    get_project_detail(super::http(), &project_id)
        .await
        .map_err(super::ctx("E_WORKSHOP_PROJECT_FAILED"))
}

#[tauri::command]
pub async fn workshop_list_versions(
    project_id: String,
    game_version: Option<String>,
    loader: Option<String>,
) -> Result<Vec<WorkshopVersionItem>, String> {
    list_project_versions(
        super::http(),
        &project_id,
        game_version.as_deref(),
        loader.as_deref(),
    )
    .await
    .map_err(super::ctx("E_WORKSHOP_VERSIONS_FAILED"))
}

#[tauri::command]
pub async fn workshop_resolve_install_plan(
    instance_id: String,
    selected_items: Vec<(String, String)>, // Vec<(project_id, version_id)>
) -> Result<InstallPlan, String> {
    let inst_dir = instance_root(&instance_id)?;
    let cfg = read_instance_config(&inst_dir).map_err(super::ctx("E_INSTANCE_CONFIG_UNREADABLE"))?;
    let mods_dir = inst_dir.join("minecraft").join("mods");

    let client = super::http().clone();
    resolve_install_plan(
        &client,
        &selected_items,
        &mods_dir,
        &cfg.version,
        &cfg.loader,
    )
    .await
    .map_err(super::ctx("E_DEPENDENCIES_FAILED"))
}

#[tauri::command]
pub async fn workshop_execute_install_plan(
    instance_id: String,
    project_type: String,
    items_to_download: Vec<focusite_modpacks::workshop::InstallPlanItem>,
    world: Option<String>,
    job_id: Option<String>,
    app: AppHandle,
) -> Result<usize, String> {
    validate_safe_id(&instance_id)?;
    // Adding files is allowed while the game runs; the game only reads them at startup.
    let inst_dir = instance_root(&instance_id)?;
    let mc_dir = inst_dir.join("minecraft");

    let target_dir = match project_type.as_str() {
        "resourcepack" => mc_dir.join("resourcepacks"),
        "shader" => mc_dir.join("shaderpacks"),
        "datapack" => {
            let w = world.as_deref().ok_or("E_DATAPACKS_FOLDER_MISSING")?;
            focusite_core::world::world_datapacks_dir(&inst_dir, w).map_err(super::ctx("E_DATAPACKS_FOLDER_MISSING"))?
        }
        _ => mc_dir.join("mods"),
    };
    std::fs::create_dir_all(&target_dir).map_err(super::ctx("E_TARGET_FOLDER_CREATE_FAILED"))?;

    // The folder may be a link (junction) to elsewhere; file names are validated per file below.
    if !target_dir.is_dir() {
        return Err("E_TARGET_FOLDER_INVALID".into());
    }

    let mirror_enabled = super::settings::is_bmclapi_mirror_enabled();
    let provider = if mirror_enabled {
        MirrorProvider::Bmclapi
    } else {
        MirrorProvider::Official
    };

    let downloader = Downloader::new_with_provider(
        provider,
        true,
        Duration::from_secs(10),
        Duration::from_secs(15),
        8,
    );

    let mut download_tasks = Vec::new();
    let temp_cache_dir = std::env::temp_dir().join(format!("fc_ws_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&temp_cache_dir).map_err(super::ctx("E_TEMP_FOLDER_CREATE_FAILED"))?;

    // Sanitize all items before taking action
    for item in &items_to_download {
        let safe_filename = sanitize_safe_package_filename(&item.filename)?;
        validate_download_url(&item.download_url)?;

        let temp_download = temp_cache_dir.join(&safe_filename);
        let rewritten_url = MirrorManager::rewrite_url(&item.download_url, provider);

        download_tasks.push(DownloadTask {
            url: rewritten_url,
            destination: temp_download.to_string_lossy().to_string(),
            expected_sha1: if item.sha1.is_empty() {
                None
            } else {
                Some(item.sha1.clone())
            },
            expected_size: Some(item.size),
        });
    }

    if !download_tasks.is_empty() {
        let job = JobSession::for_app(app, WORKSHOP_PROGRESS_EVENT, job_id);
        let total = download_tasks.len() as u64;
        job.emit("download", "", 0, total);
        if let Err(e) = downloader.download_batch_each(download_tasks, None, |done| job.emit("download", "", done, total)).await {
            let _ = std::fs::remove_dir_all(&temp_cache_dir);
            return Err(format!("E_MOD_DOWNLOAD_FAILED: {}", e));
        }
    }

    // Move the downloaded (and already SHA-1 checked) files into the target folder.
    let mut installed_count = 0;
    for item in items_to_download {
        let safe_filename = match sanitize_safe_package_filename(&item.filename) {
            Ok(n) => n,
            Err(_) => continue,
        };
        let temp_download = temp_cache_dir.join(&safe_filename);
        let dest_file = target_dir.join(&safe_filename);

        if temp_download.is_file() {
            // The temp folder may be on another drive, where `rename` fails; then copy and delete.
            // An old file there may be hard-linked into a copied instance, so it is replaced, never written in place.
            let placed = std::fs::rename(&temp_download, &dest_file).is_ok() || {
                let _ = std::fs::remove_file(&dest_file);
                std::fs::copy(&temp_download, &dest_file).is_ok()
            };
            if placed {
                installed_count += 1;
            } else {
                let _ = std::fs::remove_dir_all(&temp_cache_dir);
                return Err(format!("E_MOD_PLACE_FAILED: {}", safe_filename));
            }
        } else if dest_file.is_file() {
            // Already in place.
            installed_count += 1;
        }
    }

    let _ = std::fs::remove_dir_all(&temp_cache_dir);
    info!("Workshop install completed for instance {}, count: {}", instance_id, installed_count);
    Ok(installed_count)
}

/// Validates migration targets that later become path components and URL segments.
fn validate_migration_target(
    target_version: &str,
    target_loader: &str,
    target_loader_version: Option<&str>,
) -> Result<(), String> {
    super::download::validate_version_id(target_version)?;
    match target_loader.to_ascii_lowercase().as_str() {
        "vanilla" => {}
        "custom" => {
            // The "loader version" of a custom loader is the jar file name in `custom_jar/`.
            super::instance::validate_custom_jar_name(target_loader_version.map(str::trim).unwrap_or(""))?;
        }
        "fabric" | "quilt" => {
            let v = target_loader_version.map(str::trim).unwrap_or("");
            if v.is_empty() {
                return Err("E_LOADER_VERSION_REQUIRED".into());
            }
            super::download::validate_version_id(v)?;
        }
        other => {
            return Err(format!("E_MIGRATE_LOADER_UNSUPPORTED: {}", other));
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn instance_plan_stack_migration(
    instance_id: String,
    target_version: String,
    target_loader: String,
) -> Result<MigrationPlan, String> {
    validate_safe_id(&instance_id)?;
    if is_instance_busy(&instance_id) {
        return Err("E_INSTANCE_BUSY".into());
    }
    super::download::validate_version_id(&target_version)?;
    let inst_dir = instance_root(&instance_id)?;
    let cfg = read_instance_config(&inst_dir).map_err(super::ctx("E_INSTANCE_CONFIG_UNREADABLE"))?;
    let mods_dir = inst_dir.join("minecraft").join("mods");

    if target_loader.eq_ignore_ascii_case("custom") {
        return Ok(no_mod_changes(&cfg.version, &cfg.loader, &target_version, &target_loader));
    }

    let client = super::http().clone();
    plan_stack_migration(
        &client,
        &mods_dir,
        &cfg.version,
        &cfg.loader,
        &target_version,
        &target_loader,
    )
    .await
    .map_err(super::ctx("E_COMPATIBILITY_FAILED"))
}

/// Mod updates for the named files, for the instance's own Minecraft version and loader.
async fn find_mod_updates(
    instance_id: &str,
    filenames: &[String],
) -> Result<focusite_modpacks::stack_migration::ModUpdateCheck, String> {
    let inst_dir = instance_root(instance_id)?;
    let cfg = read_instance_config(&inst_dir).map_err(super::ctx("E_INSTANCE_CONFIG_UNREADABLE"))?;
    let mods_dir = inst_dir.join("minecraft").join("mods");
    for name in filenames {
        sanitize_safe_package_filename(name.strip_suffix(".disabled").unwrap_or(name))?;
    }
    if let Some(unchecked) = unchecked_loader(&cfg.loader, filenames) {
        return Ok(unchecked);
    }
    let client = super::http().clone();
    let mut check =
        focusite_modpacks::stack_migration::check_mod_updates(&client, &mods_dir, filenames, &cfg.version, &cfg.loader)
            .await
            .map_err(super::ctx("E_UPDATE_CHECK_FAILED"))?;
    // A new name another file already has cannot be applied; leave that file out so the others still update.
    let swaps: Vec<(String, String)> = check
        .updates
        .iter()
        .map(|item| (item.original_filename.clone(), target_name(&item.original_filename, &item.new_filename)))
        .collect();
    let blocked = name_conflicts(&mods_dir, &swaps)?;
    let mut at = 0;
    check.updates.retain(|_| {
        at += 1;
        !blocked.contains(&(at - 1))
    });
    Ok(check)
}

/// Vanilla and custom instances have no Modrinth loader to check against: every file is reported unchecked.
fn unchecked_loader(loader: &str, filenames: &[String]) -> Option<focusite_modpacks::stack_migration::ModUpdateCheck> {
    (loader.eq_ignore_ascii_case("custom") || loader.eq_ignore_ascii_case("vanilla")).then(|| {
        focusite_modpacks::stack_migration::ModUpdateCheck { updates: Vec::new(), unchecked: filenames.to_vec() }
    })
}

#[tauri::command]
pub async fn instance_check_mod_updates(
    instance_id: String,
    filenames: Vec<String>,
) -> Result<focusite_modpacks::stack_migration::ModUpdateCheck, String> {
    validate_safe_id(&instance_id)?;
    find_mod_updates(&instance_id, &filenames).await
}

/// A version the user confirmed for one installed file. `sha1` is the file's hash at that time.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModVersionChoice {
    pub filename: String,
    pub version_id: String,
    pub sha1: String,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct ModUpdateResult {
    pub replaced: usize,
    /// Installed files that could not be swapped; they are unchanged unless both copies could not be removed.
    pub failed: Vec<String>,
}

/// The only two folders of an instance in which a mod's version can be changed.
fn mod_folder(inst_dir: &Path, folder: &str) -> Result<PathBuf, String> {
    if folder != "mods" && folder != "coremods" {
        return Err("E_FILE_KIND_INVALID".into());
    }
    let dir = inst_dir.join("minecraft").join(folder);
    // The folder may be a link (junction) to elsewhere; only file names are checked, so nothing leaves it.
    if !dir.is_dir() {
        return Err("E_MOD_NOT_FOUND".into());
    }
    Ok(dir)
}

fn validate_mod_filename(name: &str) -> Result<(), String> {
    let base = name.strip_suffix(".disabled").unwrap_or(name);
    if sanitize_safe_package_filename(base)? != base {
        return Err(format!("E_FILE_NAME_ILLEGAL: {}", name));
    }
    if !base.ends_with(".jar") {
        return Err(format!("E_FILE_TYPE_BLOCKED: {}", name));
    }
    Ok(())
}

/// SHA-1 of each named file, off the async threads because mods can be large.
async fn hash_mods(dir: &Path, names: Vec<String>) -> Result<Vec<String>, String> {
    let dir = dir.to_path_buf();
    tokio::task::spawn_blocking(move || {
        names
            .iter()
            .map(|name| {
                let path = dir.join(name);
                if !path.is_file() {
                    return Err(format!("E_MOD_NOT_FOUND: {}", name));
                }
                sha1_of_file(&path).ok_or_else(|| format!("E_MODS_READ_FAILED: {}", name))
            })
            .collect()
    })
    .await
    .map_err(super::ctx("E_BACKGROUND_TASK_FAILED"))?
}

/// Errors when a confirmed file is gone, renamed, switched on or off, or no longer has the confirmed content.
async fn ensure_unchanged(dir: &Path, choices: &[ModVersionChoice]) -> Result<(), String> {
    let hashes = hash_mods(dir, choices.iter().map(|c| c.filename.clone()).collect()).await?;
    match choices.iter().zip(hashes).find(|(c, h)| !c.sha1.eq_ignore_ascii_case(h)) {
        Some((c, _)) => Err(format!("E_MOD_CHANGED: {}", c.filename)),
        None => Ok(()),
    }
}

/// Decides whether a fetched version may replace a file of project `project_id`.
fn check_target(
    fetched: FetchedVersion,
    project_id: &str,
    mc_version: &str,
    loader: &str,
) -> Result<MigrationUpdateItem, String> {
    if fetched.project_id != project_id
        || !fetched.game_versions.iter().any(|v| v == mc_version)
        || !fetched.loaders.iter().any(|l| focusite_modpacks::stack_migration::compatible_loaders(loader).contains(&l.to_lowercase()))
    {
        return Err("E_MOD_VERSION_INCOMPATIBLE".into());
    }
    let item = fetched.item.ok_or("E_MOD_VERSION_UNUSABLE")?;
    // The name is written as given, so it must equal what sanitize accepted (sanitize trims; a "replace" variant would differ).
    if sanitize_safe_package_filename(&item.new_filename)? != item.new_filename {
        return Err(format!("E_FILE_NAME_ILLEGAL: {}", item.new_filename));
    }
    if !item.new_filename.ends_with(".jar") {
        return Err(format!("E_FILE_TYPE_BLOCKED: {}", item.new_filename));
    }
    validate_download_url(&item.download_url)?;
    Ok(item)
}

/// Downloads every item into `stage` and checks its SHA-1; any failure is an error.
async fn stage_files(items: &[MigrationUpdateItem], stage: &Path, job: &JobSession) -> Result<Vec<PathBuf>, String> {
    std::fs::create_dir_all(stage).map_err(super::ctx("E_TEMP_FOLDER_CREATE_FAILED"))?;
    let downloader = Downloader::default();
    let mut staged = Vec::new();
    let total = items.len() as u64;
    job.emit("download", "", 0, total);
    for (i, item) in items.iter().enumerate() {
        // Numbered, so two items with one file name cannot overwrite each other here.
        let dest = stage.join(format!("{i}.jar"));
        downloader
            .download_file_with_size(&item.download_url, &dest, Some(&item.sha1), Some(item.size), None, &item.mod_name)
            .await
            .map_err(|e| format!("E_MIGRATION_DOWNLOAD_FAILED: {}: {}", item.mod_name, e))?;
        staged.push(dest);
        job.emit("download", "", staged.len() as u64, total);
    }
    Ok(staged)
}

/// The name the new file gets: a switched-off mod stays switched off.
fn target_name(old: &str, new_filename: &str) -> String {
    let off = if old.ends_with(".disabled") { ".disabled" } else { "" };
    format!("{}{off}", new_filename.trim())
}

/// Whether `new` opens an existing file under a name that is not `old`'s. A Windows 8.3 short name (`AVERYL~1.jar`)
/// does that without appearing in the directory listing.
fn taken(dir: &Path, old: &str, new: &str) -> bool {
    old.to_lowercase() != new.to_lowercase() && dir.join(new).exists()
}

/// Refuses a new name that another file already has, ignoring case and `.disabled`, or that two swaps share.
fn check_name_conflicts(dir: &Path, swaps: &[(String, String)]) -> Result<(), String> {
    match name_conflicts(dir, swaps)?.first() {
        Some(&i) => Err(format!("E_MOD_NAME_CONFLICT: {}", swaps[i].1)),
        None => Ok(()),
    }
}

/// The positions of the swaps whose new name collides with another file or an earlier swap.
fn name_conflicts(dir: &Path, swaps: &[(String, String)]) -> Result<Vec<usize>, String> {
    let key = |name: &str| {
        let lower = name.to_lowercase();
        lower.strip_suffix(".disabled").map(str::to_string).unwrap_or(lower)
    };
    let mut existing = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(super::ctx("E_MODS_READ_FAILED"))? {
        existing.push(entry.map_err(super::ctx("E_MODS_READ_FAILED"))?.file_name().to_string_lossy().to_string());
    }
    Ok(swaps
        .iter()
        .enumerate()
        .filter(|(i, (old, new))| {
            let wanted = key(new);
            existing.iter().any(|e| e != old && key(e) == wanted)
                || swaps[..*i].iter().any(|(_, n)| key(n) == wanted)
                || taken(dir, old, new)
        })
        .map(|(i, _)| i)
        .collect())
}

/// Every file must be named exactly as the folder lists it: a case change or a Windows 8.3 short name would open the
/// same file under a name the duplicate check does not see.
fn ensure_listed(dir: &Path, choices: &[ModVersionChoice]) -> Result<(), String> {
    let mut listed = std::collections::HashSet::new();
    for entry in std::fs::read_dir(dir).map_err(super::ctx("E_MODS_READ_FAILED"))? {
        listed.insert(entry.map_err(super::ctx("E_MODS_READ_FAILED"))?.file_name().to_string_lossy().to_string());
    }
    match choices.iter().find(|c| !listed.contains(&c.filename)) {
        Some(c) => Err(format!("E_MOD_NOT_FOUND: {}", c.filename)),
        None => Ok(()),
    }
}

/// Puts `staged` in `dir` as `new` in place of `old`. The old file is replaced, never written into, because it may
/// be hard-linked into a copied instance. On error the old file is intact and the new one is removed.
fn swap_mod_file(
    dir: &Path,
    old: &str,
    new: &str,
    staged: &Path,
    remove: &dyn Fn(&Path) -> std::io::Result<()>,
) -> std::io::Result<()> {
    // Windows treats names differing only in case as one file: replace it, and never "delete the old one" after.
    let same = old.to_lowercase() == new.to_lowercase();
    if taken(dir, old, new) {
        return Err(std::io::ErrorKind::AlreadyExists.into());
    }
    let temp = dir.join(format!(".{}.fc_tmp", uuid::Uuid::new_v4()));
    let placed = std::fs::copy(staged, &temp).and_then(|_| std::fs::rename(&temp, dir.join(if same { old } else { new })));
    if let Err(e) = placed {
        let _ = std::fs::remove_file(&temp);
        return Err(e);
    }
    if same {
        if old != new {
            // Only the spelling; the new content is already in place if this fails.
            let _ = std::fs::rename(dir.join(old), dir.join(new));
        }
        return Ok(());
    }
    match remove(&dir.join(old)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            // Two copies of one mod stop the game from starting.
            let _ = std::fs::remove_file(dir.join(new));
            Err(e)
        }
        _ => Ok(()),
    }
}

/// Swaps every file; one failure does not stop the others.
fn swap_all(
    dir: &Path,
    swaps: &[(String, String)],
    staged: &[PathBuf],
    remove: &dyn Fn(&Path) -> std::io::Result<()>,
) -> ModUpdateResult {
    let mut result = ModUpdateResult { replaced: 0, failed: Vec::new() };
    for ((old, new), from) in swaps.iter().zip(staged) {
        match swap_mod_file(dir, old, new, from, remove) {
            Ok(()) => result.replaced += 1,
            Err(e) => {
                warn!("Could not replace mod {} with {}: {}", old, new, e);
                result.failed.push(old.clone());
            }
        }
    }
    result
}

/// The shared single-file and batch path: everything is checked and downloaded before any file in the folder changes.
/// The caller holds the instance lease.
async fn change_mod_versions(
    instance_id: &str,
    folder: &str,
    choices: &[ModVersionChoice],
    job: &JobSession,
) -> Result<ModUpdateResult, String> {
    let mut named = std::collections::HashSet::new();
    for choice in choices {
        validate_mod_filename(&choice.filename)?;
        // Two versions for one file would install both.
        if !named.insert(choice.filename.to_lowercase()) {
            return Err(format!("E_MOD_NAME_CONFLICT: {}", choice.filename));
        }
    }
    if choices.is_empty() {
        return Ok(ModUpdateResult { replaced: 0, failed: Vec::new() });
    }
    let inst_dir = instance_root(instance_id)?;
    let cfg = read_instance_config(&inst_dir).map_err(super::ctx("E_INSTANCE_CONFIG_UNREADABLE"))?;
    let dir = mod_folder(&inst_dir, folder)?;
    ensure_listed(&dir, choices)?;
    ensure_unchanged(&dir, choices).await?;

    let client = super::http().clone();
    let hashes: Vec<String> = choices.iter().map(|c| c.sha1.to_ascii_lowercase()).collect();
    let installed = lookup_installed(&client, &hashes).await.map_err(super::ctx("E_MOD_LOOKUP_FAILED"))?;
    let mut items = Vec::new();
    for (choice, sha1) in choices.iter().zip(&hashes) {
        let current = installed
            .get(sha1)
            .ok_or_else(|| format!("E_MOD_SOURCE_UNKNOWN: {}", choice.filename))?;
        let fetched = fetch_version(&client, &choice.version_id, &choice.filename, sha1)
            .await
            .map_err(super::ctx("E_MOD_LOOKUP_FAILED"))?;
        items.push(check_target(fetched, &current.project_id, &cfg.version, &cfg.loader)?);
    }
    let swaps: Vec<(String, String)> = items
        .iter()
        .map(|item| (item.original_filename.clone(), target_name(&item.original_filename, &item.new_filename)))
        .collect();
    check_name_conflicts(&dir, &swaps)?;

    let stage = std::env::temp_dir().join(format!("fc_modupd_{}", uuid::Uuid::new_v4()));
    let result = async {
        let staged = stage_files(&items, &stage, job).await?;
        // The folder may have changed while downloading.
        ensure_unchanged(&dir, choices).await?;
        check_name_conflicts(&dir, &swaps)?;
        mod_folder(&inst_dir, folder)?;
        Ok(swap_all(&dir, &swaps, &staged, &|p| std::fs::remove_file(p)))
    }
    .await;
    let _ = std::fs::remove_dir_all(&stage);
    result
}

/// Which Modrinth project and version an installed mod file is.
#[tauri::command]
pub async fn mod_lookup_by_file(instance_id: String, folder: String, filename: String) -> Result<InstalledVersion, String> {
    validate_safe_id(&instance_id)?;
    validate_mod_filename(&filename)?;
    let dir = mod_folder(&instance_root(&instance_id)?, &folder)?;
    let sha1 = hash_mods(&dir, vec![filename.clone()]).await?.remove(0);
    lookup_installed(super::http(), std::slice::from_ref(&sha1))
        .await
        .map_err(super::ctx("E_MOD_LOOKUP_FAILED"))?
        .remove(&sha1)
        .ok_or_else(|| format!("E_MOD_SOURCE_UNKNOWN: {}", filename))
}

/// Replaces one installed mod with the chosen version of the same project. `sha1` is the one the lookup returned.
#[tauri::command]
pub async fn mod_replace_version(
    instance_id: String,
    folder: String,
    filename: String,
    version_id: String,
    sha1: String,
    job_id: Option<String>,
    app: AppHandle,
) -> Result<(), String> {
    let job = JobSession::for_app(app, WORKSHOP_PROGRESS_EVENT, job_id);
    replace_version(instance_id, folder, ModVersionChoice { filename, version_id, sha1 }, &job).await
}

async fn replace_version(instance_id: String, folder: String, choice: ModVersionChoice, job: &JobSession) -> Result<(), String> {
    validate_safe_id(&instance_id)?;
    let _lease = super::instance::acquire_lease(&instance_id, focusite_core::lease::Purpose::Other("mod-update"))?;
    let result = change_mod_versions(&instance_id, &folder, std::slice::from_ref(&choice), job).await?;
    match result.failed.first() {
        Some(name) => Err(format!("E_MOD_UPDATE_FAILED: {}", name)),
        None => Ok(()),
    }
}

/// Replaces mods with the versions the user confirmed. The backend fetches each version again and checks it belongs
/// to the installed project, so the caller cannot choose what gets downloaded.
#[tauri::command]
pub async fn instance_apply_mod_updates(
    instance_id: String,
    items: Vec<ModVersionChoice>,
    job_id: Option<String>,
    app: AppHandle,
) -> Result<ModUpdateResult, String> {
    apply_mod_updates(instance_id, items, &JobSession::for_app(app, WORKSHOP_PROGRESS_EVENT, job_id)).await
}

async fn apply_mod_updates(instance_id: String, items: Vec<ModVersionChoice>, job: &JobSession) -> Result<ModUpdateResult, String> {
    validate_safe_id(&instance_id)?;
    let _lease = super::instance::acquire_lease(&instance_id, focusite_core::lease::Purpose::Other("mod-update"))?;
    change_mod_versions(&instance_id, "mods", &items, job).await
}

/// A custom loader has no Modrinth metadata, so mods are left exactly as they are.
fn no_mod_changes(cur_ver: &str, cur_loader: &str, target_ver: &str, target_loader: &str) -> MigrationPlan {
    MigrationPlan {
        current_version: cur_ver.to_string(),
        current_loader: cur_loader.to_string(),
        target_version: target_ver.to_string(),
        target_loader: target_loader.to_string(),
        upgradable: Vec::new(),
        incompatible: Vec::new(),
        compatible_unchanged: Vec::new(),
    }
}

#[tauri::command]
pub async fn instance_execute_stack_migration(
    instance_id: String,
    target_version: String,
    target_loader: String,
    target_loader_version: Option<String>,
    _untrusted_plan: MigrationPlan,
    job_id: Option<String>,
    app: AppHandle,
) -> Result<super::instance::InstanceSummaryDto, String> {
    validate_safe_id(&instance_id)?;
    let _lease = super::instance::acquire_lease(&instance_id, focusite_core::lease::Purpose::Other("migration"))?;
    validate_migration_target(&target_version, &target_loader, target_loader_version.as_deref())?;
    let inst_dir = instance_root(&instance_id)?;
    let cfg = read_instance_config(&inst_dir).map_err(super::ctx("E_INSTANCE_CONFIG_UNREADABLE"))?;
    let mods_dir = inst_dir.join("minecraft").join("mods");
    std::fs::create_dir_all(&mods_dir).map_err(super::ctx("E_MODS_FOLDER_CREATE_FAILED"))?;

    // Authoritatively re-generate migration plan on backend to prevent client-side tampering
    let client = super::http().clone();
    let is_custom = target_loader.eq_ignore_ascii_case("custom");
    if is_custom {
        let jar = target_loader_version.as_deref().map(str::trim).unwrap_or("");
        if !inst_dir.join(super::instance::CUSTOM_JAR_DIR).join(jar).is_file() {
            return Err(format!("E_JAR_NOT_FOUND: {}: {}", super::instance::CUSTOM_JAR_DIR, jar));
        }
    }
    let verified_plan = if is_custom {
        no_mod_changes(&cfg.version, &cfg.loader, &target_version, &target_loader)
    } else {
        plan_stack_migration(
            &client,
            &mods_dir,
            &cfg.version,
            &cfg.loader,
            &target_version,
            &target_loader,
        )
        .await
        .map_err(super::ctx("E_MIGRATION_PLAN_FAILED"))?
    };

    // Atomic preparation: pre-download all upgradable files into temp directory first
    let temp_stage_dir = std::env::temp_dir().join(format!("fc_migr_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&temp_stage_dir).map_err(super::ctx("E_TEMP_FOLDER_CREATE_FAILED"))?;

    let downloader = Downloader::default();
    let mut staged_downloads = Vec::new();

    let job = JobSession::for_app(app, WORKSHOP_PROGRESS_EVENT, job_id);
    let total = verified_plan.upgradable.len() as u64;
    job.emit("download", "", 0, total);
    for up in &verified_plan.upgradable {
        let safe_new_name = sanitize_safe_package_filename(&up.new_filename)?;
        let safe_orig_name = sanitize_safe_package_filename(&up.original_filename)?;
        validate_download_url(&up.download_url)?;

        let stage_dest = temp_stage_dir.join(&safe_new_name);
        if let Err(e) = downloader
            .download_file(
                &up.download_url,
                &stage_dest,
                Some(&up.sha1),
                None,
                &up.mod_name,
            )
            .await
        {
            let _ = std::fs::remove_dir_all(&temp_stage_dir);
            return Err(format!("E_MIGRATION_DOWNLOAD_FAILED: {}: {}", up.mod_name, e));
        }

        staged_downloads.push((safe_orig_name, safe_new_name, stage_dest));
        job.emit("download", "", staged_downloads.len() as u64, total);
    }

    // Now commit file changes atomically using a rollback journal
    enum JournalEntry {
        Renamed { from: PathBuf, to: PathBuf },
        Copied { dest: PathBuf },
    }
    let mut journal: Vec<JournalEntry> = Vec::new();

    let mut commit_ops = || -> Result<(), std::io::Error> {
        // 1. Rename incompatible mods to .incompatible.backup
        for incomp in &verified_plan.incompatible {
            if let Ok(safe_incomp) = sanitize_safe_package_filename(incomp) {
                let orig = mods_dir.join(&safe_incomp);
                if orig.is_file() {
                    let backup = mods_dir.join(format!("{}.incompatible.backup", safe_incomp));
                    std::fs::rename(&orig, &backup)?;
                    journal.push(JournalEntry::Renamed { from: orig, to: backup });
                }
            }
        }

        // 2. Backup old upgradable and copy staged files
        for (safe_orig, safe_new, stage_file) in &staged_downloads {
            let orig = mods_dir.join(safe_orig);
            if orig.is_file() {
                let backup = mods_dir.join(format!("{}.old.backup", safe_orig));
                std::fs::rename(&orig, &backup)?;
                journal.push(JournalEntry::Renamed { from: orig, to: backup });
            }
            let dest = mods_dir.join(safe_new);
            std::fs::copy(stage_file, &dest)?;
            journal.push(JournalEntry::Copied { dest });
        }
        Ok(())
    };

    if let Err(e) = commit_ops() {
        // Rollback all file changes in reverse order
        for op in journal.into_iter().rev() {
            match op {
                JournalEntry::Renamed { from, to } => {
                    let _ = std::fs::rename(to, from);
                }
                JournalEntry::Copied { dest } => {
                    let _ = std::fs::remove_file(dest);
                }
            }
        }
        let _ = std::fs::remove_dir_all(&temp_stage_dir);
        return Err(format!("E_MIGRATION_COMMIT_FAILED: {}", e));
    }

    let _ = std::fs::remove_dir_all(&temp_stage_dir);

    // 3. Update instance config: re-read under the lock, so edits made during the long migration are kept.
    let updated = super::instance::update_instance_config(&inst_dir, |c| {
        c.version = target_version;
        c.loader = target_loader;
        c.loader_version = target_loader_version;
        c.clone()
    });
    let cfg = match updated {
        Ok(cfg) => cfg,
        Err(e) => {
            // Rollback on config failure
            for op in journal.into_iter().rev() {
                match op {
                    JournalEntry::Renamed { from, to } => {
                        let _ = std::fs::rename(to, from);
                    }
                    JournalEntry::Copied { dest } => {
                        let _ = std::fs::remove_file(dest);
                    }
                }
            }
            return Err(format!("E_MIGRATION_CONFIG_FAILED: {}", e));
        }
    };

    let summary = super::instance::convert_disk_config_to_summary(&inst_dir, cfg);
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_package_filename_sanitization() {
        assert_eq!(
            sanitize_safe_package_filename("sodium-fabric-0.5.8.jar").unwrap(),
            "sodium-fabric-0.5.8.jar"
        );
        assert_eq!(
            sanitize_safe_package_filename("Faithful32x.zip").unwrap(),
            "Faithful32x.zip"
        );

        // Path traversal attempts
        assert!(sanitize_safe_package_filename("../malicious.jar").is_err());
        assert!(sanitize_safe_package_filename("C:\\Windows\\system32.jar").is_err());
        assert!(sanitize_safe_package_filename("/etc/passwd.jar").is_err());
        assert!(sanitize_safe_package_filename("bad.exe").is_err());
        assert!(sanitize_safe_package_filename(".hidden.jar").is_err());
    }

    #[test]
    fn test_download_url_validation() {
        assert!(validate_download_url("https://cdn.modrinth.com/data/A/versions/B/mod.jar").is_ok());
        assert!(validate_download_url("https://edge.forgecdn.net/files/123/mod.jar").is_ok());

        // Block untrusted domains, typosquatting domains, and unauthorized platforms
        assert!(validate_download_url("https://evilmodrinth.com/x.jar").is_err());
        assert!(validate_download_url("https://modrinth.com.evil.io/x.jar").is_err());
        assert!(validate_download_url("https://raw.githubusercontent.com/evil/repo/x.jar").is_err());
        assert!(validate_download_url("https://github.com/evil/repo/releases/download/v1/x.jar").is_err());
        assert!(validate_download_url("https://evil-attacker.com/mod.jar").is_err());
        assert!(validate_download_url("file:///C:/secret.txt").is_err());
        assert!(validate_download_url("http://cdn.modrinth.com/data/A/versions/B/mod.jar").is_err());
        assert!(validate_download_url("javascript:alert(1)").is_err());
    }

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("fc_modswap_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        names.sort();
        names
    }

    fn pair(old: &str, new: &str) -> (String, String) {
        (old.to_string(), new.to_string())
    }

    fn delete(path: &Path) -> std::io::Result<()> {
        std::fs::remove_file(path)
    }

    /// A folder to swap in and a staged download with the content `new`.
    fn swap_fixture(old_files: &[&str]) -> (PathBuf, PathBuf) {
        let root = temp_dir();
        let mods = root.join("mods");
        std::fs::create_dir_all(&mods).unwrap();
        for name in old_files {
            std::fs::write(mods.join(name), "old").unwrap();
        }
        let staged = root.join("staged.jar");
        std::fs::write(&staged, "new").unwrap();
        (mods, staged)
    }

    fn read(path: PathBuf) -> String {
        std::fs::read_to_string(path).unwrap()
    }

    fn update(new_filename: &str, url: &str) -> MigrationUpdateItem {
        MigrationUpdateItem {
            original_filename: "a.jar".into(),
            mod_name: "A".into(),
            new_filename: new_filename.into(),
            download_url: url.into(),
            sha1: "0000000000000000000000000000000000000000".into(),
            size: 3,
            project_id: "P".into(),
            version_id: "V".into(),
            version_number: "2".into(),
            version_type: "release".into(),
            current_sha1: String::new(),
        }
    }

    #[test]
    fn mod_swap_replaces_the_file_and_keeps_a_hard_linked_copy() {
        assert_eq!(target_name("a-1.jar.disabled", "a-2.jar"), "a-2.jar.disabled");
        assert_eq!(target_name("a-1.jar", "a-2.jar"), "a-2.jar");
        let (mods, staged) = swap_fixture(&["a-1.jar.disabled"]);
        let other_instance = mods.parent().unwrap().join("linked.jar");
        std::fs::hard_link(mods.join("a-1.jar.disabled"), &other_instance).unwrap();

        swap_mod_file(&mods, "a-1.jar.disabled", "a-2.jar.disabled", &staged, &delete).unwrap();

        assert_eq!(names(&mods), ["a-2.jar.disabled"]);
        assert_eq!(read(mods.join("a-2.jar.disabled")), "new");
        assert_eq!(read(other_instance), "old");
    }

    #[test]
    fn mod_swap_with_the_same_or_a_case_only_name_never_loses_the_file() {
        for new in ["a.jar", "A.jar"] {
            let (mods, staged) = swap_fixture(&["a.jar"]);
            let other_instance = mods.parent().unwrap().join("linked.jar");
            std::fs::hard_link(mods.join("a.jar"), &other_instance).unwrap();
            check_name_conflicts(&mods, &[pair("a.jar", new)]).unwrap();

            swap_mod_file(&mods, "a.jar", new, &staged, &delete).unwrap();

            assert_eq!(names(&mods), [new]);
            assert_eq!(read(mods.join(new)), "new");
            assert_eq!(read(other_instance), "old");
        }
    }

    #[test]
    fn mod_swap_failures_leave_the_old_file_alone() {
        // The copy fails.
        let (mods, staged) = swap_fixture(&["a.jar"]);
        std::fs::remove_file(&staged).unwrap();
        for new in ["a.jar", "b.jar"] {
            assert!(swap_mod_file(&mods, "a.jar", new, &staged, &delete).is_err());
            assert_eq!(names(&mods), ["a.jar"]);
            assert_eq!(read(mods.join("a.jar")), "old");
        }
        // The destination cannot be written: the temporary file is cleaned up.
        let (mods, staged) = swap_fixture(&["a.jar"]);
        std::fs::create_dir_all(mods.join("b.jar").join("x")).unwrap();
        assert!(swap_mod_file(&mods, "a.jar", "b.jar", &staged, &delete).is_err());
        assert_eq!(names(&mods), ["a.jar", "b.jar"]);
        assert_eq!(read(mods.join("a.jar")), "old");
    }

    #[test]
    fn mod_swap_removes_the_new_file_when_the_old_one_cannot_be_deleted_and_goes_on() {
        let (mods, staged) = swap_fixture(&["a.jar", "c.jar"]);
        let locked = |path: &Path| {
            if path.ends_with("a.jar") {
                return Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied));
            }
            std::fs::remove_file(path)
        };
        let swaps = [pair("a.jar", "b.jar"), pair("c.jar", "d.jar")];

        let result = swap_all(&mods, &swaps, &[staged.clone(), staged], &locked);

        assert_eq!((result.replaced, result.failed), (1, vec!["a.jar".to_string()]));
        assert_eq!(names(&mods), ["a.jar", "d.jar"]);
        assert_eq!(read(mods.join("a.jar")), "old");
    }

    #[test]
    fn mod_name_conflicts_are_refused_before_anything_changes() {
        let (mods, _) = swap_fixture(&["a.jar", "B.jar.disabled", "c.jar"]);
        for new in ["b.jar", "b.jar.disabled", "C.JAR"] {
            assert!(check_name_conflicts(&mods, &[pair("a.jar", new)]).unwrap_err().starts_with("E_MOD_NAME_CONFLICT"));
        }
        // Two files of one batch resolving to the same name.
        assert!(check_name_conflicts(&mods, &[pair("a.jar", "n.jar"), pair("c.jar", "N.jar.disabled")]).is_err());
        check_name_conflicts(&mods, &[pair("a.jar", "A.jar"), pair("c.jar", "d.jar")]).unwrap();
        assert_eq!(names(&mods), ["B.jar.disabled", "a.jar", "c.jar"]);
    }

    #[test]
    fn mod_folder_and_filename_are_limited() {
        let root = temp_dir();
        for folder in ["mods", "coremods", "resourcepacks"] {
            std::fs::create_dir_all(root.join("minecraft").join(folder)).unwrap();
        }
        assert!(mod_folder(&root, "mods").is_ok() && mod_folder(&root, "coremods").is_ok());
        for folder in ["", "../", "mods/..", "resourcepacks", "Mods"] {
            assert_eq!(mod_folder(&root, folder).unwrap_err(), "E_FILE_KIND_INVALID");
        }
        validate_mod_filename("a.jar").unwrap();
        validate_mod_filename("a.jar.disabled").unwrap();
        for name in ["../a.jar", "x/a.jar", "x\\a.jar", "C:a.jar", ".a.jar", " a.jar", "a.zip", "a.jar.disabled.disabled", ""] {
            assert!(validate_mod_filename(name).is_err(), "{name}");
        }
    }

    #[test]
    fn custom_and_vanilla_instances_report_every_file_unchecked() {
        let names = vec!["a.jar".to_string()];
        for loader in ["custom", "Vanilla"] {
            assert_eq!(unchecked_loader(loader, &names).unwrap().unchecked, names);
        }
        assert!(unchecked_loader("fabric", &names).is_none());
    }

    #[test]
    fn one_name_clash_leaves_the_other_updates_alone() {
        let (mods, _) = swap_fixture(&["x-2.jar", "x-1.jar.disabled", "o.jar"]);
        let swaps = [pair("x-1.jar.disabled", "x-2.jar.disabled"), pair("o.jar", "o-2.jar")];
        assert_eq!(name_conflicts(&mods, &swaps).unwrap(), [0]);
        assert!(check_name_conflicts(&mods, &swaps).unwrap_err().starts_with("E_MOD_NAME_CONFLICT"));
    }

    #[test]
    fn quilt_accepts_a_fabric_version_and_forge_does_not() {
        let fetched = FetchedVersion {
            project_id: "P".into(),
            game_versions: vec!["1.21.1".into()],
            loaders: vec!["fabric".into()],
            item: Some(update("a-2.jar", "https://cdn.modrinth.com/a-2.jar")),
        };
        check_target(fetched.clone(), "P", "1.21.1", "Quilt").unwrap();
        assert_eq!(check_target(fetched, "P", "1.21.1", "forge").unwrap_err(), "E_MOD_VERSION_INCOMPATIBLE");
    }

    #[test]
    fn a_new_file_name_that_is_not_one_plain_jar_name_is_refused() {
        for name in ["..\\evil.jar", "x/a.jar", " a-2.jar", "a-2.jar "] {
            let fetched = FetchedVersion {
                project_id: "P".into(),
                game_versions: vec!["1.21.1".into()],
                loaders: vec!["fabric".into()],
                item: Some(update(name, "https://cdn.modrinth.com/a-2.jar")),
            };
            assert!(check_target(fetched, "P", "1.21.1", "fabric").is_err(), "{name}");
        }
    }

    #[test]
    fn a_file_named_differently_from_the_folder_listing_is_refused() {
        let (mods, _) = swap_fixture(&["a.jar"]);
        let choice = |name: &str| ModVersionChoice { filename: name.into(), version_id: "V".into(), sha1: String::new() };
        ensure_listed(&mods, &[choice("a.jar")]).unwrap();
        // Same file on Windows, but not the name the listing has (an 8.3 short name behaves alike).
        assert_eq!(ensure_listed(&mods, &[choice("A.jar")]).unwrap_err(), "E_MOD_NOT_FOUND: A.jar");
    }

    #[test]
    fn mod_version_change_works_through_a_linked_mods_folder() {
        let root = temp_dir();
        let real = temp_dir().join("elsewhere");
        std::fs::create_dir_all(&real).unwrap();
        std::fs::write(real.join("a.jar"), "old").unwrap();
        std::fs::write(real.join("keep.jar"), "keep").unwrap();
        let mc = root.join("minecraft");
        std::fs::create_dir_all(&mc).unwrap();
        let link = mc.join("mods");
        #[cfg(windows)]
        assert!(std::process::Command::new("cmd").arg("/c").arg("mklink").arg("/J").arg(&link).arg(&real).output().unwrap().status.success());
        #[cfg(unix)]
        std::os::unix::fs::symlink(&real, &link).unwrap();

        let dir = mod_folder(&root, "mods").unwrap();
        let staged = root.join("staged.jar");
        std::fs::write(&staged, "new").unwrap();
        let swaps = [pair("a.jar", "a-2.jar")];
        check_name_conflicts(&dir, &swaps).unwrap();
        let result = swap_all(&dir, &swaps, &[staged], &delete);

        assert_eq!((result.replaced, result.failed.len()), (1, 0));
        assert_eq!(names(&real), ["a-2.jar", "keep.jar"]);
        assert_eq!(read(real.join("a-2.jar")), "new");
        assert_eq!(read(real.join("keep.jar")), "keep");
        assert!(validate_mod_filename("../keep.jar").is_err());
        assert_eq!(mod_folder(&temp_dir(), "mods").unwrap_err(), "E_MOD_NOT_FOUND");
    }

    #[test]
    fn mod_version_of_another_project_or_setup_is_refused() {
        let url = "https://cdn.modrinth.com/a-2.jar";
        let fetched = FetchedVersion {
            project_id: "P".into(),
            game_versions: vec!["1.21.1".into()],
            loaders: vec!["fabric".into()],
            item: Some(update("a-2.jar", url)),
        };
        check_target(fetched.clone(), "P", "1.21.1", "Fabric").unwrap();
        for (project, mc, loader) in [("Q", "1.21.1", "fabric"), ("P", "1.20.1", "fabric"), ("P", "1.21.1", "forge")] {
            assert_eq!(check_target(fetched.clone(), project, mc, loader).unwrap_err(), "E_MOD_VERSION_INCOMPATIBLE");
        }
        // No SHA-1 (no item): refused before anything is downloaded.
        let no_hash = FetchedVersion { item: None, ..fetched.clone() };
        assert_eq!(check_target(no_hash, "P", "1.21.1", "fabric").unwrap_err(), "E_MOD_VERSION_UNUSABLE");
        for (file, url) in [("../a.jar", url), ("a.zip", url), ("a.jar", "https://evil.example/a.jar")] {
            let bad = FetchedVersion { item: Some(update(file, url)), ..fetched.clone() };
            assert!(check_target(bad, "P", "1.21.1", "fabric").is_err(), "{file} {url}");
        }
    }

    #[tokio::test]
    async fn mod_download_errors_and_hash_mismatches_stop_staging() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        for response in [
            "HTTP/1.1 500 X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            "HTTP/1.1 200 OK\r\nContent-Length: 3\r\nConnection: close\r\n\r\nbad",
        ] {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let url = format!("http://{}/a.jar", listener.local_addr().unwrap());
            tokio::spawn(async move {
                while let Ok((mut socket, _)) = listener.accept().await {
                    let _ = socket.read(&mut [0u8; 1024]).await;
                    let _ = socket.write_all(response.as_bytes()).await;
                }
            });
            let stage = temp_dir();
            let err = stage_files(&[update("a.jar", &url)], &stage, &JobSession::new(None, None)).await.unwrap_err();
            assert!(err.starts_with("E_MIGRATION_DOWNLOAD_FAILED"), "{err}");
            assert!(!stage.join("0.jar").exists());
        }
    }

    #[tokio::test]
    async fn mod_changes_are_refused_while_the_instance_is_leased() {
        use focusite_core::lease::Purpose;
        let id = format!("fc-lease-{}", uuid::Uuid::new_v4());
        for purpose in [Purpose::Running, Purpose::Launching, Purpose::Provisioning] {
            let _held = super::super::instance::acquire_lease(&id, purpose).unwrap();
            let single = replace_version(id.clone(), "mods".into(), ModVersionChoice { filename: "a.jar".into(), version_id: "V".into(), sha1: "x".into() }, &JobSession::new(None, None)).await;
            assert_eq!(single.unwrap_err(), "E_INSTANCE_BUSY");
            assert_eq!(apply_mod_updates(id.clone(), Vec::new(), &JobSession::new(None, None)).await.unwrap_err(), "E_INSTANCE_BUSY");
        }
    }

    /// One installed file named twice with different versions must not end up as two jars of one mod.
    #[tokio::test]
    async fn mod_batch_naming_one_file_twice_never_installs_it_twice() {
        let id = format!("fc-twice-{}", uuid::Uuid::new_v4());
        let choice = |filename: &str, version: &str| ModVersionChoice {
            filename: filename.into(),
            version_id: version.into(),
            sha1: "x".into(),
        };
        // The instance does not exist: the batch is refused before any folder is read.
        let items = vec![choice("a.jar", "2"), choice("A.jar", "3")];
        let err = apply_mod_updates(id, items, &JobSession::new(None, None)).await.unwrap_err();
        assert!(err.starts_with("E_MOD_NAME_CONFLICT"), "{err}");
    }

    #[test]
    fn mod_swap_never_overwrites_a_file_it_is_not_replacing() {
        let (mods, staged) = swap_fixture(&["a.jar", "b.jar"]);
        assert!(swap_mod_file(&mods, "a.jar", "b.jar", &staged, &delete).is_err());
        assert_eq!(names(&mods), ["a.jar", "b.jar"]);
        assert_eq!(read(mods.join("b.jar")), "old");
    }

    /// A real Windows lock (a jar held open without delete sharing) on the second of three files.
    #[cfg(windows)]
    #[test]
    fn mod_swap_with_a_locked_second_file_keeps_it_and_replaces_the_rest() {
        use std::os::windows::fs::OpenOptionsExt;
        for second in ["b-2.jar", "b.jar"] {
            let (mods, staged) = swap_fixture(&["a.jar", "b.jar", "c.jar"]);
            let _lock = std::fs::OpenOptions::new().read(true).share_mode(1).open(mods.join("b.jar")).unwrap();
            let swaps = [pair("a.jar", "a-2.jar"), pair("b.jar", second), pair("c.jar", "c-2.jar")];

            let result = swap_all(&mods, &swaps, &[staged.clone(), staged.clone(), staged], &delete);

            assert_eq!((result.replaced, result.failed), (2, vec!["b.jar".to_string()]));
            assert_eq!(names(&mods), ["a-2.jar", "b.jar", "c-2.jar"]);
            assert_eq!(read(mods.join("b.jar")), "old");
        }
    }

    /// Needs 8.3 short names enabled on the volume of the temp folder; says so and returns when they are not.
    #[cfg(windows)]
    #[test]
    fn real_8dot3_short_name_is_not_a_listed_name_and_cannot_be_taken_over() {
        let (mods, staged) = swap_fixture(&["averylongmodname-1.0.jar", "o.jar"]);
        let short = "AVERYL~1.jar"; // extension case differs from the listing: still the same file on Windows
        if !mods.join(short).exists() {
            eprintln!("8.3 names are off on this volume: real short-name case not exercised");
            return;
        }
        let choice = |name: &str| ModVersionChoice { filename: name.into(), version_id: "V".into(), sha1: String::new() };
        // The name itself passes the format check, so ensure_listed is the only guard.
        validate_mod_filename(short).unwrap();
        assert_eq!(ensure_listed(&mods, &[choice(short)]).unwrap_err(), format!("E_MOD_NOT_FOUND: {short}"));
        ensure_listed(&mods, &[choice("averylongmodname-1.0.jar")]).unwrap();
        // A new name that is another file's short name is a clash, found by name_conflicts and by the swap itself.
        assert_eq!(name_conflicts(&mods, &[pair("o.jar", short)]).unwrap(), [0]);
        assert!(check_name_conflicts(&mods, &[pair("o.jar", short)]).is_err());
        let err = swap_mod_file(&mods, "o.jar", short, &staged, &delete).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::AlreadyExists);
        assert_eq!(names(&mods), ["averylongmodname-1.0.jar", "o.jar"]);
        assert_eq!(read(mods.join("averylongmodname-1.0.jar")), "old");
        assert_eq!(read(mods.join("o.jar")), "old");
    }

    #[test]
    fn hostile_names_never_reach_a_file() {
        let (mods, _) = swap_fixture(&["a.jar", "real.jar"]);
        let choice = |name: &str| ModVersionChoice { filename: name.into(), version_id: "V".into(), sha1: String::new() };
        for name in [
            "a.jar:x.jar", "a.jar::$DATA", "con.jar", "NUL.jar", "a.jar.", "a.jar ", "a.jar.disabled.", "..\\real.jar",
            "../real.jar", "a.jar\0", "A.JAR", "a.Jar",
        ] {
            let rejected = validate_mod_filename(name).is_err() || ensure_listed(&mods, &[choice(name)]).is_err();
            assert!(rejected, "{name:?} was accepted by both guards");
        }
    }

    #[test]
    fn a_missing_dangling_or_file_mods_folder_is_not_found() {
        let root = temp_dir();
        let mc = root.join("minecraft");
        std::fs::create_dir_all(&mc).unwrap();
        assert_eq!(mod_folder(&root, "mods").unwrap_err(), "E_MOD_NOT_FOUND");
        std::fs::write(mc.join("mods"), "not a folder").unwrap();
        assert_eq!(mod_folder(&root, "mods").unwrap_err(), "E_MOD_NOT_FOUND");
        std::fs::remove_file(mc.join("mods")).unwrap();
        #[cfg(windows)]
        {
            let gone = temp_dir().join("gone");
            std::fs::create_dir_all(&gone).unwrap();
            let link = mc.join("mods");
            assert!(std::process::Command::new("cmd").arg("/c").arg("mklink").arg("/J").arg(&link).arg(&gone).output().unwrap().status.success());
            std::fs::remove_dir(&gone).unwrap();
            assert_eq!(mod_folder(&root, "mods").unwrap_err(), "E_MOD_NOT_FOUND");
        }
    }

    #[test]
    fn name_conflicts_in_a_batch_block_only_the_clashing_swaps() {
        let (mods, _) = swap_fixture(&["a.jar", "b.jar", "c.jar", "d.jar.disabled"]);
        // Two swaps to one name: the later one is blocked, the earlier one stays.
        assert_eq!(name_conflicts(&mods, &[pair("a.jar", "n.jar"), pair("b.jar", "N.jar")]).unwrap(), [1]);
        // A new name that is another file's current name is blocked even when that file is itself being swapped.
        assert_eq!(name_conflicts(&mods, &[pair("a.jar", "b.jar"), pair("b.jar", "z.jar")]).unwrap(), [0]);
        // Own name, case-only change and a disabled file kept disabled never clash with themselves.
        assert_eq!(
            name_conflicts(&mods, &[pair("a.jar", "a.jar"), pair("c.jar", "C.jar"), pair("d.jar.disabled", "d.jar.disabled")]).unwrap(),
            Vec::<usize>::new()
        );
        // A switched-off copy of the new name blocks the swap (the game would load two versions once re-enabled).
        std::fs::write(mods.join("e.jar.disabled"), "x").unwrap();
        assert_eq!(name_conflicts(&mods, &[pair("a.jar", "e.jar")]).unwrap(), [0]);
        assert!(name_conflicts(&mods.join("nope"), &[pair("a.jar", "q.jar")]).is_err());
    }

    #[test]
    fn loader_compatibility_is_exact_apart_from_quilt_taking_fabric() {
        let with = |loaders: &[&str]| FetchedVersion {
            project_id: "P".into(),
            game_versions: vec!["1.21.1".into()],
            loaders: loaders.iter().map(|l| l.to_string()).collect(),
            item: Some(update("a-2.jar", "https://cdn.modrinth.com/a-2.jar")),
        };
        for (instance, listed, ok) in [
            (" QUILT ", vec!["Fabric"], true),
            ("quilt", vec!["quilt"], true),
            ("fabric", vec!["quilt"], false),
            ("neoforge", vec!["fabric"], false),
            ("forge", vec!["fabric", "forge"], true),
            ("forge", vec!["neoforge"], false),
            ("quilt", vec!["forge"], false),
            ("quilt", vec![], false),
        ] {
            let got = check_target(with(&listed), "P", "1.21.1", instance);
            assert_eq!(got.is_ok(), ok, "{instance} {listed:?}: {got:?}");
        }
    }

    #[test]
    fn unchecked_loader_covers_exactly_custom_and_vanilla() {
        let files = vec!["a.jar".to_string(), "b.jar.disabled".to_string()];
        for loader in ["custom", "CUSTOM", "Vanilla", "vanilla"] {
            let got = unchecked_loader(loader, &files).unwrap();
            assert_eq!((got.updates.len(), got.unchecked), (0, files.clone()));
        }
        for loader in ["Fabric", "Quilt", "Forge", "NeoForge", ""] {
            assert!(unchecked_loader(loader, &files).is_none(), "{loader:?}");
        }
        assert!(unchecked_loader("custom", &[]).unwrap().unchecked.is_empty());
    }
}
