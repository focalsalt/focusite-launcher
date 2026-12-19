import React, { useState, useEffect, useCallback, useMemo, useRef, useReducer } from "react";
import {
  Terminal,
  Square,
  Copy,
  Trash2,
  Search,
  ArrowDownCircle,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Sparkles,
  Lightbulb,
} from "lucide-react";
import { listenSafe } from "@/lib/listenSafe";
import { revealCurrentWindow } from "@/lib/tauriWindow";
import {
  instanceService,
  InstanceLogEvent,
  InstanceStatusEvent,
  LogFileEntry,
} from "@/services/instanceService";
import { diagnosticService, type FixAction } from "@/services/diagnosticService";
import {
  diagnosisReducer,
  historyReducer,
  initialDiagnosis,
  initialHistory,
  initialProcess,
  processReducer,
} from "@/lib/logWindowReducers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toUserMessage } from "@/lib/errorMessage";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ContextMenu, type ContextMenuEntry } from "@/components/ui/context-menu";
import { WindowBar } from "@/components/layout/WindowBar";
import { useI18n } from "@/i18n";
import { toast } from "@/lib/toast";
import { Toaster } from "@/components/ui/Toaster";
import { SlidingIndicator, useSlidingIndicator } from "@/components/ui/sliding-indicator";
import { cn } from "@/lib/utils";
import { ramLimit } from "@/lib/systemMemory";

/** Keeps the newest lines in memory; older ones are dropped. */
const MAX_LOG_LINES = 10_000;
/** Incoming lines are collected for this long, so a noisy game does not re-render once per line. */
const LOG_FLUSH_MS = 80;

// Keys follow the event object, so rows stay mounted while old lines are trimmed off the front.
const rowKeys = new WeakMap<InstanceLogEvent, number>();
let nextRowKey = 0;
function rowKey(log: InstanceLogEvent) {
  let key = rowKeys.get(log);
  if (key === undefined) {
    key = nextRowKey++;
    rowKeys.set(log, key);
  }
  return key;
}

/**
 * One terminal line. Memoised so its time is formatted once; `content-visibility` lets the webview skip
 * layout and paint for off-screen rows while keeping the text selectable.
 * shortcut: all rows stay in the DOM, add a virtualizer if 10k lines still stutter.
 */
const LogRow = React.memo(function LogRow({ log, withMeta }: { log: InstanceLogEvent; withMeta: boolean }) {
  const { language, t } = useI18n();
  let streamColor = "text-slate-300";
  let tagColor = "text-slate-400 border-slate-700 bg-slate-800/40";

  if (log.stream === "system") {
    streamColor = "text-success-400 font-semibold";
    tagColor = "text-success-400 border-success-500/30 bg-success-500/10";
  } else if (log.stream === "stderr" || log.stream === "error") {
    streamColor = "text-danger-400";
    tagColor = "text-danger-400 border-danger-500/30 bg-danger-500/10";
  }

  return (
    <div data-log-row className="flex items-start gap-2 hover:bg-white/[0.03] px-1 py-0.5 rounded transition-colors group [content-visibility:auto] [contain-intrinsic-size:auto_18px]">
      {withMeta && (
        <>
          <span className="text-slate-400 select-none shrink-0 w-24 whitespace-nowrap">
            {new Date(log.timestamp).toLocaleTimeString(language)}
          </span>
          <span className={cn("text-3xs px-1 rounded border uppercase select-none shrink-0", tagColor)}>
            {log.stream}
          </span>
        </>
      )}
      <span data-log-text className={cn("break-all whitespace-pre-wrap", streamColor)}>
        {log.stream === "error" ? t.logWin.launchFailedLine(toUserMessage(log.line)) : log.line}
      </span>
    </div>
  );
});

