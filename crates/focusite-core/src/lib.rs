//! Focusite Core: Minecraft manifest parsing, JVM argument building, and process management.

pub mod args;
pub mod hash;
pub mod instance;
pub mod installer;
pub mod instance_config;
pub mod instance_path;
pub mod java;
pub mod lease;
pub mod limits;
pub mod manifest;
pub mod mod_side;
pub mod process;
pub mod server;
pub mod slp;
pub mod versioned_file;
pub mod world;

/// A file next to the exe that makes the launcher keep everything in the exe's folder.
const PORTABLE_MARKER: &str = "portable.flag";

/// The exe's folder when it holds the portable marker.
fn portable_root_of(exe: &std::path::Path) -> Option<std::path::PathBuf> {
    let dir = exe.parent()?;
    dir.join(PORTABLE_MARKER).is_file().then(|| dir.to_path_buf())
}

fn portable_root() -> Option<std::path::PathBuf> {
    portable_root_of(&std::env::current_exe().ok()?)
}

/// Focusite's storage directory (not created). Portable build: the exe's folder. Otherwise the
/// platform's data folder: %APPDATA%/focusite_launcher, ~/Library/Application Support/net.focalsalt.FocusiteLauncher,
/// or $XDG_DATA_HOME (default ~/.local/share)/focusite-launcher.
pub fn app_data_path() -> std::path::PathBuf {
    if let Some(root) = portable_root() {
        return root;
    }
    let name = if cfg!(windows) {
        "focusite_launcher"
    } else if cfg!(target_os = "macos") {
        "net.focalsalt.FocusiteLauncher"
    } else {
        "focusite-launcher"
    };
    dirs::data_dir().unwrap_or_else(|| std::path::PathBuf::from(".")).join(name)
}

/// Where new instances go until the user picks a folder (not created). Portable build: `instances`
/// next to the exe. Windows: Documents/My Games/FocusiteLauncher/instances. Elsewhere: ~/FocusiteLauncher/instances.
pub fn default_instances_path() -> std::path::PathBuf {
    if let Some(root) = portable_root() {
        return root.join("instances");
    }
    let base = if cfg!(windows) {
        dirs::document_dir().map(|d| d.join("My Games"))
    } else {
        dirs::home_dir()
    };
    match base {
        Some(b) => b.join("FocusiteLauncher").join("instances"),
        None => app_data_path().join("instances"),
    }
}

pub use args::{build_launch_arguments, LaunchContext, QuickPlayTarget};
pub use server::{read_servers_dat, write_servers_dat, ServerEntry};
pub use slp::{ping_minecraft_server, ServerPingResult};
pub use world::{backup_world, path_is_inside_world, delete_world, list_instance_worlds, parse_level_dat, rename_world, WorldSummary};

/// HTTP client for metadata requests. Connect and read time limits only: a total limit would fail
/// the large version manifest on a slow connection even while data keeps arriving.
pub(crate) fn http_client() -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .user_agent(concat!("Focusite-Launcher/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(std::time::Duration::from_secs(15))
        .read_timeout(std::time::Duration::from_secs(30))
        .build()
}

#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Network error: {0}")]
    Network(#[from] reqwest::Error),

    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Invalid manifest: {0}")]
    InvalidManifest(String),

    #[error("Resource not found: {0}")]
    NotFound(String),

    #[error("Java runtime not found: {0}")]
    JavaNotFound(String),
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_root_needs_the_marker_next_to_the_exe() {
        let dir = std::env::temp_dir().join(format!("focusite_portable_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("focusite.exe");
        assert_eq!(portable_root_of(&exe), None);
        std::fs::write(dir.join(PORTABLE_MARKER), b"").unwrap();
        assert_eq!(portable_root_of(&exe), Some(dir.clone()));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn default_paths_end_where_expected() {
        assert!(default_instances_path().ends_with("instances"));
        let name = app_data_path().file_name().unwrap().to_string_lossy().to_string();
        if cfg!(windows) {
            assert_eq!(name, "focusite_launcher");
        } else if cfg!(target_os = "macos") {
            assert_eq!(name, "net.focalsalt.FocusiteLauncher");
        } else {
            assert_eq!(name, "focusite-launcher");
        }
    }

    #[test]
    fn test_core_error_formatting() {
        let err = CoreError::InvalidManifest("corrupted json".into());
        assert_eq!(err.to_string(), "Invalid manifest: corrupted json");

        let java_err = CoreError::JavaNotFound("Java 21 required".into());
        assert_eq!(java_err.to_string(), "Java runtime not found: Java 21 required");
    }
}
