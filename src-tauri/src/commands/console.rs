//! Per-instance console: the output ring buffer, the `instance-log` event, and the detached log window.

use super::instance::validate_safe_id;
use super::ui_language::tr;
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::collections::{HashMap, VecDeque};
use std::sync::{LazyLock, Mutex};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, BufReader};

/// Lines kept per instance. Keep equal to `MAX_LOG_LINES` in src/views/LogWindow.tsx.
const MAX_LINES: usize = 10_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstanceLogPayload {
    pub instance_id: String,
    pub stream: String, // "stdout" | "stderr" | "system" | "error"
    pub line: String,
    pub timestamp: i64,
}

/// Ring buffers keyed by instance ID. Never held across an emit, an await or a window build.
struct LogBuffers(Mutex<HashMap<String, VecDeque<InstanceLogPayload>>>);

impl LogBuffers {
    fn new() -> Self {
        Self(Mutex::new(HashMap::new()))
    }

    fn push(&self, payload: InstanceLogPayload) {
        if let Ok(mut buffers) = self.0.lock() {
            let deque = buffers.entry(payload.instance_id.clone()).or_default();
            if deque.len() >= MAX_LINES {
                deque.pop_front();
            }
            deque.push_back(payload);
        }
    }

    fn snapshot(&self, instance_id: &str) -> Vec<InstanceLogPayload> {
        match self.0.lock() {
            Ok(buffers) => buffers.get(instance_id).map(|d| d.iter().cloned().collect()).unwrap_or_default(),
            Err(_) => Vec::new(),
        }
    }

    fn clear(&self, instance_id: &str) {
        if let Ok(mut buffers) = self.0.lock() {
            buffers.remove(instance_id);
        }
    }
}

static BUFFERS: LazyLock<LogBuffers> = LazyLock::new(LogBuffers::new);

/// The only place that buffers a console line and emits `instance-log`.
pub fn emit_log(app_handle: &AppHandle, payload: InstanceLogPayload) {
    BUFFERS.push(payload.clone());
    let _ = app_handle.emit("instance-log", payload);
}

/// A "system" console line stamped now.
pub fn emit_system(app_handle: &AppHandle, instance_id: &str, line: String) {
    emit_log(
        app_handle,
        InstanceLogPayload {
            instance_id: instance_id.to_string(),
            stream: "system".into(),
            line,
            timestamp: chrono::Utc::now().timestamp_millis(),
        },
    );
}

/// The raw error that ended a launch; the log window renders it in the user's language.
pub fn emit_error(app_handle: &AppHandle, instance_id: &str, line: String) {
    emit_log(
        app_handle,
        InstanceLogPayload {
            instance_id: instance_id.to_string(),
            stream: "error".into(),
            line,
            timestamp: chrono::Utc::now().timestamp_millis(),
        },
    );
}

/// Drops the buffered console output of an instance.
pub fn clear_instance_log(instance_id: &str) {
    BUFFERS.clear(instance_id);
}

#[tauri::command]
pub fn get_instance_log_buffer(instance_id: String) -> Result<Vec<InstanceLogPayload>, String> {
    validate_safe_id(&instance_id)?;
    Ok(BUFFERS.snapshot(&instance_id))
}

/// Copies one output pipe of the game into the console buffer and to the log windows, line by line.
pub fn forward_output(
    app_handle: AppHandle,
    instance_id: String,
    stream: &'static str,
    pipe: impl tokio::io::AsyncRead + Unpin + Send + 'static,
) {
    tokio::spawn(async move {
        let mut reader = BufReader::new(pipe).lines();
        while let Ok(Some(line)) = reader.next_line().await {
            emit_log(
                &app_handle,
                InstanceLogPayload {
                    instance_id: instance_id.clone(),
                    stream: stream.into(),
                    line,
                    timestamp: chrono::Utc::now().timestamp_millis(),
                },
            );
        }
    });
}

/// `log-window-` + first 12 hex chars of SHA1(instance id). instance.rs relies on the 11-char prefix.
pub fn get_instance_log_window_label(instance_id: &str) -> String {
    let mut hasher = Sha1::new();
    hasher.update(instance_id.as_bytes());
    let hash = format!("{:x}", hasher.finalize());
    format!("log-window-{}", &hash[..12])
}

