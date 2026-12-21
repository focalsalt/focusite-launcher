//! Folder watching for the instance lists (focal-docs/archive/plans/16-instance_files_refresh.md).
//!
//! Two kinds of watches, all non-recursive so the game's own writes (regions, logs) cause no traffic:
//! - the instances folder and each instance's root folder, always on: an instance appearing, vanishing or being
//!   renamed, and its config appearing or changing -> `instances-changed`;
//! - the folders of the one instance whose page is open (mods, worlds, screenshots, packs, and each world's
//!   `level.dat`) -> `instance-files-changed`.
//!
//! One worker thread owns every watcher. Commands and the debouncers' callbacks only send it messages, so no
//! lock is held while a watcher is dropped (dropping joins the watcher's thread). Watching is best effort:
//! the frontend still refreshes on focus and by polling, so a failure here is only logged.

use crate::commands::instance::{
    get_instances_dir, instance_root, is_hidden_dir, read_instance_config, watched_dirs, ContentKind,
    INSTANCE_CONFIG_FILE,
};
use focusite_core::instance::VersionCapabilities;
use notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, Debouncer};
use serde::Serialize;
use std::collections::HashSet;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::OnceLock;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

/// Events closer together than this are one change (a batch download, a game saving).
const DEBOUNCE: Duration = Duration::from_millis(250);
/// Past these counts the extra watches are skipped; focus and polling still keep the lists current.
const MAX_INSTANCE_ROOTS: usize = 512;
const MAX_WORLD_DIRS: usize = 256;
/// A world folder that has no `level.dat` yet is read again after this, once the game has written it.
const NEW_WORLD_RECHECK: Duration = Duration::from_secs(3);

enum Msg {
    Instances(DebounceEventResult),
    Detail(DebounceEventResult),
    /// The instances folder changed (settings): watch the new one.
    Rewatch,
    WatchDetail { instance_id: String, reply: Sender<Result<bool, String>> },
    UnwatchDetail,
    /// Report `worlds` for this instance if it is still the watched one.
    RecheckWorlds(String),
}

static SENDER: OnceLock<Sender<Msg>> = OnceLock::new();

/// Starts the watcher thread. Called once from app setup.
pub fn start(app: AppHandle) {
    let (tx, rx) = mpsc::channel();
    if SENDER.set(tx.clone()).is_err() {
        return;
    }
    let spawned = std::thread::Builder::new().name("fs-watch".into()).spawn(move || run(app, tx, rx));
    if let Err(e) = spawned {
        tracing::warn!("could not start the folder watcher: {e}");
    }
}

/// The instances folder moved (settings changed it): watch the new location.
pub fn rewatch_instances_dir() {
    if let Some(tx) = SENDER.get() {
        let _ = tx.send(Msg::Rewatch);
    }
}

/// Starts reporting changes in the folders of `instance_id`, replacing the previous instance's watch.
/// `false` when nothing could be watched.
#[tauri::command]
pub async fn watch_instance_files(instance_id: String) -> Result<bool, String> {
    crate::commands::blocking(move || {
        let Some(tx) = SENDER.get() else { return Ok(false) };
        let (reply, answer) = mpsc::channel();
        tx.send(Msg::WatchDetail { instance_id, reply })
            .map_err(|_| "E_BACKGROUND_TASK_FAILED".to_string())?;
        answer.recv_timeout(Duration::from_secs(5)).unwrap_or(Ok(false))
    })
    .await
}

#[tauri::command]
pub fn unwatch_instance_files() {
    if let Some(tx) = SENDER.get() {
        let _ = tx.send(Msg::UnwatchDetail);
    }
}

/// What a change under the instances folder means for the instance list.
#[derive(Debug, PartialEq, Eq)]
enum ListChange {
    Ignore,
    /// An instance folder appeared, vanished or was renamed: the per-instance watches need a resync too.
    Folders,
    /// An instance's config or game folder appeared, vanished or changed.
    Content,
}

fn classify_list_event(instances_dir: &Path, path: &Path) -> ListChange {
    let Some(parent) = path.parent() else { return ListChange::Ignore };
    if parent == instances_dir {
        return ListChange::Folders;
    }
    if parent.parent() == Some(instances_dir) {
        // The temp file of an atomic write (`<config>.tmp`) is not the config.
        return match path.file_name().and_then(OsStr::to_str) {
            Some(INSTANCE_CONFIG_FILE) | Some("minecraft") => ListChange::Content,
            _ => ListChange::Ignore,
        };
    }
    ListChange::Ignore
}

