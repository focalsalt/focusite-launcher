//! Rule definitions and diagnostics data models.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiagnosticResult {
    #[serde(rename = "hasCrash")]
    pub has_crash: bool,
    #[serde(rename = "rootCauseType")]
    pub root_cause_type: String,
    pub summary: String,
    pub details: Vec<String>,
    pub suggestion: String,
    #[serde(rename = "executionTimeMicros")]
    pub execution_time_micros: u64,
    /// Fixes the app can offer as buttons, best first. Only actions the engine can decide from the log alone;
    /// the caller adds the ones that depend on the instance (recent mods, snapshots).
    #[serde(default)]
    pub actions: Vec<FixAction>,
}

/// A fix the user can start with one click. The frontend sends it back as-is, so it must stay a closed list.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum FixAction {
    Retry,
    CopyLog,
    OpenModsFolder,
    /// Use a Java runtime of at least this major version.
    SwitchJava { major: u32 },
    RaiseMemory {
        #[serde(rename = "maxMb")]
        max_mb: u32,
    },
    DisableMod {
        #[serde(rename = "modId")]
        mod_id: String,
    },
    /// Open the vendor's graphics driver help page.
    OpenDriverHelp,
    InstallDependency { name: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiagnosticReport {
    pub matched_rule: String,
    pub title: String,
    pub severity: DiagnosticSeverity,
    pub root_cause: String,
    pub recommended_fix: String,
    pub affected_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum DiagnosticSeverity {
    Critical,
    Warning,
    Info,
}

pub struct DiagnosticRule {
    pub id: &'static str,
    pub pattern: &'static str,
    pub title: &'static str,
    pub severity: DiagnosticSeverity,
    pub root_cause_template: &'static str,
    pub fix_recommendation: &'static str,
}
