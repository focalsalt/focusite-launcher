//! Size limits for files the game, a mod or a downloaded pack can write: reading one never takes more
//! memory than its limit, whatever the file claims (a small gzip file can unpack to gigabytes).

use std::fs::File;
use std::io::{self, Read};
use std::path::Path;

/// Largest NBT file (`level.dat`, `servers.dat`) read, packed or unpacked. Real ones are a few KiB.
pub const MAX_NBT_BYTES: u64 = 64 * 1024 * 1024;

fn too_large(what: &str, max: u64) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, format!("{what} is larger than {max} bytes"))
}

/// The bytes of a file; an error when it is longer than `max`.
pub fn read_file_capped(path: &Path, max: u64) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    File::open(path)?.take(max + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > max {
        return Err(too_large(&path.display().to_string(), max));
    }
    Ok(bytes)
}

/// Like [`read_file_capped`], as text.
pub fn read_text_capped(path: &Path, max: u64) -> io::Result<String> {
    String::from_utf8(read_file_capped(path, max)?).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

/// An NBT file's bytes, gunzipped when they are gzip (Minecraft writes them gzipped). Both the file and
/// its unpacked form are limited to [`MAX_NBT_BYTES`]. Bytes that are not valid gzip are returned as they are.
pub fn read_nbt_file(path: &Path) -> io::Result<Vec<u8>> {
    let raw = read_file_capped(path, MAX_NBT_BYTES)?;
    let mut unpacked = Vec::new();
    let mut decoder = flate2::read::GzDecoder::new(&raw[..]).take(MAX_NBT_BYTES + 1);
    if decoder.read_to_end(&mut unpacked).is_ok() {
        if unpacked.len() as u64 > MAX_NBT_BYTES {
            return Err(too_large("unpacked NBT data", MAX_NBT_BYTES));
        }
        Ok(unpacked)
    } else {
        Ok(raw)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::GzEncoder, Compression};
    use std::io::Write;

    fn tmp(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("fc_limits_{}_{}", std::process::id(), name))
    }

    #[test]
    fn gzip_bomb_is_refused_and_plain_files_still_read() {
        // 80 MiB of zeros packs to about 80 KiB: small on disk, over the limit when unpacked.
        let bomb = tmp("bomb.dat");
        let mut enc = GzEncoder::new(File::create(&bomb).unwrap(), Compression::best());
        let zeros = vec![0u8; 1024 * 1024];
        for _ in 0..80 {
            enc.write_all(&zeros).unwrap();
        }
        enc.finish().unwrap();
        assert!(std::fs::metadata(&bomb).unwrap().len() < 1024 * 1024);
        assert_eq!(read_nbt_file(&bomb).unwrap_err().kind(), io::ErrorKind::InvalidData);

        let ok = tmp("ok.dat");
        let mut enc = GzEncoder::new(File::create(&ok).unwrap(), Compression::default());
        enc.write_all(b"hello").unwrap();
        enc.finish().unwrap();
        assert_eq!(read_nbt_file(&ok).unwrap(), b"hello");

        let plain = tmp("plain.dat");
        std::fs::write(&plain, b"not gzip").unwrap();
        assert_eq!(read_nbt_file(&plain).unwrap(), b"not gzip");

        assert!(read_file_capped(&plain, 4).is_err());
        assert_eq!(read_text_capped(&plain, 8).unwrap(), "not gzip");
        for p in [bomb, ok, plain] {
            let _ = std::fs::remove_file(p);
        }
    }
}
