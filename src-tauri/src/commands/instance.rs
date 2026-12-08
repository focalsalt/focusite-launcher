//! Instance management commands operating directly on disk with strict path traversal validation.
//! Implements instance folder structure: <instance_name>/minecraft/ & focusite-instance.json

use super::ui_language::tr;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use focusite_core::args::{strip_memory_jvm_args, strip_window_game_args};
use focusite_core::instance::{sanitize_folder_name, PackFolderKind, VersionCapabilities};
use focusite_core::lease::{Busy, Lease, LeaseRegistry, Purpose};
use std::sync::{Arc, LazyLock};

static LEASES: LazyLock<Arc<LeaseRegistry>> = LazyLock::new(LeaseRegistry::new);

/// Claims an instance for `purpose`; the error is the frontend code for whoever holds it.
pub fn acquire_lease(instance_id: &str, purpose: Purpose) -> Result<Lease, String> {
    LEASES.acquire(instance_id, purpose).map_err(|b| busy_code(purpose, b).to_string())
}

/// Launch and install requests are told what is in the way; an edit is only told the instance is busy.
fn busy_code(requested: Purpose, busy: Busy) -> &'static str {
    match (requested, busy.holder) {
        (Purpose::Other(_), _) | (_, Purpose::Other(_)) => "E_INSTANCE_BUSY",
        (_, Purpose::Running) => "E_ALREADY_RUNNING",
        (_, Purpose::Launching) => "E_ALREADY_LAUNCHING",
        (_, Purpose::Provisioning) => "E_ALREADY_INSTALLING",
    }
}

/// Read-only: whether anything holds the instance right now. Claims nothing.
pub fn is_instance_busy(instance_id: &str) -> bool {
    LEASES.holder(instance_id).is_some()
}

/// Read-only: whether the game itself is running (not just launching or being edited).
pub fn is_game_running(instance_id: &str) -> bool {
    LEASES.holder(instance_id) == Some(Purpose::Running)
}

pub fn default_min_memory() -> u32 {
    1024
}

pub fn default_max_memory() -> u32 {
    4096
}

