//! Automated pre-launch provisioning engine: manifests, client jar, libraries, assets, and Mojang JRE.

use super::ui_language::tr;
use std::path::{Path, PathBuf};
use std::time::Duration;
use focusite_core::java::{
    fetch_mojang_runtime_download_list, get_mojang_component_name, get_recommended_java_version,
    resolve_or_locate_java,
};
use focusite_core::manifest::{
    get_current_arch, get_current_os, maven_to_path, AssetIndexFile, VersionManifest,
    VersionManifestV2,
};
use focusite_download::chunked::DownloadTask;
use focusite_download::mirror::{MirrorManager, MirrorProvider};
use focusite_download::Downloader;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncBufReadExt;
use tracing::info;

use super::instance::InstanceDiskConfig;
use focusite_core::lease::Lease;

/// Gives each plain Maven library the SHA-1 its official repository publishes next to the jar (`<url>.sha1`).
/// The mirror has no `.sha1` files, so they always come from the official server; when that cannot be
/// reached or has none, the library is downloaded without a checksum (size and redirect limits still apply).
async fn with_maven_sha1(tasks: Vec<(String, DownloadTask)>) -> Vec<DownloadTask> {
    let official = Downloader::new(Duration::from_secs(5), Duration::from_secs(5), 4);
    let mut set = tokio::task::JoinSet::new();
    for (i, (url, task)) in tasks.iter().enumerate() {
        let (official, sha_url) = (official.clone(), format!("{url}.sha1"));
        let tmp = PathBuf::from(format!("{}.sha1-{}", task.destination, std::process::id()));
        set.spawn(async move { (i, published_sha1(&official, &sha_url, &tmp).await) });
    }
    let mut sums = vec![None; tasks.len()];
    while let Some(Ok((i, sum))) = set.join_next().await {
        sums[i] = sum;
    }
    tasks.into_iter().zip(sums).map(|((_, mut t), sum)| { t.expected_sha1 = sum; t }).collect()
}

/// The SHA-1 in the `.sha1` file at `sha_url`, or `None` when there is none or it cannot be fetched.
async fn published_sha1(downloader: &Downloader, sha_url: &str, tmp: &Path) -> Option<String> {
    // A SHA-1 file is 40 hex digits, so anything over 128 bytes is not one.
    let got = downloader.download_file_with_size(sha_url, tmp, None, Some(128), None, "published-sha1").await;
    let text = got.ok().and_then(|_| std::fs::read_to_string(tmp).ok());
    let _ = std::fs::remove_file(tmp);
    text.and_then(|t| parse_sha1_file(&t))
}

/// The first word of a `.sha1` file, when it is 40 hex digits.
fn parse_sha1_file(text: &str) -> Option<String> {
    let word = text.split_whitespace().next()?;
    (word.len() == 40 && word.bytes().all(|b| b.is_ascii_hexdigit())).then(|| word.to_ascii_lowercase())
}

/// Profile directory id of a loader instance: written by `install_meta_loader` (Fabric/Quilt) or by the
/// official installer (Forge/NeoForge; id format unverified against every release line).
pub fn loader_profile_id(cfg: &InstanceDiskConfig) -> Option<String> {
    let ver = cfg.loader_version.as_ref()?;
    match cfg.loader.to_lowercase().as_str() {
        l @ ("fabric" | "quilt" | "forge") => Some(format!("{}-{}-{}", cfg.version, l, ver)),
        // NeoForge for 1.20.1 is a Forge fork and installs a forge-style profile.
        "neoforge" if cfg.version == "1.20.1" => Some(format!("{}-forge-{}", cfg.version, ver)),
        "neoforge" => Some(format!("neoforge-{}", ver)),
        _ => None,
    }
}

fn is_forge_family(cfg: &InstanceDiskConfig) -> bool {
    cfg.loader_version.is_some() && matches!(cfg.loader.to_lowercase().as_str(), "forge" | "neoforge")
}

static FORGE_INSTALL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Unless the installer succeeded (failure, timeout, or the install being cancelled): stops it with its
/// children and removes the half written profile, whose presence would otherwise pass for "installed".
struct InstallerGuard {
    pid: Option<u32>,
    profile_dir: PathBuf,
    done: bool,
}

impl Drop for InstallerGuard {
    fn drop(&mut self) {
        if self.done {
            return;
        }
        if let Some(pid) = self.pid {
            focusite_core::process::kill_process_tree_blocking(pid);
        }
        // Windows can keep a killed process's files locked for a moment.
        for _ in 0..10 {
            match std::fs::remove_dir_all(&self.profile_dir) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => std::thread::sleep(Duration::from_millis(100)),
                _ => break,
            }
        }
    }
}

/// Present with the size its manifest states (0 = not stated). A killed installer can leave half a file.
fn is_complete(path: &Path, size: u64) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.is_file() && (size == 0 || m.len() == size))
}

fn is_java_launcher(path: &Path) -> bool {
    let stem = path.file_stem().and_then(|s| s.to_str());
    matches!(stem, Some("java" | "javaw")) && path.parent().is_some_and(|p| p.ends_with("bin"))
}

