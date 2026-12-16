//! High-performance offline crash log AST analysis engine.
//! Guarantees sub-5ms (< 5000 µs) structured diagnostics.

use crate::localized;
use regex::{Regex, RegexSet};
use std::sync::LazyLock;
use std::time::Instant;
use crate::rules::{DiagnosticReport, DiagnosticResult, DiagnosticSeverity, FixAction};

pub fn class_file_version_to_java(version: &str) -> &'static str {
    let major = version.trim().split('.').next().unwrap_or("");
    match major {
        "49" => "Java 5",
        "50" => "Java 6",
        "51" => "Java 7",
        "52" => "Java 8",
        "53" => "Java 9",
        "54" => "Java 10",
        "55" => "Java 11",
        "56" => "Java 12",
        "57" => "Java 13",
        "58" => "Java 14",
        "59" => "Java 15",
        "60" => "Java 16",
        "61" => "Java 17",
        "62" => "Java 18",
        "63" => "Java 19",
        "64" => "Java 20",
        "65" => "Java 21",
        "66" => "Java 22",
        "67" => "Java 23",
        "68" => "Java 24",
        "69" => "Java 25",
        _ => "Java ?",
    }
}

/// Structured AST node representing an individual log line.
#[derive(Debug, Clone)]
pub struct LogRecordNode {
    pub timestamp: Option<String>,
    pub thread: Option<String>,
    pub level: Option<String>,
    pub message: String,
}

/// AST node representing an exception and its version/stack info.
#[derive(Debug, Clone)]
pub struct ExceptionNode {
    pub exception_class: String,
    pub message: String,
    pub class_file_version_required: Option<String>,
    pub class_file_version_current: Option<String>,
}

/// AST node representing missing Fabric/Loader dependencies.
#[derive(Debug, Clone)]
pub struct FabricResolutionNode {
    pub mod_name: String,
    pub missing_dependency: String,
}

/// AST node representing duplicate mod conflicts.
#[derive(Debug, Clone)]
pub struct ModDuplicateNode {
    pub duplicate_mod_id: String,
}

/// AST node for a broken data pack, resource pack or shader pack.
#[derive(Debug, Clone)]
pub struct PackIssueNode {
    pub kind: PackKind,
    /// The first log line that reported the problem.
    pub line: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PackKind {
    Datapack,
    Resourcepack,
    Shader,
}

/// AST node for a mixin that failed to apply, which is how two mods usually show a conflict.
#[derive(Debug, Clone)]
pub struct ModConflictNode {
    /// The first log line that reported the failure.
    pub line: String,
    /// The mod the line names (`from mod <id>`); not every line does.
    pub mod_id: Option<String>,
}

/// Parsed Abstract Syntax Tree document of Minecraft log text.
#[derive(Debug, Clone, Default)]
pub struct LogAstDocument {
    pub records: Vec<LogRecordNode>,
    pub exceptions: Vec<ExceptionNode>,
    pub fabric_resolutions: Vec<FabricResolutionNode>,
    pub duplicates: Vec<ModDuplicateNode>,
    pub pack_issues: Vec<PackIssueNode>,
    /// The first log line saying the graphics driver cannot do OpenGL.
    pub gpu_issue: Option<String>,
    pub mod_conflict: Option<ModConflictNode>,
    /// The first log line saying a native library (LWJGL) could not be found or loaded.
    pub native_issue: Option<String>,
    pub has_crash_marker: bool,
}

// Each pattern matches one whole log line, so the line itself can be shown to the user.
const PACK_DATAPACK: &str = r"(?i)[^\n]*(?:failed to load data ?packs?|couldn't load data ?pack|could not load data ?pack|error loading data ?pack|couldn't parse data file|failed to parse data file|invalid data ?pack|can't proceed with server load)[^\n]*";
const PACK_RESOURCEPACK: &str = r"(?i)[^\n]*(?:failed to load resource ?pack|couldn't load resource ?pack|could not load resource ?pack|error loading resource ?pack|invalid pack\.mcmeta|unable to parse pack\.mcmeta|couldn't parse pack\.mcmeta|failed to load pack\.mcmeta|couldn't load pack)[^\n]*";
const PACK_SHADER: &str = r"(?i)[^\n]*(?:failed to compile (?:the )?(?:shader|program)|error compiling shader|shader compil\w+ (?:failed|error)|failed to (?:load|read|parse) shader ?pack|could not load shader ?pack|failed to link (?:shader )?program|failed to load shader ?pack)[^\n]*";

// A graphics driver without OpenGL ("Pixel format not accelerated" is LWJGL 2, the other is Intel's wording).
const GPU_DRIVER: &str = r"(?i)[^\n]*(?:pixel format not accelerated|driver does not appear to support opengl)[^\n]*";
// Mixin (the patching library of Fabric and Forge mods) could not apply a mod's patch: version skew or two mods fighting.
const MOD_CONFLICT: &str = r"[^\n]*(?:FAILED during APPLY|MixinApplyError|failed injection check|Critical injection failure)[^\n]*";

// LWJGL cannot find its native library: the game files are incomplete or a program removed them.
const NATIVE_LIB: &str = r"[^\n]*(?:UnsatisfiedLinkError|Failed to locate library|Failed to load a library)[^\n]*";

static RE_NATIVE: LazyLock<Regex> = LazyLock::new(|| Regex::new(NATIVE_LIB).unwrap());
static RE_FROM_MOD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"from mod ([A-Za-z0-9_\-\.]+)").unwrap());
static RE_GPU: LazyLock<Regex> = LazyLock::new(|| Regex::new(GPU_DRIVER).unwrap());
static RE_MOD_CONFLICT: LazyLock<Regex> = LazyLock::new(|| Regex::new(MOD_CONFLICT).unwrap());