pub fn default_jvm_args() -> Vec<String> {
    vec![
        "-XX:+UseG1GC".into(),
        "-XX:+ParallelRefProcEnabled".into(),
        "-XX:MaxGCPauseMillis=200".into(),
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstanceSummaryDto {
    pub id: String,
    pub name: String,
    pub version: String,
    pub loader: String,
    #[serde(rename = "loaderVersion", default, skip_serializing_if = "Option::is_none")]
    pub loader_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(rename = "hasIcon")]
    pub has_icon: bool,
    #[serde(rename = "iconPath", default, skip_serializing_if = "Option::is_none")]
    pub icon_path: Option<String>,
    #[serde(rename = "iconSource", default, skip_serializing_if = "Option::is_none")]
    pub icon_source: Option<String>,
    #[serde(rename = "iconUpdatedAt", default, skip_serializing_if = "Option::is_none")]
    pub icon_updated_at: Option<i64>,
    /// Absolute path of the instance's own background image, when one was set.
    #[serde(rename = "backgroundPath", default, skip_serializing_if = "Option::is_none")]
    pub background_path: Option<String>,
    #[serde(rename = "modCount")]
    pub mod_count: usize,
    #[serde(rename = "isFavorite")]
    pub is_favorite: bool,
    #[serde(rename = "showLogOnLaunch", default)]
    pub show_log_on_launch: bool,
    #[serde(rename = "windowWidth", default, skip_serializing_if = "Option::is_none")]
    pub window_width: Option<u32>,
    #[serde(rename = "windowHeight", default, skip_serializing_if = "Option::is_none")]
    pub window_height: Option<u32>,
    #[serde(rename = "minMemoryMb", default = "default_min_memory")]
    pub min_memory_mb: u32,
    #[serde(rename = "maxMemoryMb", default = "default_max_memory")]
    pub max_memory_mb: u32,
    #[serde(rename = "javaPath", default, skip_serializing_if = "Option::is_none")]
    pub java_path: Option<String>,
    #[serde(rename = "jvmArgs", default = "default_jvm_args")]
    pub jvm_args: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(rename = "customJvmArgs", default, skip_serializing_if = "Option::is_none")]
    pub custom_jvm_args: Option<Vec<String>>,
    #[serde(rename = "environmentVars", default, skip_serializing_if = "Option::is_none")]
    pub environment_vars: Option<std::collections::HashMap<String, String>>,
    /// Extra arguments for the game itself, appended after the launcher's own.
    #[serde(rename = "customGameArgs", default, skip_serializing_if = "Option::is_none")]
    pub custom_game_args: Option<Vec<String>>,
    /// Unix epoch milliseconds of the last launch, if the instance was ever launched.
    #[serde(rename = "lastPlayedAt", default, skip_serializing_if = "Option::is_none")]
    pub last_played_at: Option<i64>,
    #[serde(rename = "totalPlayTimeMs", default)]
    pub total_play_time_ms: u64,
    pub capabilities: VersionCapabilities,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstanceDiskConfig {
    pub id: String,
    pub name: String,
    pub version: String,
    pub loader: String,
    #[serde(rename = "loaderVersion", default, skip_serializing_if = "Option::is_none")]
    pub loader_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub is_favorite: bool,
    #[serde(rename = "iconSource", default, skip_serializing_if = "Option::is_none")]
    pub icon_source: Option<String>,
    #[serde(rename = "iconUpdatedAt", default, skip_serializing_if = "Option::is_none")]
    pub icon_updated_at: Option<i64>,
    /// File name (inside the instance folder) of the instance's background image.
    #[serde(rename = "backgroundSource", default, skip_serializing_if = "Option::is_none")]
    pub background_source: Option<String>,
    pub created_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_played_at: Option<i64>,
    #[serde(rename = "showLogOnLaunch", default)]
    pub show_log_on_launch: bool,
    #[serde(rename = "windowWidth", default, skip_serializing_if = "Option::is_none")]
    pub window_width: Option<u32>,
    #[serde(rename = "windowHeight", default, skip_serializing_if = "Option::is_none")]
    pub window_height: Option<u32>,
    #[serde(rename = "minMemoryMb", default = "default_min_memory")]
    pub min_memory_mb: u32,
    #[serde(rename = "maxMemoryMb", default = "default_max_memory")]
    pub max_memory_mb: u32,
    #[serde(rename = "javaPath", default, skip_serializing_if = "Option::is_none")]
    pub java_path: Option<String>,
    #[serde(rename = "jvmArgs", default = "default_jvm_args")]
    pub jvm_args: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(rename = "customJvmArgs", default, skip_serializing_if = "Option::is_none")]
    pub custom_jvm_args: Option<Vec<String>>,
    #[serde(rename = "environmentVars", default, skip_serializing_if = "Option::is_none")]
    pub environment_vars: Option<std::collections::HashMap<String, String>>,
    /// Extra arguments for the game itself, appended after the launcher's own.
    #[serde(rename = "customGameArgs", default, skip_serializing_if = "Option::is_none")]
    pub custom_game_args: Option<Vec<String>>,
    /// Accumulated time the game process has run, in milliseconds.
    #[serde(rename = "totalPlayTimeMs", default)]
    pub total_play_time_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModFileDto {
    pub filename: String,
    pub size_bytes: u64,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackFileDto {
    pub filename: String,
    pub size_bytes: u64,
    pub is_directory: bool,
    /// `pack.png` as a `data:` URI.
    pub icon: Option<String>,
    /// A `.zip` renamed to `.zip.disabled` is hidden from the game; folders cannot be hidden this way and stay enabled.
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotFileDto {
    pub name: String,
    pub path: String,
    pub created_at: String,
}

/// Validates that a file name is safe and does not contain path traversal characters.
pub fn validate_safe_filename(name: &str) -> Result<(), String> {
    focusite_core::instance_path::validate_file_name(name).map_err(String::from)
}

/// Validates that an instance ID/name is safe and does not contain path traversal characters.
pub fn validate_safe_id(id: &str) -> Result<(), String> {
    focusite_core::instance_path::validate_instance_id(id).map_err(String::from)
}

/// The folder of instance `id`. The only way a name from outside becomes an instance path: it is validated first.
pub fn instance_root(id: &str) -> Result<focusite_core::instance_path::InstanceDir, String> {
    focusite_core::instance_path::instance_root(&get_instances_dir(), id).map_err(String::from)
}

/// Resolves the base directory where Minecraft instances reside: the user-chosen folder,
/// or %APPDATA%/focusite_launcher/instances/ by default.
pub fn get_instances_dir() -> PathBuf {
    super::settings::custom_instances_dir().unwrap_or_else(|| super::get_app_data_dir().join("instances"))
}

/// Serialises read-modify-write cycles on instance configs so two callers cannot overwrite each other.
static CONFIG_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Holds the config lock until the guard is dropped. Code that reads and then writes a config by hand
/// takes it first; the lock is not re-entrant, so never call `update_instance_config` while holding it.
pub fn lock_configs() -> std::sync::MutexGuard<'static, ()> {
    CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

/// Reads the config, applies `change`, writes it back, all under one lock.
pub fn update_instance_config<T>(
    instance_dir: &Path,
    change: impl FnOnce(&mut InstanceDiskConfig) -> T,
) -> Result<T, String> {
    let _guard = lock_configs();
    let mut config = read_instance_config(instance_dir)?;
    let out = change(&mut config);
    write_instance_config(instance_dir, &config)?;
    Ok(out)
}

/// A folder name derived from `name` that does not exist yet in `base` ("Name", "Name (2)", ...).
pub fn unique_folder_name(base: &Path, name: &str) -> Result<String, String> {
    let sanitized = sanitize_folder_name(name);
    validate_safe_id(&sanitized)?;
    let mut folder = sanitized.clone();
    let mut n = 2;
    while base.join(&folder).exists() {
        folder = format!("{sanitized} ({n})");
        n += 1;
    }
    Ok(folder)
}

/// Mod counts keyed by mods folder; a folder's modified time changes whenever a file is added, removed
/// or renamed (including enabling/disabling), so an unchanged time means an unchanged count.
static MOD_COUNTS: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<PathBuf, (std::time::SystemTime, usize)>>> =
    std::sync::LazyLock::new(Default::default);

/// A mod file as the mods tab lists it: `.jar` or `.zip`, optionally disabled with a `.disabled` suffix.
pub(super) fn is_mod_file(name: &str) -> bool {
    let name = name.strip_suffix(".disabled").unwrap_or(name);
    name.ends_with(".jar") || name.ends_with(".zip")
}

fn count_mods(mods_dir: &Path) -> usize {
    let modified = fs::metadata(mods_dir).and_then(|m| m.modified()).ok();
    if let Some(time) = modified {
        if let Some((cached_time, count)) = MOD_COUNTS.lock().ok().and_then(|m| m.get(mods_dir).copied()) {
            if cached_time == time {
                return count;
            }
        }
    }
    let count = fs::read_dir(mods_dir)
        .map(|entries| {
            entries
                .filter_map(|e| e.ok())
                .filter(|e| e.file_name().to_str().is_some_and(is_mod_file))
                .count()
        })
        .unwrap_or(0);
    if let (Some(time), Ok(mut cache)) = (modified, MOD_COUNTS.lock()) {
        cache.insert(mods_dir.to_path_buf(), (time, count));
    }
    count
}

/// A fresh config with the default memory/JVM settings.
pub fn new_disk_config(id: &str, name: &str, version: &str, loader: &str, loader_version: Option<String>) -> InstanceDiskConfig {
    InstanceDiskConfig {
        id: id.into(),
        name: name.into(),
        version: version.into(),
        loader: loader.into(),
        loader_version,
        description: None,
        is_favorite: false,
        created_at: chrono::Utc::now().timestamp_millis(),
        last_played_at: None,
        show_log_on_launch: false,
        window_width: None,
        window_height: None,
        min_memory_mb: default_min_memory(),
        max_memory_mb: default_max_memory(),
        java_path: None,
        jvm_args: default_jvm_args(),
        icon_source: None,
        icon_updated_at: None,
        background_source: None,
        group: None,
        custom_jvm_args: None,
        environment_vars: None,
        custom_game_args: None,
        total_play_time_ms: 0,
    }
}

/// `new_disk_config` plus the user's global defaults; for every instance the launcher creates.
pub fn new_instance_config(id: &str, name: &str, version: &str, loader: &str, loader_version: Option<String>) -> InstanceDiskConfig {
    let mut config = new_disk_config(id, name, version, loader, loader_version);
    super::settings::instance_defaults().apply_to(&mut config);
    config
}

pub fn convert_disk_config_to_summary(folder: &Path, config: InstanceDiskConfig) -> InstanceSummaryDto {
    let mod_count = count_mods(&folder.join("minecraft").join("mods"));

    let folder_name = folder
        .file_name()
        .map(|f| f.to_string_lossy().to_string())
        .unwrap_or_else(|| config.id.clone());

    let icon_file = folder.join("icon.png");
    let has_icon = icon_file.is_file();
    let icon_path = if has_icon {
        Some(icon_file.to_string_lossy().to_string())
    } else {
        None
    };

    let background_path = config
        .background_source
        .as_deref()
        .map(|f| folder.join(f))
        .filter(|p| p.is_file())
        .map(|p| p.to_string_lossy().to_string());

    let capabilities = VersionCapabilities::from_mc_version(&config.version);

    InstanceSummaryDto {
        id: folder_name,
        name: config.name,
        version: config.version,
        loader: config.loader,
        loader_version: config.loader_version,
        description: config.description,
        has_icon,
        icon_path,
        icon_source: config.icon_source.clone(),
        icon_updated_at: config.icon_updated_at,
        background_path,
        mod_count,
        is_favorite: config.is_favorite,
        show_log_on_launch: config.show_log_on_launch,
        window_width: config.window_width,
        window_height: config.window_height,
        min_memory_mb: config.min_memory_mb,
        max_memory_mb: config.max_memory_mb,
        java_path: config.java_path,
        jvm_args: config.jvm_args,
        group: config.group,
        custom_jvm_args: config.custom_jvm_args,
        environment_vars: config.environment_vars,
        custom_game_args: config.custom_game_args,
        last_played_at: config.last_played_at,
        total_play_time_ms: config.total_play_time_ms,
        capabilities,
    }
}

/// Config file owned by this launcher. Other launchers (Prism, MultiMC) use `instance.cfg` for their own
/// INI files, so ours must not share that name.
pub const INSTANCE_CONFIG_FILE: &str = "focusite-instance.json";

pub fn read_instance_config(instance_dir: &Path) -> Result<InstanceDiskConfig, String> {
    let cfg_path = instance_dir.join(INSTANCE_CONFIG_FILE);
    if !cfg_path.is_file() {
        return Err("E_INSTANCE_NOT_SETUP".into());
    }
    let content = fs::read_to_string(&cfg_path).map_err(super::ctx("E_INSTANCE_CONFIG_UNREADABLE"))?;
    super::check_schema(&content, INSTANCE_CONFIG_FILE)?;
    serde_json::from_str(&content).map_err(|e| format!("E_INSTANCE_CONFIG_CORRUPT: {}: {}", INSTANCE_CONFIG_FILE, e))
}

pub fn write_instance_config(instance_dir: &Path, config: &InstanceDiskConfig) -> Result<(), String> {
    let cfg_path = instance_dir.join(INSTANCE_CONFIG_FILE);
    let json = super::to_versioned_json(config).map_err(|e| format!("E_INSTANCE_CONFIG_WRITE_FAILED: {}: {}", INSTANCE_CONFIG_FILE, e))?;
    super::atomic_write(&cfg_path, json.as_bytes())
        .map_err(|e| format!("E_INSTANCE_CONFIG_WRITE_FAILED: {}: {}", INSTANCE_CONFIG_FILE, e))
}

#[tauri::command]
pub async fn list_instances() -> Result<Vec<InstanceSummaryDto>, String> {
    super::blocking(list_instances_blocking).await
}

/// What the instance page lists from disk.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ContentKind {
    Mods,
    Coremods,
    Worlds,
    Resourcepacks,
    Shaderpacks,
    Screenshots,
}

/// The folder behind one list of the instance page, for an instance with these capabilities; `None` when the
/// version has no such folder. The list commands and the folder watcher both ask here, so they never disagree.
pub fn content_dir(inst_dir: &Path, caps: &VersionCapabilities, kind: ContentKind) -> Option<PathBuf> {
    let game = inst_dir.join("minecraft");
    match kind {
        ContentKind::Mods => Some(game.join("mods")),
        ContentKind::Coremods => Some(game.join("coremods")),
        ContentKind::Screenshots => Some(game.join("screenshots")),
        ContentKind::Worlds => Some(focusite_core::world::saves_dir(inst_dir)),
        ContentKind::Resourcepacks => match caps.pack_folder_kind {
            PackFolderKind::TexturePacks => Some(game.join("texturepacks")),
            PackFolderKind::ResourcePacks => Some(game.join("resourcepacks")),
            PackFolderKind::Hidden => None,
        },
        ContentKind::Shaderpacks => caps.supports_shaderpacks.then(|| game.join("shaderpacks")),
    }
}

/// The folders worth watching while the instance page is open: the ones the page shows for this version.
pub fn watched_dirs(inst_dir: &Path, caps: &VersionCapabilities) -> Vec<(ContentKind, PathBuf)> {
    use ContentKind::*;
    [Mods, Coremods, Worlds, Resourcepacks, Shaderpacks, Screenshots]
        .into_iter()
        // Core mods only have a tab on the old dual-list layout.
        .filter(|k| *k != Coremods || matches!(caps.mods_tab_mode, focusite_core::instance::ModsTabMode::LegacyDualNav))
        .filter_map(|k| content_dir(inst_dir, caps, k).map(|dir| (k, dir)))
        .collect()
}

/// Dot-folders and folders carrying the Windows "hidden" attribute are not instances.
pub fn is_hidden_dir(path: &Path) -> bool {
    if path.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.')) {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
        if let Ok(meta) = fs::metadata(path) {
            return meta.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0;
        }
    }
    false
}

pub fn list_instances_blocking() -> Result<Vec<InstanceSummaryDto>, String> {
    let base_dir = get_instances_dir();
    if !base_dir.exists() {
        fs::create_dir_all(&base_dir)
            .map_err(super::ctx("E_INSTANCE_CREATE_FAILED"))?;
        return Ok(Vec::new());
    }

    let entries = fs::read_dir(&base_dir)
        .map_err(super::ctx("E_INSTANCE_FOLDER_UNREADABLE"))?;

    let folders: Vec<PathBuf> = entries
        .filter_map(|res| res.ok())
        .map(|e| e.path())
        .filter(|p| p.is_dir() && !is_hidden_dir(p))
        .collect();

    let mut instances = Vec::new();
    for folder in folders {
        // A folder without our config (another launcher's instance, a damaged config) is not listed here;
        // `list_unconfigured_folders` reports it so the user can set it up or ignore it.
        let Ok(config) = read_instance_config(&folder) else {
            continue;
        };

        // Ensure minecraft directory exists
        let mc = folder.join("minecraft");
        if !mc.exists() {
            let _ = fs::create_dir_all(mc.join("mods"));
            let _ = fs::create_dir_all(mc.join("saves"));
            let _ = fs::create_dir_all(mc.join("logs"));
            let _ = fs::create_dir_all(mc.join("resourcepacks"));
            let _ = fs::create_dir_all(mc.join("screenshots"));
        }

        instances.push(convert_disk_config_to_summary(&folder, config));
    }

    Ok(instances)
}

const IGNORE_FILE: &str = "ignore_folder.json";
static IGNORE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[derive(Serialize, Deserialize, Default)]
struct IgnoreFile {
    #[serde(default)]
    folders: Vec<String>,
}

/// A folder in the instances directory that holds a game folder but no config of ours.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnconfiguredFolderDto {
    /// The raw folder name; it may not be a valid instance id (trailing dot, ...), so it is never joined to a path here.
    pub id: String,
    pub ignored: bool,
}