/// Runs the official Forge/NeoForge installer headlessly so it writes `versions/<id>/<id>.json` and its libraries.
async fn run_forge_installer(
    sink: &dyn ProgressSink,
    cfg: &InstanceDiskConfig,
    app_data: &Path,
    java: &Path,
    downloader: &Downloader,
    profile_id: &str,
) -> Result<(), String> {
    let ldr_ver = cfg.loader_version.as_deref().unwrap_or_default();
    let url = focusite_core::installer::forge_installer_url(&cfg.loader, &cfg.version, ldr_ver)
        .map_err(|e| e.to_string())?;
    let installer = app_data.join("installers").join(format!("{}-installer.jar", profile_id));
    let downloading = tr!("正在下載 {} 安裝程式...", "Downloading the {} installer...", cfg.loader);
    sink.report("loader", &downloading, 0, 0, 0);
    // The mirror's CDN hands out different hosts, so the file is checked against the official repository's SHA-1.
    let official = Downloader::new(Duration::from_secs(5), Duration::from_secs(5), 1);
    let sha = published_sha1(&official, &format!("{url}.sha1"), &installer.with_extension("sha1-tmp")).await;
    download_reporting_bytes(downloader, sink, "loader", &downloading, &url, &installer, sha.as_deref(), &format!("installer-{}", profile_id))
        .await
        .map_err(|e| format!("E_LOADER_DOWNLOAD_FAILED: {} {}", cfg.loader, e))?;

    // The installer refuses to run without a launcher profile file in the target directory.
    let profiles = app_data.join("launcher_profiles.json");
    if !profiles.is_file() {
        super::atomic_write(&profiles, br#"{"profiles":{},"version":3}"#)
            .map_err(super::ctx("E_LOADER_INSTALL_FAILED"))?;
    }

    // java.exe (not javaw.exe) so the installer's output is captured.
    let java = java.with_file_name(if cfg!(windows) { "java.exe" } else { "java" });
    let args = forge_installer_args(&cfg.loader, &installer, app_data);
    sink.report("loader", &tr!("正在執行 {} 安裝程式...", "Running the {} installer...", cfg.loader), 0, 0, 0);
    let mut child = focusite_core::process::ProcessLauncher::spawn_direct_with_env(&java, app_data, &args, None)
        .map_err(|e| format!("E_LOADER_INSTALL_FAILED: {} {}", cfg.loader, e))?;
    let mut guard = InstallerGuard { pid: child.id(), profile_dir: app_data.join("versions").join(profile_id), done: false };

    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    fn pipe<R: tokio::io::AsyncRead + Unpin + Send + 'static>(r: R, tx: tokio::sync::mpsc::UnboundedSender<String>) {
        tokio::spawn(async move {
            let mut lines = tokio::io::BufReader::new(r).lines();
            while let Ok(Some(l)) = lines.next_line().await {
                let _ = tx.send(l);
            }
        });
    }
    if let Some(o) = child.stdout.take() { pipe(o, tx.clone()); }
    if let Some(e) = child.stderr.take() { pipe(e, tx.clone()); }
    drop(tx);

    let mut tail: std::collections::VecDeque<String> = std::collections::VecDeque::new();
    let run = async {
        // The installer prints tens of thousands of lines; the dialog only shows the latest one.
        let mut shown: Option<std::time::Instant> = None;
        while let Some(line) = rx.recv().await {
            if shown.is_none_or(|t| t.elapsed() >= Duration::from_millis(100)) {
                shown = Some(std::time::Instant::now());
                sink.report("loader", &line, 0, 0, 0);
            }
            if tail.len() >= 20 {
                tail.pop_front();
            }
            tail.push_back(line);
        }
        child.wait().await
    };
    let outcome = tokio::time::timeout(Duration::from_secs(15 * 60), run).await;
    // An exited installer's pid may be reused by another process, so only a still running one is killed.
    if matches!(outcome, Ok(Ok(_))) {
        guard.pid = None;
    }
    match outcome {
        Ok(Ok(st)) if st.success() => {
            guard.done = true;
            Ok(())
        }
        Ok(Ok(st)) => Err(format!("E_LOADER_INSTALL_FAILED: {} {} {}", cfg.loader, st, tail.into_iter().collect::<Vec<_>>().join(" | "))),
        Ok(Err(e)) => Err(format!("E_LOADER_INSTALL_FAILED: {} {}", cfg.loader, e)),
        Err(_) => Err(format!("E_LOADER_INSTALL_TIMEOUT: {}", cfg.loader)),
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct InstanceProvisionProgressPayload {
    pub instance_id: String,
    pub step: String, // "manifest" | "client_jar" | "libraries" | "assets" | "java" | "done"
    pub message: String,
    pub current: u64,
    pub total: u64,
    pub percentage: f32,
    pub speed_bytes_per_sec: u64,
}

/// Where a provisioning run reports its progress; the run itself does not know who listens.
pub trait ProgressSink: Send + Sync {
    fn report(&self, step: &str, message: &str, current: u64, total: u64, speed: u64);
}

/// Percentage shown by the install dialog; 0 while the total is unknown.
fn progress_percentage(current: u64, total: u64) -> f32 {
    if total > 0 {
        ((current as f64 / total as f64) * 100.0) as f32
    } else {
        0.0
    }
}

/// Sends the reports of one instance to the UI as `instance-install-progress` events.
pub struct TauriSink {
    app: AppHandle,
    instance_id: String,
}

impl TauriSink {
    pub fn new(app: &AppHandle, instance_id: &str) -> Self {
        Self { app: app.clone(), instance_id: instance_id.to_string() }
    }
}

impl TauriSink {
    /// Terminal report of a failed install, so the UI stops showing it.
    pub fn fail(&self, message: &str) {
        self.report("error", message, 0, 0, 0);
    }
}

impl ProgressSink for TauriSink {
    fn report(&self, step: &str, message: &str, current: u64, total: u64, speed: u64) {
        let _ = self.app.emit(
            "instance-install-progress",
            InstanceProvisionProgressPayload {
                instance_id: self.instance_id.clone(),
                step: step.to_string(),
                message: message.to_string(),
                current,
                total,
                percentage: progress_percentage(current, total),
                speed_bytes_per_sec: speed,
            },
        );
    }
}

/// Arguments that run the official Forge/NeoForge installer headlessly into `app_data`.
fn forge_installer_args(loader: &str, installer: &Path, app_data: &Path) -> Vec<String> {
    let flag = if loader.eq_ignore_ascii_case("neoforge") { "--install-client" } else { "--installClient" };
    vec![
        "-jar".to_string(),
        installer.to_string_lossy().to_string(),
        flag.to_string(),
        app_data.to_string_lossy().to_string(),
    ]
}

/// Platform key of Mojang's Java runtime list; `None` when Mojang publishes none for this platform.
fn runtime_os(os: &str, arch: &str) -> Option<&'static str> {
    match (os, arch) {
        ("windows", "x86") => Some("windows-x86"),
        ("windows", "arm64") => Some("windows-arm64"),
        ("windows", _) => Some("windows-x64"),
        ("osx", "arm64") => Some("mac-os-arm64"),
        ("osx", _) => Some("mac-os"),
        ("linux", "x86") => Some("linux-i386"),
        ("linux", _) => Some("linux"),
        _ => None,
    }
}

/// Key of the natives classifier in a library's `downloads.classifiers` for this platform.
fn native_classifier_key(os: &str, arch: &str) -> &'static str {
    if os == "windows" {
        if arch == "x86" {
            "natives-windows-32"
        } else if arch == "arm64" {
            "natives-windows-arm64"
        } else {
            "natives-windows"
        }
    } else if os == "osx" {
        if arch == "arm64" {
            "natives-macos-arm64"
        } else {
            "natives-macos"
        }
    } else {
        "natives-linux"
    }
}

