//! OS Keyring and encrypted credential store interface.
//!
//! Stores and retrieves authentication tokens using the operating system's native
//! secure credential vault (Windows Credential Manager, macOS Keychain, Linux Secret Service)
//! to prevent sensitive tokens from residing in plaintext on disk.

use crate::AuthError;
use keyring::Entry;

pub const SERVICE_NAME: &str = "net.focalsalt.FocusiteLauncher";

/// Max characters per keyring entry (Windows allows 2560); kept well below it.
const CHUNK_SIZE: usize = 1000;
/// Prefix of the main entry's value when the real value is split across `{id}#0`, `{id}#1`, ... (older layout).
const CHUNK_MARKER: &str = "\u{1}chunks:";
/// Current layout: `\u{1}chunks2:<generation>:<count>`, parts in `{id}#<generation>#0`, `{id}#<generation>#1`, ...
/// A new save writes its parts under a new generation and only then repoints the main entry, so a failed save
/// leaves the previous value whole.
const CHUNK_MARKER_V2: &str = "\u{1}chunks2:";

/// How a stored value is laid out, read from the main entry's value.
#[derive(Debug, PartialEq, Eq)]
enum Layout {
    Single,
    /// Parts `{id}#{i}`.
    Chunks(usize),
    /// Parts `{id}#{generation}#{i}`.
    Generation(String, usize),
}

impl Layout {
    fn parse(main: &str) -> Self {
        if let Some(rest) = main.strip_prefix(CHUNK_MARKER_V2) {
            if let Some((generation, n)) = rest.split_once(':') {
                if let Ok(n) = n.parse() {
                    return Layout::Generation(generation.to_string(), n);
                }
            }
        }
        match main.strip_prefix(CHUNK_MARKER).and_then(|n| n.parse().ok()) {
            Some(n) if n > 0 => Layout::Chunks(n),
            _ => Layout::Single,
        }
    }

    fn part_names(&self, account_id: &str) -> Vec<String> {
        match self {
            Layout::Single => Vec::new(),
            Layout::Chunks(n) => (0..*n).map(|i| format!("{account_id}#{i}")).collect(),
            Layout::Generation(g, n) => (0..*n).map(|i| format!("{account_id}#{g}#{i}")).collect(),
        }
    }
}

/// Where entries are kept. The OS credential store in the app; a stand-in that can fail in the tests.
trait Backend {
    fn read(&self, name: &str) -> Result<Option<String>, AuthError>;
    fn write(&self, name: &str, value: &str) -> Result<(), AuthError>;
    fn delete(&self, name: &str);
}

struct OsBackend;

/// The OS credential store; off Windows, a private local file takes over when the store is unusable
/// (no Secret Service on a Linux desktop). Windows always has its own store, so it never falls back.
impl Backend for OsBackend {
    fn read(&self, name: &str) -> Result<Option<String>, AuthError> {
        let os = CredentialStore::read_entry(name);
        if cfg!(windows) || matches!(os, Ok(Some(_))) {
            return os;
        }
        match crate::file_store::read(name) {
            Ok(Some(v)) => Ok(Some(v)),
            _ => os,
        }
    }
    fn write(&self, name: &str, value: &str) -> Result<(), AuthError> {
        match CredentialStore::write_entry(name, value) {
            Ok(()) => {
                // A stale fallback copy must not outlive the value now in the OS store.
                if !cfg!(windows) {
                    let _ = crate::file_store::delete(name);
                }
                Ok(())
            }
            Err(e) if cfg!(windows) => Err(e),
            Err(e) => crate::file_store::write(name, value).map_err(|_| e),
        }
    }
    fn delete(&self, name: &str) {
        if let Ok(e) = CredentialStore::entry(name) {
            let _ = e.delete_credential();
        }
        if !cfg!(windows) {
            let _ = crate::file_store::delete(name);
        }
    }
}

fn new_generation() -> String {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    format!("{nanos:x}")
}