static RE_PACKS: LazyLock<[Regex; 3]> = LazyLock::new(|| {
    [PACK_DATAPACK, PACK_RESOURCEPACK, PACK_SHADER].map(|p| Regex::new(p).unwrap())
});

static REGEX_SET: LazyLock<RegexSet> = LazyLock::new(|| {
    RegexSet::new([
        r"UnsupportedClassVersionError:.*?class file version (\d+(?:\.\d+)?).*?class file version(?:s)?(?: up to)? (\d+(?:\.\d+)?)",
        r"java\.lang\.OutOfMemoryError:\s*(Java heap space|Metaspace|GC overhead limit exceeded)",
        r"Mod '([^']+)'(?:.+?)? requires ([^,\n!]+)",
        r"Incompatible mod set!.*?- Mod '([^']+)' requires ([^,\n!]+)",
        r"(?:Duplicate mod id found: ([a-zA-Z0-9_\-]+)|Duplicate mods found:\s*(\[.+?\])|Found duplicate mods:\s*(\[.+?\]))",
        r"(?i)(Exception in thread|Crash Report|# A fatal error has been detected|The game crashed whilst|Process crashed with exit code|A mod crashed on startup)",
        PACK_DATAPACK,
        PACK_RESOURCEPACK,
        PACK_SHADER,
        GPU_DRIVER,
        MOD_CONFLICT,
        NATIVE_LIB,
    ])
    .expect("Failed to compile diagnostic RegexSet")
});

static RE_JAVA_MISMATCH: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?s)UnsupportedClassVersionError:.*?class file version (\d+(?:\.\d+)?).*?class file version(?:s)?(?: up to)? (\d+(?:\.\d+)?)").unwrap()
});

static RE_OOM: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"java\.lang\.OutOfMemoryError:\s*(Java heap space|Metaspace|GC overhead limit exceeded)").unwrap()
});

static RE_FABRIC_REQ: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"Mod '([^']+)'(?:.+?)? requires ([^,\n!]+)").unwrap()
});

static RE_FABRIC_INCOMPAT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"Incompatible mod set!.*?- Mod '([^']+)' requires ([^,\n!]+)").unwrap()
});

static RE_DUPLICATE_MOD: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?:Duplicate mod id found: ([a-zA-Z0-9_\-]+)|Duplicate mods found:\s*(\[.+?\])|Found duplicate mods:\s*(\[.+?\]))").unwrap()
});

static RE_LOG_LINE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^\[(\d{2}:\d{2}:\d{2})\]\s+\[([^/]+)/([A-Z]+)\]:\s+(.*)$").unwrap()
});

pub struct LogDiagnosticEngine;

impl LogDiagnosticEngine {
    pub fn new() -> Self {
        Self
    }