fn ignore_path() -> PathBuf {
    super::get_app_data_dir().join(IGNORE_FILE)
}

fn read_ignored() -> Result<Vec<String>, String> {
    let text = match fs::read_to_string(ignore_path()) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("E_IGNORE_LIST_READ_FAILED: {e}")),
    };
    super::check_schema(&text, IGNORE_FILE)?;
    // A damaged list only brings the warnings back.
    Ok(serde_json::from_str::<IgnoreFile>(&text).map(|f| f.folders).unwrap_or_default())
}

fn write_ignored(folders: &[String]) -> Result<(), String> {
    let json = super::to_versioned_json(&IgnoreFile { folders: folders.to_vec() })
        .map_err(super::ctx("E_IGNORE_LIST_WRITE_FAILED"))?;
    super::atomic_write(&ignore_path(), json.as_bytes()).map_err(super::ctx("E_IGNORE_LIST_WRITE_FAILED"))
}

/// Names of the folders that are not instances yet. Raw names from `read_dir`: enumeration never goes through
/// `instance_root`, so a folder with an invalid name still shows up.
fn unconfigured_names() -> Vec<String> {
    let Ok(entries) = fs::read_dir(get_instances_dir()) else {
        return Vec::new();
    };
    entries
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_dir() && !is_hidden_dir(p) && p.join("minecraft").is_dir() && read_instance_config(p).is_err())
        .filter_map(|p| p.file_name().map(|n| n.to_string_lossy().to_string()))
        .collect()
}

/// The ignored names that still belong to an unconfigured folder; the rest are dropped.
fn prune_ignored(stored: &[String], present: &[String]) -> Vec<String> {
    stored.iter().filter(|s| present.contains(s)).cloned().collect()
}

fn list_unconfigured_blocking() -> Result<Vec<UnconfiguredFolderDto>, String> {
    let _guard = IGNORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut names = unconfigured_names();
    names.sort_by_key(|n| n.to_lowercase());
    let stored = read_ignored()?;
    let kept = prune_ignored(&stored, &names);
    if kept.len() != stored.len() {
        let _ = write_ignored(&kept);
    }
    Ok(names
        .into_iter()
        .map(|id| UnconfiguredFolderDto { ignored: kept.contains(&id), id })
        .collect())
}

fn set_folder_ignored_blocking(name: String, ignored: bool) -> Result<(), String> {
    if name.is_empty() {
        return Err("E_INSTANCE_NOT_FOUND".into());
    }
    let _guard = IGNORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut folders = read_ignored()?;
    folders.retain(|f| f != &name);
    if ignored {
        folders.push(name);
    }
    write_ignored(&folders)
}

/// Folders that hold a game folder but no config, with whether the user chose to ignore them.
#[tauri::command]
pub async fn list_unconfigured_folders() -> Result<Vec<UnconfiguredFolderDto>, String> {
    super::blocking(list_unconfigured_blocking).await
}

#[tauri::command]
pub async fn set_unconfigured_folder_ignored(name: String, ignored: bool) -> Result<(), String> {
    super::blocking(move || set_folder_ignored_blocking(name, ignored)).await
}

#[cfg(test)]
mod ignore_tests {
    use super::prune_ignored;

    #[test]
    fn prune_drops_names_that_are_gone() {
        let stored = vec!["a".to_string(), "b.".to_string(), "gone".to_string()];
        let present = vec!["b.".to_string(), "a".to_string(), "new".to_string()];
        assert_eq!(prune_ignored(&stored, &present), vec!["a".to_string(), "b.".to_string()]);
    }
}

/// Folder inside an instance that keeps the custom loader jars the user has added.
pub const CUSTOM_JAR_DIR: &str = "custom_jar";

/// Accepts a bare `.jar` file name (no path parts); returns it unchanged.
pub fn validate_custom_jar_name(name: &str) -> Result<String, String> {
    let bare = std::path::Path::new(name)
        .file_name()
        .and_then(|f| f.to_str())
        .unwrap_or("");
    if bare.is_empty()
        || bare != name
        || bare.starts_with('.')
        || bare.contains(':')
        || !bare.to_ascii_lowercase().ends_with(".jar")
    {
        return Err("E_JAR_NAME_INVALID".into());
    }
    Ok(bare.to_string())
}

