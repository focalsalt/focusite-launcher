//! Local-file fallback for hosts with no usable OS credential store (a Linux desktop without a Secret
//! Service). Values sit in a file only the user can read, so they are protected by file permissions alone.
// Only reached off Windows, but built (and tested) everywhere.
#![cfg_attr(windows, allow(dead_code))]

use crate::AuthError;
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};

/// Takes an exclusive lock on `<path>.lock` and holds it until the returned file is dropped. It makes
/// read-modify-write cycles safe against other threads and other launcher processes.
pub(crate) fn lock(path: &Path) -> Result<std::fs::File, AuthError> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| err(format!("cannot create directory: {e}")))?;
    }
    let mut name = path.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(".lock");
    let file = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(path.with_file_name(name))
        .map_err(|e| err(format!("cannot open lock file: {e}")))?;
    file.lock().map_err(|e| err(format!("cannot lock file: {e}")))?;
    Ok(file)
}

fn err(msg: impl std::fmt::Display) -> AuthError {
    AuthError::CredentialError(format!("Credential file fallback: {msg}"))
}

fn default_path() -> Result<PathBuf, AuthError> {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
        .ok_or_else(|| err("no config directory (HOME is not set)"))?;
    Ok(base.join("focusite_launcher").join("credentials.json"))
}

fn load(path: &Path) -> Result<BTreeMap<String, String>, AuthError> {
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| err(format!("file is corrupt: {e}"))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(e) => Err(err(format!("cannot read file: {e}"))),
    }
}

fn save(path: &Path, map: &BTreeMap<String, String>) -> Result<(), AuthError> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| err(format!("cannot create directory: {e}")))?;
    }
    let tmp = path.with_extension("tmp");
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
    let json = serde_json::to_vec(map).map_err(err)?;
    opts.open(&tmp)
        .and_then(|mut f| f.write_all(&json).and_then(|_| f.sync_all()))
        // Rename is atomic, so a crash never leaves a half-written credential file.
        .and_then(|_| std::fs::rename(&tmp, path))
        .map_err(|e| err(format!("cannot write file: {e}")))
}

// A read needs no lock: the file is replaced by a rename, so it is always whole.
fn read_at(path: &Path, name: &str) -> Result<Option<String>, AuthError> {
    Ok(load(path)?.get(name).cloned())
}

fn write_at(path: &Path, name: &str, value: &str) -> Result<(), AuthError> {
    let _guard = lock(path)?;
    let mut map = load(path)?;
    map.insert(name.into(), value.into());
    save(path, &map)
}

fn delete_at(path: &Path, name: &str) -> Result<(), AuthError> {
    let _guard = lock(path)?;
    let mut map = load(path)?;
    if map.remove(name).is_some() {
        save(path, &map)?;
    }
    Ok(())
}

pub(crate) fn read(name: &str) -> Result<Option<String>, AuthError> {
    read_at(&default_path()?, name)
}

pub(crate) fn write(name: &str, value: &str) -> Result<(), AuthError> {
    write_at(&default_path()?, name, value)
}

pub(crate) fn delete(name: &str) -> Result<(), AuthError> {
    delete_at(&default_path()?, name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file() -> PathBuf {
        std::env::temp_dir().join(format!("focusite_fs_{}", uuid::Uuid::new_v4())).join("credentials.json")
    }

    #[test]
    fn roundtrip_and_delete() {
        let p = temp_file();
        assert_eq!(read_at(&p, "a").unwrap(), None);
        write_at(&p, "a", "1").unwrap();
        write_at(&p, "b", "2").unwrap();
        assert_eq!(read_at(&p, "a").unwrap().as_deref(), Some("1"));
        delete_at(&p, "a").unwrap();
        assert_eq!(read_at(&p, "a").unwrap(), None);
        assert_eq!(read_at(&p, "b").unwrap().as_deref(), Some("2"));
        delete_at(&p, "missing").unwrap();
        let _ = std::fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn corrupt_file_is_an_error_not_an_empty_store() {
        let p = temp_file();
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(&p, b"not json").unwrap();
        assert!(read_at(&p, "a").is_err());
        assert!(write_at(&p, "a", "1").is_err(), "must not overwrite a file it cannot parse");
        let _ = std::fs::remove_dir_all(p.parent().unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn file_is_private_to_the_user() {
        use std::os::unix::fs::PermissionsExt;
        let p = temp_file();
        write_at(&p, "a", "1").unwrap();
        assert_eq!(std::fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600);
        let _ = std::fs::remove_dir_all(p.parent().unwrap());
    }
}
