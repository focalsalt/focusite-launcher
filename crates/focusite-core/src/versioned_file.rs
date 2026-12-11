//! The launcher's own JSON files: a `schemaVersion` header, a check against files from newer launchers,
//! and writes that never leave a truncated file behind.

/// Version of the launcher's own file formats (instance config, settings, theme packs, export archives).
/// Raise it only for a change an older launcher would misread. See focal-docs/other/formats.md.
pub const SCHEMA_VERSION: u32 = 1;

/// Rejects a file written by a newer launcher. A file without `schemaVersion` is version 1; content
/// that is not JSON passes so the caller's parser reports it.
pub fn check_schema(json: &str, file: &str) -> Result<(), String> {
    #[derive(serde::Deserialize)]
    struct Header {
        #[serde(rename = "schemaVersion")]
        schema_version: Option<u32>,
    }
    match serde_json::from_str::<Header>(json) {
        Ok(Header { schema_version: Some(found) }) if found > SCHEMA_VERSION => {
            Err(format!("E_SCHEMA_TOO_NEW: {file} (v{found})"))
        }
        _ => Ok(()),
    }
}

/// Pretty JSON of `value` with the current `schemaVersion` as its first field.
pub fn to_versioned_json<T: serde::Serialize>(value: &T) -> serde_json::Result<String> {
    #[derive(serde::Serialize)]
    struct Versioned<'a, T> {
        #[serde(rename = "schemaVersion")]
        schema_version: u32,
        #[serde(flatten)]
        value: &'a T,
    }
    serde_json::to_string_pretty(&Versioned { schema_version: SCHEMA_VERSION, value })
}

/// Writes `bytes` to a sibling temp file and renames it over `path`, so a crash never leaves a
/// truncated file behind.
pub fn atomic_write(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut tmp_name = path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_default();
    tmp_name.push(".tmp");
    let tmp = path.with_file_name(tmp_name);
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn newer_schema_is_refused_and_missing_or_older_passes() {
        assert!(check_schema(r#"{"schemaVersion":1}"#, "f.json").is_ok());
        assert!(check_schema(r#"{"name":"no version"}"#, "f.json").is_ok());
        assert!(check_schema("not json at all", "f.json").is_ok());
        let too_new = format!(r#"{{"schemaVersion":{}}}"#, SCHEMA_VERSION + 1);
        let err = check_schema(&too_new, "f.json").unwrap_err();
        assert!(err.starts_with("E_SCHEMA_TOO_NEW: f.json"), "{err}");
    }

    #[test]
    fn versioned_json_starts_with_the_schema_version() {
        let json = to_versioned_json(&serde_json::json!({ "name": "x" })).unwrap();
        let version_at = json.find("schemaVersion").unwrap();
        assert!(version_at < json.find("name").unwrap());
        assert!(check_schema(&json, "f.json").is_ok());
    }

    #[test]
    fn atomic_write_replaces_the_file_and_leaves_no_temp_file() {
        let dir = std::env::temp_dir().join(format!("fc_atomic_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("a.json");
        atomic_write(&path, b"one").unwrap();
        atomic_write(&path, b"two").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "two");
        assert!(!dir.join("a.json.tmp").exists());
        assert!(atomic_write(&dir.join("missing").join("b.json"), b"x").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