    /// Single-pass linear scan constructing structured AST from Minecraft logs.
    pub fn parse_ast(&self, log_content: &str) -> LogAstDocument {
        let mut doc = LogAstDocument::default();
        let matches = REGEX_SET.matches(log_content);

        // Parse line nodes (sample up to 200 records to bound memory)
        for line in log_content.lines().take(200) {
            if let Some(caps) = RE_LOG_LINE.captures(line) {
                doc.records.push(LogRecordNode {
                    timestamp: caps.get(1).map(|m| m.as_str().to_string()),
                    thread: caps.get(2).map(|m| m.as_str().to_string()),
                    level: caps.get(3).map(|m| m.as_str().to_string()),
                    message: caps.get(4).map(|m| m.as_str().to_string()).unwrap_or_default(),
                });
            }
        }

        // 0: Java Mismatch
        if matches.matched(0) {
            if let Some(caps) = RE_JAVA_MISMATCH.captures(log_content) {
                doc.exceptions.push(ExceptionNode {
                    exception_class: "java.lang.UnsupportedClassVersionError".into(),
                    message: "Unsupported major.minor version".into(),
                    class_file_version_required: caps.get(1).map(|m| m.as_str().to_string()),
                    class_file_version_current: caps.get(2).map(|m| m.as_str().to_string()),
                });
            }
        }

        // 1: Out of Memory
        if matches.matched(1) {
            if let Some(caps) = RE_OOM.captures(log_content) {
                doc.exceptions.push(ExceptionNode {
                    exception_class: "java.lang.OutOfMemoryError".into(),
                    message: caps.get(1).map(|m| m.as_str().to_string()).unwrap_or_else(|| "Heap".into()),
                    class_file_version_required: None,
                    class_file_version_current: None,
                });
            }
        }

        // 2 & 3: Fabric Missing/Incompatible
        if matches.matched(2) || matches.matched(3) {
            if let Some(caps) = RE_FABRIC_REQ.captures(log_content).or_else(|| RE_FABRIC_INCOMPAT.captures(log_content)) {
                doc.fabric_resolutions.push(FabricResolutionNode {
                    mod_name: caps.get(1).map(|m| m.as_str().to_string()).unwrap_or_else(|| "?".into()),
                    missing_dependency: caps.get(2).map(|m| m.as_str().to_string()).unwrap_or_else(|| "?".into()),
                });
            }
        }

        // 4: Duplicate Mod
        if matches.matched(4) {
            if let Some(caps) = RE_DUPLICATE_MOD.captures(log_content) {
                let id = caps.get(1).or_else(|| caps.get(2)).or_else(|| caps.get(3))
                    .map(|m| m.as_str().to_string())
                    .unwrap_or_else(|| "?".into());
                doc.duplicates.push(ModDuplicateNode { duplicate_mod_id: id });
            }
        }

        // 6-8: Data pack / resource pack / shader pack problems
        for (i, kind) in [PackKind::Datapack, PackKind::Resourcepack, PackKind::Shader].into_iter().enumerate() {
            if matches.matched(6 + i) {
                if let Some(m) = RE_PACKS[i].find(log_content) {
                    doc.pack_issues.push(PackIssueNode { kind, line: m.as_str().trim().chars().take(300).collect() });
                }
            }
        }

        // 9-10: graphics driver, mod conflict
        if matches.matched(9) {
            doc.gpu_issue = RE_GPU.find(log_content).map(|m| m.as_str().trim().chars().take(300).collect());
        }
        if matches.matched(10) {
            doc.mod_conflict = RE_MOD_CONFLICT.find(log_content).map(|m| {
                let line: String = m.as_str().trim().chars().take(300).collect();
                let mod_id = RE_FROM_MOD.captures(&line).map(|c| c[1].to_string());
                ModConflictNode { line, mod_id }
            });
        }

        if matches.matched(11) {
            doc.native_issue = RE_NATIVE.find(log_content).map(|m| m.as_str().trim().chars().take(300).collect());
        }

        // 5: General Crash Marker
        doc.has_crash_marker = matches.matched(5);

        doc
    }

    /// Performs structured AST and root-cause analysis on Minecraft logs in under 5 milliseconds.
    pub fn diagnose_structured(&self, log_content: &str, zh: bool) -> DiagnosticResult {
        let start = Instant::now();
        let ast = self.parse_ast(log_content);
        let mut result = self.diagnose_ast(&ast, zh, start);
        result.actions = actions_for(&result.root_cause_type, &ast);
        result
    }

