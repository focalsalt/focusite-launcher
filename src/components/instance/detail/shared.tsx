import { AnimatePresence, motion } from "motion/react";
import { collapseVariants, DURATION, slideVariants } from "@/lib/motion";
import { Skeleton } from "@/components/ui/skeleton";
import React from "react";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ArrowLeftRight, CircleHelp, Monitor, MonitorSmartphone, Package, Server } from "lucide-react";
import type { ModSideInfo } from "@/services/instanceService";
import type { PackFileInfo } from "@/types/navigation";
import { useI18n } from "@/i18n";
import { formatMcRange } from "@/lib/mcVersionRange";
import { clickable } from "@/lib/clickable";

export function FramelessEmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-16 text-center space-y-3 select-none">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/5 border border-white/10 text-brand-light shadow-inner">
        <Icon className="h-6 w-6" />
      </div>
      <div className="space-y-1 max-w-sm">
        <p className="text-sm font-semibold text-slate-200">{title}</p>
        <p className="text-xs text-slate-400 leading-relaxed">{description}</p>
      </div>
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

// Horizontal spring slide variants shared by every instance sub-tab.
export const tabContentVariants = slideVariants("x", 16);

/** Container of every file row, so mods, packs and data packs look alike. */
const ROW_CLASS = "flex items-center justify-between gap-3 rounded-xl border border-white/5 bg-white/[0.03] p-3 text-xs transition-colors";