fn delete_parts(be: &dyn Backend, names: &[String]) {
    for name in names {
        be.delete(name);
    }
}

fn save_with(be: &dyn Backend, account_id: &str, token: &str) -> Result<(), AuthError> {
    let old = be.read(account_id).ok().flatten().map(|m| Layout::parse(&m).part_names(account_id));
    let chars: Vec<char> = token.chars().collect();
    if chars.len() <= CHUNK_SIZE {
        be.write(account_id, token)?;
    } else {
        let generation = new_generation();
        let chunks: Vec<String> = chars.chunks(CHUNK_SIZE).map(|c| c.iter().collect()).collect();
        let layout = Layout::Generation(generation.clone(), chunks.len());
        let names = layout.part_names(account_id);
        let written = names
            .iter()
            .zip(&chunks)
            .try_for_each(|(name, chunk)| be.write(name, chunk))
            .and_then(|_| be.write(account_id, &format!("{CHUNK_MARKER_V2}{generation}:{}", chunks.len())));
        if let Err(e) = written {
            delete_parts(be, &names);
            return Err(e);
        }
    }
    // The new value is in place; the parts of the old one are no longer referenced.
    if let Some(old) = old {
        let current = be.read(account_id).ok().flatten().map(|m| Layout::parse(&m).part_names(account_id)).unwrap_or_default();
        delete_parts(be, &old.into_iter().filter(|n| !current.contains(n)).collect::<Vec<_>>());
    }
    Ok(())
}

fn get_with(be: &dyn Backend, account_id: &str) -> Result<Option<String>, AuthError> {
    let Some(main) = be.read(account_id)? else {
        return Ok(None);
    };
    let layout = Layout::parse(&main);
    if layout == Layout::Single {
        return Ok(Some(main));
    }
    let mut out = String::new();
    for name in layout.part_names(account_id) {
        match be.read(&name)? {
            Some(part) => out.push_str(&part),
            // A missing part means the value is incomplete; treat it as not stored.
            None => return Ok(None),
        }
    }
    Ok(Some(out))
}

pub struct CredentialStore;

impl CredentialStore {
    fn entry(name: &str) -> Result<Entry, AuthError> {
        Entry::new(SERVICE_NAME, name)
            .map_err(|e| AuthError::KeyringError(format!("Failed to create keyring entry: {}", e)))
    }