export const LogWindow: React.FC = () => {
  const { t, language } = useI18n();
  const [logs, setLogs] = useState<InstanceLogEvent[]>([]);
  const [{ status, activePid, exitCode }, dispatchProcess] = useReducer(processReducer, initialProcess);
  const [activeInstanceId, setActiveInstanceId] = useState<string>(() => {
    try {
      const hash = window.location.hash;
      const qIndex = hash.indexOf("?");
      if (qIndex !== -1) {
        const params = new URLSearchParams(hash.substring(qIndex));
        const id = params.get("instanceId");
        if (id) return id;
      }
      const searchParams = new URLSearchParams(window.location.search);
      const searchId = searchParams.get("instanceId");
      if (searchId) return searchId;
    } catch (_) {}
    return "";
  });

  const [filterText, setFilterText] = useState<string>("");
  const [streamFilter, setStreamFilter] = useState<string>("all");
  const pill = useSlidingIndicator(streamFilter);
  const [autoScroll, setAutoScroll] = useState<boolean>(true);
  const [copied, setCopied] = useState<boolean>(false);

  const [diagnosis, dispatchDiagnosis] = useReducer(diagnosisReducer, initialDiagnosis);
  const { result: diagnosticResult, isDiagnosing, dismissed: dismissDiagnosis } = diagnosis;
  const autoDiagnosedRef = useRef<boolean>(false);

  const logsEndRef = useRef<HTMLDivElement>(null);
  // Lines received since the last flush.
  const pendingRef = useRef<InstanceLogEvent[]>([]);
  const flushTimerRef = useRef<number | undefined>(undefined);

  const flushLogs = useCallback(() => {
    window.clearTimeout(flushTimerRef.current);
    flushTimerRef.current = undefined;
    const batch = pendingRef.current;
    if (batch.length === 0) return;
    pendingRef.current = [];
    setLogs((prev) => {
      const next = prev.concat(batch);
      return next.length > MAX_LOG_LINES ? next.slice(next.length - MAX_LOG_LINES) : next;
    });
  }, []);

  // Past logs and crash reports can be browsed while the game is not running.
  const isLive = status === "running" || status === "launching";
  const [files, setFiles] = useState<LogFileEntry[]>([]);
  const [source, setSource] = useState<string>("live");
  const [{ text: historyText, isLoading: historyLoading }, dispatchHistory] = useReducer(historyReducer, initialHistory);
  // "This session" only exists once the game has been started from here.
  const hasSession = isLive || logs.length > 0;
  const viewingHistory = !isLive && source !== "live";

  // The live view takes over as soon as the game starts.
  useEffect(() => {
    if (isLive) setSource("live");
  }, [isLive]);

  useEffect(() => {
    if (!activeInstanceId || isLive) return;
    let cancelled = false;
    instanceService
      .listInstanceLogFiles(activeInstanceId)
      .then((list) => !cancelled && setFiles(list))
      .catch((err) => console.error("Failed to list log files:", err));
    return () => {
      cancelled = true;
    };
  }, [activeInstanceId, isLive, status]);

  useEffect(() => {
    if (!viewingHistory) {
      dispatchHistory({ type: "clear" });
      return;
    }
    const [kind, ...rest] = source.split(":");
    const name = rest.join(":");
    let cancelled = false;
    dispatchHistory({ type: "started" });
    instanceService
      .readInstanceLogFile(activeInstanceId, kind as LogFileEntry["kind"], name)
      .then((text) => !cancelled && dispatchHistory({ type: "loaded", text }))
      .catch((err) => {
        if (cancelled) return;
        dispatchHistory({ type: "failed" });
        toast(`${t.logWin.historyFailed}: ${toUserMessage(err)}`, "error");
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, viewingHistory, activeInstanceId]);

  const historyEvents = useMemo<InstanceLogEvent[]>(() => {
    if (historyText === null) return [];
    return historyText.split(/\r?\n/).map((line) => ({
      instance_id: activeInstanceId,
      timestamp: 0,
      line,
      stream: /\b(ERROR|FATAL)\b|Exception|^\s+at /.test(line) ? "stderr" : "stdout",
    }));
  }, [historyText, activeInstanceId]);
  const shownLogs = viewingHistory ? historyEvents : logs;

  /** `fromDiskOf`: read latest.log and the crash report of that instance first; the shown text is the fallback. */
  const runDiagnosis = async (currentLogs = shownLogs, fromDiskOf?: string) => {
    if (currentLogs.length === 0) return;
    dispatchDiagnosis({ type: "started" });
    try {
      let res = fromDiskOf
        ? await diagnosticService.diagnoseInstanceLog(fromDiskOf).catch(() => null)
        : null;
      if (!res?.hasCrash) {
        res = await diagnosticService.diagnoseLogContent(currentLogs.map((l) => l.line).join("\n"));
      }
      dispatchDiagnosis({ type: "done", result: res });
    } catch (e) {
      console.error("Failed to run log diagnosis:", e);
      dispatchDiagnosis({ type: "failed" });
      toast(`${t.logWin.diagnoseFailed}: ${toUserMessage(e)}`, "error");
    }
  };

  // The window is created hidden; reveal it once the first frame has painted to avoid a flash.
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => void revealCurrentWindow()));
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    // Load initial in-memory buffered logs for this specific instance
    if (activeInstanceId) {
      instanceService.getInstanceLogBuffer(activeInstanceId).then((buffered) => {
        if (buffered && buffered.length > 0) {
          flushLogs();
          // Keep live events newer than the snapshot instead of overwriting them.
          const lastTs = buffered[buffered.length - 1].timestamp;
          setLogs((prev) => [...buffered, ...prev.filter((l) => l.timestamp > lastTs)]);
        }
      }).catch((err) => console.error("Failed to load buffered logs:", err));
      instanceService.getInstanceRunningStatus(activeInstanceId).then((proc) => {
        if (proc) {
          dispatchProcess({ type: "running", pid: proc.pid });
        }
      }).catch((err) => console.error("Failed to read running status:", err));
    }

    // Listen to real-time log events filtered by this instance
    const unlistenLog = listenSafe<InstanceLogEvent>("instance-log", (event) => {
      if (activeInstanceId && event.payload.instance_id && event.payload.instance_id !== activeInstanceId) {
        return;
      }
      pendingRef.current.push(event.payload);
      if (flushTimerRef.current === undefined) {
        flushTimerRef.current = window.setTimeout(flushLogs, LOG_FLUSH_MS);
      }
      if (!activeInstanceId && event.payload.instance_id) {
        setActiveInstanceId(event.payload.instance_id);
      }
    });

    // Listen to process status events filtered by this instance
    const unlistenStatus = listenSafe<InstanceStatusEvent>("instance-status", (event) => {
      if (activeInstanceId && event.payload.instance_id && event.payload.instance_id !== activeInstanceId) {
        return;
      }
      dispatchProcess({ type: "statusEvent", event: event.payload });
      if (event.payload.instance_id) {
        setActiveInstanceId(event.payload.instance_id);
      }
      const exited = event.payload.exit_code !== undefined && event.payload.exit_code !== null;
      if (exited && event.payload.status === "crashed" && !autoDiagnosedRef.current) {
        autoDiagnosedRef.current = true;
        // Defer diagnosis slightly to ensure final stderr lines are buffered
        setTimeout(() => {
          flushLogs();
          setLogs((currentLogs) => {
            runDiagnosis(currentLogs, event.payload.instance_id);
            return currentLogs;
          });
        }, 300);
      }
    });

    return () => {
      unlistenLog();
      unlistenStatus();
      flushLogs();
    };
  }, [activeInstanceId]);

  // Auto-scroll when new logs arrive
  useEffect(() => {
    if (autoScroll && logsEndRef.current) {
      // Instant: a smooth scroll falls short while off-screen row heights are still estimates.
      logsEndRef.current.scrollIntoView({ block: "end" });
    }
  }, [logs, autoScroll]);

  const handleCopyLogs = async () => {
    const text = viewingHistory
      ? shownLogs.map((l) => l.line).join("\n")
      : logs
          .map((l) => `[${new Date(l.timestamp).toLocaleTimeString(language)}] [${l.stream.toUpperCase()}] ${l.line}`)
          .join("\n");
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    toast(t.common.copied, "success");
  };

  /** Right-click on the log: the selected text, or else the line under the pointer (one menu for the whole list). */
  const logMenu = (e: React.MouseEvent): ContextMenuEntry[] => {
    const copy = (text: string) =>
      navigator.clipboard.writeText(text).then(
        () => toast(t.common.copied, "success"),
        (err) => toast(toUserMessage(err), "error"),
      );
    const selected = window.getSelection()?.toString() ?? "";
    if (selected.trim()) return [{ label: t.contextMenu.copySelection, icon: Copy, onSelect: () => void copy(selected) }];
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-log-row]");
    const text = row?.querySelector("[data-log-text]")?.textContent;
    return text ? [{ label: t.contextMenu.copyLine, icon: Copy, onSelect: () => void copy(text) }] : [];
  };

  /** Runs one fix button of the diagnosis card; each press is the user's confirmation. */
  const runFix = async (action: FixAction) => {
    if (!activeInstanceId) return;
    const fix = t.logWin.fix;
    try {
      switch (action.type) {
        case "retry":
          dispatchDiagnosis({ type: "dismiss" });
          autoDiagnosedRef.current = false;
          handleClearLogs();
          // No account given: the backend uses the signed-in one.
          await instanceService.launchInstance(activeInstanceId);
          break;
        case "copyLog":
          await handleCopyLogs();
          break;
        case "openModsFolder":
          await instanceService.openInstanceDirectory(activeInstanceId, "mods");
          break;
        case "switchJava": {
          const javas = await instanceService.listSystemJavas();
          const java = javas.find((j) => j.major_version === action.major);
          if (!java) {
            toast(fix.noJava(action.major), "error");
            return;
          }
          await instanceService.updateInstanceSettings(activeInstanceId, { javaPath: java.path });
          toast(fix.switched(action.major), "success");
          break;
        }
        case "raiseMemory": {
          const [total, inst] = await Promise.all([
            instanceService.getSystemMemoryMb(),
            instanceService.getInstance(activeInstanceId),
          ]);
          // At least 2 GB more than now, never past what this machine can give.
          const limit = ramLimit(total);
          const mb = Math.min(limit, Math.max(action.maxMb, (inst?.maxMemoryMb ?? 0) + 2048));
          if (inst?.maxMemoryMb && mb <= inst.maxMemoryMb) {
            toast(fix.atLimit(limit), "error");
            return;
          }
          await instanceService.updateInstanceSettings(activeInstanceId, { maxMemoryMb: mb });
          toast(fix.raised(mb), "success");
          break;
        }
      }
    } catch (e) {
      toast(`${fix.failed}: ${toUserMessage(e)}`, "error");
    }
  };

  // Only the buttons this card knows how to run; the rest (disableMod, driver help...) arrive in later steps.
  const fixActions = (diagnosticResult?.actions ?? []).filter((a) =>
    ["retry", "copyLog", "openModsFolder", "switchJava", "raiseMemory"].includes(a.type),
  );
  const fixLabel = (a: FixAction) => {
    const fix = t.logWin.fix;
    switch (a.type) {
      case "switchJava": return fix.switchJava(a.major);
      case "raiseMemory": return fix.raiseMemory(a.maxMb);
      case "retry": return fix.retry;
      case "copyLog": return fix.copyLog;
      default: return fix.openModsFolder;
    }
  };

  const handleClearLogs = () => {
    pendingRef.current = [];
    setLogs([]);
  };

  const handleKill = async () => {
    if (activeInstanceId) {
      try {
        await instanceService.killInstance(activeInstanceId);
      } catch (e) {
        console.error("Failed to kill instance:", e);
      }
    }
  };

  const filteredLogs = useMemo(() => {
    const needle = filterText.toLowerCase();
    return shownLogs.filter(
      (log) =>
        (streamFilter === "all" || log.stream === streamFilter || (streamFilter === "stderr" && log.stream === "error")) &&
        (!needle || log.line.toLowerCase().includes(needle))
    );
  }, [shownLogs, streamFilter, filterText]);

  return (
    <div className="flex flex-col h-screen w-screen bg-canvas text-slate-200 select-text overflow-hidden font-mono text-xs">
      {/* Frameless Window Bar with window controls */}
      <WindowBar title={t.logWin.windowTitle(activeInstanceId ? `— ${activeInstanceId}` : "")} />

      {/* Detached Window Header */}
      <header className="flex items-center justify-between px-4 py-2.5 bg-slate-900 border-b border-white/10 shrink-0">
        {/* Source picker (the title is already in the window bar) */}
        <div className="flex items-center">
          {!isLive && (
            <Select value={source} onValueChange={setSource}>
              <SelectTrigger className="h-8 w-56 shrink-0 text-xs" aria-label={t.logWin.sourceLabel}>
                <SelectValue>
                  {source === "live" ? (hasSession ? t.logWin.sourceLive : t.logWin.sourceLabel) : source.split(":").slice(1).join(":")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent className="max-h-64">
                {hasSession && <SelectItem value="live">{t.logWin.sourceLive}</SelectItem>}
                {files.map((f) => (
                  <SelectItem
                    key={`${f.kind}:${f.name}`}
                    value={`${f.kind}:${f.name}`}
                    extraRight={
                      <span className={cn("text-3xs", f.kind === "crash" ? "text-danger-400" : "text-slate-400")}>
                        {f.kind === "crash" ? t.logWin.groupCrash : t.logWin.groupLogs}
                      </span>
                    }
                  >
                    {f.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        {/* Status Indicator */}
        <div className="flex items-center gap-3">
          {status === "running" && (
            <Badge className="bg-brand/20 border-brand-light/40 text-brand-light gap-1.5 py-0.5 px-2">
              <span className="h-2 w-2 rounded-full bg-brand-light animate-pulse" />
              {t.logWin.runningPid(activePid ?? 0)}
            </Badge>
          )}
          {status === "launching" && (
            <Badge className="bg-warning-500/20 border-warning-500/40 text-warning-400 gap-1.5 py-0.5 px-2">
              <span className="h-2 w-2 rounded-full bg-warning-400 animate-ping" />
              {t.logWin.starting}
            </Badge>
          )}
          {status === "stopped" && exitCode === null && (
            <Badge className="bg-danger-500/20 border-danger-500/40 text-danger-400 gap-1.5 py-0.5 px-2">
              <AlertTriangle className="h-3 w-3" />
              {t.logWin.launchFailed}
            </Badge>
          )}
          {status === "stopped" && exitCode !== null && (
            <Badge className="bg-slate-500/20 border-slate-500/40 text-slate-300 gap-1.5 py-0.5 px-2">
              <CheckCircle2 className="h-3 w-3" />
              {t.logWin.stopped(exitCode)}
            </Badge>
          )}
          {status === "crashed" && (
            <Badge className="bg-danger-500/20 border-danger-500/40 text-danger-400 gap-1.5 py-0.5 px-2">
              <AlertTriangle className="h-3 w-3" />
              {t.logWin.abnormalExit(exitCode ?? "N/A")}
            </Badge>
          )}

          {status === "running" && (
            <Button
              size="sm"
              variant="destructive"
              onClick={handleKill}
              className="h-7 text-xs gap-1.5 bg-danger-600 hover:bg-danger-700 text-on-solid font-medium px-2.5"
            >
              <Square className="h-3 w-3 fill-current" />
              {t.logWin.forceStop}
            </Button>
          )}

        {/* Stream Filter Pills */}
        <div className="relative flex items-center gap-1 bg-white/5 p-1 rounded-xl border border-white/10 text-xs">
          <SlidingIndicator box={pill.box} className="top-1 bottom-1 rounded-lg bg-brand shadow-sm shadow-brand/50" />
          {(["all", "stdout", "stderr", "system"] as const).map((s) => (
            <button
              key={s}
              ref={pill.register(s)}
              type="button"
              onClick={() => setStreamFilter(s)}
              className={cn(
                "relative px-3 py-1 rounded-lg font-medium transition-colors",
                streamFilter === s ? "text-on-solid" : "text-slate-400 hover:text-slate-200",
              )}
            >
              <span className="relative z-10">{s.toUpperCase()}</span>
            </button>
          ))}
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => runDiagnosis()}
            disabled={isDiagnosing || shownLogs.length === 0}
            className="h-8 text-xs gap-1.5 border-success-500/30 bg-success-500/10 text-success-400 hover:bg-success-500/20 hover:text-success-300"
          >
            <Sparkles className={cn("h-3.5 w-3.5", isDiagnosing && "animate-spin")} />
            {isDiagnosing ? t.logWin.diagnosing : t.logWin.diagnose}
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={() => setAutoScroll(!autoScroll)}
            className={cn(
              "h-8 text-xs gap-1.5 border-white/10",
              autoScroll ? "text-brand-light bg-brand-light/10" : "text-slate-400",
            )}
          >
            <ArrowDownCircle className="h-3.5 w-3.5" />
            {t.logWin.autoScroll}
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={handleCopyLogs}
            className="h-8 text-xs gap-1.5 border-white/10 text-slate-300 hover:text-white"
          >
            <Copy className="h-3.5 w-3.5" />
            {copied ? t.common.copied : t.logWin.copyAll}
          </Button>

          <Button
            size="sm"
            variant="outline"
            disabled={viewingHistory}
            onClick={handleClearLogs}
            className="h-8 text-xs gap-1.5 border-white/10 text-slate-400 hover:text-danger-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {t.logWin.clear}
          </Button>
        </div>
        </div>
      </header>

      {/* Toolbar */}
      <div className="flex items-center justify-between px-4 py-2 bg-slate-900 border-b border-white/5 gap-3 shrink-0">
        <div className="flex items-center gap-2 flex-1 max-w-sm">
          <div className="relative w-full">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <Input
              type="text"
              placeholder={t.logWin.searchPlaceholder}
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              className="h-8 pl-8 text-xs bg-white/5 border-white/10 text-slate-200"
            />
          </div>
        </div>

      </div>

      {/* Crash Alert Banner */}
      {status === "crashed" && (!diagnosticResult || diagnosticResult.rootCauseType === "Clean") && (
        <div className="flex items-center justify-between px-4 py-2.5 bg-danger-950/60 border-b border-danger-500/30 text-danger-200 shrink-0">
          <div className="flex items-center gap-2 text-xs">
            <XCircle className="h-4 w-4 text-danger-400 shrink-0" />
            <span>
              {t.logWin.crashNotice(exitCode)}
              {t.logWin.diagnoseHint}
            </span>
          </div>
        </div>
      )}

      {/* Diagnosis result */}
      <Dialog open={!!diagnosticResult && !dismissDiagnosis} onOpenChange={(open) => !open && dispatchDiagnosis({ type: "dismiss" })}>
        {diagnosticResult && (
          <DialogContent className="max-w-lg" onClose={() => dispatchDiagnosis({ type: "dismiss" })}>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2 pr-6 text-sm">
                <Sparkles className="h-4 w-4 text-brand-light" />
                {t.logWin.diagnoseResult}
                <Badge className="bg-success-500/10 border-success-500/30 text-success-400 text-3xs py-0 px-1.5 font-mono">
                  {((diagnosticResult.executionTimeMicros ?? 0) / 1000).toFixed(2)} ms
                </Badge>
                <Badge className="bg-warning-500/10 border-warning-500/30 text-warning-300 text-3xs py-0 px-1.5 font-mono">
                  {diagnosticResult.rootCauseType}
                </Badge>
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-2 text-xs">
              <div className="text-slate-200 font-medium leading-relaxed">{diagnosticResult.summary}</div>

              {diagnosticResult.details.length > 0 && (
                <div className="bg-black/30 rounded-lg p-2 space-y-1 border border-white/5 font-mono text-2xs text-slate-300">
                  {diagnosticResult.details.map((detail, idx) => (
                    <div key={idx} className="flex items-start gap-1.5">
                      <span className="text-success-500 select-none">•</span>
                      <span className="break-all">{detail}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-start gap-2 text-warning-300/90 bg-warning-500/10 border border-warning-500/20 rounded-lg p-2 text-2xs">
                <Lightbulb className="h-4 w-4 text-warning-400 shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                  <span className="font-semibold text-warning-400">{t.logWin.suggestions}</span>
                  {diagnosticResult.suggestion}
                </div>
              </div>

              {fixActions.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {fixActions.map((action) => (
                    <Button
                      key={JSON.stringify(action)}
                      size="sm"
                      variant={action.type === "retry" ? "default" : "outline"}
                      disabled={action.type === "retry" && isLive}
                      onClick={() => void runFix(action)}
                      className="h-7 text-xs"
                    >
                      {fixLabel(action)}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          </DialogContent>
        )}
      </Dialog>

      {/* Main Terminal Viewport (Shadcn ScrollArea, 0px 排版位移) */}
      <ContextMenu items={logMenu}>
      <ScrollArea className="flex-1 min-h-0 w-full" viewportClassName="p-4 space-y-1 font-mono text-2xs leading-relaxed">
        {filteredLogs.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full min-h-[300px] text-slate-400 space-y-2">
            <Terminal className="h-8 w-8 stroke-1" />
            <p>
              {historyLoading
                ? t.logWin.historyLoading
                : viewingHistory
                  ? t.logWin.noLogs
                  : !isLive && files.length === 0 && logs.length === 0
                    ? t.logWin.historyEmpty
                    : !isLive && logs.length === 0
                      ? t.logWin.historyHint
                      : t.logWin.noLogs}
            </p>
          </div>
        ) : (
          filteredLogs.map((log) => <LogRow key={rowKey(log)} log={log} withMeta={!viewingHistory} />)
        )}
        <div ref={logsEndRef} />
      </ScrollArea>
      </ContextMenu>
      <Toaster />
    </div>
  );
};