/// Which list a change in an instance's folders belongs to. Inside a world folder only `level.dat` counts.
fn classify_detail_event(dirs: &[(ContentKind, PathBuf)], path: &Path) -> Option<ContentKind> {
    let parent = path.parent()?;
    dirs.iter().find_map(|(kind, dir)| {
        if parent == dir {
            return Some(*kind);
        }
        let is_level_dat = path.file_name() == Some(OsStr::new("level.dat"));
        (*kind == ContentKind::Worlds && is_level_dat && parent.parent() == Some(dir.as_path())).then_some(*kind)
    })
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FilesChanged {
    instance_id: String,
    kinds: Vec<ContentKind>,
}

type Watch = Debouncer<RecommendedWatcher>;

fn new_watch(tx: Sender<Msg>, wrap: fn(DebounceEventResult) -> Msg) -> Option<Watch> {
    new_debouncer(DEBOUNCE, move |result: DebounceEventResult| {
        let _ = tx.send(wrap(result));
    })
    .map_err(|e| tracing::warn!("could not create a folder watcher: {e}"))
    .ok()
}

/// The subfolders of `dir` (at most `limit`), for watching one level down.
fn subdirs(dir: &Path, limit: usize, keep: impl Fn(&Path) -> bool) -> HashSet<PathBuf> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir() && keep(p))
        .take(limit)
        .collect()
}

/// Brings the set of watched subfolders of a watcher in line with `wanted`; returns the folders newly watched.
fn sync_watches(watch: &mut Watch, current: &mut HashSet<PathBuf>, wanted: HashSet<PathBuf>) -> Vec<PathBuf> {
    for gone in current.difference(&wanted).cloned().collect::<Vec<_>>() {
        let _ = watch.watcher().unwatch(&gone);
        current.remove(&gone);
    }
    let mut added = Vec::new();
    for new in wanted.difference(&current.clone()) {
        if watch.watcher().watch(new, RecursiveMode::NonRecursive).is_ok() {
            current.insert(new.clone());
            added.push(new.clone());
        }
    }
    added
}

/// The watches of the instance whose page is open.
struct Detail {
    instance_id: String,
    dirs: Vec<(ContentKind, PathBuf)>,
    watch: Watch,
    worlds: HashSet<PathBuf>,
}

impl Detail {
    fn saves_dir(&self) -> Option<&PathBuf> {
        self.dirs.iter().find(|(k, _)| *k == ContentKind::Worlds).map(|(_, d)| d)
    }

    /// Watches each world folder (for its `level.dat`); true when a world without `level.dat` yet was added.
    fn sync_worlds(&mut self) -> bool {
        let Some(saves) = self.saves_dir().cloned() else { return false };
        let wanted = subdirs(&saves, MAX_WORLD_DIRS, |_| true);
        let added = sync_watches(&mut self.watch, &mut self.worlds, wanted);
        added.iter().any(|w| !w.join("level.dat").is_file())
    }
}

struct Worker {
    app: AppHandle,
    tx: Sender<Msg>,
    list: Option<Watch>,
    list_dir: PathBuf,
    roots: HashSet<PathBuf>,
    detail: Option<Detail>,
}

impl Worker {
    fn rewatch_list(&mut self) {
        self.list = None;
        self.roots.clear();
        let dir = get_instances_dir();
        let _ = std::fs::create_dir_all(&dir);
        self.list_dir = dir.clone();
        let Some(mut watch) = new_watch(self.tx.clone(), Msg::Instances) else { return };
        if let Err(e) = watch.watcher().watch(&dir, RecursiveMode::NonRecursive) {
            tracing::warn!("could not watch the instances folder {}: {e}", dir.display());
            return;
        }
        self.list = Some(watch);
        self.sync_roots();
    }

    /// One watch per instance folder, to see its config and game folder appear or vanish.
    fn sync_roots(&mut self) {
        let Some(watch) = self.list.as_mut() else { return };
        let wanted = subdirs(&self.list_dir, MAX_INSTANCE_ROOTS, |p| !is_hidden_dir(p));
        sync_watches(watch, &mut self.roots, wanted);
    }