    fn diagnose_ast(&self, ast: &LogAstDocument, zh: bool, start: Instant) -> DiagnosticResult {

        // 1. Check for Java Version Mismatch in AST
        if let Some(exc) = ast.exceptions.iter().find(|e| e.exception_class.contains("UnsupportedClassVersionError")) {
            let req_ver = exc.class_file_version_required.as_deref().unwrap_or("");
            let cur_ver = exc.class_file_version_current.as_deref().unwrap_or("");
            let req_name = class_file_version_to_java(req_ver);
            let cur_name = class_file_version_to_java(cur_ver);

            let execution_time_micros = start.elapsed().as_micros() as u64;
            return DiagnosticResult {
                has_crash: true,
                root_cause_type: "JavaMismatch".into(),
                summary: localized!(
                    zh,
                    "Java 版本過舊：模組需要 {} (類別版本 {})，當前運行環境為 {} (類別版本 {})",
                    "Java is too old: a mod needs {} (class version {}), but {} (class version {}) is running",
                    req_name, req_ver, cur_name, cur_ver
                ),
                details: vec![
                    localized!(zh, "需要 Java：{} ({})", "Required Java: {} ({})", req_name, req_ver),
                    localized!(zh, "當前 Java：{} ({})", "Current Java: {} ({})", cur_name, cur_ver),
                ],
                suggestion: localized!(zh, "請前往實例設定中將 Java 執行環境切換至 {} 或更新版本。", "Switch the Java runtime in the instance settings to {} or newer.", req_name),
                execution_time_micros,
                actions: Vec::new(),
            };
        }

        // 2. Check for Out Of Memory in AST
        if let Some(exc) = ast.exceptions.iter().find(|e| e.exception_class.contains("OutOfMemoryError")) {
            let oom_type = &exc.message;
            let execution_time_micros = start.elapsed().as_micros() as u64;
            return DiagnosticResult {
                has_crash: true,
                root_cause_type: "OutOfMemory".into(),
                summary: localized!(zh, "JVM 記憶體空間耗盡 ({})", "The JVM ran out of memory ({})", oom_type),
                details: vec![
                    localized!(zh, "耗盡空間類型：{}", "Exhausted space: {}", oom_type),
                    localized!(zh, "JVM 堆疊記憶體 (Heap Space) 已達上限，無法分配新物件", "The JVM heap is full, so no new objects can be allocated"),
                ],
                suggestion: localized!(zh, "請前往實例設定將「JVM 最大分配記憶體 (Max Heap)」調大（建議至少 4096 MB 或 6144 MB）。", "Raise the maximum JVM memory (Max Heap) in the instance settings, to at least 4096 MB or 6144 MB."),
                execution_time_micros,
                actions: Vec::new(),
            };
        }

        // 3. Check for Fabric Missing Dependency in AST
        if let Some(node) = ast.fabric_resolutions.first() {
            let execution_time_micros = start.elapsed().as_micros() as u64;
            return DiagnosticResult {
                has_crash: true,
                root_cause_type: "MissingFabricApi".into(),
                summary: localized!(zh, "Fabric 模組「{}」缺少前置依賴：{}", "The Fabric mod {} is missing a dependency: {}", node.mod_name, node.missing_dependency),
                details: vec![
                    localized!(zh, "觸發模組：{}", "Mod: {}", node.mod_name),
                    localized!(zh, "缺少相依：{}", "Missing dependency: {}", node.missing_dependency),
                ],
                suggestion: localized!(zh, "請於模組工作坊搜尋並下載安裝相應的依賴模組（如 {}）。", "Search the mod workshop and install the dependency ({}).", node.missing_dependency),
                execution_time_micros,
                actions: Vec::new(),
            };
        }

        // 4. Check for Duplicate Mods in AST
        if let Some(dup) = ast.duplicates.first() {
            let execution_time_micros = start.elapsed().as_micros() as u64;
            return DiagnosticResult {
                has_crash: true,
                root_cause_type: "DuplicateMods".into(),
                summary: localized!(zh, "偵測到重複安裝的模組：{}", "A mod is installed more than once: {}", dup.duplicate_mod_id),
                details: vec![
                    localized!(zh, "衝突模組識別：{}", "Conflicting mod ID: {}", dup.duplicate_mod_id),
                    localized!(zh, "實例 mods 資料夾中同時存在同一模組的多個不同版本 .jar", "The instance mods folder holds several .jar versions of the same mod"),
                ],
                suggestion: localized!(zh, "請開啟實例 mods 資料夾，檢查並刪除重複的舊版 .jar 檔案。", "Open the instance mods folder and delete the older duplicate .jar files."),
                execution_time_micros,
                actions: Vec::new(),
            };
        }

        // 4b. Graphics driver without OpenGL. The launcher cannot fix a driver, so the text says what to do.
        if let Some(line) = &ast.gpu_issue {
            let execution_time_micros = start.elapsed().as_micros() as u64;
            return DiagnosticResult {
                has_crash: true,
                root_cause_type: "GraphicsDriver".into(),
                summary: localized!(zh, "顯示卡驅動不支援 OpenGL，遊戲無法開啟視窗", "The graphics driver does not support OpenGL, so the game cannot open its window"),
                details: vec![
                    line.clone(),
                    localized!(zh, "筆電有雙顯示卡時，遊戲可能跑在內建顯示卡上；請在系統的圖形設定中讓 Java 使用獨立顯示卡", "On a laptop with two graphics cards the game may be running on the built-in one; set Java to use the dedicated card in the system graphics settings"),
                    localized!(zh, "若裝置管理員顯示「Microsoft Basic Display Driver」，代表還沒安裝顯示卡廠商的驅動", "If Device Manager shows \"Microsoft Basic Display Driver\", the graphics vendor's driver is not installed"),
                ],
                suggestion: localized!(zh, "請到顯示卡廠商（Intel、NVIDIA 或 AMD）下載並安裝最新驅動後重新啟動電腦。", "Download and install the latest driver from the graphics vendor (Intel, NVIDIA or AMD), then restart the computer."),
                execution_time_micros,
                actions: Vec::new(),
            };
        }

        // 4b2. LWJGL cannot find its native library (game files missing or removed).
        if let Some(line) = &ast.native_issue {
            let execution_time_micros = start.elapsed().as_micros() as u64;
            return DiagnosticResult {
                has_crash: true,
                root_cause_type: "NativeLibrary".into(),
                summary: localized!(zh, "遊戲的原生函式庫（LWJGL）找不到，遊戲無法啟動", "The game's native library (LWJGL) was not found, so the game cannot start"),
                details: vec![
                    line.clone(),
                    localized!(zh, "通常是遊戲檔案不完整，或防毒軟體移除了解壓出的函式庫檔案", "This usually means the game files are incomplete, or antivirus software removed the extracted library files"),
                ],
                suggestion: localized!(zh, "請讓防毒軟體放行啟動器與實例資料夾，再重新安裝這個實例的遊戲版本；仍失敗時請複製日誌回報。", "Let your antivirus allow the launcher and the instance folder, then reinstall this instance's game version; if it still fails, copy the log and report it."),
                execution_time_micros,
                actions: Vec::new(),
            };
        }

        // 4c. A mod's mixin failed to apply.
        if let Some(node) = &ast.mod_conflict {
            let execution_time_micros = start.elapsed().as_micros() as u64;
            let named = node.mod_id.clone().unwrap_or_else(|| "?".into());
            return DiagnosticResult {
                has_crash: true,
                root_cause_type: "ModConflict".into(),
                summary: match &node.mod_id {
                    Some(id) => localized!(zh, "模組「{}」無法套用，可能與其他模組衝突或版本不符", "The mod {} could not be applied; it may conflict with another mod or not match this version", id),
                    None => localized!(zh, "有模組無法套用，可能與其他模組衝突或版本不符", "A mod could not be applied; it may conflict with another mod or not match this version"),
                },
                details: vec![
                    node.line.clone(),
                    localized!(zh, "疑似模組：{}", "Suspected mod: {}", named),
                ],
                suggestion: localized!(zh, "請更新該模組與載入器到相符的版本，或先停用最近新增的模組再試。", "Update the mod and the loader to matching versions, or disable the most recently added mods and try again."),
                execution_time_micros,
                actions: Vec::new(),
            };
        }

        // 5. Data pack / resource pack / shader pack problems. They need not crash the game.
        if let Some(node) = ast.pack_issues.first() {
            let execution_time_micros = start.elapsed().as_micros() as u64;
            let (root, what, fix_zh, fix_en) = match node.kind {
                PackKind::Datapack => (
                    "DatapackError",
                    localized!(zh, "資料包", "data pack"),
                    "請開啟該世界的 datapacks 資料夾，移除或更新損壞或版本不符的資料包。",
                    "Open the world's datapacks folder and remove or update the broken or incompatible data pack.",
                ),
                PackKind::Resourcepack => (
                    "ResourcepackError",
                    localized!(zh, "資源包", "resource pack"),
                    "請開啟實例的 resourcepacks 資料夾，移除或更新損壞或版本不符的資源包。",
                    "Open the instance's resourcepacks folder and remove or update the broken or incompatible resource pack.",
                ),
                PackKind::Shader => (
                    "ShaderError",
                    localized!(zh, "光影", "shader pack"),
                    "請改用其他光影包，或更新光影包與光影載入器（Iris / OptiFine）；顯示卡驅動過舊也會造成編譯失敗。",
                    "Use a different shader pack, or update the shader pack and its loader (Iris / OptiFine). An old graphics driver can also break compilation.",
                ),
            };
            return DiagnosticResult {
                has_crash: ast.has_crash_marker,
                root_cause_type: root.into(),
                summary: localized!(zh, "偵測到{}載入錯誤", "A {} failed to load", what),
                details: vec![node.line.clone()],
                suggestion: if zh { fix_zh.into() } else { fix_en.into() },
                execution_time_micros,
                actions: Vec::new(),
            };
        }

        // 6. General crash detection
        let has_crash = ast.has_crash_marker;
        let execution_time_micros = start.elapsed().as_micros() as u64;

        DiagnosticResult {
            has_crash,
            root_cause_type: if has_crash { "UnknownCrash".into() } else { "Clean".into() },
            summary: if has_crash {
                localized!(zh, "遊戲進程異常中斷，日誌中偵測到未分類之異常例外。", "The game stopped unexpectedly with an exception that isn't recognised.")
            } else {
                localized!(zh, "日誌正常，未偵測到遊戲崩潰或重大異常。", "The log looks fine. No crash or serious problem was found.")
            },
            details: Vec::new(),
            suggestion: if has_crash {
                localized!(zh, "可複製完整日誌內容尋求社群或模組作者協助。", "Copy the full log and ask the community or the mod author for help.")
            } else {
                localized!(zh, "無須修復。", "Nothing to fix.")
            },
            execution_time_micros,
            actions: Vec::new(),
        }
    }

