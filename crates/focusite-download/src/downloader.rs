//! Parallel chunked downloader with automatic mirror fallback and streaming checksum verification.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};
use sha1::{Digest, Sha1};
use tokio::fs::{self, File};
use tokio::io::AsyncWriteExt;
use tokio::sync::{mpsc, Semaphore};
use tracing::{info, warn};

use crate::chunked::{
    download_file_chunked, probe_range_support, DownloadProgress, DownloadTask,
    CHUNK_THRESHOLD_BYTES,
};
use crate::mirror::{MirrorManager, MirrorProvider};
use crate::DownloadError;

const MAX_ATTEMPTS_PER_CANDIDATE: u32 = 3;

/// Hosts a download without a SHA-1 may be redirected to (the origins, the BMCLAPI mirror and its CDN).
const TRUSTED_REDIRECT_HOSTS: &[&str] = &[
    "mojang.com", "minecraft.net", "minecraftforge.net", "neoforged.net", "fabricmc.net", "quiltmc.org",
    "maven.org", "modrinth.com", "forgecdn.net", "curseforge.com", "github.com", "githubusercontent.com",
    "bangbang93.com", "cernet.edu.cn", "sjtu.edu.cn",
];

fn is_trusted_host(host: &str) -> bool {
    TRUSTED_REDIRECT_HOSTS.iter().any(|h| host == *h || host.strip_suffix(h).is_some_and(|p| p.ends_with('.')))
}

