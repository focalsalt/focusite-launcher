//! Tauri commands for Minecraft world saves management (NBT reading, rename, backup, delete).

use std::path::PathBuf;
use tauri::command;
use focusite_core::world::{
    backup_world, path_is_inside_world, delete_world, delete_world_datapack, list_instance_worlds, list_world_datapacks,
    rename_world, world_datapacks_dir, world_in_use, DatapackEntry, WorldSummary,
};
use super::instance::{instance_root, validate_safe_id};

// Listing parses every level.dat, deleting and zipping can touch gigabytes: all run off the main thread.
#[command]
pub async fn list_instance_worlds_cmd(instance_id: String) -> Result<Vec<WorldSummary>, String> {
    super::blocking(move || list_worlds(instance_id)).await
}

fn list_worlds(instance_id: String) -> Result<Vec<WorldSummary>, String> {
    // Read-only listing is safe while the game is running.
    let instance_dir = instance_root(&instance_id)?;
    if !instance_dir.is_dir() {
        return Err(format!("E_INSTANCE_NOT_FOUND: {}", instance_id));
    }

    list_instance_worlds(&instance_dir).map_err(super::ctx("E_WORLDS_READ_FAILED"))
}

#[command]
pub fn rename_instance_world_cmd(
    instance_id: String,
    folder_name: String,
    new_name: String,
) -> Result<(), String> {
    validate_safe_id(&instance_id)?;
    let _lease = super::instance::acquire_lease(&instance_id, focusite_core::lease::Purpose::Other("world"))?;
    let instance_dir = instance_root(&instance_id)?;
    rename_world(&instance_dir, &folder_name, &new_name).map_err(super::ctx("E_WORLD_RENAME_FAILED"))
}

#[command]
pub async fn delete_instance_world_cmd(instance_id: String, folder_name: String) -> Result<(), String> {
    super::blocking(move || delete_world_blocking(instance_id, folder_name)).await
}

fn delete_world_blocking(instance_id: String, folder_name: String) -> Result<(), String> {
    validate_safe_id(&instance_id)?;
    let _lease = super::instance::acquire_lease(&instance_id, focusite_core::lease::Purpose::Other("world"))?;
    let instance_dir = instance_root(&instance_id)?;
    delete_world(&instance_dir, &folder_name).map_err(super::ctx("E_WORLD_DELETE_FAILED"))
}

/// Where the save dialog for a world backup starts: a folder of the launcher (outside every world), with a name
/// made from the world's and the time. The folder is created. A world cannot be backed up into its own folder
/// (each backup would pack the older ones), so the dialog must not start there.
#[command]
pub async fn world_backup_default_path(instance_id: String, world_name: String) -> Result<String, String> {
    super::blocking(move || world_backup_default_path_in(&super::get_app_data_dir(), &instance_id, &world_name)).await
}

fn world_backup_default_path_in(app_data: &std::path::Path, instance_id: &str, world_name: &str) -> Result<String, String> {
    validate_safe_id(instance_id)?;
    let dir = app_data.join("backups").join(instance_id);
    std::fs::create_dir_all(&dir).map_err(super::ctx("E_BACKUP_NO_FOLDER"))?;
    let name = focusite_core::instance::sanitize_folder_name(world_name);
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    Ok(dir.join(format!("{name}_backup_{stamp}.zip")).to_string_lossy().to_string())
}

#[command]
pub async fn backup_instance_world_cmd(
    instance_id: String,
    folder_name: String,
    target_zip_path: String,
) -> Result<(), String> {
    super::blocking(move || backup_world_blocking(instance_id, folder_name, target_zip_path)).await
}

fn backup_world_blocking(instance_id: String, folder_name: String, target_zip_path: String) -> Result<(), String> {
    validate_safe_id(&instance_id)?;
    let _lease = super::instance::acquire_lease(&instance_id, focusite_core::lease::Purpose::Other("world"))?;

    let trimmed_path = target_zip_path.trim();
    if trimmed_path.is_empty() {
        return Err("E_BACKUP_PATH_EMPTY".into());
    }
    if !trimmed_path.to_lowercase().ends_with(".zip") {
        return Err("E_BACKUP_NOT_ZIP".into());
    }
    if trimmed_path.contains("..") {
        return Err("E_BACKUP_PATH_TRAVERSAL".into());
    }

    let output_zip = PathBuf::from(trimmed_path);
    if output_zip.exists() {
        return Err("E_BACKUP_EXISTS".into());
    }
    if let Some(parent) = output_zip.parent() {
        if !parent.as_os_str().is_empty() && !parent.is_dir() {
            return Err("E_BACKUP_NO_FOLDER".into());
        }
    }

    let instance_dir = instance_root(&instance_id)?;
    // A backup saved inside the world would be packed into every later backup.
    if path_is_inside_world(&instance_dir, &folder_name, &output_zip).unwrap_or(false) {
        return Err("E_BACKUP_INSIDE_WORLD".into());
    }
    backup_world(&instance_dir, &folder_name, &output_zip).map_err(super::ctx("E_BACKUP_FAILED"))
}

