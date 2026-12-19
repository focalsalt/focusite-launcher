//! Cross-language vectors: the same table lives in src/components/layout/unconfiguredFolderName.test.mjs,
//! which checks the frontend isInvalidFolderName. Keep both tables identical.
use focusite_core::instance_path::validate_instance_id;

fn vectors() -> Vec<(String, bool)> {
    let mut v: Vec<(String, bool)> = [
        ("", true), (" ", true), ("   ", true), ("a.", true), ("a ", true), ("a. ", true), ("a .", true),
        ("CON", true), ("con", true), ("Con.txt", true), ("CON .x", true), ("NUL.tar.gz", true),
        ("COM1", true), ("com9", true), ("COM\u{b9}", true), ("LPT\u{b3}.log", true), ("CONIN$", true),
        ("CONOUT$", true), ("COM0", false), ("COM10", false), ("CONSOLE", false), ("xCON", false),
        ("a<b", true), ("a>b", true), ("a:b", true), ("a\"b", true), ("a/b", true), ("a\\b", true),
        ("a|b", true), ("a?b", true), ("a*b", true), ("a\u{0}b", true), ("a\u{1f}b", true),
        ("a\u{7f}b", true), ("a\u{85}b", true), ("a\u{9f}b", true), ("a\u{a0}b", false),
        ("..", true), ("a..b", true), (".", true), ("a.b", false), (".hidden", false),
        ("my instance", false), ("\u{6211}\u{7684}\u{4e16}\u{754c}", false), ("normal-1.20.1", false),
    ]
    .iter()
    .map(|(s, b)| (s.to_string(), *b))
    .collect();
    v.push(("a".repeat(255), false));
    v.push(("a".repeat(256), true));
    v.push(("\u{6211}".repeat(85), false)); // 255 bytes
    v.push(("\u{6211}".repeat(86), true)); // 258 bytes
    v.push(("\u{e9}".repeat(128), true)); // 256 bytes
    v
}

#[test]
fn rust_matches_shared_vectors() {
    for (id, invalid) in vectors() {
        assert_eq!(validate_instance_id(&id).is_err(), invalid, "id = {:?}", id);
    }
}

/// Known divergence: Rust trim() does not treat U+FEFF as whitespace, JS trim() does, so the frontend is stricter.
#[test]
fn bom_only_name_is_accepted_by_rust() {
    assert!(validate_instance_id("\u{feff}").is_ok());
}