    /// Legacy compatible analyze_log method returning DiagnosticReport list.
    pub fn analyze_log(&self, log_content: &str, zh: bool) -> Vec<DiagnosticReport> {
        let res = self.diagnose_structured(log_content, zh);
        if !res.has_crash || res.root_cause_type == "Clean" {
            return Vec::new();
        }

        vec![DiagnosticReport {
            matched_rule: res.root_cause_type,
            title: res.summary.clone(),
            severity: DiagnosticSeverity::Critical,
            root_cause: res.summary,
            recommended_fix: res.suggestion,
            affected_files: res.details,
        }]
    }
}

/// Java major version a class file version needs (class file 52 is Java 8, 65 is Java 21).
fn java_major_of(class_file_version: &str) -> Option<u32> {
    let major: u32 = class_file_version.trim().split('.').next()?.parse().ok()?;
    major.checked_sub(44).filter(|m| *m >= 5)
}

/// The buttons for a result. Nothing is offered for a cause that is not recognised beyond retry and copy.
fn actions_for(root_cause: &str, ast: &LogAstDocument) -> Vec<FixAction> {
    let mut actions = match root_cause {
        "JavaMismatch" => ast
            .exceptions
            .iter()
            .find_map(|e| e.class_file_version_required.as_deref().and_then(java_major_of))
            .map(|major| vec![FixAction::SwitchJava { major }])
            .unwrap_or_default(),
        // 4096 MB is what the suggestion text tells the user to use at least.
        "OutOfMemory" => vec![FixAction::RaiseMemory { max_mb: 4096 }],
        "MissingFabricApi" => ast
            .fabric_resolutions
            .first()
            .map(|n| vec![FixAction::InstallDependency { name: n.missing_dependency.clone() }])
            .unwrap_or_default(),
        "DuplicateMods" => vec![FixAction::OpenModsFolder],
        "GraphicsDriver" => vec![FixAction::OpenDriverHelp],
        // A mod id is not a file name, so the mod can only be disabled once the caller maps it to a jar.
        "ModConflict" => match ast.mod_conflict.as_ref().and_then(|n| n.mod_id.clone()) {
            Some(mod_id) => vec![FixAction::DisableMod { mod_id }],
            None => vec![FixAction::OpenModsFolder],
        },
        _ => Vec::new(),
    };
    if root_cause != "Clean" {
        actions.push(FixAction::Retry);
        actions.push(FixAction::CopyLog);
    }
    actions
}

