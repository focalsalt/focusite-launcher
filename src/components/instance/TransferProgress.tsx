import React from "react";
import { Check, ChevronDown, Circle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/formatBytes";
import { useI18n } from "@/i18n";
import type { JobProgress } from "@/services/modpackService";

export interface TransferStage {
  key: string;
  label: string;
}

interface TransferProgressProps {
  stages: TransferStage[];
  progress: JobProgress | null;
  /** Shown while a cancel is pending; the button stays disabled. */
  cancelling: boolean;
  onCancel: () => void;
}

/** Steps that report bytes; the others report a count of files. */
const BYTE_STEPS = new Set(["download", "read", "copy", "pack"]);

/** Name of the running stage and one bar, with every stage one click away; shared by the import and export dialogs. */
export const TransferProgress: React.FC<TransferProgressProps> = ({ stages, progress, cancelling, onCancel }) => {
  const { t } = useI18n();
  const [confirming, setConfirming] = React.useState<boolean>(false);
  const [details, setDetails] = React.useState<boolean>(false);

  // A first click only asks; the second click within a few seconds cancels.
  React.useEffect(() => {
    if (!confirming) return;
    const id = window.setTimeout(() => setConfirming(false), 4000);
    return () => window.clearTimeout(id);
  }, [confirming]);

  const finished = progress?.step === "done";
  const found = progress ? stages.findIndex((s) => s.key === progress.step) : -1;
  const activeIdx = Math.min(Math.max(found, 0), stages.length - 1);
  const total = progress?.total ?? 0;
  const current = progress?.current ?? 0;
  const known = total > 0;
  const bytes = !!progress && BYTE_STEPS.has(progress.step);
  const percent = known ? Math.min(100, Math.round((current / total) * 100)) : 0;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex items-center gap-2.5 text-sm">
          <Loader2 className={`h-4 w-4 shrink-0 text-brand-light ${finished ? "" : "animate-spin"}`} />
          <span aria-live="polite" className="font-semibold text-white">
            {stages[activeIdx]?.label}
          </span>
          <span className="ml-auto flex items-center gap-3 font-mono">
            {!!progress?.speedBytesPerSec && <span className="text-2xs text-slate-400">{formatBytes(progress.speedBytesPerSec)}/s</span>}
            {known && <span className="text-xs text-slate-300">{percent}%</span>}
          </span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-white/10">
          {known || finished ? (
            <div
              className="h-full rounded-full bg-gradient-to-r from-brand to-brand-light transition-[width] duration-200"
              style={{ width: `${finished ? 100 : percent}%` }}
            />
          ) : (
            <div className="fc-indeterminate h-full w-full rounded-full bg-gradient-to-r from-brand/25 via-brand-light to-brand/25" />
          )}
        </div>
        {!!progress?.retry && <p className="text-2xs text-slate-400">{t.transfer.retrying(progress.retry)}</p>}
        <button
          type="button"
          aria-expanded={details}
          onClick={() => setDetails((v) => !v)}
          className="flex items-center gap-1 text-2xs text-slate-400 hover:text-slate-200"
        >
          <ChevronDown className={`h-3 w-3 transition-transform ${details ? "rotate-180" : ""}`} />
          {details ? t.transfer.hideDetails : t.transfer.showDetails}
        </button>
        {details && (
          <div className="space-y-2 rounded-xl border border-white/5 bg-white/[0.03] p-3">
            <ol className="space-y-1.5">
              {stages.map((stage, i) => {
                const done = finished || i < activeIdx;
                const active = !finished && i === activeIdx;
                return (
                  <li key={stage.key} className="flex items-center gap-2 text-xs">
                    {done ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-brand-light" />
                    ) : active ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-brand-light" />
                    ) : (
                      <Circle className="h-3.5 w-3.5 shrink-0 text-slate-600" />
                    )}
                    <span className={active ? "font-semibold text-white" : "text-slate-400"}>{stage.label}</span>
                    {active && known && (
                      <span className="ml-auto font-mono text-2xs text-slate-300">
                        {bytes ? `${formatBytes(current)} / ${formatBytes(total)}` : `${current} / ${total}`}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
            {!!progress?.groups?.length && (
              <ul className="space-y-1.5 border-t border-white/5 pt-2">
                {progress.groups.map((g) => (
                  <li key={g.key} className="space-y-1">
                    <div className="flex items-center justify-between text-2xs text-slate-300">
                      <span>{t.transfer.groupLabels[g.key as keyof typeof t.transfer.groupLabels] ?? g.key}</span>
                      <span className="font-mono">{g.done} / {g.total}</span>
                    </div>
                    <div className="h-1 overflow-hidden rounded-full bg-white/10">
                      <div className="h-full rounded-full bg-brand-light transition-[width] duration-200" style={{ width: `${Math.round((g.done / g.total) * 100)}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center justify-between gap-3 text-2xs text-slate-400">
              <span className="min-w-0 truncate font-mono">{progress?.message}</span>
              {!!progress?.speedBytesPerSec && <span className="shrink-0 font-mono">{formatBytes(progress.speedBytesPerSec)}/s</span>}
            </div>
          </div>
        )}
      </div>

      <div className="flex justify-center pt-1">
        <Button
          type="button"
          variant={confirming ? "destructive" : "glass"}
          size="sm"
          disabled={cancelling || finished}
          onClick={() => {
            if (confirming) {
              setConfirming(false);
              onCancel();
            } else {
              setConfirming(true);
            }
          }}
        >
          {cancelling ? t.transfer.cancelling : confirming ? t.transfer.cancelConfirm : t.transfer.cancel}
        </Button>
      </div>
    </div>
  );
};