/// Reads the Minecraft version a client jar was built for from its embedded `version.json`
/// (present in client jars since 1.14).
pub fn read_jar_mc_version(jar: &Path) -> Result<String, String> {
    let file = fs::File::open(jar).map_err(super::ctx("E_JAR_OPEN_FAILED"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(super::ctx("E_JAR_NOT_ARCHIVE"))?;
    let mut entry = archive
        .by_name("version.json")
        .map_err(|_| "E_JAR_NO_VERSION_JSON".to_string())?;
    let mut text = String::new();
    std::io::Read::read_to_string(&mut entry, &mut text).map_err(super::ctx("E_JAR_VERSION_JSON_UNREADABLE"))?;
    let json: serde_json::Value =
        serde_json::from_str(&text).map_err(super::ctx("E_JAR_VERSION_JSON_INVALID"))?;
    let id = json
        .get("id")
        .or_else(|| json.get("name"))
        .and_then(|v| v.as_str())
        .ok_or_else(|| "E_JAR_VERSION_JSON_NO_ID".to_string())?;
    super::download::validate_version_id(id)?;
    Ok(id.to_string())
}

/// Resolves the instance's custom jar and the Minecraft version it targets.
pub fn resolve_custom_jar(inst_dir: &Path, cfg: &InstanceDiskConfig) -> Result<(PathBuf, String), String> {
    let name = validate_custom_jar_name(cfg.loader_version.as_deref().unwrap_or(""))?;
    let jar = inst_dir.join(CUSTOM_JAR_DIR).join(&name);
    if !jar.is_file() {
        return Err(format!("E_JAR_NOT_FOUND: {}: {}", CUSTOM_JAR_DIR, name));
    }
    let version = read_jar_mc_version(&jar)?;
    Ok((jar, version))
}

/// Lists the jars stored in an instance's `custom_jar` folder (sorted by name).
#[tauri::command]
pub fn list_custom_jars(instance_id: String) -> Result<Vec<String>, String> {
    let dir = instance_root(&instance_id)?.join(CUSTOM_JAR_DIR);
    let mut names: Vec<String> = match fs::read_dir(&dir) {
        Ok(rd) => rd
            .flatten()
            .filter(|e| e.path().is_file())
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| validate_custom_jar_name(n).is_ok())
            .collect(),
        Err(_) => Vec::new(),
    };
    names.sort_by_key(|n| n.to_lowercase());
    Ok(names)
}

/// Stores a jar in the instance's `custom_jar` folder and returns the saved file name.
#[tauri::command]
pub async fn save_custom_jar(instance_id: String, name: String, bytes: Vec<u8>) -> Result<String, String> {
    super::blocking(move || save_custom_jar_blocking(instance_id, name, bytes)).await
}

fn save_custom_jar_blocking(instance_id: String, name: String, bytes: Vec<u8>) -> Result<String, String> {
    validate_safe_id(&instance_id)?;
    let name = validate_custom_jar_name(&name)?;
    if bytes.is_empty() {
        return Err("E_JAR_EMPTY".into());
    }
    let inst_dir = instance_root(&instance_id)?;
    if !inst_dir.is_dir() {
        return Err("E_INSTANCE_NOT_FOUND".into());
    }
    let dir = inst_dir.join(CUSTOM_JAR_DIR);
    fs::create_dir_all(&dir).map_err(|e| format!("E_FOLDER_CREATE_FAILED: {}: {}", CUSTOM_JAR_DIR, e))?;
    fs::write(dir.join(&name), &bytes).map_err(super::ctx("E_JAR_SAVE_FAILED"))?;
    Ok(name)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn create_instance(
    name: String,
    version: String,
    loader: String,
    loader_version: Option<String>,
    description: Option<String>,
    icon_bytes: Option<Vec<u8>>,
    custom_jar_name: Option<String>,
    custom_jar_bytes: Option<Vec<u8>>,
) -> Result<InstanceSummaryDto, String> {
    // These end up in file paths, and a shared world (another player) can supply them.
    for field in [Some(version.as_str()), Some(loader.as_str()), loader_version.as_deref()].into_iter().flatten() {
        focusite_core::instance_path::validate_path_segment(field).map_err(|_| "E_VERSION_UNSAFE_CHAR".to_string())?;
    }
    // A custom loader jar is checked before anything is written, so a bad jar leaves no folder behind.
    let custom_jar = if loader == "Custom" {
        match (custom_jar_name, custom_jar_bytes) {
            (Some(n), Some(b)) if !b.is_empty() => {
                let bare = Path::new(&n).file_name().and_then(|f| f.to_str()).unwrap_or("");
                Some((validate_custom_jar_name(bare)?, b))
            }
            _ => return Err("E_JAR_REQUIRED".into()),
        }
    } else {
        None
    };

    super::blocking(move || {
        let base_dir = get_instances_dir();
        let folder_name = unique_folder_name(&base_dir, &name)?;
        let inst_dir = base_dir.join(&folder_name);
        let game_dir = inst_dir.join("minecraft");
        for sub in ["mods", "coremods", "saves", "logs", "resourcepacks", "texturepacks", "shaderpacks", "screenshots"] {
            fs::create_dir_all(game_dir.join(sub)).map_err(|e| format!("E_FOLDER_CREATE_FAILED: {}: {}", sub, e))?;
        }

        let mut config = new_instance_config(&folder_name, &name, &version, &loader, loader_version);
        config.description = description;

        if let Some(bytes) = icon_bytes.filter(|b| !b.is_empty()) {
            let icon_file = inst_dir.join("icon.png");
            match image::load_from_memory(&bytes) {
                Ok(img) => {
                    let _ = img.resize_to_fill(256, 256, image::imageops::FilterType::Lanczos3).save(&icon_file);
                }
                Err(_) => {
                    let _ = fs::write(&icon_file, &bytes);
                }
            }
            config.icon_source = Some("custom".into());
            config.icon_updated_at = Some(chrono::Utc::now().timestamp_millis());
        }

        // A custom loader jar lives in `custom_jar/`; its name is remembered as the "loader version".
        if let Some((jar_name, bytes)) = custom_jar {
            let jar_dir = inst_dir.join(CUSTOM_JAR_DIR);
            fs::create_dir_all(&jar_dir).map_err(|e| format!("E_FOLDER_CREATE_FAILED: {}: {}", CUSTOM_JAR_DIR, e))?;
            fs::write(jar_dir.join(&jar_name), &bytes).map_err(super::ctx("E_JAR_SAVE_FAILED"))?;
            config.loader_version = Some(jar_name);
        }

        write_instance_config(&inst_dir, &config)?;
        Ok(convert_disk_config_to_summary(&inst_dir, config))
    })
    .await
}

/// First-time setup of a folder that has no config of ours: writes the config, nothing else is touched.
#[tauri::command]
pub fn setup_instance(
    instance_id: String,
    name: String,
    version: String,
    loader: String,
    loader_version: Option<String>,
) -> Result<InstanceSummaryDto, String> {
    let inst_dir = instance_root(&instance_id)?;
    if !inst_dir.is_dir() {
        return Err("E_INSTANCE_NOT_FOUND".into());
    }
    let _cfg_lock = lock_configs();
    // A config that cannot be read counts as missing, so a damaged one can be replaced here.
    match read_instance_config(&inst_dir) {
        Ok(_) => return Err("E_INSTANCE_ALREADY_SETUP".into()),
        // Not damaged, only newer: setting it up again would destroy it.
        Err(e) if e.starts_with("E_SCHEMA_TOO_NEW") => return Err(e),
        Err(_) => {}
    }
    if version.trim().is_empty() {
        return Err("E_VERSION_REQUIRED".into());
    }
    let name = if name.trim().is_empty() { instance_id.clone() } else { name.trim().to_string() };

    let game_dir = inst_dir.join("minecraft");
    for sub in ["mods", "saves", "logs", "resourcepacks", "shaderpacks", "screenshots"] {
        fs::create_dir_all(game_dir.join(sub)).map_err(|e| format!("E_FOLDER_CREATE_FAILED: {}: {}", sub, e))?;
    }
    let config = new_instance_config(&instance_id, &name, version.trim(), &loader, loader_version);
    write_instance_config(&inst_dir, &config)?;
    Ok(convert_disk_config_to_summary(&inst_dir, config))
}

#[tauri::command]
pub fn rename_instance(
    current_id: String,
    new_name: String,
    rename_folder: bool,
) -> Result<InstanceSummaryDto, String> {
    validate_safe_id(&current_id)?;
    let _lease = acquire_lease(&current_id, Purpose::Other("rename"))?;
    if new_name.trim().is_empty() {
        return Err("E_NAME_EMPTY".into());
    }

    let base_dir = get_instances_dir();
    let current_dir = instance_root(&current_id)?;
    if !current_dir.is_dir() {
        return Err("E_INSTANCE_NOT_FOUND".into());
    }

    let _cfg_lock = lock_configs();
    let mut config = read_instance_config(&current_dir)?;

    // Holds the new id too, so nothing claims the target name before the folder is moved there.
    let mut _target_lease = None;
    let target_dir = if rename_folder {
        let sanitized = sanitize_folder_name(&new_name);
        validate_safe_id(&sanitized)?;

        if sanitized != current_id {
            let mut target_folder = sanitized.clone();
            let mut counter = 2;
            while base_dir.join(&target_folder).exists() && target_folder != current_id {
                target_folder = format!("{} ({})", sanitized, counter);
                counter += 1;
            }
            if target_folder != current_id {
                _target_lease = Some(acquire_lease(&target_folder, Purpose::Other("rename"))?);
            }

            let new_dir = base_dir.join(&target_folder);
            fs::rename(&current_dir, &new_dir).map_err(super::ctx("E_INSTANCE_RENAME_FAILED"))?;
            config.id = target_folder;
            config.name = new_name;
            write_instance_config(&new_dir, &config)?;
            new_dir
        } else {
            config.name = new_name;
            write_instance_config(&current_dir, &config)?;
            current_dir.into_path_buf()
        }
    } else {
        config.name = new_name;
        write_instance_config(&current_dir, &config)?;
        current_dir.into_path_buf()
    };

    Ok(convert_disk_config_to_summary(&target_dir, config))
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn update_instance_settings(
    instance_id: String,
    min_memory_mb: Option<u32>,
    max_memory_mb: Option<u32>,
    java_path: Option<String>,
    jvm_args: Option<Vec<String>>,
    show_log_on_launch: Option<bool>,
    // 0 clears the stored size (game default); only applied when both are given.
    window_width: Option<u32>,
    window_height: Option<u32>,
    group: Option<String>,
    custom_jvm_args: Option<Vec<String>>,
    environment_vars: Option<std::collections::HashMap<String, String>>,
    custom_game_args: Option<Vec<String>>,
) -> Result<InstanceSummaryDto, String> {
    validate_safe_id(&instance_id)?;
    let _lease = acquire_lease(&instance_id, Purpose::Other("settings"))?;
    let inst_dir = instance_root(&instance_id)?;
    if !inst_dir.is_dir() {
        return Err("E_INSTANCE_NOT_FOUND".into());
    }

    let _cfg_lock = lock_configs();
    let mut config = read_instance_config(&inst_dir)?;
    if let Some(min_mem) = min_memory_mb {
        config.min_memory_mb = min_mem;
    }
    if let Some(max_mem) = max_memory_mb {
        config.max_memory_mb = max_mem;
    }
    if let Some(java) = java_path {
        let trimmed = java.trim();
        config.java_path = if trimmed.is_empty() || trimmed == "default_mojang" {
            None
        } else {
            Some(trimmed.to_string())
        };
    }
    if let Some(args) = jvm_args {
        config.jvm_args = args;
    }
    if let Some(show_log) = show_log_on_launch {
        config.show_log_on_launch = show_log;
    }
    if let (Some(w), Some(h)) = (window_width, window_height) {
        if w == 0 || h == 0 {
            config.window_width = None;
            config.window_height = None;
        } else {
            // Keep to sane bounds so a typo cannot create an unusable window.
            config.window_width = Some(w.clamp(320, 7680));
            config.window_height = Some(h.clamp(240, 4320));
        }
    }
    if let Some(grp) = group {
        let trimmed = grp.trim();
        config.group = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        };
    }
    if let Some(custom_args) = custom_jvm_args {
        config.custom_jvm_args = Some(strip_memory_jvm_args(&custom_args));
    }
    if let Some(envs) = environment_vars {
        config.environment_vars = Some(envs);
    }
    if let Some(game_args) = custom_game_args {
        config.custom_game_args = Some(strip_window_game_args(&game_args));
    }

    write_instance_config(&inst_dir, &config)?;
    Ok(convert_disk_config_to_summary(&inst_dir, config))
}

#[tauri::command]
pub async fn duplicate_instance(
    source_id: String,
    new_name: Option<String>,
) -> Result<InstanceSummaryDto, String> {
    validate_safe_id(&source_id)?;
    let _lease = acquire_lease(&source_id, Purpose::Other("duplicate"))?;
    super::blocking(move || duplicate_instance_blocking(&source_id, new_name)).await
}

fn duplicate_instance_blocking(source_id: &str, new_name: Option<String>) -> Result<InstanceSummaryDto, String> {
    let base_dir = get_instances_dir();
    let src_dir = instance_root(source_id)?;
    if !src_dir.is_dir() {
        return Err("E_INSTANCE_NOT_FOUND".into());
    }

    let mut config = read_instance_config(&src_dir)?;
    let clone_name = new_name
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| tr!("{} (複製)", "{} (copy)", config.name));

    let target_folder = unique_folder_name(&base_dir, &clone_name)?;
    let dst_dir = base_dir.join(&target_folder);
    // `create_dir` (not `_all`) claims the name; it fails if another copy took it a moment ago.
    fs::create_dir(&dst_dir).map_err(super::ctx("E_INSTANCE_CREATE_FAILED"))?;

    let copied = copy_dir_recursive_with_hardlink(&src_dir, &dst_dir).and_then(|_| {
        config.id = target_folder.clone();
        config.name = clone_name;
        config.created_at = chrono::Utc::now().timestamp_millis();
        config.last_played_at = None;
        config.total_play_time_ms = 0;
        write_instance_config(&dst_dir, &config)
    });
    // An incomplete copy must not look like a usable backup.
    if let Err(e) = copied {
        let _ = fs::remove_dir_all(&dst_dir);
        return Err(e);
    }
    Ok(convert_disk_config_to_summary(&dst_dir, config))
}

/// Copies a directory tree; mod jars are hard-linked when possible (they never change in place).
fn copy_dir_recursive_with_hardlink(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("E_FOLDER_CREATE_FAILED: {}: {}", dst.display(), e))?;
    let entries = fs::read_dir(src).map_err(|e| format!("E_FOLDER_READ_FAILED: {}: {}", src.display(), e))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("E_FOLDER_READ_FAILED: {}: {}", src.display(), e))?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        let kind = entry.file_type().map_err(|e| format!("E_FILE_READ_FAILED: {}: {}", src_path.display(), e))?;
        if kind.is_symlink() {
            tracing::warn!("Skipping symlink {}", src_path.display());
        } else if kind.is_dir() {
            copy_dir_recursive_with_hardlink(&src_path, &dst_path)?;
        } else {
            let ext = src_path.extension().and_then(|x| x.to_str()).unwrap_or("");
            let res = if ext == "jar" || ext == "disabled" {
                focusite_cas::hardlink::HardlinkManager::link_or_copy(&src_path, &dst_path).map(|_| ())
            } else {
                fs::copy(&src_path, &dst_path).map(|_| ())
            };
            res.map_err(|e| format!("E_FILE_COPY_FAILED: {}: {}", src_path.display(), e))?;
        }
    }
    Ok(())
}