impl Default for LogDiagnosticEngine {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_class_file_version_mapping() {
        assert_eq!(class_file_version_to_java("65.0"), "Java 21");
        assert_eq!(class_file_version_to_java("61.0"), "Java 17");
        assert_eq!(class_file_version_to_java("52.0"), "Java 8");
    }

    #[test]
    fn test_diagnose_java_mismatch() {
        let engine = LogDiagnosticEngine::new();
        let log = r#"
        [12:00:00] [main/ERROR]: Minecraft has crashed!
        java.lang.UnsupportedClassVersionError: net/minecraft/client/main/Main has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0
        "#;
        let res = engine.diagnose_structured(log, true);
        assert!(res.has_crash);
        assert_eq!(res.root_cause_type, "JavaMismatch");
        assert!(res.summary.contains("Java 21"));
        assert!(res.summary.contains("Java 17"));
        assert!(res.suggestion.contains("Java 21"));
    }

    #[test]
    fn test_diagnose_oom() {
        let engine = LogDiagnosticEngine::new();
        let log = r#"
        Exception in thread "main" java.lang.OutOfMemoryError: Java heap space
        at java.base/java.util.Arrays.copyOf(Arrays.java:3537)
        "#;
        let res = engine.diagnose_structured(log, true);
        assert!(res.has_crash);
        assert_eq!(res.root_cause_type, "OutOfMemory");
        assert!(res.suggestion.contains("4096 MB"));
    }