    fn on_list_events(&mut self, result: DebounceEventResult) {
        let events = match result {
            Ok(events) => events,
            Err(e) => {
                tracing::warn!("instances folder watcher error: {e}");
                return;
            }
        };
        let (mut changed, mut resync) = (false, false);
        for event in &events {
            match classify_list_event(&self.list_dir, &event.path) {
                ListChange::Folders => (changed, resync) = (true, true),
                ListChange::Content => changed = true,
                ListChange::Ignore => {}
            }
        }
        if resync {
            self.sync_roots();
        }
        if changed {
            let _ = self.app.emit("instances-changed", ());
        }
    }

    fn watch_detail(&mut self, instance_id: &str) -> Result<bool, String> {
        self.detail = None;
        let inst_dir = instance_root(instance_id)?;
        let config = read_instance_config(&inst_dir)?;
        let caps = VersionCapabilities::from_mc_version(&config.version);
        let Some(mut watch) = new_watch(self.tx.clone(), Msg::Detail) else { return Ok(false) };
        let dirs: Vec<_> = watched_dirs(&inst_dir, &caps)
            .into_iter()
            .filter(|(_, dir)| watch.watcher().watch(dir, RecursiveMode::NonRecursive).is_ok())
            .collect();
        if dirs.is_empty() {
            return Ok(false);
        }
        let mut detail = Detail { instance_id: instance_id.to_string(), dirs, watch, worlds: HashSet::new() };
        if detail.sync_worlds() {
            self.recheck_worlds_later(instance_id);
        }
        self.detail = Some(detail);
        Ok(true)
    }

    fn recheck_worlds_later(&self, instance_id: &str) {
        let (tx, id) = (self.tx.clone(), instance_id.to_string());
        std::thread::spawn(move || {
            std::thread::sleep(NEW_WORLD_RECHECK);
            let _ = tx.send(Msg::RecheckWorlds(id));
        });
    }

    fn emit_files_changed(&self, kinds: Vec<ContentKind>) {
        if let (Some(detail), false) = (self.detail.as_ref(), kinds.is_empty()) {
            let _ = self.app.emit(
                "instance-files-changed",
                FilesChanged { instance_id: detail.instance_id.clone(), kinds },
            );
        }
    }

    fn on_detail_events(&mut self, result: DebounceEventResult) {
        let events = match result {
            Ok(events) => events,
            Err(e) => {
                tracing::warn!("instance folder watcher error: {e}");
                return;
            }
        };
        let Some(detail) = self.detail.as_mut() else { return };
        let mut kinds: Vec<ContentKind> = Vec::new();
        for event in &events {
            if let Some(kind) = classify_detail_event(&detail.dirs, &event.path) {
                if !kinds.contains(&kind) {
                    kinds.push(kind);
                }
            }
        }
        let new_world_without_level_dat = kinds.contains(&ContentKind::Worlds) && detail.sync_worlds();
        let id = detail.instance_id.clone();
        self.emit_files_changed(kinds);
        if new_world_without_level_dat {
            self.recheck_worlds_later(&id);
        }
    }
}