    fn read_entry(name: &str) -> Result<Option<String>, AuthError> {
        match Self::entry(name)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(AuthError::KeyringError(format!("Failed to read keyring password: {}", e))),
        }
    }

    fn write_entry(name: &str, value: &str) -> Result<(), AuthError> {
        Self::entry(name)?
            .set_password(value)
            .map_err(|e| AuthError::KeyringError(format!("Failed to set keyring password: {}", e)))
    }

    /// Removes the part entries a main entry's value points to.
    fn delete_chunks(account_id: &str, main: &str) {
        delete_parts(&OsBackend, &Layout::parse(main).part_names(account_id));
    }

    /// Saves an authentication token into the OS secure credential store.
    ///
    /// Windows Credential Manager rejects values over 2560 characters, and a Minecraft token plus a
    /// Microsoft refresh token exceeds that, so longer values are split across several entries. The previous
    /// value stays whole until the new one is complete: a failure part-way (a locked keychain, a full store)
    /// loses nothing.
    pub fn save_token(account_id: &str, token: &str) -> Result<(), AuthError> {
        save_with(&OsBackend, account_id, token)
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

    /// Retrieves an authentication token from the OS secure credential store.
    ///
    /// Returns `Ok(None)` if no entry exists for this account.
    pub fn get_token(account_id: &str) -> Result<Option<String>, AuthError> {
        get_with(&OsBackend, account_id)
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

    /// Deletes an authentication token from the OS secure credential store.
    ///
    /// Returns `Ok(())` even if the entry did not exist.
    pub fn delete_token(account_id: &str) -> Result<(), AuthError> {
        if let Ok(Some(main)) = OsBackend.read(account_id) {
            Self::delete_chunks(account_id, &main);
        }
        let file_removed = if cfg!(windows) { Err(()) } else { crate::file_store::delete(account_id).map_err(|_| ()) };
        let entry = Self::entry(account_id)?;
        match entry.delete_credential() {
            Ok(_) | Err(keyring::Error::NoEntry) => Ok(()),
            // No usable OS store: the fallback file was the only copy, and it is gone.
            Err(_) if file_removed.is_ok() => Ok(()),
            Err(e) => Err(AuthError::KeyringError(format!("Failed to delete keyring credential: {}", e))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_credential_store_lifecycle() {
        let test_account = format!("test_acc_{}", uuid::Uuid::new_v4());
        let test_token = "secret_mc_token_123456";

        // Initial fetch should return None
        let initial = CredentialStore::get_token(&test_account).expect("Initial read should succeed");
        assert_eq!(initial, None);

        // Save token
        CredentialStore::save_token(&test_account, test_token).expect("Save token should succeed");

        // Read back token
        let retrieved = CredentialStore::get_token(&test_account).expect("Read token should succeed");
        assert_eq!(retrieved, Some(test_token.to_string()));

        // Delete token
        CredentialStore::delete_token(&test_account).expect("Delete token should succeed");

        // Subsequent read should be None again
        let after_delete = CredentialStore::get_token(&test_account).expect("Post-delete read should succeed");
        assert_eq!(after_delete, None);
    }

    #[test]
    fn test_long_credentials_roundtrip() {
        // A Minecraft token plus a Microsoft refresh token is far larger than one Windows credential allows.
        let test_account = format!("test_acc_{}", uuid::Uuid::new_v4());
        let mc = "m".repeat(1500);
        let refresh = "r".repeat(1800);
        CredentialStore::save_credentials(&test_account, &mc, Some(&refresh)).expect("Save should succeed");
        let (got_mc, got_refresh) = CredentialStore::get_credentials(&test_account)
            .expect("Read should succeed")
            .expect("Credentials should exist");
        assert_eq!(got_mc, mc);
        assert_eq!(got_refresh.as_deref(), Some(refresh.as_str()));
        CredentialStore::delete_token(&test_account).expect("Delete should succeed");
        assert_eq!(CredentialStore::get_token(&test_account).unwrap(), None);
    }

    #[test]
    fn layouts_parse_and_name_their_parts() {
        assert_eq!(Layout::parse("plain token"), Layout::Single);
        assert_eq!(Layout::parse("\u{1}chunks:3"), Layout::Chunks(3));
        assert_eq!(Layout::parse("\u{1}chunks2:abc:2"), Layout::Generation("abc".into(), 2));
        assert_eq!(Layout::parse("\u{1}chunks:x"), Layout::Single);
        assert_eq!(Layout::Chunks(2).part_names("a"), ["a#0", "a#1"]);
        assert_eq!(Layout::Generation("g".into(), 2).part_names("a"), ["a#g#0", "a#g#1"]);
    }

    #[test]
    fn value_saved_in_the_old_layout_is_still_read_and_is_cleaned_on_the_next_save() {
        let id = format!("test_acc_{}", uuid::Uuid::new_v4());
        let old: String = "o".repeat(2500);
        for (i, part) in old.as_bytes().chunks(CHUNK_SIZE).enumerate() {
            CredentialStore::write_entry(&format!("{id}#{i}"), std::str::from_utf8(part).unwrap()).unwrap();
        }
        CredentialStore::write_entry(&id, &format!("{CHUNK_MARKER}3")).unwrap();
        assert_eq!(CredentialStore::get_token(&id).unwrap().as_deref(), Some(old.as_str()));

        let new = "n".repeat(3500);
        CredentialStore::save_token(&id, &new).unwrap();
        assert_eq!(CredentialStore::get_token(&id).unwrap().as_deref(), Some(new.as_str()));
        for i in 0..3 {
            assert_eq!(CredentialStore::read_entry(&format!("{id}#{i}")).unwrap(), None, "old part {i} must be gone");
        }
        CredentialStore::delete_token(&id).unwrap();
        assert_eq!(CredentialStore::get_token(&id).unwrap(), None);
    }

    #[test]
    fn parts_written_by_a_save_that_never_finished_do_not_disturb_the_stored_value() {
        let id = format!("test_acc_{}", uuid::Uuid::new_v4());
        let first = "a".repeat(2200);
        CredentialStore::save_token(&id, &first).unwrap();
        // A later save wrote some parts of a new generation, then stopped before the main entry.
        CredentialStore::write_entry(&format!("{id}#deadbeef#0"), &"z".repeat(CHUNK_SIZE)).unwrap();
        assert_eq!(CredentialStore::get_token(&id).unwrap().as_deref(), Some(first.as_str()));
        // A short value replaces a long one and removes its parts.
        CredentialStore::save_token(&id, "short").unwrap();
        assert_eq!(CredentialStore::get_token(&id).unwrap().as_deref(), Some("short"));
        CredentialStore::delete_token(&id).unwrap();
        delete_parts(&OsBackend, &[format!("{id}#deadbeef#0")]);
    }

    /// In-memory entries; `fail_after` writes succeed, then every write fails.
    struct Fake {
        map: std::cell::RefCell<std::collections::BTreeMap<String, String>>,
        writes_left: std::cell::Cell<usize>,
    }

    impl Fake {
        fn new(fail_after: usize) -> Self {
            Fake { map: Default::default(), writes_left: std::cell::Cell::new(fail_after) }
        }
    }

    impl Backend for Fake {
        fn read(&self, name: &str) -> Result<Option<String>, AuthError> {
            Ok(self.map.borrow().get(name).cloned())
        }
        fn write(&self, name: &str, value: &str) -> Result<(), AuthError> {
            if self.writes_left.get() == 0 {
                return Err(AuthError::KeyringError("store is locked".into()));
            }
            self.writes_left.set(self.writes_left.get() - 1);
            self.map.borrow_mut().insert(name.into(), value.into());
            Ok(())
        }
        fn delete(&self, name: &str) {
            self.map.borrow_mut().remove(name);
        }
    }

    #[test]
    fn a_save_that_fails_at_any_write_keeps_the_previous_value_and_leaves_no_parts() {
        let old = "o".repeat(2500);
        let new = "n".repeat(4200);
        // The new value takes 5 parts plus the main entry: fail at each of those writes in turn.
        for ok_writes in 0..6 {
            let be = Fake::new(usize::MAX);
            save_with(&be, "acc", &old).unwrap();
            let entries_before = be.map.borrow().len();
            be.writes_left.set(ok_writes);
            assert!(save_with(&be, "acc", &new).is_err(), "{ok_writes}");
            assert_eq!(get_with(&be, "acc").unwrap().as_deref(), Some(old.as_str()), "{ok_writes}: old value must survive");
            assert_eq!(be.map.borrow().len(), entries_before, "{ok_writes}: no part of the failed save may remain");
        }
        // And it works when nothing fails.
        let be = Fake::new(usize::MAX);
        save_with(&be, "acc", &old).unwrap();
        save_with(&be, "acc", &new).unwrap();
        assert_eq!(get_with(&be, "acc").unwrap().as_deref(), Some(new.as_str()));
        assert_eq!(be.map.borrow().len(), 1 + 5, "main entry and the 5 parts of the new value only");
    }

    #[test]
    fn a_failed_first_save_leaves_nothing() {
        let be = Fake::new(2);
        assert!(save_with(&be, "acc", &"x".repeat(3000)).is_err());
        assert!(be.map.borrow().is_empty());
        assert_eq!(get_with(&be, "acc").unwrap(), None);
    }
}