#[command]
pub async fn list_world_datapacks_cmd(instance_id: String, folder_name: String) -> Result<Vec<DatapackEntry>, String> {
    super::blocking(move || {
        // Read-only listing is safe while the game is running.
        let instance_dir = instance_root(&instance_id)?;
        list_world_datapacks(&instance_dir, &folder_name).map_err(super::ctx("E_DATAPACKS_READ_FAILED"))
    })
    .await
}

#[command]
pub async fn delete_world_datapack_cmd(
    instance_id: String,
    folder_name: String,
    pack_name: String,
) -> Result<(), String> {
    super::blocking(move || {
        let instance_dir = instance_root(&instance_id)?;
        // While the game runs only the world it has open is off limits; no lease, since the game holds it.
        let _lease = if super::instance::is_game_running(&instance_id) {
            if world_in_use(&instance_dir, &folder_name).map_err(super::ctx("E_DATAPACK_DELETE_FAILED"))? {
                return Err("E_WORLD_IN_USE".into());
            }
            None
        } else {
            Some(super::instance::acquire_lease(&instance_id, focusite_core::lease::Purpose::Other("world"))?)
        };
        delete_world_datapack(&instance_dir, &folder_name, &pack_name).map_err(super::ctx("E_DATAPACK_DELETE_FAILED"))
    })
    .await
}

#[command]
pub fn open_world_datapacks_dir_cmd(instance_id: String, folder_name: String) -> Result<(), String> {
    let instance_dir = instance_root(&instance_id)?;
    let dir = world_datapacks_dir(&instance_dir, &folder_name).map_err(super::ctx("E_DATAPACKS_FOLDER_MISSING"))?;
    let _ = std::fs::create_dir_all(&dir);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = std::process::Command::new("explorer");
        cmd.arg(&dir);
        cmd.creation_flags(0x08000000);
        let _ = cmd.spawn();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_world_commands_safety_id_validation() {
        assert!(list_worlds("../malicious".into()).is_err());
        assert!(rename_instance_world_cmd("../bad".into(), "world".into(), "new".into()).is_err());
        assert!(delete_world_blocking("bad/id".into(), "world".into()).is_err());
    }

    #[test]
    fn default_backup_path_is_outside_the_instance_and_safe() {
        let app = std::env::temp_dir().join(format!("fc_bkp_{}", uuid::Uuid::new_v4()));
        let p = world_backup_default_path_in(&app, "inst1", "My: World/<1>").unwrap();
        let p = std::path::PathBuf::from(p);
        assert!(p.starts_with(app.join("backups").join("inst1")), "{p:?}");
        assert!(p.parent().unwrap().is_dir(), "the folder is created");
        let file = p.file_name().unwrap().to_string_lossy().to_string();
        assert!(file.ends_with(".zip") && file.contains("_backup_"), "{file}");
        assert!(!file.contains(['/', '\\', ':', '<', '>']), "{file}");
        assert!(world_backup_default_path_in(&app, "../x", "W").is_err());
        let _ = std::fs::remove_dir_all(app);
    }

    #[test]
    fn test_backup_instance_world_path_validation() {
        assert!(backup_world_blocking("inst1".into(), "w1".into(), "target.exe".into()).is_err());
        assert!(backup_world_blocking("inst1".into(), "w1".into(), "../escape.zip".into()).is_err());

        // Existing file overwrite rejection
        let temp_existing = std::env::temp_dir().join(format!("existing_backup_{}.zip", uuid::Uuid::new_v4()));
        std::fs::write(&temp_existing, b"dummy").unwrap();
        assert!(backup_world_blocking(
            "inst1".into(),
            "w1".into(),
            temp_existing.to_string_lossy().to_string()
        ).is_err());
        let _ = std::fs::remove_file(temp_existing);
    }
}