fn run(app: AppHandle, tx: Sender<Msg>, rx: Receiver<Msg>) {
    let mut worker = Worker { app, tx, list: None, list_dir: PathBuf::new(), roots: HashSet::new(), detail: None };
    worker.rewatch_list();
    while let Ok(msg) = rx.recv() {
        match msg {
            Msg::Instances(result) => worker.on_list_events(result),
            Msg::Detail(result) => worker.on_detail_events(result),
            Msg::Rewatch => {
                worker.rewatch_list();
                // The open instance's folders moved with the instances folder.
                if let Some(id) = worker.detail.as_ref().map(|d| d.instance_id.clone()) {
                    let _ = worker.watch_detail(&id);
                }
                let _ = worker.app.emit("instances-changed", ());
            }
            Msg::WatchDetail { instance_id, reply } => {
                let _ = reply.send(worker.watch_detail(&instance_id));
            }
            Msg::UnwatchDetail => worker.detail = None,
            Msg::RecheckWorlds(id) => {
                if worker.detail.as_ref().is_some_and(|d| d.instance_id == id) {
                    worker.emit_files_changed(vec![ContentKind::Worlds]);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use focusite_core::instance::VersionCapabilities;

    fn p(s: &str) -> PathBuf {
        PathBuf::from(s)
    }

    #[test]
    fn list_events_see_instance_folders_and_their_config() {
        let base = p("C:/inst");
        assert_eq!(classify_list_event(&base, &p("C:/inst/Pack")), ListChange::Folders);
        assert_eq!(classify_list_event(&base, &p("C:/inst/Pack.")), ListChange::Folders, "a name ending in a dot");
        assert_eq!(classify_list_event(&base, &p("C:/inst/Pack/focusite-instance.json")), ListChange::Content);
        assert_eq!(classify_list_event(&base, &p("C:/inst/Pack/minecraft")), ListChange::Content);
        assert_eq!(classify_list_event(&base, &p("C:/inst/日本語/focusite-instance.json")), ListChange::Content);
    }

    #[test]
    fn list_events_ignore_noise() {
        let base = p("C:/inst");
        assert_eq!(classify_list_event(&base, &p("C:/inst/Pack/focusite-instance.json.tmp")), ListChange::Ignore);
        assert_eq!(classify_list_event(&base, &p("C:/inst/Pack/icon.png")), ListChange::Ignore);
        assert_eq!(classify_list_event(&base, &p("C:/inst/Pack/minecraft/options.txt")), ListChange::Ignore);
        assert_eq!(classify_list_event(&base, &p("C:/elsewhere/Pack")), ListChange::Ignore);
    }

    fn dirs() -> Vec<(ContentKind, PathBuf)> {
        vec![
            (ContentKind::Mods, p("C:/i/Pack/minecraft/mods")),
            (ContentKind::Worlds, p("C:/i/Pack/minecraft/saves")),
            (ContentKind::Screenshots, p("C:/i/Pack/minecraft/screenshots")),
        ]
    }

    #[test]
    fn detail_events_map_to_their_list() {
        let d = dirs();
        assert_eq!(classify_detail_event(&d, &p("C:/i/Pack/minecraft/mods/a.jar")), Some(ContentKind::Mods));
        assert_eq!(classify_detail_event(&d, &p("C:/i/Pack/minecraft/mods/a.jar.disabled")), Some(ContentKind::Mods));
        assert_eq!(classify_detail_event(&d, &p("C:/i/Pack/minecraft/saves/World1")), Some(ContentKind::Worlds));
        assert_eq!(
            classify_detail_event(&d, &p("C:/i/Pack/minecraft/screenshots/2026.png")),
            Some(ContentKind::Screenshots)
        );
    }

    #[test]
    fn inside_a_world_only_level_dat_counts() {
        let d = dirs();
        assert_eq!(
            classify_detail_event(&d, &p("C:/i/Pack/minecraft/saves/World1/level.dat")),
            Some(ContentKind::Worlds)
        );
        assert_eq!(classify_detail_event(&d, &p("C:/i/Pack/minecraft/saves/World1/session.lock")), None);
        // level.dat of a folder that is not directly under a worlds folder is not a world.
        assert_eq!(classify_detail_event(&d, &p("C:/i/Pack/minecraft/mods/level.dat")), Some(ContentKind::Mods));
        assert_eq!(classify_detail_event(&d, &p("C:/i/Pack/minecraft/options.txt")), None);
    }

    #[test]
    fn watched_folders_follow_the_version() {
        use crate::commands::instance::watched_dirs;
        let inst = std::env::temp_dir().join(format!("fs_watch_test_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(inst.join("minecraft").join("saves")).unwrap();
        let kinds = |version: &str| -> Vec<ContentKind> {
            watched_dirs(&inst, &VersionCapabilities::from_mc_version(version)).into_iter().map(|(k, _)| k).collect()
        };

        use ContentKind::*;
        assert_eq!(kinds("1.21.1"), vec![Mods, Worlds, Resourcepacks, Shaderpacks, Screenshots]);
        // 1.3.2: dual mod lists, texture packs, shader packs from 1.4.2 on
        assert_eq!(kinds("1.3.2"), vec![Mods, Coremods, Worlds, Resourcepacks, Screenshots]);
        // Pre-Alpha has no mods tab layout and no pack folder; worlds and screenshots remain
        assert!(!kinds("c0.30").contains(&Resourcepacks));
        let _ = std::fs::remove_dir_all(inst);
    }
}