/** The on/off switch of a row; it folds away when select mode begins and back when it ends. */
function RowSwitch({ show, label, checked, onChange }: { show: boolean; label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          initial={{ width: 0, opacity: 0, marginLeft: -10 }}
          animate={{ width: 36, opacity: 1, marginLeft: 0 }}
          exit={{ width: 0, opacity: 0, marginLeft: -10 }}
          transition={{ duration: DURATION.slow }}
          className="flex shrink-0 items-center overflow-hidden"
        >
          <Switch aria-label={label} checked={checked} onCheckedChange={onChange} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** The tick box that opens up at the start of a row when select mode begins and closes when it ends. */
function RowCheckbox({ show, checked }: { show: boolean; checked: boolean }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          initial={{ width: 0, opacity: 0, marginRight: -12 }}
          animate={{ width: 16, opacity: 1, marginRight: 0 }}
          exit={{ width: 0, opacity: 0, marginRight: -12 }}
          transition={{ duration: DURATION.slow }}
          className="flex shrink-0 items-center overflow-hidden"
        >
          <Checkbox checked={checked} onCheckedChange={() => {}} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function PackItem({
  pack,
  icon: Icon,
  action,
  select,
  onToggle,
}: {
  /** Switch a `.zip` pack on or off; leave out for lists that cannot (data packs) and for folders. */
  onToggle?: (name: string, checked: boolean) => void;
  pack: PackFileInfo;
  icon: React.ComponentType<{ className?: string }>;
  /** Optional trailing control (e.g. a delete button). */
  action?: React.ReactNode;
  /** Select mode: the row shows a checkbox and a click ticks it. */
  select?: { checked: boolean; onToggle: () => void };
}) {
  const { t, language } = useI18n();
  const effectiveBytes = pack.sizeBytes ?? pack.size ?? 0;
  const sizeMb = (effectiveBytes / (1024 * 1024)).toFixed(2);
  const sizeStr =
    effectiveBytes > 1024 * 1024 ? `${sizeMb} MB` : `${(effectiveBytes / 1024).toFixed(1)} KB`;
  return (
    <div
      {...(select && { ...clickable(select.onToggle), role: "checkbox", "aria-checked": select.checked })}
      className={cn(
        ROW_CLASS,
        select && "cursor-pointer hover:bg-white/[0.06]",
        select?.checked && "border-brand-light/40 bg-brand/10",
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <RowCheckbox show={!!select} checked={!!select?.checked} />
        {pack.icon ? (
          <img src={pack.icon} alt="" loading="lazy" className="h-10 w-10 shrink-0 rounded-lg border border-white/10 bg-white/5 object-cover [image-rendering:pixelated]" />
        ) : (
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/5 border border-white/10 text-brand-light">
            <Icon className="h-5 w-5" />
          </div>
        )}
        <div className="min-w-0 break-all">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-200">{pack.filename}</span>
            <Badge variant="outline" className="text-3xs py-0 px-1.5 border-white/10 text-slate-300">
              {sizeStr}
            </Badge>
          </div>
          {pack.description && (
            <p className="text-2xs text-slate-400 mt-0.5 line-clamp-1">{pack.description}</p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2.5">
        <span className="text-2xs text-slate-400 font-mono">
          {pack.modified ? new Date(pack.modified * 1000).toLocaleDateString(language) : t.shared.localPackage}
        </span>
        {onToggle && !pack.isDirectory && (
          <>
            <span className="text-2xs text-slate-400 font-medium">{pack.enabled === false ? t.common.disabled : t.common.enabled}</span>
            <RowSwitch show={!select} label={pack.filename} checked={pack.enabled !== false} onChange={(checked) => onToggle(pack.filename, checked)} />
          </>
        )}
        {action}
      </div>
    </div>
  );
}

const SIDE_ICONS = { client: Monitor, server: Server, both: MonitorSmartphone, unknown: CircleHelp };

export const ModItem = React.memo(function ModItem({
  name,
  enabled,
  onToggle,
  info,
  loading,
  showIcon,
  selectMode,
  selected,
  onSelect,
  onChangeVersion,
  changeLockedHint,
}: {
  /** Select mode: a checkbox replaces the switch and a click ticks the row. */
  selectMode?: boolean;
  selected?: boolean;
  /** Pass a stable function. */
  onSelect?: (name: string) => void;
  /** File name; identifies the mod and is shown while it has no declared name. */
  name: string;
  enabled: boolean;
  /** Pass a stable function, or the row re-renders with its list. */
  onToggle: (name: string, checked: boolean) => void;
  /** Omitted while it is still being read, and for lists that do not read it. Pass a stable object. */
  info?: ModSideInfo;
  /** The details are being read: rows without `info` show placeholders. */
  loading?: boolean;
  /** Reserve the icon slot (lists whose details are read). */
  showIcon?: boolean;
  /** Offers changing the file to another version. Pass a stable function. */
  onChangeVersion?: (name: string) => void;
  /** Why that is off right now. */
  changeLockedHint?: string;
}) {
  const { t } = useI18n();
  const side = info?.side;
  const SideIcon = side && SIDE_ICONS[side];
  const sideHint = info?.source ? t.mods.sideSources[info.source] : t.mods.sideUnknownHint;
  const title = info?.name ?? name;
  const waitingInfo = !!loading && !info;
  const waitingSide = waitingInfo || !!info?.pending;
  return (
    <motion.div variants={collapseVariants} initial="initial" animate="animate" exit="exit" className="overflow-hidden">
    <div className="pb-1.5">
    <div
      {...(selectMode && { ...clickable(() => onSelect?.(name)), role: "checkbox", "aria-checked": !!selected })}
      className={cn(
        ROW_CLASS,
        selectMode && "cursor-pointer hover:bg-white/[0.06]",
        selectMode && selected && "border-brand-light/40 bg-brand/10",
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <RowCheckbox show={!!selectMode} checked={!!selected} />
        {showIcon &&
          (info?.icon ? (
            <img
              src={info.icon}
              alt=""
              loading="lazy"
              className="h-10 w-10 shrink-0 rounded-lg border border-white/10 bg-white/5 object-cover"
            />
          ) : waitingInfo ? (
            <Skeleton className="h-10 w-10 shrink-0 rounded-lg" />
          ) : (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-400">
              <Package className="h-5 w-5" />
            </div>
          ))}
        <div className="min-w-0 break-all">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-200" title={name}>{title}</span>
            {waitingInfo && <Skeleton className="h-4 w-14" />}
            {info?.version && (
              <Badge variant="outline" className="text-3xs py-0 px-1.5 border-white/10 text-slate-300">
                {t.mods.versionBadge(info.version)}
              </Badge>
            )}
          </div>
          {waitingInfo && <Skeleton className="mt-1 h-3 w-40" />}
          {info?.mcVersion && (
            <p className="mt-0.5 text-2xs text-slate-400">
              Minecraft {formatMcRange(info.mcVersion, t.mods.mcRange)}
            </p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2.5">
        {waitingSide && <Skeleton className="h-5 w-14 rounded-full" aria-label={t.mods.sideChecking} />}
        {!waitingSide && side && SideIcon && (
          <Badge
            variant="outline"
            title={sideHint}
            className={cn(
              "gap-1 text-3xs py-0 px-1.5 border-white/10 text-slate-300",
              side === "unknown" && "border-dashed text-slate-400",
            )}
          >
            <SideIcon className="h-3 w-3" aria-hidden="true" />
            <span className="sr-only">{t.mods.sideLabel}</span>
            {t.mods.sideNames[side]}
            <span className="sr-only"> ({sideHint})</span>
          </Badge>
        )}
        {onChangeVersion && !selectMode && (
          <span title={changeLockedHint ?? t.modVersion.change}>
            <Button
              variant="ghost"
              size="sm"
              disabled={!!changeLockedHint}
              onClick={() => onChangeVersion(name)}
              aria-label={`${t.modVersion.change}: ${title}`}
              className="h-7 px-2 text-slate-400 hover:text-white"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </Button>
          </span>
        )}
        <span className="text-2xs text-slate-400 font-medium">
          {enabled ? t.common.enabled : t.common.disabled}
        </span>
        <RowSwitch show={!selectMode} label={title} checked={enabled} onChange={(checked) => onToggle(name, checked)} />
      </div>
    </div>
    </div>
    </motion.div>
  );
});


/** Placeholder rows shown while an instance's files are being listed. */
export function TabSkeleton({ ref }: { ref?: React.Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} className="space-y-3" aria-busy="true">
      <Skeleton className="h-6 w-40" />
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex items-center gap-3 rounded-xl border border-white/5 bg-black/20 p-3">
          <Skeleton className="h-10 w-10 shrink-0 rounded-lg" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Heading row of a settings-tab section. */
export const SectionHeading: React.FC<{ icon: React.ReactNode; title: string; description?: string }> = ({
  icon,
  title,
  description,
}) => (
  <div className="space-y-1">
    <div className="flex items-center gap-2">
      {icon}
      <h3 className="text-sm font-bold text-white">{title}</h3>
    </div>
    {description && <p className="text-xs text-slate-400">{description}</p>}
  </div>
);