/// Downloads tasks, reporting the number of files finished (at most ten times a second).
async fn download_with_progress(
    downloader: &Downloader,
    sink: &dyn ProgressSink,
    step: &str,
    label: &str,
    tasks: Vec<DownloadTask>,
) -> Result<(), focusite_download::DownloadError> {
    let total = tasks.len() as u64;
    let report = |done: u64| sink.report(step, &format!("{} ({}/{})", label, done, total), done, total, 0);
    report(0);
    let mut last = std::time::Instant::now();
    downloader
        .download_batch_each(tasks, None, |done| {
            if done == total || last.elapsed() >= Duration::from_millis(100) {
                last = std::time::Instant::now();
                report(done);
            }
        })
        .await?;
    Ok(())
}

/// One large file, reported by bytes as it arrives.
#[allow(clippy::too_many_arguments)]
async fn download_reporting_bytes(
    downloader: &Downloader,
    sink: &dyn ProgressSink,
    step: &str,
    message: &str,
    url: &str,
    destination: &Path,
    sha1: Option<&str>,
    task_id: &str,
) -> Result<(), focusite_download::DownloadError> {
    let (tx, mut rx) = tokio::sync::mpsc::channel(16);
    // Boxed: the download future is large and this one is nested deep inside provisioning.
    let mut download = Box::pin(downloader.download_file(url, destination, sha1, Some(tx), task_id));
    loop {
        tokio::select! {
            result = &mut download => return result,
            Some(p) = rx.recv() => sink.report(step, message, p.downloaded_bytes, p.total_bytes.unwrap_or(0), p.speed_bytes_per_sec),
        }
    }
}

/// Key of an instance's running install in the job cancel registry.
fn install_job_id(instance_id: &str) -> String {
    format!("install:{instance_id}")
}

/// Stops the running install of an instance. Ignored when none is running.
#[tauri::command]
pub fn cancel_install(instance_id: String) -> Result<(), String> {
    super::instance::validate_safe_id(&instance_id)?;
    super::import_support::cancel_job(install_job_id(&instance_id));
    Ok(())
}

/// `ensure_instance_provisioned` that `cancel_install` can stop. A failure or cancel is reported to the UI.
pub async fn provision_cancellable(
    sink: &TauriSink,
    instance_id: &str,
    instance_config: &InstanceDiskConfig,
    lease: &Lease,
) -> Result<PathBuf, String> {
    let session = super::import_support::JobSession::register(None, install_job_id(instance_id));
    // Dropping the provisioning future aborts its downloads; guards inside clean up what was half done.
    let result = tokio::select! {
        r = ensure_instance_provisioned(sink, instance_id, instance_config, lease) => r,
        _ = session.cancelled() => Err(super::import_support::CANCELLED_MESSAGE.to_string()),
    }
    // A cancel that arrived just as the last step finished must not start the game.
    .and_then(|java| session.check().map(|()| java));
    if let Err(e) = &result {
        sink.fail(e);
    }
    result
}