fn build_client(trusted_only: bool) -> reqwest::Client {
    reqwest::Client::builder()
        // The BMCLAPI mirror's CDN (mirrors.cernet.edu.cn) answers 403 to a request without a User-Agent.
        .user_agent(concat!("Focusite-Launcher/", env!("CARGO_PKG_VERSION")))
        .pool_max_idle_per_host(32)
        .connect_timeout(Duration::from_secs(15))
        // A redirect may never downgrade to plain HTTP.
        .redirect(reqwest::redirect::Policy::custom(move |attempt| {
            let ok = attempt.url().scheme() == "https"
                && attempt.previous().len() < 10
                && (!trusted_only || attempt.url().host_str().is_some_and(is_trusted_host));
            if ok { attempt.follow() } else { attempt.stop() }
        }))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

#[derive(Debug, Clone)]
pub struct Downloader {
    /// Follows redirects to any https host; only for files whose SHA-1 is known.
    client: reqwest::Client,
    /// Follows redirects only to known download hosts; for files without a SHA-1.
    strict_client: reqwest::Client,
    pub mirror_provider: MirrorProvider,
    pub allow_fallback: bool,
    official_timeout: Duration,
    fallback_timeout: Duration,
    concurrency_limit: usize,
}

impl Default for Downloader {
    fn default() -> Self {
        Self::new(Duration::from_secs(10), Duration::from_secs(15), 16)
    }
}

impl Downloader {
    pub fn new(official_timeout: Duration, fallback_timeout: Duration, concurrency_limit: usize) -> Self {
        Self::new_with_provider(
            MirrorProvider::Official,
            false,
            official_timeout,
            fallback_timeout,
            concurrency_limit,
        )
    }

    pub fn new_with_provider(
        mirror_provider: MirrorProvider,
        allow_fallback: bool,
        official_timeout: Duration,
        fallback_timeout: Duration,
        concurrency_limit: usize,
    ) -> Self {
        Self {
            client: build_client(false),
            strict_client: build_client(true),
            mirror_provider,
            allow_fallback,
            official_timeout,
            fallback_timeout,
            concurrency_limit: concurrency_limit.max(1),
        }
    }

    /// Generates candidate URLs ordered by priority: the configured mirror first, then (when
    /// `allow_fallback` is set) the original URL. Official mode never turns to a mirror.
    pub fn get_candidate_urls(&self, initial_url: &str) -> Vec<(String, Duration)> {
        let rewritten = MirrorManager::rewrite_url(initial_url, self.mirror_provider);
        let mut candidates = vec![(rewritten, self.official_timeout)];

        // A mirror that fails or is unreachable falls back to the original (official) URL.
        if self.allow_fallback && self.mirror_provider != MirrorProvider::Official && candidates[0].0 != initial_url {
            candidates.push((initial_url.to_string(), self.fallback_timeout));
        }

        candidates
    }

    /// Downloads a single file with automatic fallback and streaming SHA-1 verification.
    pub async fn download_file<P: AsRef<Path>>(
        &self,
        url: &str,
        destination: P,
        expected_sha1: Option<&str>,
        progress_tx: Option<mpsc::Sender<DownloadProgress>>,
        task_id: &str,
    ) -> Result<(), DownloadError> {
        self.download_file_with_size(url, destination, expected_sha1, None, progress_tx, task_id)
            .await
    }

    /// Downloads a single file with optional expected size to avoid HEAD probe for small files.
    pub async fn download_file_with_size<P: AsRef<Path>>(
        &self,
        url: &str,
        destination: P,
        expected_sha1: Option<&str>,
        expected_size: Option<u64>,
        progress_tx: Option<mpsc::Sender<DownloadProgress>>,
        task_id: &str,
    ) -> Result<(), DownloadError> {
        let dest = destination.as_ref();
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).await?;
        }

        // Unique per call: two instances of the same version provisioning at once fetch the same library,
        // and a shared temp name would let one download overwrite the other's half-written file.
        static NEXT_TEMP: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = NEXT_TEMP.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let temp_dest = PathBuf::from(format!("{}.{}-{}.download", dest.to_string_lossy(), std::process::id(), n));
        // A cancelled install drops this future mid-download; after the rename there is nothing left to remove.
        let _temp = RemoveOnDrop(temp_dest.clone());
        let candidates = self.get_candidate_urls(url);
        let mut last_error = None;

        for (candidate_url, timeout) in candidates {
            info!("Attempting download from {}", candidate_url);

            // Retry transient failures on the same candidate before falling back to the next one.
            let mut download_res = Err(DownloadError::AllSourcesFailed { url: url.to_string() });
            for attempt in 0..MAX_ATTEMPTS_PER_CANDIDATE {
                if attempt > 0 {
                    tokio::time::sleep(Duration::from_millis(500 * (1 << attempt))).await;
                }
                download_res = self
                    .attempt_download(
                        &candidate_url,
                        timeout,
                        &temp_dest,
                        expected_sha1,
                        expected_size,
                        progress_tx.as_ref(),
                        task_id,
                    )
                    .await;
                match &download_res {
                    Ok(()) => break,
                    // A checksum mismatch will not heal by retrying the same bytes.
                    Err(DownloadError::ValidationFailed { .. } | DownloadError::SizeExceeded { .. } | DownloadError::RedirectBlocked { .. }) => break,
                    Err(e) => warn!("Attempt {} for {} failed: {}", attempt + 1, candidate_url, e),
                }
                let _ = fs::remove_file(&temp_dest).await;
            }

            match download_res {
                Ok(()) => {
                    // Download and validation succeeded; atomically replace destination
                    // rename replaces an existing file on Windows, so no remove-then-rename gap.
                    fs::rename(&temp_dest, dest).await?;
                    info!("Successfully downloaded to {:?}", dest);
                    return Ok(());
                }
                Err(err) => {
                    warn!(
                        "Download attempt failed for {}: {}. Trying next fallback candidate if available.",
                        candidate_url, err
                    );
                    if temp_dest.exists() {
                        let _ = fs::remove_file(&temp_dest).await;
                    }
                    last_error = Some(err);
                }
            }
        }

        Err(last_error.unwrap_or_else(|| DownloadError::AllSourcesFailed {
            url: url.to_string(),
        }))
    }

    /// One attempt against a single candidate URL (probe, then chunked or streamed download).
    #[allow(clippy::too_many_arguments)]
    async fn attempt_download(
        &self,
        candidate_url: &str,
        timeout: Duration,
        temp_dest: &Path,
        expected_sha1: Option<&str>,
        expected_size: Option<u64>,
        progress_tx: Option<&mpsc::Sender<DownloadProgress>>,
        task_id: &str,
    ) -> Result<(), DownloadError> {
        // Redirects off the known hosts are only followed when the SHA-1 will vouch for the bytes.
        let client = if expected_sha1.is_some() { &self.client } else { &self.strict_client };
        // Probe for Content-Length and Range support for files >= 4 MiB (skip probe if expected_size < threshold)
        let maybe_size = if let Some(sz) = expected_size {
            if sz < CHUNK_THRESHOLD_BYTES {
                None
            } else {
                probe_range_support(client, candidate_url, timeout)
                    .await
                    .ok()
                    .flatten()
            }
        } else {
            probe_range_support(client, candidate_url, timeout)
                .await
                .ok()
                .flatten()
        };
        let should_chunk = maybe_size
            .map(|sz| sz >= CHUNK_THRESHOLD_BYTES)
            .unwrap_or(false);

        if should_chunk {
            let total_sz = maybe_size.unwrap();
            // The chunked path preallocates the probed size, so the cap has to apply here too.
            if let Some(limit) = expected_size.filter(|&limit| total_sz > limit) {
                return Err(DownloadError::SizeExceeded { path: temp_dest.to_string_lossy().to_string(), limit });
            }
            match download_file_chunked(
                client,
                candidate_url,
                temp_dest,
                total_sz,
                timeout,
                expected_sha1,
                progress_tx,
                task_id,
            )
            .await
            {
                Ok(()) => Ok(()),
                Err(DownloadError::RangeNotSupported { .. }) => {
                    warn!(
                        "Server rejected HTTP Range for {}, falling back to single-stream download",
                        candidate_url
                    );
                    self.stream_download(
                        client,
                        candidate_url,
                        temp_dest,
                        timeout,
                        expected_sha1,
                        expected_size,
                        progress_tx,
                        task_id,
                    )
                    .await
                }
                Err(e) => Err(e),
            }
        } else {
            self.stream_download(
                client,
                candidate_url,
                temp_dest,
                timeout,
                expected_sha1,
                expected_size,
                progress_tx,
                task_id,
            )
            .await
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn stream_download(
        &self,
        client: &reqwest::Client,
        url: &str,
        temp_dest: &Path,
        timeout: Duration,
        expected_sha1: Option<&str>,
        expected_size: Option<u64>,
        progress_tx: Option<&mpsc::Sender<DownloadProgress>>,
        task_id: &str,
    ) -> Result<(), DownloadError> {
        let resp = crate::within(timeout, client.get(url).send()).await?.error_for_status()?;
        // The client stops at a redirect it does not trust and hands the 3xx answer back: that is not the file.
        if resp.status().is_redirection() {
            return Err(DownloadError::RedirectBlocked { url: url.to_string() });
        }
        let too_big = |n: u64| DownloadError::SizeExceeded {
            path: temp_dest.to_string_lossy().to_string(),
            limit: n,
        };
        if let Some((limit, len)) = expected_size.zip(resp.content_length()) {
            if len > limit {
                return Err(too_big(limit));
            }
        }

        let total_bytes = resp.content_length();
        let mut file = File::create(temp_dest).await?;
        let mut hasher = Sha1::new();
        let mut downloaded_bytes: u64 = 0;
        let start_time = Instant::now();
        let mut last_report = Instant::now();

        let mut stream_resp = resp;
        while let Some(chunk) = crate::within(timeout, stream_resp.chunk()).await? {
            hasher.update(&chunk);
            file.write_all(&chunk).await?;
            downloaded_bytes += chunk.len() as u64;
            if expected_size.is_some_and(|limit| downloaded_bytes > limit) {
                return Err(too_big(expected_size.unwrap_or(0)));
            }

            // Throttle UI events to ~10/s; never block the download on a slow consumer.
            if let Some(tx) = progress_tx.filter(|_| last_report.elapsed() >= Duration::from_millis(100)) {
                last_report = Instant::now();
                let elapsed = start_time.elapsed().as_secs_f64();
                let speed = if elapsed > 0.0 {
                    (downloaded_bytes as f64 / elapsed) as u64
                } else {
                    0
                };
                let _ = tx.try_send(DownloadProgress {
                    task_id: task_id.to_string(),
                    downloaded_bytes,
                    total_bytes,
                    speed_bytes_per_sec: speed,
                });
            }
        }

        file.flush().await?;

        // Final event so consumers always see 100% despite throttling.
        if let Some(tx) = progress_tx {
            let _ = tx.try_send(DownloadProgress {
                task_id: task_id.to_string(),
                downloaded_bytes,
                total_bytes,
                speed_bytes_per_sec: 0,
            });
        }

        let calculated_sha1 = format!("{:x}", hasher.finalize());
        if let Some(exp) = expected_sha1 {
            if !exp.eq_ignore_ascii_case(&calculated_sha1) {
                return Err(DownloadError::ValidationFailed {
                    path: temp_dest.to_string_lossy().to_string(),
                    expected: exp.to_string(),
                    actual: calculated_sha1,
                });
            }
        }

        Ok(())
    }

    /// Parallel batch download with concurrency semaphore.
    pub async fn download_batch(
        &self,
        tasks: Vec<DownloadTask>,
        progress_tx: Option<mpsc::Sender<DownloadProgress>>,
    ) -> Result<usize, DownloadError> {
        self.download_batch_each(tasks, progress_tx, |_| {}).await
    }

    /// `download_batch` that also calls `on_done` with the number of files finished so far, after each one.
    pub async fn download_batch_each(
        &self,
        tasks: Vec<DownloadTask>,
        progress_tx: Option<mpsc::Sender<DownloadProgress>>,
        mut on_done: impl FnMut(u64) + Send,
    ) -> Result<usize, DownloadError> {
        let total = tasks.len();
        let semaphore = Arc::new(Semaphore::new(self.concurrency_limit));
        let mut join_set = tokio::task::JoinSet::new();

        for (i, task) in tasks.into_iter().enumerate() {
            let sem = semaphore.clone();
            let downloader = self.clone();
            let p_tx = progress_tx.clone();
            let task_id = format!("task-{}", i);

            join_set.spawn(async move {
                let _permit = sem
                    .acquire()
                    .await
                    .map_err(|e| DownloadError::Io(std::io::Error::other(e.to_string())))?;
                downloader
                    .download_file_with_size(
                        &task.url,
                        PathBuf::from(task.destination),
                        task.expected_sha1.as_deref(),
                        task.expected_size,
                        p_tx,
                        &task_id,
                    )
                    .await
            });
        }

        let mut completed = 0;
        while let Some(res) = join_set.join_next().await {
            match res {
                Ok(Ok(())) => {
                    completed += 1;
                    on_done(completed as u64);
                }
                Ok(Err(e)) => return Err(e),
                Err(e) => return Err(DownloadError::Io(std::io::Error::other(e.to_string()))),
            }
        }

        info!("Batch download finished: {}/{} tasks succeeded.", completed, total);
        Ok(completed)
    }
}

struct RemoveOnDrop(PathBuf);

impl Drop for RemoveOnDrop {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_batch_counts_each_finished_file() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 1024];
                let _ = s.read(&mut buf).await;
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1\r\nConnection: close\r\n\r\nx").await;
            }
        });

        let dir = std::env::temp_dir().join(format!("fc_count_{}", std::process::id()));
        let tasks = ["a", "b"]
            .map(|n| DownloadTask {
                url: format!("http://{addr}/{n}"),
                destination: dir.join(n).to_string_lossy().to_string(),
                expected_sha1: None,
                expected_size: Some(1),
            })
            .to_vec();
        let mut counts = Vec::new();
        Downloader::default().download_batch_each(tasks, None, |done| counts.push(done)).await.unwrap();
        assert_eq!(counts, [1, 2]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn dropping_a_download_leaves_no_temp_file() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut s, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 1024];
            let _ = s.read(&mut buf).await;
            s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 50\r\n\r\nxxxxx").await.unwrap();
            tokio::time::sleep(Duration::from_secs(30)).await;
        });

        let dir = std::env::temp_dir().join(format!("fc_drop_{}", std::process::id()));
        let dl = Downloader::new(Duration::from_secs(10), Duration::from_secs(10), 1);
        let url = format!("http://{addr}/f");
        let dest = dir.join("f");
        let download = dl.download_file_with_size(&url, &dest, None, Some(50), None, "drop");
        assert!(tokio::time::timeout(Duration::from_millis(600), download).await.is_err());
        let left: Vec<_> = std::fs::read_dir(&dir).unwrap().collect();
        assert!(left.is_empty(), "{left:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Every download's future is nested inside the provisioning futures, which run on 2 MiB worker threads:
    /// a large value held across `.await` overflowed the stack on a first Forge install.
    #[test]
    fn download_future_stays_small() {
        let dl = Downloader::default();
        let size = std::mem::size_of_val(&dl.download_file("u", "d", None, None, "t"));
        assert!(size < 8 * 1024, "download_file future is {size} bytes");
    }

    #[tokio::test]
    async fn slow_but_steady_body_finishes_past_the_timeout() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut s, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 1024];
            let _ = s.read(&mut buf).await;
            s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 50\r\n\r\n").await.unwrap();
            // 5 pieces 300 ms apart: 1.5 s in total, never more than 0.3 s without data.
            for _ in 0..5 {
                s.write_all(&[b'x'; 10]).await.unwrap();
                s.flush().await.unwrap();
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
        });

        let dl = Downloader::new(Duration::from_secs(1), Duration::from_secs(1), 1);
        let dest = std::env::temp_dir().join(format!("fc_slow_{}", std::process::id()));
        let res = dl
            .download_file_with_size(&format!("http://{addr}/f"), &dest, None, Some(50), None, "slow")
            .await;
        assert!(res.is_ok(), "{res:?}");
        assert_eq!(std::fs::metadata(&dest).unwrap().len(), 50);
        let _ = std::fs::remove_file(&dest);
    }

    #[test]
    fn test_official_strict_isolation_no_fallback() {
        let dl = Downloader::new(Duration::from_secs(3), Duration::from_secs(10), 4);
        let candidates = dl.get_candidate_urls("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json");

        // Strict isolation: only 1 candidate, strictly Official Mojang
        assert_eq!(candidates.len(), 1);
        assert_eq!(candidates[0].0, "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json");
        assert_eq!(candidates[0].1, Duration::from_secs(3));
    }

    #[test]
    fn test_bmclapi_mirror_candidate() {
        let dl = Downloader::new_with_provider(
            MirrorProvider::Bmclapi,
            false,
            Duration::from_secs(5),
            Duration::from_secs(10),
            4,
        );
        let candidates = dl.get_candidate_urls("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json");

        assert_eq!(candidates.len(), 1);
        assert_eq!(candidates[0].0, "https://bmclapi2.bangbang93.com/mc/game/version_manifest_v2.json");
        assert_eq!(candidates[0].1, Duration::from_secs(5));
    }

    #[test]
    fn mirror_falls_back_to_the_official_url() {
        let dl = Downloader::new_with_provider(MirrorProvider::Bmclapi, true, Duration::from_secs(3), Duration::from_secs(10), 4);
        let c = dl.get_candidate_urls("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json");
        assert_eq!(c.len(), 2);
        assert_eq!(c[0], ("https://bmclapi2.bangbang93.com/mc/game/version_manifest_v2.json".to_string(), Duration::from_secs(3)));
        assert_eq!(c[1], ("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json".to_string(), Duration::from_secs(10)));
        // A URL the mirror does not rewrite has nothing to fall back to.
        assert_eq!(dl.get_candidate_urls("https://cdn.modrinth.com/a.jar").len(), 1);
        // Official mode never turns to a mirror, even with fallback allowed.
        let off = Downloader::new_with_provider(MirrorProvider::Official, true, Duration::from_secs(3), Duration::from_secs(10), 4);
        assert_eq!(off.get_candidate_urls("https://piston-meta.mojang.com/x").len(), 1);
    }

    #[test]
    fn trusted_hosts_match_whole_labels() {
        assert!(is_trusted_host("mirrors.cernet.edu.cn"));
        assert!(is_trusted_host("cdn.modrinth.com"));
        assert!(!is_trusted_host("evilmodrinth.com"));
        assert!(!is_trusted_host("example.com"));
    }

    /// Http server answering every connection with `response`.
    async fn serve_once(response: Vec<u8>) -> std::net::SocketAddr {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            // The probe (HEAD) and the download (GET) are separate connections.
            while let Ok((mut s, _)) = listener.accept().await {
                let response = response.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 1024];
                    let _ = s.read(&mut buf).await;
                    let _ = s.write_all(&response).await;
                });
            }
        });
        addr
    }

    /// The chunked path preallocates the probed size, so a file bigger than the cap must stop before any download.
    #[tokio::test]
    async fn probed_size_larger_than_expected_size_is_rejected_before_chunking() {
        let size = CHUNK_THRESHOLD_BYTES + 1;
        let head = format!("HTTP/1.1 200 OK\r\nAccept-Ranges: bytes\r\nContent-Length: {size}\r\nConnection: close\r\n\r\n");
        let addr = serve_once(head.into_bytes()).await;
        let dl = Downloader::new(Duration::from_secs(2), Duration::from_secs(2), 1);
        let dest = std::env::temp_dir().join(format!("fc_probe_big_{}", std::process::id()));
        let limit = CHUNK_THRESHOLD_BYTES;
        let res = dl.download_file_with_size(&format!("http://{addr}/f"), &dest, None, Some(limit), None, "probe").await;
        assert!(matches!(res, Err(DownloadError::SizeExceeded { limit: l, .. }) if l == limit), "{res:?}");
        assert!(!dest.exists());
    }
    #[tokio::test]
    async fn body_larger_than_expected_size_is_rejected() {
        let mut resp = b"HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n".to_vec();
        resp.extend(vec![b'x'; 5000]);
        let addr = serve_once(resp).await;
        let dl = Downloader::new(Duration::from_secs(2), Duration::from_secs(2), 1);
        let dest = std::env::temp_dir().join(format!("fc_big_{}", std::process::id()));
        let res = dl.download_file_with_size(&format!("http://{addr}/f"), &dest, None, Some(1000), None, "big").await;
        assert!(matches!(res, Err(DownloadError::SizeExceeded { limit: 1000, .. })), "{res:?}");
        assert!(!dest.exists());
    }

    #[tokio::test]
    async fn redirect_off_trusted_hosts_needs_a_sha1() {
        // https is required for a redirect to be followed at all, so the strict client stops at the 302
        // for an untrusted target and the error status is returned.
        let resp = b"HTTP/1.1 302 Found\r\nLocation: https://example.com/\r\nContent-Length: 0\r\n\r\n".to_vec();
        let addr = serve_once(resp).await;
        let dl = Downloader::new(Duration::from_secs(2), Duration::from_secs(2), 1);
        let dest = std::env::temp_dir().join(format!("fc_redir_{}", std::process::id()));
        let res = dl.download_file_with_size(&format!("http://{addr}/f"), &dest, None, None, None, "r").await;
        assert!(res.is_err(), "{res:?}");
        assert!(!dest.exists());
    }

    #[tokio::test]
    async fn a_redirect_answer_is_never_saved_as_the_file() {
        let resp = b"HTTP/1.1 302 Found\r\nLocation: https://example.com/x\r\nContent-Length: 5\r\n\r\nmoved".to_vec();
        let addr = serve_once(resp).await;
        // Plain http redirect targets are never followed, so the 302 itself comes back.
        let dl = Downloader::new(Duration::from_secs(2), Duration::from_secs(2), 1);
        let dest = std::env::temp_dir().join(format!("fc_302_{}", std::process::id()));
        let res = dl.download_file_with_size(&format!("http://{addr}/f"), &dest, None, None, None, "r").await;
        assert!(matches!(res, Err(DownloadError::RedirectBlocked { .. })), "{res:?}");
        assert!(!dest.exists());
    }
}