/// Whether the folder of instance `id` is a symlink or junction: deleting the instance then removes only the link.
#[tauri::command]
pub fn instance_folder_is_link(id: String) -> Result<bool, String> {
    Ok(instance_root(&id)?.is_link())
}

#[tauri::command]
pub async fn delete_instance(app_handle: AppHandle, id: String) -> Result<(), String> {
    validate_safe_id(&id)?;
    let _lease = acquire_lease(&id, Purpose::Other("delete"))?;

    super::launch::clear_instance_log(&id);

    // Destroy associated log window and any workshop subwindows
    let log_label = super::launch::get_instance_log_window_label(&id);
    if let Some(win) = app_handle.get_webview_window(&log_label) {
        let _ = win.destroy();
    }
    if log_label.len() >= 11 {
        let ws_prefix = format!("workshop-{}", &log_label[11..]);
        for (label, win) in app_handle.webview_windows() {
            if label.starts_with(&ws_prefix) {
                let _ = win.destroy();
            }
        }
    }

    let inst_dir = instance_root(&id)?;
    super::blocking(move || {
        if inst_dir.exists() {
            fs::remove_dir_all(inst_dir).map_err(super::ctx("E_INSTANCE_DELETE_FAILED"))?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn set_instance_icon_from_file(
    instance_id: String,
    source_image_path: String,
) -> Result<InstanceSummaryDto, String> {
    super::blocking(move || set_instance_icon_from_file_blocking(instance_id, source_image_path)).await
}

fn set_instance_icon_from_file_blocking(
    instance_id: String,
    source_image_path: String,
) -> Result<InstanceSummaryDto, String> {
    let inst_dir = instance_root(&instance_id)?;
    if !inst_dir.is_dir() {
        return Err("E_INSTANCE_NOT_FOUND".into());
    }

    let src = Path::new(&source_image_path);
    if !src.is_file() {
        return Err("E_IMAGE_NOT_FOUND".into());
    }

    let img = image::ImageReader::open(src)
        .map_err(super::ctx("E_IMAGE_OPEN_FAILED"))?
        .decode()
        .map_err(super::ctx("E_IMAGE_DECODE_FAILED"))?;

    let resized = img.resize_to_fill(256, 256, image::imageops::FilterType::Lanczos3);
    let target_icon = inst_dir.join("icon.png");
    resized
        .save(&target_icon)
        .map_err(super::ctx("E_ICON_SAVE_FAILED"))?;

    let config = update_instance_config(&inst_dir, |c| {
        c.icon_source = Some("custom".into());
        c.icon_updated_at = Some(chrono::Utc::now().timestamp_millis());
        c.clone()
    })?;

    Ok(convert_disk_config_to_summary(&inst_dir, config))
}

#[tauri::command]
pub fn set_instance_preset_icon(
    instance_id: String,
    preset_key: String,
    // Pixel art rendered by the launcher UI; when absent the flat-colour fallback below is used.
    png_bytes: Option<Vec<u8>>,
) -> Result<InstanceSummaryDto, String> {
    let inst_dir = instance_root(&instance_id)?;
    if !inst_dir.is_dir() {
        return Err("E_INSTANCE_NOT_FOUND".into());
    }

    let target_icon = inst_dir.join("icon.png");
    if let Some(bytes) = png_bytes {
        if bytes.len() > 2 * 1024 * 1024 {
            return Err("E_ICON_TOO_LARGE".into());
        }
        let img = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)
            .map_err(super::ctx("E_IMAGE_DECODE_FAILED"))?;
        img.resize_exact(256, 256, image::imageops::FilterType::Nearest)
            .save(&target_icon)
            .map_err(super::ctx("E_ICON_SAVE_FAILED"))?;
        let config = update_instance_config(&inst_dir, |c| {
            c.icon_source = Some(format!("preset:{}", preset_key));
            c.icon_updated_at = Some(chrono::Utc::now().timestamp_millis());
            c.clone()
        })?;
        return Ok(convert_disk_config_to_summary(&inst_dir, config));
    }
    let (r, g, b): (u8, u8, u8) = match preset_key.as_str() {
        "grass" => (60, 133, 39),
        "diamond" => (44, 186, 219),
        "redstone" => (220, 38, 38),
        "gold" => (245, 158, 11),
        "obsidian" => (30, 27, 75),
        "crafting_table" => (180, 83, 9),
        "fabric" => (217, 119, 6),
        "forge" => (194, 65, 12),
        "neoforge" => (249, 115, 22),
        "quilt" => (147, 51, 234),
        "furnace" => (113, 113, 122),
        "creeper" => (34, 197, 94),
        "tnt" => (185, 28, 28),
        "bookshelf" => (146, 64, 14),
        "ender_chest" => (17, 94, 89),
        "sword" => (56, 189, 248),
        _ => (60, 133, 39),
    };

    let mut imgbuf = image::ImageBuffer::new(256, 256);
    for (x, y, pixel) in imgbuf.enumerate_pixels_mut() {
        let is_border = !(8..248).contains(&x) || !(8..248).contains(&y);
        let is_inner_border = (x < 16 && y < 16) || (x >= 240 && y >= 240);
        if is_border {
            *pixel = image::Rgba([r / 2, g / 2, b / 2, 255]);
        } else if is_inner_border {
            *pixel = image::Rgba([
                r.saturating_add(30),
                g.saturating_add(30),
                b.saturating_add(30),
                255,
            ]);
        } else {
            *pixel = image::Rgba([r, g, b, 255]);
        }
    }
    imgbuf
        .save(&target_icon)
        .map_err(super::ctx("E_ICON_SAVE_FAILED"))?;

    let config = update_instance_config(&inst_dir, |c| {
        c.icon_source = Some(format!("preset:{}", preset_key));
        c.icon_updated_at = Some(chrono::Utc::now().timestamp_millis());
        c.clone()
    })?;

    Ok(convert_disk_config_to_summary(&inst_dir, config))
}

#[tauri::command]
pub fn reset_instance_icon(instance_id: String) -> Result<InstanceSummaryDto, String> {
    let inst_dir = instance_root(&instance_id)?;
    if !inst_dir.is_dir() {
        return Err("E_INSTANCE_NOT_FOUND".into());
    }

    let target_icon = inst_dir.join("icon.png");
    if target_icon.is_file() {
        let _ = fs::remove_file(target_icon);
    }

    let config = update_instance_config(&inst_dir, |c| {
        c.icon_source = None;
        c.icon_updated_at = Some(chrono::Utc::now().timestamp_millis());
        c.clone()
    })?;

    Ok(convert_disk_config_to_summary(&inst_dir, config))
}

#[tauri::command]
pub fn open_instance_directory(instance_id: String, target: String) -> Result<(), String> {
    let base = instance_root(&instance_id)?;
    let mc_dir = base.join("minecraft");

    let path = match target.as_str() {
        "mods" => mc_dir.join("mods"),
        "coremods" => mc_dir.join("coremods"),
        "saves" => mc_dir.join("saves"),
        "screenshots" => mc_dir.join("screenshots"),
        "texturepacks" => mc_dir.join("texturepacks"),
        "shaderpacks" => mc_dir.join("shaderpacks"),
        "resourcepacks" => {
            if let Ok(config) = read_instance_config(&base) {
                let caps = VersionCapabilities::from_mc_version(&config.version);
                match caps.pack_folder_kind {
                    PackFolderKind::TexturePacks => mc_dir.join("texturepacks"),
                    PackFolderKind::ResourcePacks => mc_dir.join("resourcepacks"),
                    PackFolderKind::Hidden => mc_dir,
                }
            } else {
                mc_dir.join("resourcepacks")
            }
        }
        "minecraft" => mc_dir,
        _ => base.into_path_buf(),
    };

    if !path.exists() {
        let _ = fs::create_dir_all(&path);
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = std::process::Command::new("explorer");
        cmd.arg(&path);
        cmd.creation_flags(0x08000000);
        let _ = cmd.spawn();
    }
    Ok(())
}

fn toggle_folder_mod_state(mods_dir: &Path, filename: &str, enabled: bool) -> Result<(), String> {
    validate_safe_filename(filename)?;
    let current_path = mods_dir.join(filename);
    if !current_path.is_file() {
        return Err(format!("E_MOD_NOT_FOUND: {}", filename));
    }

    let target_name = if enabled {
        filename.strip_suffix(".disabled").unwrap_or(filename).to_string()
    } else if filename.ends_with(".disabled") {
        filename.to_string()
    } else {
        format!("{}.disabled", filename)
    };

    let target_path = mods_dir.join(&target_name);
    fs::rename(current_path, target_path).map_err(super::ctx("E_MOD_TOGGLE_FAILED"))?;
    Ok(())
}

fn scan_folder_mods(mods_dir: &Path) -> Result<Vec<ModFileDto>, String> {
    if !mods_dir.exists() {
        return Ok(Vec::new());
    }

    let entries = fs::read_dir(mods_dir).map_err(super::ctx("E_MODS_READ_FAILED"))?;
    let mut mods = Vec::new();
    for entry in entries.filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.is_file() {
            let filename = path
                .file_name()
                .map(|f| f.to_string_lossy().to_string())
                .unwrap_or_default();
            if is_mod_file(&filename) {
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                let enabled = !filename.ends_with(".disabled");
                mods.push(ModFileDto {
                    filename,
                    size_bytes: size,
                    enabled,
                });
            }
        }
    }
    mods.sort_by(|a, b| a.filename.cmp(&b.filename));
    Ok(mods)
}

#[tauri::command]
pub fn toggle_mod_state(instance_id: String, filename: String, enabled: bool) -> Result<(), String> {
    let mods_dir = instance_root(&instance_id)?
        .join("minecraft")
        .join("mods");
    toggle_folder_mod_state(&mods_dir, &filename, enabled)
}

#[tauri::command]
pub fn toggle_coremod_state(instance_id: String, filename: String, enabled: bool) -> Result<(), String> {
    let coremods_dir = instance_root(&instance_id)?
        .join("minecraft")
        .join("coremods");
    toggle_folder_mod_state(&coremods_dir, &filename, enabled)
}

#[tauri::command]
pub fn list_instance_mods(instance_id: String) -> Result<Vec<ModFileDto>, String> {
    let mods_dir = instance_root(&instance_id)?
        .join("minecraft")
        .join("mods");
    scan_folder_mods(&mods_dir)
}

#[tauri::command]
pub fn list_instance_coremods(instance_id: String) -> Result<Vec<ModFileDto>, String> {
    let coremods_dir = instance_root(&instance_id)?
        .join("minecraft")
        .join("coremods");
    scan_folder_mods(&coremods_dir)
}

/// Folder behind `mods`, `coremods`, `resourcepacks` or `shaderpacks`.
fn instance_files_dir(instance_id: &str, kind: &str) -> Result<PathBuf, String> {
    let base_dir = instance_root(instance_id)?;
    let mc_dir = base_dir.join("minecraft");
    match kind {
        "mods" | "coremods" | "shaderpacks" => Ok(mc_dir.join(kind)),
        "resourcepacks" => {
            let caps = VersionCapabilities::from_mc_version(&read_instance_config(&base_dir)?.version);
            Ok(match caps.pack_folder_kind {
                PackFolderKind::TexturePacks => mc_dir.join("texturepacks"),
                _ => mc_dir.join("resourcepacks"),
            })
        }
        _ => Err("E_FILE_KIND_INVALID".into()),
    }
}

/// Switches a `.zip` resource pack or shader pack on or off by renaming it to `.zip.disabled`. Allowed while the game runs.
#[tauri::command]
pub fn toggle_pack_state(instance_id: String, kind: String, filename: String, enabled: bool) -> Result<(), String> {
    validate_safe_id(&instance_id)?;
    if kind != "resourcepacks" && kind != "shaderpacks" {
        return Err("E_FILE_KIND_INVALID".into());
    }
    toggle_folder_mod_state(&instance_files_dir(&instance_id, &kind)?, &filename, enabled)
}

/// Permanently deletes the named entries of `mods`, `coremods`, `resourcepacks` or `shaderpacks`.
/// Refused while the game runs: it has these files open. Every name is tried; the first failure is returned.
#[tauri::command]
pub fn delete_instance_files(instance_id: String, kind: String, filenames: Vec<String>) -> Result<(), String> {
    validate_safe_id(&instance_id)?;
    let _lease = acquire_lease(&instance_id, Purpose::Other("files"))?;
    let dir = instance_files_dir(&instance_id, &kind)?;
    let mut first_err = None;
    for name in &filenames {
        validate_safe_filename(name)?;
        let path = dir.join(name);
        let result = if path.is_dir() { fs::remove_dir_all(&path) } else { fs::remove_file(&path) };
        if let Err(e) = result {
            // A name that is already gone counts as deleted.
            if e.kind() != std::io::ErrorKind::NotFound && first_err.is_none() {
                first_err = Some(format!("E_FILE_DELETE_FAILED: {}: {}", name, e));
            }
        }
    }
    first_err.map_or(Ok(()), Err)
}

fn scan_pack_folder(folder_path: &Path) -> Result<Vec<PackFileDto>, String> {
    if !folder_path.exists() {
        return Ok(Vec::new());
    }

    let entries = fs::read_dir(folder_path).map_err(super::ctx("E_RESOURCES_READ_FAILED"))?;
    let mut packs = Vec::new();
    for entry in entries.filter_map(|e| e.ok()) {
        let path = entry.path();
        let filename = path
            .file_name()
            .map(|f| f.to_string_lossy().to_string())
            .unwrap_or_default();
        if path.is_file() {
            let enabled = !filename.ends_with(".disabled");
            let is_zip = filename.strip_suffix(".disabled").unwrap_or(&filename).ends_with(".zip");
            if is_zip {
                let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
                let icon = focusite_core::mod_side::read_pack_icon(&path);
                packs.push(PackFileDto {
                    filename,
                    size_bytes: size,
                    is_directory: false,
                    icon,
                    enabled,
                });
            }
        } else if path.is_dir() {
            let icon = focusite_core::mod_side::read_pack_icon(&path);
            packs.push(PackFileDto {
                filename,
                size_bytes: 0,
                is_directory: true,
                icon,
                enabled: true,
            });
        }
    }
    packs.sort_by(|a, b| a.filename.cmp(&b.filename));
    Ok(packs)
}

#[tauri::command]
pub fn list_instance_resourcepacks(instance_id: String) -> Result<Vec<PackFileDto>, String> {
    let base_dir = instance_root(&instance_id)?;
    let config = read_instance_config(&base_dir)?;
    let caps = VersionCapabilities::from_mc_version(&config.version);

    let Some(pack_dir) = content_dir(&base_dir, &caps, ContentKind::Resourcepacks) else {
        return Ok(Vec::new());
    };

    scan_pack_folder(&pack_dir)
}

#[tauri::command]
pub fn list_instance_shaderpacks(instance_id: String) -> Result<Vec<PackFileDto>, String> {
    let base_dir = instance_root(&instance_id)?;
    let config = read_instance_config(&base_dir)?;
    let caps = VersionCapabilities::from_mc_version(&config.version);

    let Some(shader_dir) = content_dir(&base_dir, &caps, ContentKind::Shaderpacks) else {
        return Ok(Vec::new());
    };
    scan_pack_folder(&shader_dir)
}

#[tauri::command]
pub fn list_instance_screenshots(instance_id: String) -> Result<Vec<ScreenshotFileDto>, String> {
    let screenshots_dir = instance_root(&instance_id)?
        .join("minecraft")
        .join("screenshots");

    if !screenshots_dir.exists() {
        return Ok(Vec::new());
    }

    let entries = fs::read_dir(&screenshots_dir)
        .map_err(super::ctx("E_SCREENSHOTS_READ_FAILED"))?;

    let mut screenshots = Vec::new();
    for entry in entries.filter_map(|e| e.ok()) {
        let path = entry.path();
        if path.is_file() {
            if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
                let ext_lower = ext.to_lowercase();
                if ext_lower == "png" || ext_lower == "jpg" || ext_lower == "jpeg" || ext_lower == "webp" {
                    let name = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
                    let created_at = entry.metadata()
                        .and_then(|m| m.modified())
                        .ok()
                        .and_then(|t| {
                            let duration = t.duration_since(std::time::UNIX_EPOCH).ok()?;
                            Some(duration.as_secs().to_string())
                        })
                        .unwrap_or_default();
                    screenshots.push(ScreenshotFileDto {
                        name,
                        path: path.to_string_lossy().to_string(),
                        created_at,
                    });
                }
            }
        }
    }
    screenshots.sort_by(|a, b| b.name.cmp(&a.name));
    Ok(screenshots)
}

/// A screenshot inside `dir`: only a bare image file name is accepted, never a path.
fn screenshot_file(dir: &Path, file_name: &str) -> Result<PathBuf, String> {
    validate_safe_filename(file_name)?;
    let ext = Path::new(file_name).extension().and_then(|e| e.to_str()).unwrap_or_default().to_lowercase();
    if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "webp") {
        return Err("E_SCREENSHOT_NOT_FOUND".into());
    }
    Ok(dir.join(file_name))
}