/// Ensures all client requirements exist on disk prior to launch:
/// 1. Version JSON manifest
/// 2. Client .jar file (stored in CAS and linked/copied to versions/{version}/{version}.jar)
/// 3. Filtered OS libraries
/// 4. Natives extraction (excluding META-INF)
/// 5. Asset index and objects
/// 6. Mojang Java Runtime provisioning if not present
pub async fn ensure_instance_provisioned(
    sink: &dyn ProgressSink,
    instance_id: &str,
    instance_config: &InstanceDiskConfig,
    // The caller already holds the instance; taking it here would make a launch refuse itself.
    _lease: &Lease,
) -> Result<PathBuf, String> {
    // The config file may have been edited or come from elsewhere; these become paths below.
    super::instance::check_version_fields(
        &instance_config.version,
        &instance_config.loader,
        instance_config.loader_version.as_deref(),
    )?;
    let app_data = super::get_app_data_dir();
    let versions_dir = app_data.join("versions");
    let libraries_dir = app_data.join("libraries");
    let assets_dir = app_data.join("assets");
    let runtime_dir = app_data.join("runtime");

    let mirror_enabled = super::settings::is_bmclapi_mirror_enabled();
    let provider = if mirror_enabled {
        MirrorProvider::Bmclapi
    } else {
        MirrorProvider::Official
    };

    let downloader = Downloader::new_with_provider(
        provider,
        // With the mirror on, a mirror that fails falls back to the official server.
        true,
        Duration::from_secs(10),
        Duration::from_secs(15),
        16,
    );

    // ==========================================
    // 1. Version JSON Manifest
    // ==========================================
    sink.report("manifest", &tr!("正在解析遊戲版本設定資訊...", "Reading the game version settings..."), 0, 0, 0);

    let version_id = &instance_config.version;
    let version_folder = versions_dir.join(version_id);
    let version_json_path = version_folder.join(format!("{}.json", version_id));

    let manifest = if version_json_path.is_file() {
        let content = std::fs::read_to_string(&version_json_path)
            .map_err(super::ctx("E_VERSION_FILE_BROKEN"))?;
        serde_json::from_str::<VersionManifest>(&content)
            .map_err(super::ctx("E_VERSION_FILE_BROKEN"))?
    } else {
        // Fetch from Mojang Version Manifest V2
        std::fs::create_dir_all(&version_folder)
            .map_err(super::ctx("E_VERSION_FILE_WRITE_FAILED"))?;

        let manifest_root_url = MirrorManager::rewrite_url(
            "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json",
            provider,
        );

        let v2 = VersionManifestV2::fetch_remote(&manifest_root_url)
            .await
            .map_err(super::ctx("E_VERSION_LIST_FAILED"))?;

        let entry = v2
            .versions
            .into_iter()
            .find(|v| &v.id == version_id)
            .ok_or_else(|| format!("E_VERSION_NOT_FOUND: {}", version_id))?;

        let detail_url = MirrorManager::rewrite_url(&entry.url, provider);
        let detail = VersionManifest::fetch_remote(&detail_url)
            .await
            .map_err(super::ctx("E_VERSION_LIST_FAILED"))?;

        let serialized = serde_json::to_string_pretty(&detail)
            .map_err(super::ctx("E_VERSION_FILE_WRITE_FAILED"))?;
        // Atomic, so an interrupted write never leaves a half file that blocks every later launch.
        super::atomic_write(&version_json_path, serialized.as_bytes())
            .map_err(super::ctx("E_VERSION_FILE_WRITE_FAILED"))?;

        detail
    };

    // If instance specifies Fabric or Quilt loader, install loader profile & merge manifest
    let mut manifest = if !instance_config.loader.eq_ignore_ascii_case("vanilla") {
        if let Some(ref ldr_ver) = instance_config.loader_version {
            let loader_str = &instance_config.loader;
            if loader_str.eq_ignore_ascii_case("fabric") || loader_str.eq_ignore_ascii_case("quilt") {
                // Reuse the cached merged profile so offline launches keep working.
                let cached = loader_profile_id(instance_config)
                    .map(|pid| versions_dir.join(&pid).join(format!("{}.json", pid)))
                    .filter(|p| p.is_file())
                    .and_then(|p| std::fs::read_to_string(p).ok())
                    .and_then(|s| serde_json::from_str::<VersionManifest>(&s).ok());
                match cached {
                    Some(m) => m,
                    None => {
                        sink.report("loader", &tr!("正在安裝 {} 模組載入器設定檔...", "Installing the {} loader profile...", loader_str), 0, 0, 0);
                        focusite_core::installer::install_meta_loader(
                            loader_str,
                            version_id,
                            ldr_ver,
                            &manifest,
                            &versions_dir,
                            mirror_enabled,
                        )
                        .await
                        .map_err(super::ctx("E_LOADER_INSTALL_FAILED"))?
                    }
                }
            } else {
                manifest
            }
        } else {
            manifest
        }
    } else {
        manifest
    };

    // ==========================================
    // 2. Client .jar File
    // ==========================================
    let client_jar_path = version_folder.join(format!("{}.jar", version_id));
    if !client_jar_path.is_file() {
        if let Some(ref downloads) = manifest.downloads {
            let client_dl = &downloads.client;
            let downloading = tr!("正在下載 Minecraft 客戶端核心 (自動 HTTP Range 分塊)...", "Downloading the Minecraft client...");
            sink.report("client_jar", &downloading, 0, client_dl.size, 0);

            // The jar is shared by every instance of this version through `versions\`, so it needs no CAS.
            // `download_file` verifies the SHA-1 on a temp file next to the target, then renames it into place.
            let target_url = MirrorManager::rewrite_url(&client_dl.url, provider);
            download_reporting_bytes(&downloader, sink, "client_jar", &downloading, &target_url, &client_jar_path, Some(&client_dl.sha1), &format!("client-{}", version_id))
                .await
                .map_err(super::ctx("E_CLIENT_DOWNLOAD_FAILED"))?;
        }
    }

    // Forge/NeoForge: the official installer needs the vanilla jar, so it runs after step 2.
    let mut early_java: Option<PathBuf> = None;
    if is_forge_family(instance_config) {
        if let Some(pid) = loader_profile_id(instance_config) {
            let profile_path = versions_dir.join(&pid).join(format!("{}.json", pid));
            // The profile is shared by instances and exists half written while an installer runs, so the check
            // waits its turn. Held until the installer has succeeded or been cleaned up.
            let installing = FORGE_INSTALL.lock().await;
            if !profile_path.is_file() {
                let vanilla_major = manifest
                    .java_version
                    .as_ref()
                    .map(|j| j.major_version)
                    .unwrap_or_else(|| get_recommended_java_version(version_id));
                let java = ensure_java(sink, vanilla_major, instance_config.java_path.as_deref(), &downloader, provider, &runtime_dir).await?;
                run_forge_installer(sink, instance_config, &app_data, &java, &downloader, &pid).await?;
                early_java = Some(java);
            }
            drop(installing);
            let content = std::fs::read_to_string(&profile_path)
                .map_err(|e| format!("E_LOADER_NO_PROFILE: {} {}", profile_path.display(), e))?;
            let profile: VersionManifest = serde_json::from_str(&content)
                .map_err(super::ctx("E_VERSION_FILE_BROKEN"))?;
            manifest = if profile.inherits_from.is_some() { profile.merge_parent(&manifest) } else { profile };
        }
    }

    // ==========================================
    // 3. Libraries & Natives
    // ==========================================
    let os_name = get_current_os();
    let os_arch = get_current_arch();
    let allowed_libs = manifest.allowed_libraries(os_name, os_arch);

    let mut lib_tasks = Vec::new();
    // Plain Maven libraries (Fabric/Quilt): their official URL, to look up the published SHA-1.
    let mut maven_tasks: Vec<(String, DownloadTask)> = Vec::new();
    let mut native_jars = Vec::new();

    for lib in &allowed_libs {
        // Fabric/Quilt libraries are plain Maven coordinates without a `downloads` block.
        if lib.downloads.is_none() {
            // The name and repository come from a loader profile, so both are checked first.
            let url = lib
                .maven_download_url()
                .ok_or_else(|| format!("E_LIBRARY_INVALID: {}", lib.name))?;
            let dest = super::modpack::safe_rel_target(&libraries_dir, &lib.get_relative_path())?;
            if !dest.is_file() {
                let task = DownloadTask {
                    url: MirrorManager::rewrite_url(&url, provider),
                    destination: dest.to_string_lossy().to_string(),
                    expected_sha1: None,
                    expected_size: None,
                };
                maven_tasks.push((url, task));
            }
        }
        if let Some(ref downloads) = lib.downloads {
            if let Some(ref artifact) = downloads.artifact {
                let rel_path = artifact
                    .path
                    .clone()
                    .or_else(|| maven_to_path(&lib.name))
                    .unwrap_or_else(|| format!("{}.jar", lib.name.replace(':', "/")));
                // The manifest may come from a mirror, so its paths are checked before they are joined.
                let dest = super::modpack::safe_rel_target(&libraries_dir, &rel_path)?;

                // An empty url marks a library the Forge/NeoForge installer generates itself.
                if !is_complete(&dest, artifact.size) && !artifact.url.is_empty() {
                    let dl_url = MirrorManager::rewrite_url(&artifact.url, provider);
                    lib_tasks.push(DownloadTask {
                        url: dl_url,
                        destination: dest.to_string_lossy().to_string(),
                        expected_sha1: Some(artifact.sha1.clone()).filter(|h| !h.is_empty()),
                        expected_size: Some(artifact.size),
                    });
                }
            }

            // Check classifier natives
            if let Some(ref classifiers) = downloads.classifiers {
                let native_key = native_classifier_key(os_name, os_arch);

                if let Some(native_art) = classifiers.get(native_key) {
                    let rel_path = native_art
                        .path
                        .clone()
                        .unwrap_or_else(|| format!("natives/{}.jar", lib.name.replace(':', "/")));
                    let dest = super::modpack::safe_rel_target(&libraries_dir, &rel_path)?;

                    if !is_complete(&dest, native_art.size) {
                        let dl_url = MirrorManager::rewrite_url(&native_art.url, provider);
                        lib_tasks.push(DownloadTask {
                            url: dl_url,
                            destination: dest.to_string_lossy().to_string(),
                            expected_sha1: Some(native_art.sha1.clone()),
                            expected_size: Some(native_art.size),
                        });
                    }
                    native_jars.push(dest);
                }
            }
        }
    }

    if !maven_tasks.is_empty() {
        sink.report("libraries", &tr!("正在查詢依賴庫校驗碼...", "Looking up library checksums..."), 0, 0, 0);
    }
    lib_tasks.extend(with_maven_sha1(maven_tasks).await);

    if !lib_tasks.is_empty() {
        let total_libs = lib_tasks.len() as u64;
        sink.report("libraries",
            &tr!("正在下載核心依賴庫 (共 {} 個項目)...", "Downloading libraries ({} items)...", total_libs),
            0,
            total_libs,
            0,
        );

        download_with_progress(&downloader, sink, "libraries", &tr!("正在下載核心依賴庫", "Downloading libraries"), lib_tasks)
            .await
            .map_err(super::ctx("E_LIBRARIES_DOWNLOAD_FAILED"))?;
    }

    // Extract natives to instance natives dir
    let inst_dir = super::instance::instance_root(instance_id)?;
    let natives_dir = inst_dir.join("minecraft").join("bin").join("natives");
    if !natives_dir.exists() {
        let _ = std::fs::create_dir_all(&natives_dir);
    }

    for nat_jar in native_jars {
        if nat_jar.is_file() {
            extract_natives_excluding_meta_inf(&nat_jar, &natives_dir)?;
        }
    }

    // ==========================================
    // 4. Asset Index & Objects
    // ==========================================
    if let Some(ref index_ref) = manifest.asset_index {
        let index_dir = assets_dir.join("indexes");
        std::fs::create_dir_all(&index_dir)
            .map_err(super::ctx("E_ASSETS_DOWNLOAD_FAILED"))?;

        let index_file_path = index_dir.join(format!("{}.json", index_ref.id));
        if !index_file_path.is_file() {
            sink.report("assets",
                &tr!("正在取得遊戲資源索引 (Asset Index)...", "Fetching the asset index..."),
                0,
                0,
                0,
            );
            let index_url = MirrorManager::rewrite_url(&index_ref.url, provider);
            downloader
                .download_file(
                    &index_url,
                    &index_file_path,
                    Some(&index_ref.sha1),
                    None,
                    &format!("asset-index-{}", index_ref.id),
                )
                .await
                .map_err(super::ctx("E_ASSETS_DOWNLOAD_FAILED"))?;
        }

        // Parse index objects
        let index_content = std::fs::read_to_string(&index_file_path)
            .map_err(super::ctx("E_ASSETS_DOWNLOAD_FAILED"))?;
        let asset_index_obj = serde_json::from_str::<AssetIndexFile>(&index_content)
            .map_err(|e| {
                let _ = std::fs::remove_file(&index_file_path);
                format!("E_ASSETS_DOWNLOAD_FAILED: {}", e)
            })?;

        let objects_dir = assets_dir.join("objects");
        let mut asset_tasks = Vec::new();

        for obj in asset_index_obj.objects.values() {
            let hash_prefix = if obj.hash.len() >= 2 {
                &obj.hash[0..2]
            } else {
                "00"
            };
            let obj_dest = objects_dir.join(hash_prefix).join(&obj.hash);
            if !obj_dest.is_file() {
                let mojang_res_url = format!(
                    "https://resources.download.minecraft.net/{}/{}",
                    hash_prefix, obj.hash
                );
                let final_url = MirrorManager::rewrite_url(&mojang_res_url, provider);
                asset_tasks.push(DownloadTask {
                    url: final_url,
                    destination: obj_dest.to_string_lossy().to_string(),
                    expected_sha1: Some(obj.hash.clone()),
                    expected_size: Some(obj.size),
                });
            }
        }

        if !asset_tasks.is_empty() {
            let total_assets = asset_tasks.len() as u64;
            sink.report("assets",
                &tr!("正在下載遊戲聲音與貼圖資源 (共 {} 個檔案)...", "Downloading sounds and textures ({} files)...", total_assets),
                0,
                total_assets,
                0,
            );

            download_with_progress(&downloader, sink, "assets", &tr!("正在下載遊戲資源檔案", "Downloading game assets"), asset_tasks)
                .await
                .map_err(super::ctx("E_ASSETS_DOWNLOAD_FAILED"))?;
        }
    }

    // ==========================================
    // 5. Java Runtime Environment
    // ==========================================
    // The version manifest states the Java it needs; the version-string guess is only a fallback.
    let required_major = manifest
        .java_version
        .as_ref()
        .map(|j| j.major_version)
        .unwrap_or_else(|| get_recommended_java_version(version_id));
    let resolved_java = match early_java {
        Some(p) => p,
        None => {
            ensure_java(sink, required_major, instance_config.java_path.as_deref(), &downloader, provider, &runtime_dir)
                .await?
        }
    };

    sink.report("done", &tr!("所有依賴資源已全數就緒！", "Everything is ready!"), 100, 100, 0);
    info!("Instance {} provisioning succeeded. Java at {:?}", instance_id, resolved_java);

    Ok(resolved_java)
}

