//! The per-instance config file `focusite-instance.json`: its shape, and reading, writing and updating
//! it under one lock. Defaults that come from the user's launcher settings are passed in by the caller.
//!
//! Read-modify-write cycles go through `update_instance_config` (or `lock_configs` when done by hand);
//! the lock is not re-entrant, so code that holds it must not call `update_instance_config`.

use crate::versioned_file::{atomic_write, check_schema, to_versioned_json};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// Config file owned by this launcher. Other launchers (Prism, MultiMC) use `instance.cfg` for their own
/// INI files, so ours must not share that name.
pub const INSTANCE_CONFIG_FILE: &str = "focusite-instance.json";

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

pub fn read_instance_config(instance_dir: &Path) -> Result<InstanceDiskConfig, String> {
    let cfg_path = instance_dir.join(INSTANCE_CONFIG_FILE);
    if !cfg_path.is_file() {
        return Err("E_INSTANCE_NOT_SETUP".into());
    }
    let content = std::fs::read_to_string(&cfg_path).map_err(|e| format!("E_INSTANCE_CONFIG_UNREADABLE: {e}"))?;
    check_schema(&content, INSTANCE_CONFIG_FILE)?;
    serde_json::from_str(&content).map_err(|e| format!("E_INSTANCE_CONFIG_CORRUPT: {}: {}", INSTANCE_CONFIG_FILE, e))
}

pub fn write_instance_config(instance_dir: &Path, config: &InstanceDiskConfig) -> Result<(), String> {
    let cfg_path = instance_dir.join(INSTANCE_CONFIG_FILE);
    let json = to_versioned_json(config).map_err(|e| format!("E_INSTANCE_CONFIG_WRITE_FAILED: {}: {}", INSTANCE_CONFIG_FILE, e))?;
    atomic_write(&cfg_path, json.as_bytes())
        .map_err(|e| format!("E_INSTANCE_CONFIG_WRITE_FAILED: {}: {}", INSTANCE_CONFIG_FILE, e))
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

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("fc_instance_config_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_written_config_reads_back_with_its_schema_version() {
        let dir = temp_dir();
        let mut cfg = new_disk_config("a", "Alpha", "1.20.1", "Fabric", Some("0.16.9".into()));
        cfg.group = Some("g".into());
        write_instance_config(&dir, &cfg).unwrap();
        let raw = std::fs::read_to_string(dir.join(INSTANCE_CONFIG_FILE)).unwrap();
        assert!(raw.contains("\"schemaVersion\""));
        let back = read_instance_config(&dir).unwrap();
        assert_eq!((back.id.as_str(), back.name.as_str(), back.loader_version.as_deref(), back.group.as_deref()), ("a", "Alpha", Some("0.16.9"), Some("g")));
        assert_eq!(back.created_at, cfg.created_at);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_missing_file_means_the_folder_is_not_set_up() {
        let dir = temp_dir();
        assert_eq!(read_instance_config(&dir).unwrap_err(), "E_INSTANCE_NOT_SETUP");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_broken_file_is_reported_as_corrupt_and_a_newer_one_as_too_new() {
        let dir = temp_dir();
        std::fs::write(dir.join(INSTANCE_CONFIG_FILE), "{ not json").unwrap();
        assert!(read_instance_config(&dir).unwrap_err().starts_with("E_INSTANCE_CONFIG_CORRUPT: focusite-instance.json"));
        std::fs::write(dir.join(INSTANCE_CONFIG_FILE), r#"{"schemaVersion":999}"#).unwrap();
        assert!(read_instance_config(&dir).unwrap_err().starts_with("E_SCHEMA_TOO_NEW: focusite-instance.json"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_minimal_file_gets_the_default_memory_and_jvm_arguments() {
        let dir = temp_dir();
        std::fs::write(
            dir.join(INSTANCE_CONFIG_FILE),
            r#"{"id":"a","name":"A","version":"1.20.1","loader":"Vanilla","created_at":1}"#,
        )
        .unwrap();
        let cfg = read_instance_config(&dir).unwrap();
        assert_eq!((cfg.min_memory_mb, cfg.max_memory_mb), (default_min_memory(), default_max_memory()));
        assert_eq!(cfg.jvm_args, default_jvm_args());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn writing_into_a_missing_folder_fails_with_the_write_code() {
        let dir = temp_dir().join("gone");
        let cfg = new_disk_config("a", "A", "1.20.1", "Vanilla", None);
        assert!(write_instance_config(&dir, &cfg).unwrap_err().starts_with("E_INSTANCE_CONFIG_WRITE_FAILED: focusite-instance.json"));
    }

    #[test]
    fn update_persists_the_change_and_returns_what_the_closure_returns() {
        let dir = temp_dir();
        write_instance_config(&dir, &new_disk_config("a", "A", "1.20.1", "Vanilla", None)).unwrap();
        let old = update_instance_config(&dir, |c| std::mem::replace(&mut c.name, "B".into())).unwrap();
        assert_eq!(old, "A");
        assert_eq!(read_instance_config(&dir).unwrap().name, "B");
        assert_eq!(update_instance_config(&temp_dir(), |_| ()).unwrap_err(), "E_INSTANCE_NOT_SETUP");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn concurrent_updates_do_not_lose_each_other() {
        let dir = temp_dir();
        write_instance_config(&dir, &new_disk_config("a", "A", "1.20.1", "Vanilla", None)).unwrap();
        let threads: Vec<_> = (0..8)
            .map(|_| {
                let dir = dir.clone();
                std::thread::spawn(move || {
                    for _ in 0..10 {
                        update_instance_config(&dir, |c| c.total_play_time_ms += 1).unwrap();
                    }
                })
            })
            .collect();
        for t in threads {
            t.join().unwrap();
        }
        assert_eq!(read_instance_config(&dir).unwrap().total_play_time_ms, 80);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
