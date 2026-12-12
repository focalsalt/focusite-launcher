use std::path::Path;

use sha1::{Digest, Sha1};

/// SHA-1 (lowercase hex) and byte size of a file, read in chunks.
pub fn sha1_file(path: &Path) -> std::io::Result<(String, u64)> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha1::new();
    let size = std::io::copy(&mut file, &mut hasher)?;
    Ok((format!("{:x}", hasher.finalize()), size))
}