/// Resolves a usable Java, downloading the official Mojang runtime when none is installed.
async fn ensure_java(
    sink: &dyn ProgressSink,
    required_major: u32,
    custom: Option<&str>,
    downloader: &Downloader,
    provider: MirrorProvider,
    runtime_dir: &Path,
) -> Result<PathBuf, String> {
    let os_name = get_current_os();
    let os_arch = get_current_arch();
    let resolved_java = match resolve_or_locate_java(required_major, custom) {
        Ok(path) => path,
        Err(_) => {
            // Need to download official Mojang JRE
            let component = get_mojang_component_name(required_major);
            sink.report("java",
                &tr!("正在下載 Mojang 官方 Java {} 執行階段環境 ({})...", "Downloading Mojang's Java {} runtime ({})...", required_major, component),
                0,
                0,
                0,
            );

            let runtime_os = runtime_os(os_name, os_arch)
                .ok_or_else(|| format!("E_JAVA_UNSUPPORTED_PLATFORM: {} {}", os_name, os_arch))?;

            let jre_items = fetch_mojang_runtime_download_list(component, runtime_os)
                .await
                .map_err(super::ctx("E_JAVA_DOWNLOAD_FAILED"))?;

            let comp_dir = runtime_dir.join(component);
            let mut jre_tasks = Vec::new();
            let mut executables = Vec::new();

            for (rel_path, url, sha1, size, executable) in jre_items {
                let dest = super::modpack::safe_rel_target(&comp_dir, &rel_path)?;
                if executable {
                    executables.push(dest.clone());
                }
                if !dest.is_file() {
                    let target_url = MirrorManager::rewrite_url(&url, provider);
                    jre_tasks.push(DownloadTask {
                        url: target_url,
                        destination: dest.to_string_lossy().to_string(),
                        expected_sha1: sha1,
                        // A known size skips the HEAD probe for the hundreds of small runtime files.
                        expected_size: Some(size),
                    });
                }
            }

            // A runtime counts as installed once its java executable exists, so those come last: a cancelled
            // or failed download is then resumed instead of being taken for a working Java.
            let (launchers, rest): (Vec<_>, Vec<_>) = jre_tasks.into_iter().partition(|t| is_java_launcher(Path::new(&t.destination)));
            if !rest.is_empty() {
                download_with_progress(downloader, sink, "java", &tr!("正在下載 Mojang JRE", "Downloading the Mojang JRE"), rest)
                    .await
                    .map_err(super::ctx("E_JAVA_DOWNLOAD_FAILED"))?;
            }
            // `java` before `javaw`: the Forge installer runs `java`, so `javaw` alone must never be left behind.
            let mut launchers = launchers;
            launchers.sort_by_key(|t| Path::new(&t.destination).file_stem().is_some_and(|s| s == "javaw"));
            for launcher in launchers {
                downloader.download_batch(vec![launcher], None).await.map_err(super::ctx("E_JAVA_DOWNLOAD_FAILED"))?;
            }

            // A download is not executable by default; the Mojang list marks which files must be (bin/java, ...).
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                for path in &executables {
                    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755))
                        .map_err(super::ctx("E_JAVA_DOWNLOAD_FAILED"))?;
                }
            }
            #[cfg(not(unix))]
            let _ = executables;

            resolve_or_locate_java(required_major, None)
                .map_err(super::ctx("E_JAVA_DOWNLOAD_FAILED"))?
        }
    };

    Ok(resolved_java)
}