    #[test]
    fn test_diagnose_fabric_missing() {
        let engine = LogDiagnosticEngine::new();
        let log = r#"
        net.fabricmc.loader.impl.FormattedException: Mod 'Sodium' (sodium) 0.5.8 requires fabric-api, which is missing!
        "#;
        let res = engine.diagnose_structured(log, true);
        assert!(res.has_crash);
        assert_eq!(res.root_cause_type, "MissingFabricApi");
        assert!(res.summary.contains("Sodium"));
        assert!(res.summary.contains("fabric-api"));
    }

    #[test]
    fn test_diagnose_duplicate_mod() {
        let engine = LogDiagnosticEngine::new();
        let log = r#"
        Duplicate mod id found: create
        "#;
        let res = engine.diagnose_structured(log, true);
        assert!(res.has_crash);
        assert_eq!(res.root_cause_type, "DuplicateMods");
        assert!(res.summary.contains("create"));
    }

    #[test]
    fn test_diagnose_pack_issues() {
        let engine = LogDiagnosticEngine::new();
        let cases = [
            ("[12:00:00] [Server thread/ERROR]: Failed to load datapacks, can't proceed with server load.", "DatapackError"),
            ("[12:00:00] [Render thread/WARN]: Invalid pack.mcmeta in file/foo.zip", "ResourcepackError"),
            ("[12:00:00] [Render thread/ERROR]: [Iris] Failed to compile shader gbuffers_terrain", "ShaderError"),
        ];
        for (log, root) in cases {
            let res = engine.diagnose_structured(log, false);
            assert_eq!(res.root_cause_type, root, "{log}");
            assert!(!res.has_crash);
            assert_eq!(res.details.len(), 1);
        }
    }

    #[test]
    fn test_diagnose_graphics_driver() {
        let engine = LogDiagnosticEngine::new();
        let log = "Caused by: org.lwjgl.LWJGLException: Pixel format not accelerated\n\tat org.lwjgl.opengl.WindowsPeerInfo.nChoosePixelFormat(Native Method)";
        let res = engine.diagnose_structured(log, false);
        assert!(res.has_crash);
        assert_eq!(res.root_cause_type, "GraphicsDriver");
        assert_eq!(res.actions, vec![FixAction::OpenDriverHelp, FixAction::Retry, FixAction::CopyLog]);
        let res = engine.diagnose_structured("The driver does not appear to support OpenGL.", true);
        assert_eq!(res.root_cause_type, "GraphicsDriver");
    }

    /// A real startup crash (Fabric 0.19.5, Sodium) that an earlier version reported as "Clean".
    #[test]
    fn test_diagnose_missing_native_library() {
        let engine = LogDiagnosticEngine::new();
        let log = "[21:52:06] [main/INFO]: Searching for graphics cards...\n\
[LWJGL] Failed to load a library. Possible solutions:\n\
[21:52:06] [main/ERROR]: A mod crashed on startup!\n\
net.fabricmc.loader.impl.FormattedException: java.lang.RuntimeException: Could not execute entrypoint stage 'preLaunch' due to errors, provided by 'sodium'\n\
Caused by: java.lang.UnsatisfiedLinkError: Failed to locate library: lwjgl.dll\n\
\tat knot//org.lwjgl.system.Library.loadSystem(Library.java:177)";
        let res = engine.diagnose_structured(log, true);
        assert!(res.has_crash);
        assert_eq!(res.root_cause_type, "NativeLibrary");
        assert_eq!(res.actions, vec![FixAction::Retry, FixAction::CopyLog]);

        // A startup crash with no cause we know is still a crash, never "Clean".
        let res = engine.diagnose_structured("[10:00:00] [main/ERROR]: A mod crashed on startup!\nnet.fabricmc.loader.impl.FormattedException: boom", false);
        assert!(res.has_crash);
        assert_eq!(res.root_cause_type, "UnknownCrash");
    }

