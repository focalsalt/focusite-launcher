//! The one place an instance folder name becomes a path: a name is checked before it is joined.

use std::path::{Path, PathBuf};

/// Characters one platform rejects in a name: Windows `<>:"/\|?*`, macOS `:`, Unix `/` and NUL. One folder
/// must open on every platform (instances move between them), so the union applies everywhere.
pub const FORBIDDEN_CHARS: [char; 9] = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];

/// Longest folder name in bytes: the limit of ext4, APFS and NTFS (255 UTF-8 bytes or UTF-16 units).
pub const MAX_NAME_BYTES: usize = 255;

/// Windows device names, with or without an extension. The superscript digits are devices too.
const RESERVED: [&str; 30] = [
    "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "COM\u{b9}", "COM\u{b2}", "COM\u{b3}", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8",
    "LPT9", "LPT\u{b9}", "LPT\u{b2}", "LPT\u{b3}",
];

/// Whether `name` (ignoring an extension) is a name Windows reserves.
pub fn is_reserved_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim().to_uppercase();
    RESERVED.contains(&stem.as_str())
}

/// Whether one path component of an unpacked archive entry would misbehave on Windows: a forbidden character
/// (`:` also opens an NTFS alternate data stream, `a.jar:hidden`), a trailing dot or space (silently dropped,
/// so `trail.` becomes `trail`) or a device name such as `CON`. `.` and `..` are not judged here.
pub fn is_unsafe_component(name: &str) -> bool {
    if name == "." || name == ".." {
        return false;
    }
    name.chars().any(|c| FORBIDDEN_CHARS.contains(&c) || c.is_control())
        || name.ends_with('.')
        || name.ends_with(' ')
        || is_reserved_name(name)
}

/// Checks that an instance id is one safe folder name on every platform: no traversal, no forbidden
/// character, no trailing dot or space, no reserved device name, not too long. Errors are frontend error codes.
pub fn validate_instance_id(id: &str) -> Result<(), &'static str> {
    if id.trim().is_empty() {
        return Err("E_NAME_EMPTY");
    }
    if id.contains('/') || id.contains('\\') || id.contains("..") {
        return Err("E_NAME_TRAVERSAL");
    }
    if id.chars().any(|c| FORBIDDEN_CHARS.contains(&c) || c.is_control()) {
        return Err("E_NAME_FORBIDDEN_CHAR");
    }
    // Windows silently strips trailing dots/spaces and reserves device names.
    if id.ends_with('.') || id.ends_with(' ') {
        return Err("E_NAME_TRAILING");
    }
    if is_reserved_name(id) {
        return Err("E_NAME_RESERVED");
    }
    if id.len() > MAX_NAME_BYTES {
        return Err("E_NAME_TOO_LONG");
    }
    Ok(())
}

/// Checks that a version, loader or loader version is safe inside a path: one segment that cannot leave
/// its folder. Windows strips a trailing dot or space and reserves device names, so those would alias another
/// folder or fail to create; dots inside (`1.20.1`) are fine.
pub fn validate_path_segment(value: &str) -> Result<(), &'static str> {
    let bad = value.trim().is_empty()
        || value == "."
        || value.contains("..")
        || value.ends_with('.')
        || value.ends_with(' ')
        || is_reserved_name(value)
        || value.len() > MAX_NAME_BYTES
        || value.chars().any(|c| FORBIDDEN_CHARS.contains(&c) || c.is_control());
    if bad {
        return Err("E_PATH_SEGMENT_UNSAFE");
    }
    Ok(())
}

/// Checks that a file name has no path separators or `..`.
pub fn validate_file_name(name: &str) -> Result<(), &'static str> {
    if name.trim().is_empty() {
        return Err("E_FILE_NAME_EMPTY");
    }
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("E_FILE_NAME_TRAVERSAL");
    }
    Ok(())
}

/// The folder of one instance, built only by `instance_root`, so its name was validated. It derefs to `Path`, so
/// `join` and `&Path` parameters work as before; what it adds is the link checks below.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstanceDir(PathBuf);