/// Safely extracts dynamic link libraries from a native archive into the target folder,
/// strictly excluding META-INF and path traversal entries.
fn extract_natives_excluding_meta_inf(jar_path: &Path, target_dir: &Path) -> Result<(), String> {
    let file = std::fs::File::open(jar_path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;

    for i in 0..archive.len() {
        let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
        let name = file.name().map(|n| n.to_string()).map_err(|e| e.to_string())?;

        if name.starts_with("META-INF") || name.ends_with('/') || name.contains("..") {
            continue;
        }

        if name.ends_with(".dll") || name.ends_with(".so") || name.ends_with(".dylib") {
            let file_name = Path::new(&name)
                .file_name()
                .ok_or_else(|| "E_NATIVES_INVALID".to_string())?;
            let dest_file = target_dir.join(file_name);
            let mut outfile = std::fs::File::create(&dest_file).map_err(|e| e.to_string())?;
            std::io::copy(&mut file, &mut outfile).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loader_profile_ids() {
        use super::super::instance::new_disk_config;
        let id = |mc: &str, l: &str, v: Option<&str>| {
            loader_profile_id(&new_disk_config("i", "n", mc, l, v.map(String::from)))
        };
        assert_eq!(id("1.20.1", "Forge", Some("47.4.0")).as_deref(), Some("1.20.1-forge-47.4.0"));
        assert_eq!(id("1.21.1", "NeoForge", Some("21.1.172")).as_deref(), Some("neoforge-21.1.172"));
        assert_eq!(id("1.20.1", "NeoForge", Some("47.1.106")).as_deref(), Some("1.20.1-forge-47.1.106"));
        assert_eq!(id("1.21.4", "Fabric", Some("0.16.9")).as_deref(), Some("1.21.4-fabric-0.16.9"));
        assert_eq!(id("1.21.4", "Vanilla", None), None);
        assert_eq!(id("1.21.4", "Forge", None), None);
    }

    /// Collects reports as `(step, message, current, total, speed)`.
    type Report = (String, String, u64, u64, u64);

    #[derive(Default)]
    struct RecordingSink(std::sync::Mutex<Vec<Report>>);

    impl ProgressSink for RecordingSink {
        fn report(&self, step: &str, message: &str, current: u64, total: u64, speed: u64) {
            self.0.lock().unwrap().push((step.into(), message.into(), current, total, speed));
        }
    }

    #[test]
    fn only_the_java_executables_are_held_back() {
        assert!(is_java_launcher(Path::new("rt/java-runtime-delta/bin/java.exe")));
        assert!(is_java_launcher(Path::new("rt/jre.bundle/Contents/Home/bin/java")));
        assert!(is_java_launcher(Path::new("rt/x/bin/javaw.exe")));
        assert!(!is_java_launcher(Path::new("rt/x/bin/java.dll.bak/java.txt")));
        assert!(!is_java_launcher(Path::new("rt/x/bin/jli.dll")));
        assert!(!is_java_launcher(Path::new("rt/x/lib/java.policy")));
    }

    #[test]
    fn a_truncated_library_is_not_complete() {
        let file = std::env::temp_dir().join(format!("fc_size_{}", std::process::id()));
        std::fs::write(&file, b"abc").unwrap();
        assert!(is_complete(&file, 3) && is_complete(&file, 0));
        assert!(!is_complete(&file, 4));
        std::fs::remove_file(&file).unwrap();
        assert!(!is_complete(&file, 0));
    }

    #[test]
    fn failed_installer_leaves_no_profile() {
        let dir = std::env::temp_dir().join(format!("fc_guard_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("p.json"), "{}").unwrap();
        drop(InstallerGuard { pid: None, profile_dir: dir.clone(), done: true });
        assert!(dir.exists());
        drop(InstallerGuard { pid: None, profile_dir: dir.clone(), done: false });
        assert!(!dir.exists());
    }

    #[test]
    fn runtime_os_matches_the_platform_keys_of_mojang_runtime_list() {
        assert_eq!(runtime_os("windows", "x86"), Some("windows-x86"));
        assert_eq!(runtime_os("windows", "arm64"), Some("windows-arm64"));
        assert_eq!(runtime_os("windows", "x64"), Some("windows-x64"));
        assert_eq!(runtime_os("osx", "arm64"), Some("mac-os-arm64"));
        assert_eq!(runtime_os("osx", "x64"), Some("mac-os"));
        assert_eq!(runtime_os("linux", "x86"), Some("linux-i386"));
        assert_eq!(runtime_os("linux", "x64"), Some("linux"));
        assert_eq!(runtime_os("freebsd", "x64"), None);
    }

    #[test]
    fn native_classifier_keys_per_platform() {
        assert_eq!(native_classifier_key("windows", "x86"), "natives-windows-32");
        assert_eq!(native_classifier_key("windows", "arm64"), "natives-windows-arm64");
        assert_eq!(native_classifier_key("windows", "x64"), "natives-windows");
        assert_eq!(native_classifier_key("osx", "arm64"), "natives-macos-arm64");
        assert_eq!(native_classifier_key("osx", "x64"), "natives-macos");
        assert_eq!(native_classifier_key("linux", "x64"), "natives-linux");
    }

    #[test]
    fn sha1_file_parsing() {
        let h = "29589B5F0123456789abcdef0123456789abcdef";
        assert_eq!(parse_sha1_file(&format!("{h}\n")).as_deref(), Some(h.to_ascii_lowercase().as_str()));
        assert_eq!(parse_sha1_file(&format!("{h}  file.jar")).as_deref(), Some(h.to_ascii_lowercase().as_str()));
        assert!(parse_sha1_file("<html>404</html>").is_none());
        assert!(parse_sha1_file("").is_none());
        assert!(parse_sha1_file("zz589b5f0123456789abcdef0123456789abcdef").is_none());
    }

    #[test]
    fn forge_installer_args_use_the_flag_of_each_loader() {
        let installer = Path::new("installers/x-installer.jar");
        let data = Path::new("app-data");
        let forge = forge_installer_args("Forge", installer, data);
        assert_eq!(forge[0], "-jar");
        assert_eq!(forge[1], installer.to_string_lossy());
        assert_eq!(forge[2], "--installClient");
        assert_eq!(forge[3], data.to_string_lossy());
        assert_eq!(forge.len(), 4);
        assert_eq!(forge_installer_args("NeoForge", installer, data)[2], "--install-client");
        assert_eq!(forge_installer_args("neoforge", installer, data)[2], "--install-client");
    }

    #[test]
    fn percentage_is_zero_while_the_total_is_unknown() {
        assert_eq!(progress_percentage(5, 0), 0.0);
        assert_eq!(progress_percentage(0, 4), 0.0);
        assert_eq!(progress_percentage(1, 4), 25.0);
        assert_eq!(progress_percentage(100, 100), 100.0);
    }

    #[test]
    fn download_with_progress_reports_the_start_even_with_nothing_to_download() {
        let downloader = Downloader::new_with_provider(MirrorProvider::Official, false, Duration::from_secs(1), Duration::from_secs(1), 1);
        let sink = RecordingSink::default();
        let rt = tokio::runtime::Builder::new_current_thread().build().unwrap();
        rt.block_on(download_with_progress(&downloader, &sink, "libraries", "Label", Vec::new())).unwrap();
        let reports = sink.0.lock().unwrap();
        assert_eq!(*reports, vec![("libraries".to_string(), "Label (0/0)".to_string(), 0, 0, 0)]);
    }

    #[test]
    fn natives_extraction_keeps_only_libraries_and_skips_meta_inf_and_traversal() {
        use std::io::Write;
        let dir = std::env::temp_dir().join(format!("fc_natives_test_{}", uuid::Uuid::new_v4()));
        let out = dir.join("out");
        std::fs::create_dir_all(&out).unwrap();
        let jar = dir.join("natives.jar");
        {
            let mut zw = zip::ZipWriter::new(std::fs::File::create(&jar).unwrap());
            for name in ["META-INF/skip.dll", "windows/x64/lwjgl.dll", "a/../evil.dll", "readme.txt", "libfoo.so", "dir/"] {
                if name.ends_with('/') {
                    zw.add_directory(name, zip::write::SimpleFileOptions::default()).unwrap();
                } else {
                    zw.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
                    zw.write_all(b"x").unwrap();
                }
            }
            zw.finish().unwrap();
        }
        extract_natives_excluding_meta_inf(&jar, &out).unwrap();
        let mut names: Vec<String> = std::fs::read_dir(&out).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect();
        names.sort();
        assert_eq!(names, vec!["libfoo.so", "lwjgl.dll"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn provisioning_lease_refuses_others_with_the_matching_code_until_dropped() {
        use super::super::instance::{acquire_lease, is_instance_busy};
        use focusite_core::lease::Purpose;
        let id = "lease-test-provisioning";
        assert!(!is_instance_busy(id));
        let lease = acquire_lease(id, Purpose::Provisioning).unwrap();
        assert!(is_instance_busy(id));
        assert_eq!(acquire_lease(id, Purpose::Launching).err().as_deref(), Some("E_ALREADY_INSTALLING"));
        lease.set_purpose(Purpose::Running);
        assert_eq!(acquire_lease(id, Purpose::Launching).err().as_deref(), Some("E_ALREADY_RUNNING"));
        lease.set_purpose(Purpose::Launching);
        assert_eq!(acquire_lease(id, Purpose::Provisioning).err().as_deref(), Some("E_ALREADY_LAUNCHING"));
        lease.set_purpose(Purpose::Other("rename"));
        assert_eq!(acquire_lease(id, Purpose::Launching).err().as_deref(), Some("E_INSTANCE_BUSY"));
        drop(lease);
        assert!(!is_instance_busy(id));
    }
}
