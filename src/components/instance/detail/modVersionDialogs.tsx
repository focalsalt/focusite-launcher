import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { localizeBackendText, toUserMessage } from "@/lib/errorMessage";
import { pendingDependencies, pickDefaultVersion } from "@/lib/modVersion";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n";
import { workshopService, type ModUpdateItem, type WorkshopVersionItem } from "@/services/workshopService";
import type { MinecraftInstance } from "@/types/navigation";

type Dependencies = ReturnType<typeof pendingDependencies>;

/** Resolves required dependencies, asks about them when there is something to say, then runs the replacement. */
function useApplyWithDependencies(instanceId: string) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Dependencies | null>(null);
  const [error, setError] = useState<string | null>(null);
  const replace = useRef(async () => {});

  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await step();
    } catch (err) {
      setPending(null);
      setError(toUserMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const start = (pairs: [string, string][], then: () => Promise<void>) =>
    run(async () => {
      replace.current = then;
      const found = pendingDependencies(await workshopService.resolveInstallPlan(instanceId, pairs));
      if (found.missing.length + found.disabled.length + found.warnings.length > 0) setPending(found);
      else await then();
    });

  const proceed = (install: boolean) =>
    run(async () => {
      if (install && pending) {
        // One at a time, so a failure can say which ones did get installed.
        const installed: string[] = [];
        for (const item of pending.missing) {
          try {
            await workshopService.executeInstallPlan(instanceId, "mod", [item]);
          } catch (err) {
            setPending(null);
            setError(t.modVersion.dependencyFailed(toUserMessage(err), installed.join(", ")));
            return;
          }
          installed.push(item.name);
        }
      }
      await replace.current();
    });

  const reset = () => {
    setPending(null);
    setError(null);
  };

  return { busy, pending, error, start, proceed, reset };
}

function ErrorText({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="break-all text-xs text-danger-300">
      {message}
    </p>
  );
}

function DependencyPrompt({
  deps,
  busy,
  lockedHint,
  onProceed,
  onBack,
}: {
  deps: Dependencies;
  busy: boolean;
  lockedHint?: string;
  onProceed: (install: boolean) => void;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const sections = [
    { title: t.modVersion.dependenciesMissing, lines: deps.missing.map((d) => `${d.name} (${d.filename})`) },
    { title: t.modVersion.dependenciesDisabled, lines: deps.disabled.map((d) => `${d.name} (${d.filename})`) },
    { title: t.modVersion.dependencyWarnings, lines: deps.warnings.map((w) => localizeBackendText(w)) },
  ].filter((s) => s.lines.length > 0);
  const disabled = busy || !!lockedHint;
  return (
    <>
      <ScrollArea viewportClassName="max-h-60">
        <div className="space-y-3 text-xs">
          {sections.map((s) => (
            <div key={s.title} className="space-y-1">
              <p className="text-slate-400">{s.title}</p>
              <ul className="space-y-1 text-slate-200">
                {s.lines.map((line) => (
                  <li key={line} className="break-all rounded-lg bg-white/5 px-3 py-2">
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </ScrollArea>
      <div className="flex flex-wrap justify-end gap-2 pt-2" title={lockedHint}>
        <Button variant="ghost" size="sm" disabled={busy} onClick={onBack} className="text-xs text-slate-400 hover:text-white">
          {t.common.cancel}
        </Button>
        {deps.missing.length > 0 ? (
          <>
            <Button variant="outline" size="sm" disabled={disabled} onClick={() => onProceed(false)} className="text-xs border-white/10 bg-white/5 hover:bg-white/10">
              {t.modVersion.changeOnly}
            </Button>
            <Button size="sm" disabled={disabled} onClick={() => onProceed(true)} className="text-xs">
              {t.modVersion.installAndChange}
            </Button>
          </>
        ) : (
          <Button size="sm" disabled={disabled} onClick={() => onProceed(false)} className="text-xs">
            {t.modVersion.continue}
          </Button>
        )}
      </div>
    </>
  );
}

function useVersionTypeLabel() {
  const { t } = useI18n();
  return (type: string) =>
    type === "release" ? t.workshopWin.verRelease : type === "beta" ? t.workshopWin.verBeta : type === "alpha" ? t.workshopWin.verAlpha : type;
}

export interface ModTarget {
  folder: "mods" | "coremods";
  filename: string;
}

type Loaded =
  | { status: "loading" }
  | { status: "unknown"; message: string }
  | { status: "failed"; message: string }
  | { status: "ready"; currentId: string; currentNumber: string; sha1: string; versions: WorkshopVersionItem[] };

/** Looks the file up and lists the versions that fit this instance; mounted anew for every file. */
function VersionPicker({
  instance,
  target,
  lockedHint,
  busy,
  onApply,
}: {
  instance: MinecraftInstance;
  target: ModTarget;
  lockedHint?: string;
  busy: boolean;
  onApply: (version: WorkshopVersionItem, sha1: string) => void;
}) {
  const { t, language } = useI18n();
  const typeLabel = useVersionTypeLabel();
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [selectedId, setSelectedId] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoaded({ status: "loading" });
    (async () => {
      const current = await workshopService.lookupModByFile(instance.id, target.folder, target.filename);
      const versions = await workshopService.listVersions(current.projectId, instance.version, instance.loader);
      if (!alive) return;
      setSelectedId(pickDefaultVersion(versions)?.id ?? "");
      setLoaded({ status: "ready", currentId: current.versionId, currentNumber: current.versionNumber, sha1: current.sha1, versions });
    })().catch((err) => {
      if (!alive) return;
      // Only an answered lookup means "unknown source"; anything else can be retried.
      const unknown = String(err).includes("E_MOD_SOURCE_UNKNOWN");
      setLoaded({ status: unknown ? "unknown" : "failed", message: toUserMessage(err) });
    });
    return () => {
      alive = false;
    };
  }, [instance.id, instance.version, instance.loader, target.folder, target.filename, attempt]);

  if (loaded.status === "loading") {
    return (
      <div className="space-y-2" aria-busy="true">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </div>
    );
  }
  if (loaded.status === "unknown") return <ErrorText message={loaded.message} />;
  if (loaded.status === "failed") {
    return (
      <div className="space-y-2">
        <ErrorText message={loaded.message} />
        <Button size="sm" onClick={() => setAttempt((n) => n + 1)} className="text-xs">
          {t.common.retry}
        </Button>
      </div>
    );
  }

  const selected = loaded.versions.find((v) => v.id === selectedId);
  return (
    <>
      <p className="text-xs text-slate-400">{t.modVersion.currentNumber(loaded.currentNumber)}</p>
      {loaded.versions.length === 0 ? (
        <p className="text-xs text-slate-300">{t.workshopWin.noCompatVersions}</p>
      ) : (
        <ScrollArea viewportClassName="max-h-60">
          <ul className="space-y-1 text-xs">
            {loaded.versions.map((v) => (
              <li key={v.id}>
                <button
                  type="button"
                  aria-pressed={v.id === selectedId}
                  disabled={busy}
                  onClick={() => setSelectedId(v.id)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg border border-transparent bg-white/5 px-3 py-2 text-left text-slate-200 hover:bg-white/10",
                    v.id === selectedId && "border-brand-light/40 bg-brand/10",
                  )}
                >
                  <span className="min-w-0 flex-1 break-all">{v.version_number}</span>
                  {v.id === loaded.currentId && <Badge className="text-3xs py-0 px-1.5">{t.modVersion.current}</Badge>}
                  <Badge variant="outline" className="text-3xs py-0 px-1.5 border-white/10 text-slate-300">
                    {typeLabel(v.version_type)}
                  </Badge>
                  <span className="text-2xs text-slate-400">{new Date(v.date_published).toLocaleDateString(language)}</span>
                </button>
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}
      <div className="flex justify-end pt-2" title={lockedHint}>
        <Button
          size="sm"
          disabled={busy || !!lockedHint || !selected || selected.id === loaded.currentId}
          onClick={() => selected && onApply(selected, loaded.sha1)}
          className="text-xs"
        >
          {t.modVersion.apply}
        </Button>
      </div>
    </>
  );
}

export function ChangeModVersionDialog({
  instance,
  target,
  lockedHint,
  onClose,
}: {
  instance: MinecraftInstance;
  target: ModTarget | null;
  /** Why changing is off right now. */
  lockedHint?: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const flow = useApplyWithDependencies(instance.id);
  const { busy } = flow;

  const done = () => {
    flow.reset();
    onClose();
  };
  const close = () => {
    if (!busy) done();
  };

  const apply = (file: ModTarget, version: WorkshopVersionItem, sha1: string) =>
    void flow.start([[version.project_id, version.id]], async () => {
      await workshopService.replaceModVersion(instance.id, file.folder, file.filename, version.id, sha1);
      toast(t.modVersion.changed, "success");
      done();
    });

  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && close()} preventBackdropClose={busy}>
      <DialogContent className="max-w-md" onClose={busy ? undefined : close}>
        <DialogHeader>
          <DialogTitle className="pr-8">{t.modVersion.change}</DialogTitle>
        </DialogHeader>
        {target && (
          <>
            <p className="break-all text-xs text-slate-300">{target.filename}</p>
            {/* Kept mounted behind the question, so cancelling returns to the same choice. */}
            <div className={cn("space-y-4", flow.pending && "hidden")}>
              <VersionPicker
                key={`${target.folder}/${target.filename}`}
                instance={instance}
                target={target}
                lockedHint={lockedHint}
                busy={busy}
                onApply={(version, sha1) => apply(target, version, sha1)}
              />
            </div>
            {flow.pending && (
              <DependencyPrompt deps={flow.pending} busy={busy} lockedHint={lockedHint} onProceed={flow.proceed} onBack={flow.reset} />
            )}
            <ErrorText message={flow.error} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export interface UpdateCheck {
  updates: ModUpdateItem[];
  /** Ticked files with no newer version. */
  unchanged: string[];
  /** Ticked files that could not be checked. */
  unchecked: string[];
}

export function ModUpdatesDialog({
  instanceId,
  check,
  lockedHint,
  onClose,
  onApplied,
}: {
  instanceId: string;
  check: UpdateCheck | null;
  lockedHint?: string;
  onClose: () => void;
  onApplied: () => void;
}) {
  const { t } = useI18n();
  const typeLabel = useVersionTypeLabel();
  const flow = useApplyWithDependencies(instanceId);
  const apply = (updates: ModUpdateItem[]) =>
    void flow.start(
      updates.map((u) => [u.project_id, u.version_id]),
      async () => {
        const { replaced, failed } = await workshopService.applyModUpdates(instanceId, updates);
        if (replaced > 0) toast(t.selection.updatesApplied(replaced), "success");
        if (failed.length > 0) toast(toUserMessage(`E_MOD_UPDATE_FAILED: ${failed.join(", ")}`), "error");
        flow.reset();
        onApplied();
      },
    );
  const close = () => {
    if (flow.busy) return;
    flow.reset();
    onClose();
  };

  return (
    <Dialog open={check !== null} onOpenChange={(o) => !o && close()} preventBackdropClose={flow.busy}>
      <DialogContent className="max-w-md" onClose={flow.busy ? undefined : close}>
        <DialogHeader>
          <DialogTitle className="pr-8">
            {check && check.updates.length === 0 ? t.selection.checkUpdates : t.selection.updatesTitle(check?.updates.length ?? 0)}
          </DialogTitle>
        </DialogHeader>
        {flow.pending ? (
          <DependencyPrompt deps={flow.pending} busy={flow.busy} lockedHint={lockedHint} onProceed={flow.proceed} onBack={flow.reset} />
        ) : (
          <>
            {!!check?.updates.length && <p className="text-xs text-slate-400">{t.selection.updatesBody}</p>}
            <ScrollArea viewportClassName="max-h-60">
              <ul className="space-y-1 text-xs text-slate-200">
                {check?.updates.map((u) => (
                  <li key={u.original_filename} className="break-all rounded-lg bg-white/5 px-3 py-2">
                    <span className="text-slate-400">{u.original_filename}</span>
                    <span className="px-1.5 text-slate-500">→</span>
                    <span>{u.new_filename}</span>
                    <Badge variant="outline" className="ml-2 text-3xs py-0 px-1.5 border-white/10 text-slate-300">
                      {typeLabel(u.version_type)}
                    </Badge>
                  </li>
                ))}
              </ul>
              {!!check?.unchanged.length && (
                <div className="mt-3 space-y-1 text-xs">
                  <p className="text-slate-400">{t.selection.updatesUnchanged}</p>
                  <p className="break-all text-slate-300">{check.unchanged.join(", ")}</p>
                </div>
              )}
              {!!check?.unchecked.length && (
                <div className="mt-3 space-y-1 text-xs">
                  <p className="text-warning-400">{t.selection.updatesUnchecked}</p>
                  <p className="break-all text-slate-300">{check.unchecked.join(", ")}</p>
                </div>
              )}
            </ScrollArea>
            {!!check?.updates.length && (
              <div className="flex justify-end pt-2" title={lockedHint}>
                <Button
                  size="sm"
                  disabled={flow.busy || !!lockedHint}
                  onClick={() => apply(check.updates)}
                  className="text-xs"
                >
                  {t.selection.updateAll}
                </Button>
              </div>
            )}
          </>
        )}
        <ErrorText message={flow.error} />
      </DialogContent>
    </Dialog>
  );
}
