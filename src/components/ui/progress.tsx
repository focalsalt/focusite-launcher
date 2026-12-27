import React from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, Circle, Loader2 } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useI18n } from "@/i18n";
import { formatBytes } from "@/lib/formatBytes";
import { collapseVariants } from "@/lib/motion";
import { formatRemaining, formatSpeed, progressPercent } from "@/lib/progress";
import { cn } from "@/lib/utils";

export interface ProgressStage {
  key: string;
  label: string;
}

export interface ProgressGroup {
  key: string;
  label: string;
  value: number;
  max: number;
}

export interface ProgressProps {
  /** The running operation or stage, in words. */
  label: string;
  /** Off: only the spinner and the label, for operations with nothing to draw. */
  showBar?: boolean;
  /** Off: no details toggle, even when there are stages or groups. */
  expandable?: boolean;
  /** Without a usable `value`/`max` pair the bar is indeterminate. */
  value?: number;
  max?: number;
  /** The whole operation has finished. */
  done?: boolean;
  bytesPerSec?: number;
  /** `value`/`max` are bytes (not a count of files): shown as sizes, and the time left can be worked out. */
  isBytes?: boolean;
  /** A short line under the bar, such as a retry count. */
  note?: string;
  stages?: ProgressStage[];
  /** Key of the running stage; the ones before it are done. */
  activeStage?: string;
  groups?: ProgressGroup[];
  /** The backend's current message, shown at the bottom of the details. */
  message?: string;
  className?: string;
}

const FILL = "h-full rounded-full transition-[width] duration-200";

/** The shared progress display: spinner or bar, with the per-stage and per-group details one click away. */
export const Progress: React.FC<ProgressProps> = ({
  label, showBar = true, expandable = true, value = NaN, max = NaN, done = false, bytesPerSec = 0, isBytes = false,
  note, stages = [], activeStage, groups = [], message, className,
}) => {
  const { t } = useI18n();
  const [open, setOpen] = React.useState<boolean>(false);

  const icon = <Loader2 className={cn("h-4 w-4 shrink-0 text-brand-light", !done && "animate-spin")} />;
  const title = <span aria-live="polite" className={cn("min-w-0 font-semibold text-white", showBar && "truncate")}>{label}</span>;

  const percent = done ? 100 : progressPercent(value, max);
  const rounded = percent === null ? undefined : Math.round(percent);
  const speed = done ? null : formatSpeed(bytesPerSec);
  const remaining = done ? null : formatRemaining(value, max, bytesPerSec, isBytes);
  const activeIdx = Math.max(stages.findIndex((s) => s.key === activeStage), 0);
  const counts = progressPercent(value, max) === null
    ? null
    : isBytes ? `${formatBytes(value)} / ${formatBytes(max)}` : `${value} / ${max}`;
  // Backend messages end in "(64/120)", which the step row already shows.
  const detailText = message?.replace(/\s*[(（]\d+\/\d+[)）]\s*$/, "");
  const hasDetails = expandable && (stages.length > 0 || groups.length > 0);

  return (
    <div className={cn("space-y-2", className)}>
      {/* Without a bar, this row is what assistive technology sees as the progress. */}
      <div role={showBar ? undefined : "progressbar"} aria-label={showBar ? undefined : label} className="flex items-center gap-2.5 text-sm">
        {icon}
        {title}
        {(speed || remaining || rounded !== undefined) && (
          <span className="ml-auto flex shrink-0 items-center gap-3 font-mono text-2xs text-slate-400">
            {speed && <span>{speed}</span>}
            {remaining && <span>{t.transfer.remaining(remaining)}</span>}
            {rounded !== undefined && <span className="text-xs text-slate-300">{rounded}%</span>}
          </span>
        )}
      </div>
      {showBar && (
        <div
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={rounded}
          aria-valuetext={rounded === undefined ? undefined : [`${rounded}%`, speed, remaining && t.transfer.remaining(remaining)].filter(Boolean).join(", ")}
          className="h-2 overflow-hidden rounded-full bg-white/10"
        >
          {percent === null ? (
            <div className="fc-indeterminate h-full w-full rounded-full bg-gradient-to-r from-brand/25 via-brand-light to-brand/25" />
          ) : (
            <div className={cn(FILL, "bg-gradient-to-r from-brand to-brand-light")} style={{ width: `${percent}%` }} />
          )}
        </div>
      )}
      {note && <p className="text-2xs text-slate-400">{note}</p>}
      {hasDetails && (
        <div>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="flex items-center gap-1 text-2xs text-slate-400 hover:text-slate-200"
          >
            <ChevronDown className={cn("h-3 w-3 transition-transform", open && "rotate-180")} />
            {open ? t.transfer.hideDetails : t.transfer.showDetails}
          </button>
          <AnimatePresence initial={false}>
            {open && (
              <motion.div variants={collapseVariants} initial="initial" animate="animate" exit="exit" className="overflow-hidden">
                <div className="mt-2 space-y-2 rounded-xl border border-white/5 bg-white/[0.03] p-3">
                  <ScrollArea viewportClassName="max-h-60">
                    <div className="space-y-2">
                      {stages.length > 0 && (
                        <ol className="space-y-1.5">
                          {stages.map((stage, i) => {
                            const complete = done || i < activeIdx;
                            const active = !done && i === activeIdx;
                            const StageIcon = complete ? Check : active ? Loader2 : Circle;
                            return (
                              <li key={stage.key} aria-current={active ? "step" : undefined} className="flex items-center gap-2 text-xs">
                                <StageIcon className={cn("h-3.5 w-3.5 shrink-0", complete || active ? "text-brand-light" : "text-slate-600", active && "animate-spin")} />
                                <span className={active ? "font-semibold text-white" : "text-slate-400"}>{stage.label}</span>
                                {active && counts && <span className="ml-auto pr-2 font-mono text-2xs text-slate-300">{counts}</span>}
                              </li>
                            );
                          })}
                        </ol>
                      )}
                      {groups.length > 0 && (
                        <ul className={cn("space-y-1.5 pr-2", stages.length > 0 && "border-t border-white/5 pt-2")}>
                          {groups.map((g) => (
                            <li key={g.key} className="space-y-1">
                              <div className="flex items-center justify-between text-2xs text-slate-300">
                                <span>{g.label}</span>
                                <span className="font-mono">{g.value} / {g.max}</span>
                              </div>
                              <div role="progressbar" aria-label={g.label} aria-valuemin={0} aria-valuemax={g.max} aria-valuenow={g.value} className="h-1 overflow-hidden rounded-full bg-white/10">
                                <div className={cn(FILL, "bg-brand-light")} style={{ width: `${progressPercent(g.value, g.max) ?? 0}%` }} />
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </ScrollArea>
                  {detailText && <p className="truncate font-mono text-2xs text-slate-400">{detailText}</p>}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
};