/// Dynamically creates or reveals the detached per-instance log window when needed (game launch, crash, or manual open).
pub fn ensure_or_create_log_window(
    app: &AppHandle,
    instance_id: &str,
    instance_name: &str,
) -> Result<tauri::WebviewWindow, String> {
    let win_label = get_instance_log_window_label(instance_id);
    if let Some(existing) = app.get_webview_window(&win_label) {
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(existing);
    }

    let encoded_id =
        url::form_urlencoded::byte_serialize(instance_id.as_bytes()).collect::<String>();
    let url_str = format!("index.html#/log-window?instanceId={}", encoded_id);

    let builder = tauri::WebviewWindowBuilder::new(
        app,
        &win_label,
        tauri::WebviewUrl::App(url_str.into()),
    )
    .title(tr!("Focusite 即時控制台 — {}", "Focusite Live Console — {}", instance_name))
    .inner_size(1072.0, 603.0)
    .min_inner_size(1072.0, 603.0)
    .decorations(false)
    .resizable(true)
    // Created hidden: index.html ships the main window's boot screen, so LogWindow reveals the window
    // itself once its first frame has painted.
    .visible(false)
    // Dark backdrop so the window is not white before the page has painted.
    .background_color(tauri::window::Color(10, 15, 29, 255));

    // Must match the main window exactly, otherwise WebView2 fails with HRESULT 0x8007139F.
    #[cfg(windows)]
    let builder = builder.additional_browser_args(crate::get_webview2_browser_arguments());

    let win = builder
    .build()
    .map_err(super::ctx("E_CONSOLE_WINDOW_FAILED"))?;

    Ok(win)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(id: &str, n: usize) -> InstanceLogPayload {
        InstanceLogPayload { instance_id: id.into(), stream: "stdout".into(), line: n.to_string(), timestamp: n as i64 }
    }

    #[test]
    fn buffer_keeps_last_max_lines_in_order() {
        let b = LogBuffers::new();
        for n in 0..=MAX_LINES {
            b.push(line("a", n));
        }
        let snap = b.snapshot("a");
        assert_eq!(snap.len(), MAX_LINES);
        assert_eq!(snap[0].line, "1");
        assert_eq!(snap[MAX_LINES - 1].line, MAX_LINES.to_string());
    }

    #[test]
    fn buffer_isolates_instances_and_clears() {
        let b = LogBuffers::new();
        b.push(line("a", 1));
        b.push(line("b", 2));
        assert_eq!(b.snapshot("a").len(), 1);
        assert!(b.snapshot("unknown").is_empty());
        b.clear("a");
        assert!(b.snapshot("a").is_empty());
        assert_eq!(b.snapshot("b").len(), 1);
    }

    #[test]
    fn log_label_format_matches_workshop_hash() {
        let label = get_instance_log_window_label("my-instance");
        assert!(label.starts_with("log-window-"));
        assert_eq!(label.len(), 23);
        let ws = super::super::workshop::get_instance_workshop_window_label("my-instance", "mod");
        assert_eq!(ws, format!("workshop-{}-mod", &label[11..]));
    }
}

#[cfg(test)]
mod edge_tests {
    use super::*;
    use std::sync::Arc;

    fn line(id: &str, n: usize) -> InstanceLogPayload {
        InstanceLogPayload { instance_id: id.into(), stream: "stdout".into(), line: n.to_string(), timestamp: n as i64 }
    }

    // Literal 10_000 on purpose: tests that read MAX_LINES pass for any mutated value of it.
    #[test]
    fn cap_is_exactly_ten_thousand_lines() {
        let b = LogBuffers::new();
        for n in 0..10_000 {
            b.push(line("a", n));
        }
        let snap = b.snapshot("a");
        assert_eq!(snap.len(), 10_000);
        assert_eq!(snap[0].line, "0", "nothing evicted at exactly the cap");
        b.push(line("a", 10_000));
        let snap = b.snapshot("a");
        assert_eq!(snap.len(), 10_000);
        assert_eq!(snap[0].line, "1");
        assert_eq!(snap[9_999].line, "10000");
        for n in 10_001..10_500 {
            b.push(line("a", n));
        }
        let snap = b.snapshot("a");
        assert_eq!(snap.len(), 10_000);
        assert!(snap.windows(2).all(|w| w[0].timestamp + 1 == w[1].timestamp), "order kept");
    }

    #[test]
    fn push_after_clear_starts_fresh() {
        let b = LogBuffers::new();
        for n in 0..5 {
            b.push(line("a", n));
        }
        b.clear("a");
        b.clear("a"); // clearing twice or an unknown id must not panic
        b.clear("never-seen");
        b.push(line("a", 99));
        let snap = b.snapshot("a");
        assert_eq!(snap.len(), 1);
        assert_eq!(snap[0].line, "99");
    }

    #[test]
    fn one_instance_overflow_does_not_evict_another() {
        let b = LogBuffers::new();
        b.push(line("keep", 1));
        for n in 0..10_050 {
            b.push(line("noisy", n));
        }
        assert_eq!(b.snapshot("keep").len(), 1);
        assert_eq!(b.snapshot("noisy").len(), 10_000);
    }

    #[test]
    fn concurrent_push_same_instance_loses_nothing_and_survives_clear() {
        let b = Arc::new(LogBuffers::new());
        let hs: Vec<_> = (0..8usize)
            .map(|t| {
                let b = Arc::clone(&b);
                std::thread::spawn(move || {
                    for n in 0..500 {
                        b.push(line("a", t * 1000 + n));
                    }
                })
            })
            .collect();
        for h in hs {
            h.join().unwrap();
        }
        assert_eq!(b.snapshot("a").len(), 4000);
        let hs: Vec<_> = (0..4)
            .map(|_| {
                let b = Arc::clone(&b);
                std::thread::spawn(move || {
                    for n in 0..5000 {
                        b.push(line("a", n));
                        if n % 1000 == 0 {
                            b.clear("a");
                        }
                    }
                })
            })
            .collect();
        for h in hs {
            h.join().unwrap();
        }
        assert!(b.snapshot("a").len() <= 10_000);
    }

    #[test]
    fn poisoned_lock_degrades_quietly() {
        let b = Arc::new(LogBuffers::new());
        let b2 = Arc::clone(&b);
        let _ = std::thread::spawn(move || {
            let _g = b2.0.lock().unwrap();
            panic!("poison");
        })
        .join();
        b.push(line("a", 1)); // no panic
        assert!(b.snapshot("a").is_empty());
        b.clear("a");
    }

    #[test]
    fn label_is_stable_distinct_and_lower_hex() {
        let a = get_instance_log_window_label("a");
        assert_eq!(a, get_instance_log_window_label("a"));
        assert_ne!(a, get_instance_log_window_label("b"));
        assert!(a["log-window-".len()..].chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert_eq!(get_instance_log_window_label("").len(), 23);
        assert_eq!(get_instance_log_window_label(&"x".repeat(5000)).len(), 23);
    }
}