/// The folder of instance `id` under `base`, once `id` passed `validate_instance_id`.
pub fn instance_root(base: &Path, id: &str) -> Result<InstanceDir, &'static str> {
    validate_instance_id(id)?;
    Ok(InstanceDir(base.join(id)))
}

impl std::ops::Deref for InstanceDir {
    type Target = Path;
    fn deref(&self) -> &Path {
        &self.0
    }
}

impl AsRef<Path> for InstanceDir {
    fn as_ref(&self) -> &Path {
        &self.0
    }
}

impl InstanceDir {
    pub fn into_path_buf(self) -> PathBuf {
        self.0
    }

    /// Whether the instance folder itself is a symlink or junction (data kept elsewhere, for example on another disk).
    pub fn is_link(&self) -> bool {
        is_link(&self.0)
    }

    /// Whether any part of `path` below this folder (the folder itself is not checked) is a symlink or junction.
    /// A part that does not exist yet is not a link. `path` must lie under this folder.
    pub fn contains_link(&self, path: &Path) -> std::io::Result<bool> {
        has_link_below(&self.0, path)
    }
}

/// Whether `path` is a symlink or a Windows junction. A mount point counts, a OneDrive placeholder does not.
pub fn is_link(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.file_type().is_symlink())
}

/// Whether any part of `path` below `root` (`root` itself is not checked) is a symlink or junction.
/// A part that does not exist yet is not a link. `path` must lie under `root`.
pub fn has_link_below(root: &Path, path: &Path) -> std::io::Result<bool> {
    let rel = path
        .strip_prefix(root)
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidInput, "path is not under the root"))?;
    let mut cur = root.to_path_buf();
    for part in rel.components() {
        cur.push(part);
        if is_link(&cur) {
            return Ok(true);
        }
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_ordinary_names() {
        for id in ["vanilla-1-21-4", "Fabric Survival 1.20", "冒險生存 (2)"] {
            assert_eq!(validate_instance_id(id), Ok(()), "{id}");
        }
    }

    #[test]
    fn refuses_what_could_leave_or_break_the_folder() {
        let cases = [
            ("", "E_NAME_EMPTY"),
            ("   ", "E_NAME_EMPTY"),
            ("../attack", "E_NAME_TRAVERSAL"),
            ("..\\attack", "E_NAME_TRAVERSAL"),
            ("/root", "E_NAME_TRAVERSAL"),
            ("a..b", "E_NAME_TRAVERSAL"),
            ("World:Test", "E_NAME_FORBIDDEN_CHAR"),
            ("a\u{0}b", "E_NAME_FORBIDDEN_CHAR"),
            ("name.", "E_NAME_TRAILING"),
            ("name ", "E_NAME_TRAILING"),
            ("CON", "E_NAME_RESERVED"),
            ("com1.txt", "E_NAME_RESERVED"),
        ];
        for (id, code) in cases {
            assert_eq!(validate_instance_id(id), Err(code), "{id:?}");
        }
    }

    #[test]
    fn refuses_names_other_platforms_reject() {
        assert_eq!(validate_instance_id("conin$"), Err("E_NAME_RESERVED"));
        assert_eq!(validate_instance_id("COM\u{b9}.log"), Err("E_NAME_RESERVED"));
        assert_eq!(validate_instance_id(&"a".repeat(255)), Ok(()));
        assert_eq!(validate_instance_id(&"a".repeat(256)), Err("E_NAME_TOO_LONG"));
        // 86 characters of 3 bytes each is 258 bytes.
        assert_eq!(validate_instance_id(&"冒".repeat(86)), Err("E_NAME_TOO_LONG"));
    }

    #[test]
    fn path_segments_allow_version_strings_but_not_escapes() {
        for ok in ["1.20.1", "1.20.1-forge-47.2.0", "0.15.11+build.3", "Custom"] {
            assert_eq!(validate_path_segment(ok), Ok(()), "{ok}");
        }
        for bad in ["", " ", ".", "..", "../x", "a/b", "a\\b", "a:b", "a\u{0}b", "1.0.", "1.0 ", "CON", "com1.txt"] {
            assert!(validate_path_segment(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn sanitized_names_always_validate() {
        let long = "冒".repeat(300);
        for name in ["a..b", "CON.txt", "con .x", "  ...  ", "", "My:World?*", "lpt\u{b2}", long.as_str(), "x/../y"] {
            let id = crate::instance::sanitize_folder_name(name);
            assert_eq!(validate_instance_id(&id), Ok(()), "{name:?} -> {id:?}");
        }
    }

    #[test]
    fn file_names_keep_their_own_codes() {
        assert_eq!(validate_file_name("OptiFine.jar.disabled"), Ok(()));
        assert_eq!(validate_file_name(""), Err("E_FILE_NAME_EMPTY"));
        assert_eq!(validate_file_name("../escape.jar"), Err("E_FILE_NAME_TRAVERSAL"));
        assert_eq!(validate_file_name("a\\b.jar"), Err("E_FILE_NAME_TRAVERSAL"));
    }

    #[test]
    fn instance_root_joins_only_a_valid_id() {
        let base = Path::new("base");
        assert_eq!(instance_root(base, "alpha").map(InstanceDir::into_path_buf), Ok(base.join("alpha")));
        assert_eq!(instance_root(base, "../alpha"), Err("E_NAME_TRAVERSAL"));
    }
}

/// Link behaviour, tested with real Windows junctions (no privilege needed, unlike symlinks).
#[cfg(all(test, windows))]
mod link_tests {
    use super::*;
    use std::fs;
    use std::process::Command;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("focusite-links-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn junction(link: &Path, target: &Path) {
        let out = Command::new("cmd").args(["/C", "mklink", "/J"]).arg(link).arg(target).output().unwrap();
        assert!(out.status.success(), "mklink failed");
    }

    #[test]
    fn a_junction_below_the_instance_is_found() {
        let root = scratch("below");
        let outside = root.join("outside");
        fs::create_dir_all(&outside).unwrap();
        let dir = instance_root(&root.join("instances"), "alpha").unwrap();
        fs::create_dir_all(dir.join("minecraft")).unwrap();
        junction(&dir.join("minecraft").join("mods"), &outside);

        assert!(dir.contains_link(&dir.join("minecraft").join("mods").join("a.jar")).unwrap());
        assert!(dir.contains_link(&dir.join("minecraft").join("mods")).unwrap());
        assert!(!dir.contains_link(&dir.join("minecraft").join("config").join("x.txt")).unwrap());
        assert!(!dir.is_link());
        assert!(dir.contains_link(&root.join("elsewhere")).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn a_linked_instance_folder_is_reported_but_its_contents_are_not_links() {
        let root = scratch("root");
        let real = root.join("real");
        fs::create_dir_all(real.join("minecraft")).unwrap();
        let base = root.join("instances");
        fs::create_dir_all(&base).unwrap();
        junction(&base.join("alpha"), &real);

        let dir = instance_root(&base, "alpha").unwrap();
        assert!(dir.is_link());
        assert!(!dir.contains_link(&dir.join("minecraft")).unwrap());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn deleting_an_instance_keeps_what_a_link_inside_it_points_to() {
        let root = scratch("delete");
        let outside = root.join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("keep.txt"), "x").unwrap();
        let dir = instance_root(&root.join("instances"), "alpha").unwrap();
        fs::create_dir_all(dir.join("minecraft")).unwrap();
        junction(&dir.join("minecraft").join("saves"), &outside);

        fs::remove_dir_all(&*dir).unwrap();
        assert!(!dir.exists());
        assert!(outside.join("keep.txt").is_file());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn deleting_a_linked_instance_folder_removes_only_the_link() {
        let root = scratch("linked-delete");
        let real = root.join("real");
        fs::create_dir_all(&real).unwrap();
        fs::write(real.join("keep.txt"), "x").unwrap();
        let base = root.join("instances");
        fs::create_dir_all(&base).unwrap();
        junction(&base.join("alpha"), &real);

        let dir = instance_root(&base, "alpha").unwrap();
        fs::remove_dir_all(&*dir).unwrap();
        assert!(!dir.exists());
        assert!(real.join("keep.txt").is_file());
        let _ = fs::remove_dir_all(&root);
    }
}