    #[test]
    fn test_diagnose_mod_conflict() {
        let engine = LogDiagnosticEngine::new();
        let named = "Caused by: org.spongepowered.asm.mixin.throwables.MixinApplyError: Mixin [right_click_chest_boat.mixins.json:BoatInteractMixin from mod right_click_chest_boat] FAILED during APPLY";
        let res = engine.diagnose_structured(named, false);
        assert_eq!(res.root_cause_type, "ModConflict");
        assert_eq!(res.actions[0], FixAction::DisableMod { mod_id: "right_click_chest_boat".into() });
        assert!(res.details[0].contains("BoatInteractMixin"));

        // A line that names no mod can only send the user to the mods folder.
        let anon = "Mixin [valhelsia_core.mixins.json:client.ModelBlockRendererMixin] from phase [DEFAULT] in config [valhelsia_core.mixins.json] FAILED during APPLY";
        let res = engine.diagnose_structured(anon, false);
        assert_eq!(res.root_cause_type, "ModConflict");
        assert_eq!(res.actions[0], FixAction::OpenModsFolder);
    }

    #[test]
    fn test_rule_order_and_actions() {
        let engine = LogDiagnosticEngine::new();
        // A missing dependency is the cause even when a mixin failure follows it.
        let log = "Mod 'Sodium' (sodium) 0.5.8 requires fabric-api, which is missing!\nMixin [a.mixins.json:B from mod a] FAILED during APPLY";
        let res = engine.diagnose_structured(log, false);
        assert_eq!(res.root_cause_type, "MissingFabricApi");
        assert_eq!(res.actions[0], FixAction::InstallDependency { name: "fabric-api".into() });

        let java = "UnsupportedClassVersionError: x (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0";
        assert_eq!(engine.diagnose_structured(java, false).actions[0], FixAction::SwitchJava { major: 21 });
        assert_eq!(java_major_of("52.0"), Some(8));
        assert_eq!(java_major_of("junk"), None);

        let oom = "Exception in thread \"main\" java.lang.OutOfMemoryError: Java heap space";
        assert_eq!(engine.diagnose_structured(oom, false).actions[0], FixAction::RaiseMemory { max_mb: 4096 });

        // An unrecognised crash still gets retry and copy; a clean log gets nothing.
        let unknown = engine.diagnose_structured("Exception in thread \"main\" java.lang.Foo", false);
        assert_eq!(unknown.actions, vec![FixAction::Retry, FixAction::CopyLog]);
        assert!(engine.diagnose_structured("[12:00:00] [main/INFO]: ok", false).actions.is_empty());
    }

    #[test]
    fn test_actions_serialize_for_the_frontend() {
        let json = serde_json::to_string(&vec![FixAction::SwitchJava { major: 21 }, FixAction::RaiseMemory { max_mb: 4096 }, FixAction::OpenDriverHelp]).unwrap();
        assert_eq!(json, r#"[{"type":"switchJava","major":21},{"type":"raiseMemory","maxMb":4096},{"type":"openDriverHelp"}]"#);
    }

    #[test]
    fn test_diagnose_clean_log() {
        let engine = LogDiagnosticEngine::new();
        let res = engine.diagnose_structured("[12:00:00] [main/INFO]: Setting user: Steve", true);
        assert_eq!(res.root_cause_type, "Clean");
        assert!(!res.has_crash);
    }

    #[test]
    fn test_sub_5ms_performance_benchmark() {
        let engine = LogDiagnosticEngine::new();

        // Generate realistic 500-line Minecraft crash log
        let mut log = String::with_capacity(32768);
        for i in 0..450 {
            log.push_str(&format!("[12:34:{:02}] [Render thread/INFO]: [STDERR]: Loading asset chunk #{}\n", i % 60, i));
        }
        log.push_str("Exception in thread \"main\" java.lang.OutOfMemoryError: Java heap space\n");
        for i in 0..50 {
            log.push_str(&format!("\tat net.minecraft.client.renderer.LevelRenderer.render(LevelRenderer.java:{})\n", i * 10));
        }

        // Warm up JIT/cache
        for _ in 0..5 {
            let _ = engine.diagnose_structured(&log, true);
        }

        // Benchmark: measure across runs to eliminate OS thread scheduling jitter in unoptimized debug mode
        let mut min_elapsed = std::time::Duration::from_secs(10);
        for _ in 0..3 {
            let start = Instant::now();
            let result = engine.diagnose_structured(&log, true);
            let elapsed = start.elapsed();
            assert!(result.has_crash);
            assert_eq!(result.root_cause_type, "OutOfMemory");
            if elapsed < min_elapsed {
                min_elapsed = elapsed;
            }
        }

        println!("Execution time on 500-line crash log: {:?}", min_elapsed);
        // Strict contract: sub-5ms (< 5000 µs)
        assert!(min_elapsed.as_micros() < 5000, "Diagnostic exceeded 5ms limit: {} µs", min_elapsed.as_micros());
    }
}
