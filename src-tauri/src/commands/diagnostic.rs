//! Diagnostic command exposing fast AST crash analysis to frontend.

use super::ui_language::{self, tr};
use focusite_diagnostic::{DiagnosticResult, LogDiagnosticEngine};
use std::sync::LazyLock;

static DIAGNOSTIC_ENGINE: LazyLock<LogDiagnosticEngine> = LazyLock::new(LogDiagnosticEngine::new);

#[tauri::command]
pub fn diagnose_log_content(log_content: String) -> Result<DiagnosticResult, String> {
    Ok(DIAGNOSTIC_ENGINE.diagnose_structured(&log_content, ui_language::is_zh()))
}

#[tauri::command]
pub fn diagnose_instance_log(instance_id: String) -> Result<DiagnosticResult, String> {
    crate::commands::instance::validate_safe_id(&instance_id)?;
    let log_file = crate::commands::instance::instance_root(&instance_id)?
        .join("minecraft")
        .join("logs")
        .join("latest.log");

    if !log_file.is_file() {
        return Ok(DiagnosticResult {
            has_crash: false,
            root_cause_type: "NONE".into(),
            summary: tr!("尚未產生日誌檔案 (latest.log)", "No log file yet (latest.log)"),
            details: vec![],
            suggestion: tr!("啟動實例後若發生異常，智慧診斷模組將在此提供根因分析與修復指引。", "If something goes wrong after launching, the cause and a fix are shown here."),
            execution_time_micros: 0,
            actions: vec![],
        });
    }

    let mut content = read_log_tail(&log_file).map_err(super::ctx("E_INSTANCE_LOG_UNREADABLE"))?;
    // A crash report names the cause more often than the log does, so it is read with the log.
    let log_modified_ms = std::fs::metadata(&log_file)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    if let Some(report) = super::logs::crash_report_for_run(&crate::commands::instance::instance_root(&instance_id)?, log_modified_ms) {
        content.push('\n');
        content.push_str(&report);
    }
    Ok(DIAGNOSTIC_ENGINE.diagnose_structured(&content, ui_language::is_zh()))
}

/// The last 16 MiB of a log as text: a crash is at the end, and a huge file must not be read whole.
fn read_log_tail(path: &std::path::Path) -> std::io::Result<String> {
    use std::io::{Read, Seek, SeekFrom};
    const TAIL: u64 = 16 * 1024 * 1024;
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    file.seek(SeekFrom::Start(len.saturating_sub(TAIL)))?;
    let mut bytes = Vec::new();
    file.take(TAIL).read_to_end(&mut bytes)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}
