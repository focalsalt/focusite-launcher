//! Login tokens and API keys, kept together in one file in the app data folder.
//!
//! The file is encrypted by the OS: DPAPI on Windows, an AES key held in the OS keychain elsewhere
//! (see `dpapi`). One file means no per-entry size limit and no entries scattered through the
//! Windows Credential Manager.

use crate::{dpapi, AuthError};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Name of the keychain entry that holds the encryption key off Windows.
pub const SERVICE_NAME: &str = "net.focalsalt.FocusiteLauncher";

fn err(msg: impl std::fmt::Display) -> AuthError {
    AuthError::CredentialError(format!("Credential file: {msg}"))
}

fn default_path() -> PathBuf {
    focusite_core::app_data_path().join("credentials.dat")
}

fn load(path: &Path) -> Result<BTreeMap<String, String>, AuthError> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(e) => return Err(err(format!("cannot read file: {e}"))),
    };
    let json = dpapi::decrypt_account_data(&bytes)?;
    serde_json::from_str(&json).map_err(|e| err(format!("file is corrupt: {e}")))
}

fn save(path: &Path, map: &BTreeMap<String, String>) -> Result<(), AuthError> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| err(format!("cannot create directory: {e}")))?;
    }
    let json = serde_json::to_string(map).map_err(err)?;
    let bytes = dpapi::encrypt_account_data(&json)?;
    focusite_core::versioned_file::atomic_write(path, &bytes).map_err(|e| err(format!("cannot write file: {e}")))
}

// A read needs no lock: the file is replaced by a rename, so it is always whole.
fn get_at(path: &Path, name: &str) -> Result<Option<String>, AuthError> {
    Ok(load(path)?.get(name).cloned())
}

// Writes take a file lock, so two threads or two launcher processes cannot overwrite each other's change.
fn set_at(path: &Path, name: &str, value: &str) -> Result<(), AuthError> {
    let _guard = crate::file_store::lock(path)?;
    // A file that cannot be read is an error, never an empty store: saving over it would destroy the other logins.
    let mut map = load(path)?;
    map.insert(name.into(), value.into());
    save(path, &map)
}

fn delete_at(path: &Path, name: &str) -> Result<(), AuthError> {
    let _guard = crate::file_store::lock(path)?;
    let mut map = load(path)?;
    if map.remove(name).is_some() {
        save(path, &map)?;
    }
    Ok(())
}

pub struct CredentialStore;

impl CredentialStore {
    /// Saves an authentication token.
    pub fn save_token(account_id: &str, token: &str) -> Result<(), AuthError> {
        set_at(&default_path(), account_id, token)
    }

    /// Saves full authentication bundle (Minecraft token and Microsoft refresh token).
    pub fn save_credentials(
        account_id: &str,
        mc_token: &str,
        refresh_token: Option<&str>,
    ) -> Result<(), AuthError> {
        let bundle = serde_json::json!({
            "mc_access_token": mc_token,
            "ms_refresh_token": refresh_token,
        });
        Self::save_token(account_id, &bundle.to_string())
    }

    /// Retrieves an authentication token.
    ///
    /// Returns `Ok(None)` if no entry exists for this account.
    pub fn get_token(account_id: &str) -> Result<Option<String>, AuthError> {
        get_at(&default_path(), account_id)
    }

    /// Retrieves credentials tuple (mc_access_token, Option<ms_refresh_token>).
    pub fn get_credentials(
        account_id: &str,
    ) -> Result<Option<(String, Option<String>)>, AuthError> {
        match Self::get_token(account_id)? {
            Some(val) => {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&val) {
                    if let Some(mc) = v.get("mc_access_token").and_then(|s| s.as_str()) {
                        let refresh = v.get("ms_refresh_token").and_then(|s| s.as_str()).map(|s| s.to_string());
                        return Ok(Some((mc.to_string(), refresh)));
                    }
                }
                // Legacy plain token
                Ok(Some((val, None)))
            }
            None => Ok(None),
        }
    }

    /// Deletes an authentication token.
    ///
    /// Returns `Ok(())` even if the entry did not exist.
    pub fn delete_token(account_id: &str) -> Result<(), AuthError> {
        delete_at(&default_path(), account_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A credential file in its own temp folder, removed when the test ends.
    struct TempStore(PathBuf);
    impl TempStore {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("focusite_creds_{}", uuid::Uuid::new_v4()));
            TempStore(dir.join("credentials.dat"))
        }
    }
    impl Drop for TempStore {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(self.0.parent().unwrap());
        }
    }

    #[test]
    fn roundtrip_and_delete() {
        let s = TempStore::new();
        assert_eq!(get_at(&s.0, "a").unwrap(), None);
        set_at(&s.0, "a", "1").unwrap();
        set_at(&s.0, "b", "2").unwrap();
        assert_eq!(get_at(&s.0, "a").unwrap().as_deref(), Some("1"));
        delete_at(&s.0, "a").unwrap();
        assert_eq!(get_at(&s.0, "a").unwrap(), None);
        assert_eq!(get_at(&s.0, "b").unwrap().as_deref(), Some("2"));
        delete_at(&s.0, "missing").unwrap();
    }

    #[test]
    fn long_values_are_stored_whole() {
        // A Minecraft token plus a Microsoft refresh token is far larger than one Windows credential allows.
        let s = TempStore::new();
        let long = "x".repeat(20_000);
        set_at(&s.0, "acc", &long).unwrap();
        assert_eq!(get_at(&s.0, "acc").unwrap().as_deref(), Some(long.as_str()));
    }

    #[test]
    fn writes_from_many_threads_are_not_lost() {
        // Each write opens its own lock handle, like a separate launcher process would.
        let s = TempStore::new();
        let path = s.0.clone();
        let handles: Vec<_> = (0..8)
            .map(|i| {
                let p = path.clone();
                std::thread::spawn(move || set_at(&p, &format!("acc{i}"), &i.to_string()).unwrap())
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        for i in 0..8 {
            assert_eq!(get_at(&s.0, &format!("acc{i}")).unwrap(), Some(i.to_string()), "write {i} was lost");
        }
    }

    #[test]
    fn file_holds_no_plain_text() {
        let s = TempStore::new();
        set_at(&s.0, "acc", "secret_mc_token_123456").unwrap();
        let raw = std::fs::read(&s.0).unwrap();
        assert!(!String::from_utf8_lossy(&raw).contains("secret_mc_token_123456"));
    }

    #[test]
    fn unreadable_file_is_an_error_not_an_empty_store() {
        let s = TempStore::new();
        std::fs::create_dir_all(s.0.parent().unwrap()).unwrap();
        std::fs::write(&s.0, b"not a credential file").unwrap();
        assert!(get_at(&s.0, "a").is_err());
        assert!(set_at(&s.0, "a", "1").is_err(), "must not overwrite a file it cannot read");
        assert_eq!(std::fs::read(&s.0).unwrap(), b"not a credential file");
    }

    #[test]
    fn bundle_parses_back_into_its_two_tokens() {
        let bundle = serde_json::json!({"mc_access_token": "mc", "ms_refresh_token": "rt"}).to_string();
        let s = TempStore::new();
        set_at(&s.0, "acc", &bundle).unwrap();
        let v: serde_json::Value = serde_json::from_str(&get_at(&s.0, "acc").unwrap().unwrap()).unwrap();
        assert_eq!(v["mc_access_token"], "mc");
        assert_eq!(v["ms_refresh_token"], "rt");
    }
}