fn screenshots_dir(instance_id: &str) -> Result<PathBuf, String> {
    Ok(instance_root(instance_id)?.join("minecraft").join("screenshots"))
}

/// Opens one screenshot in the system's default image viewer.
#[tauri::command]
pub fn open_instance_screenshot(instance_id: String, file_name: String) -> Result<(), String> {
    let path = screenshot_file(&screenshots_dir(&instance_id)?, &file_name)?;
    if !path.is_file() {
        return Err("E_SCREENSHOT_NOT_FOUND".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = std::process::Command::new("explorer");
        cmd.arg(&path);
        cmd.creation_flags(0x08000000);
        let _ = cmd.spawn();
    }
    Ok(())
}

/// Deletes one screenshot. Taking screenshots is part of playing, so unlike mods this does not need the instance idle.
#[tauri::command]
pub fn delete_instance_screenshot(instance_id: String, file_name: String) -> Result<(), String> {
    let path = screenshot_file(&screenshots_dir(&instance_id)?, &file_name)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        // Already gone counts as deleted.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("E_FILE_DELETE_FAILED: {}: {}", file_name, e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A name from outside must reach the instances folder only through `instance_root`, which validates it.
    #[test]
    fn instance_folders_are_only_joined_through_instance_root() {
        // These files use the whole instances folder (list, create, import, move), never one instance's path.
        const WHOLE_FOLDER: [&str; 5] = ["instance.rs", "instance_transfer.rs", "launcher_import.rs", "modpack.rs", "settings.rs"];
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src").join("commands");
        for entry in fs::read_dir(dir).unwrap().flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.ends_with(".rs") {
                continue;
            }
            let src = fs::read_to_string(entry.path()).unwrap();
            let squeezed: String = src.split_whitespace().collect();
            assert!(!squeezed.contains(concat!("get_instances_dir", "().join(")), "{name} joins the instances folder by hand");
            if !WHOLE_FOLDER.contains(&name.as_str()) {
                assert!(!src.contains("get_instances_dir()"), "{name} must use instance_root");
            }
        }
    }

    #[test]
    fn test_validate_safe_id() {
        assert!(validate_safe_id("vanilla-1-21-4").is_ok());
        assert!(validate_safe_id("Fabric Survival 1.20").is_ok());
        assert!(validate_safe_id("冒險生存 (2)").is_ok());

        // Attacks
        assert!(validate_safe_id("../attack").is_err());
        assert!(validate_safe_id("..\\attack").is_err());
        assert!(validate_safe_id("/root").is_err());
        assert!(validate_safe_id("").is_err());
        assert!(validate_safe_id("World:Test").is_err());
    }

    #[test]
    fn test_validate_safe_filename() {
        assert!(validate_custom_jar_name("my-loader.JAR").is_ok());
        let dir = std::env::temp_dir().join(format!("fc_jar_test_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let jar = dir.join("client.jar");
        {
            use std::io::Write;
            let mut zw = zip::ZipWriter::new(fs::File::create(&jar).unwrap());
            zw.start_file("version.json", zip::write::SimpleFileOptions::default()).unwrap();
            zw.write_all(br#"{"id":"1.20.1","name":"1.20.1"}"#).unwrap();
            zw.finish().unwrap();
        }
        assert_eq!(read_jar_mc_version(&jar).unwrap(), "1.20.1");
        let empty = dir.join("empty.jar");
        zip::ZipWriter::new(fs::File::create(&empty).unwrap()).finish().unwrap();
        assert!(read_jar_mc_version(&empty).is_err());
        let _ = fs::remove_dir_all(&dir);
        assert!(validate_custom_jar_name("../evil.jar").is_err());
        assert!(validate_custom_jar_name("a\\b.jar").is_err());
        assert!(validate_custom_jar_name("notajar.txt").is_err());
        assert!(validate_custom_jar_name(".hidden.jar").is_err());
        assert!(validate_safe_filename("jei-1.20.1.jar").is_ok());
        assert!(validate_safe_filename("OptiFine.jar.disabled").is_ok());
        assert!(validate_safe_filename("../escape.jar").is_err());
        assert!(validate_safe_filename("..\\escape.jar").is_err());
        assert!(validate_safe_filename("/root/a.jar").is_err());
        assert!(validate_safe_filename("").is_err());
    }

    #[test]
    fn test_unique_folder_name_never_reuses_a_folder() {
        let base = std::env::temp_dir().join(format!("fc_uniq_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(base.join("Pack")).unwrap();
        assert_eq!(unique_folder_name(&base, "Pack").unwrap(), "Pack (2)");
        fs::create_dir_all(base.join("Pack (2)")).unwrap();
        assert_eq!(unique_folder_name(&base, "Pack").unwrap(), "Pack (3)");
        assert_eq!(unique_folder_name(&base, "Other").unwrap(), "Other");
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn test_update_instance_config_and_mod_count_cache() {
        let dir = std::env::temp_dir().join(format!("fc_upd_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join("mods")).unwrap();
        write_instance_config(&dir, &new_disk_config("x", "X", "1.20.1", "Vanilla", None)).unwrap();
        update_instance_config(&dir, |c| c.max_memory_mb = 8192).unwrap();
        assert_eq!(read_instance_config(&dir).unwrap().max_memory_mb, 8192);

        assert_eq!(count_mods(&dir.join("mods")), 0);
        fs::write(dir.join("mods").join("a.jar"), "x").unwrap();
        assert_eq!(count_mods(&dir.join("mods")), 1, "a new file invalidates the cached count");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_damaged_config_is_not_a_valid_config() {
        let dir = std::env::temp_dir().join(format!("fc_bad_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(INSTANCE_CONFIG_FILE), "{ not json").unwrap();
        assert!(read_instance_config(&dir).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_other_launcher_files_are_never_read() {
        let dir = std::env::temp_dir().join(format!("fc_cfg_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let cfg = new_disk_config("x", "X", "1.20.1", "Fabric", Some("0.15".into()));
        let json = serde_json::to_string(&cfg).unwrap();

        // Neither a Prism INI nor older JSON file names count as our config.
        fs::write(dir.join("instance.cfg"), "[General]\nname=Prism pack\n").unwrap();
        fs::write(dir.join("instance.json"), &json).unwrap();
        assert!(read_instance_config(&dir).is_err());
        assert!(!dir.join(INSTANCE_CONFIG_FILE).exists());

        write_instance_config(&dir, &cfg).unwrap();
        assert_eq!(read_instance_config(&dir).unwrap().version, "1.20.1");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_instance_folder_structure_contract() {
        let temp_dir = std::env::temp_dir().join(format!("focusite_test_inst_{}", uuid::Uuid::new_v4()));
        let _ = fs::create_dir_all(&temp_dir);

        let inst_name = "Epic World 1.21";
        let sanitized = sanitize_folder_name(inst_name);
        assert_eq!(sanitized, "Epic World 1.21");

        let inst_dir = temp_dir.join(&sanitized);
        let game_dir = inst_dir.join("minecraft");
        fs::create_dir_all(game_dir.join("mods")).unwrap();
        fs::create_dir_all(game_dir.join("saves")).unwrap();

        // Write the instance config
        let cfg = InstanceDiskConfig {
            id: sanitized.clone(),
            name: inst_name.into(),
            version: "1.21.4".into(),
            loader: "Vanilla".into(),
            loader_version: None,
            description: Some("測試冒險世界".into()),
            is_favorite: false,
            created_at: 1000,
            last_played_at: None,
            show_log_on_launch: false,
            window_width: None,
            window_height: None,
            min_memory_mb: 1024,
            max_memory_mb: 4096,
            java_path: None,
            jvm_args: default_jvm_args(),
            icon_source: None,
            icon_updated_at: None,
            background_source: None,
            group: None,
            custom_jvm_args: None,
            environment_vars: None,
            custom_game_args: None,
            total_play_time_ms: 0,
        };
        fs::write(inst_dir.join(INSTANCE_CONFIG_FILE), serde_json::to_string(&cfg).unwrap()).unwrap();

        // Verify structure: <instance_name>/minecraft/ & focusite-instance.json
        assert!(inst_dir.join("minecraft").is_dir());
        assert!(inst_dir.join(INSTANCE_CONFIG_FILE).is_file());
        assert!(!inst_dir.join(".minecraft").exists());

        // Cleanup
        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn newer_instance_config_is_refused_not_overwritten() {
        let dir = std::env::temp_dir().join(format!("focusite_test_schema_{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        write_instance_config(&dir, &new_disk_config("x", "X", "1.20.1", "Vanilla", None)).unwrap();
        let written = fs::read_to_string(dir.join(INSTANCE_CONFIG_FILE)).unwrap();
        assert!(written.contains("\"schemaVersion\": 1"));
        assert!(read_instance_config(&dir).is_ok());

        fs::write(dir.join(INSTANCE_CONFIG_FILE), written.replace("\"schemaVersion\": 1", "\"schemaVersion\": 2")).unwrap();
        assert!(read_instance_config(&dir).unwrap_err().starts_with("E_SCHEMA_TOO_NEW"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_update_settings_and_duplicate() {
        let temp_dir = std::env::temp_dir().join(format!("focusite_test_dupl_{}", uuid::Uuid::new_v4()));
        let _ = fs::create_dir_all(&temp_dir);

        let inst_dir = temp_dir.join("Original");
        let mc_dir = inst_dir.join("minecraft");
        fs::create_dir_all(mc_dir.join("mods")).unwrap();
        fs::create_dir_all(mc_dir.join("coremods")).unwrap();
        fs::write(mc_dir.join("mods").join("sample.jar"), b"jar content").unwrap();

        let cfg = InstanceDiskConfig {
            id: "Original".into(),
            name: "Original World".into(),
            version: "1.5.2".into(),
            loader: "Forge".into(),
            loader_version: Some("7.8.1".into()),
            description: None,
            is_favorite: false,
            created_at: 1000,
            last_played_at: None,
            show_log_on_launch: true,
            window_width: None,
            window_height: None,
            min_memory_mb: 512,
            max_memory_mb: 2048,
            java_path: Some("C:/java8/bin/java.exe".into()),
            jvm_args: vec!["-XX:+UseG1GC".into()],
            icon_source: None,
            icon_updated_at: None,
            background_source: None,
            group: None,
            custom_jvm_args: None,
            environment_vars: None,
            custom_game_args: None,
            total_play_time_ms: 0,
        };
        write_instance_config(&inst_dir, &cfg).unwrap();

        // Verify conversion to summary with VersionCapabilities
        let summary = convert_disk_config_to_summary(&inst_dir, cfg);
        assert_eq!(summary.max_memory_mb, 2048);
        assert_eq!(summary.capabilities.pack_folder_kind, PackFolderKind::TexturePacks);
        assert_eq!(summary.capabilities.mods_tab_mode, focusite_core::instance::ModsTabMode::LegacyDualNav);
        assert!(summary.capabilities.supports_shaderpacks);

        // Test duplicate directory copying
        let copy_dir = temp_dir.join("Original (複製)");
        copy_dir_recursive_with_hardlink(&inst_dir, &copy_dir).unwrap();
        assert!(copy_dir.join("minecraft").join("mods").join("sample.jar").is_file());

        let _ = fs::remove_dir_all(&temp_dir);
    }
}

#[cfg(test)]
mod screenshot_tests {
    use super::*;

    #[test]
    fn screenshot_file_accepts_only_bare_image_names() {
        let dir = Path::new("shots");
        assert_eq!(screenshot_file(dir, "2026-01-01_12.00.00.png").unwrap(), dir.join("2026-01-01_12.00.00.png"));
        assert!(screenshot_file(dir, "a.JPG").is_ok());
        assert!(screenshot_file(dir, "../a.png").is_err());
        assert!(screenshot_file(dir, r"sub\a.png").is_err());
        assert_eq!(screenshot_file(dir, "notes.txt"), Err("E_SCREENSHOT_NOT_FOUND".to_string()));
        assert!(screenshot_file(dir, "").is_err());
    }
}
