import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { FolderOpen, Package, ShoppingBag } from "lucide-react";
import { SelectButton, SelectionBar, useFileSelection } from "./SelectionBar";
import { Button } from "@/components/ui/button";
import { instanceService } from "@/services/instanceService";
import { workshopService, type ModUpdateItem } from "@/services/workshopService";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/lib/toast";
import { toUserMessage } from "@/lib/errorMessage";
import type { MinecraftInstance, VersionCapabilities } from "@/types/navigation";
import type { ModFileInfo } from "@/services/instanceService";
import { FramelessEmptyState, tabContentVariants, ModItem } from "./shared";
import { useI18n } from "@/i18n";
import { SlidingIndicator, useSlidingIndicator } from "@/components/ui/sliding-indicator";
import { useModSides } from "@/lib/useModSides";
import { cn } from "@/lib/utils";

interface ModsTabProps {
  instance: MinecraftInstance;
  caps: VersionCapabilities;
  mods: ModFileInfo[];
  coremods: ModFileInfo[];
  toggleMod: (filename: string, enabled: boolean) => void | Promise<void>;
  toggleCoremod: (filename: string, enabled: boolean) => void | Promise<void>;
  onBulkToggle: (kind: "mods" | "coremods", filenames: string[], enabled: boolean) => void | Promise<void>;
  onBulkDelete: (kind: "mods" | "coremods", filenames: string[]) => Promise<void>;
  /** The game is running: mods can be added but not removed. */
  isRunning: boolean;
  tabDirection: number;
  ref?: React.Ref<HTMLDivElement>;
}

export const ModsTab: React.FC<ModsTabProps> = ({ instance, caps, mods, coremods, toggleMod, toggleCoremod, onBulkToggle, onBulkDelete, isRunning, tabDirection, ref }: ModsTabProps) => {
  const { t } = useI18n();
  const [legacyModTab, setLegacyModTab] = useState<"mods" | "coremods">("mods");
  const sel = useFileSelection();
  const kind = legacyModTab;
  const shown = kind === "coremods" ? coremods : mods;
  // Ticks belong to one list: leaving it drops them.
  useEffect(() => sel.stop(), [legacyModTab, sel.stop]);
  const selectButton = (
    <SelectButton selecting={sel.selecting} hasItems={shown.length > 0} onStart={sel.start} onStop={sel.stop} />
  );
  const act = async (run: (names: string[]) => void | Promise<void>) => {
    await run([...sel.selected]);
    sel.stop();
  };
  const [updates, setUpdates] = useState<ModUpdateItem[] | null>(null);
  const [applying, setApplying] = useState(false);
  const checkUpdates = async () => {
    try {
      const found = await workshopService.checkModUpdates(instance.id, [...sel.selected]);
      if (found.length === 0) toast(t.selection.updatesNone, "success");
      else setUpdates(found);
    } catch (err) {
      toast(toUserMessage(err), "error");
    }
  };
  const applyUpdates = async () => {
    if (!updates) return;
    setApplying(true);
    try {
      const done = await workshopService.applyModUpdates(instance.id, updates.map((u) => u.original_filename));
      toast(t.selection.updatesApplied(done), "success");
      setUpdates(null);
      sel.stop();
    } catch (err) {
      toast(toUserMessage(err), "error");
    } finally {
      setApplying(false);
    }
  };
  const pill = useSlidingIndicator(legacyModTab);
  const sides = useModSides(instance.id, mods);
  // Always mounted, so screen readers hear the status change inside it.
  const sideStatus = (
    <p role="status" className="text-2xs text-slate-400 empty:hidden">
      {mods.length === 0
        ? null
        : sides.isChecking
          ? t.mods.sideChecking
          : sides.failed
            ? t.mods.sideFailed
            : sides.modrinthFailed
              ? t.mods.sideModrinthFailed
              : null}
    </p>
  );
  // Stable callbacks for the memoised rows that still call the parent's latest handlers.
  const handlers = useRef({ toggleMod, toggleCoremod });
  handlers.current = { toggleMod, toggleCoremod };
  const onToggleMod = useCallback((name: string, on: boolean) => void handlers.current.toggleMod(name, on), []);
  const onToggleCoremod = useCallback((name: string, on: boolean) => void handlers.current.toggleCoremod(name, on), []);

  return (
              <motion.div
                key="mods"
                custom={tabDirection}
                ref={ref}
                variants={tabContentVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className="space-y-4"
              >
                {caps.modsTabMode === "legacydualnav" ? (
                  <>
                    <div className="flex items-center justify-between pb-2 border-b border-white/5">
                      <div className="relative flex items-center gap-1 rounded-xl bg-white/5 p-1 border border-white/10">
                        <SlidingIndicator box={pill.box} className="top-1 bottom-1 rounded-lg bg-brand shadow-sm shadow-brand/50" />
                        <button
                          type="button"
                          ref={pill.register("mods")}
                          onClick={() => setLegacyModTab("mods")}
                          className={cn(
                            "relative px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors",
                            legacyModTab === "mods" ? "text-on-solid" : "text-slate-400 hover:text-slate-200",
                          )}
                        >
                          <span className="relative z-10 flex items-center gap-1.5">
                            <Package className="h-3.5 w-3.5" />
                            Mods
                          </span>
                        </button>

                        <button
                          type="button"
                          ref={pill.register("coremods")}
                          onClick={() => setLegacyModTab("coremods")}
                          className={cn(
                            "relative px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors",
                            legacyModTab === "coremods" ? "text-on-solid" : "text-slate-400 hover:text-slate-200",
                          )}
                        >
                          <span className="relative z-10 flex items-center gap-1.5">
                            <Package className="h-3.5 w-3.5" />
                            Core Mods
                          </span>
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        {selectButton}
                        {legacyModTab === "mods" ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => instanceService.openInstanceDirectory(instance.id, "mods")}
                            className="text-xs h-8 border-white/10 bg-white/5 hover:bg-white/10"
                          >
                            <FolderOpen className="h-3.5 w-3.5 mr-1.5" />
                            {t.mods.openMods}
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => instanceService.openInstanceDirectory(instance.id, "coremods")}
                            className="text-xs h-8 border-white/10 bg-white/5 hover:bg-white/10"
                          >
                            <FolderOpen className="h-3.5 w-3.5 mr-1.5" />
                            {t.mods.openCoremods}
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl border border-brand-light/20 bg-brand/10 p-3 text-xs text-brand-light leading-relaxed">
                      {t.mods.legacyNote}
                    </div>

                    {legacyModTab === "mods" && sideStatus}

                    {legacyModTab === "mods" ? (
                      mods.length === 0 ? (
                        <FramelessEmptyState
                          icon={Package}
                          title={t.mods.emptyTitle}
                          description={t.mods.emptyDesc}
                        />
                      ) : (
                        <div><AnimatePresence initial={false}>
                          {mods.map((mod) => (
                            <ModItem
                              key={mod.filename}
                              name={mod.filename}
                              enabled={mod.enabled}
                              onToggle={onToggleMod}
                              info={sides.get(mod.filename)}
                              loading={sides.isChecking}
                              showIcon
                              selectMode={sel.selecting}
                              selected={sel.selected.has(mod.filename)}
                              onSelect={sel.toggle}
                            />
                          ))}
                        </AnimatePresence></div>
                      )
                    ) : coremods.length === 0 ? (
                      <FramelessEmptyState
                        icon={Package}
                        title={t.mods.emptyCoreTitle}
                        description={t.mods.emptyCoreDesc}
                      />
                    ) : (
                      <div><AnimatePresence initial={false}>
                        {coremods.map((mod) => (
                          <ModItem
                            key={mod.filename}
                            name={mod.filename}
                            enabled={mod.enabled}
                            onToggle={onToggleCoremod}
                            selectMode={sel.selecting}
                            selected={sel.selected.has(mod.filename)}
                            onSelect={sel.toggle}
                          />
                        ))}
                      </AnimatePresence></div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between pb-2 border-b border-white/5">
                      <div>
                        <h2 className="text-sm font-bold text-white">{t.mods.installedTitle(mods.length)}</h2>
                        <p className="text-xs text-slate-400">
                          {t.mods.sharedNote}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {selectButton}
                        <Button
                          size="sm"
                          onClick={() => workshopService.openWorkshopWindow(instance.id, "mod")}
                          className="text-xs h-8 bg-brand hover:bg-brand-hover text-on-solid font-medium"
                        >
                          <ShoppingBag className="h-3.5 w-3.5 mr-1.5" />
                          {t.mods.openWorkshop}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => instanceService.openInstanceDirectory(instance.id, "mods")}
                          className="text-xs h-8 border-white/10 bg-white/5 hover:bg-white/10"
                        >
                          <FolderOpen className="h-3.5 w-3.5 mr-1.5" />
                          {t.mods.openMods}
                        </Button>
                      </div>
                    </div>

                    {sideStatus}

                    {mods.length === 0 ? (
                      <FramelessEmptyState
                        icon={Package}
                        title={t.mods.emptyTitle2}
                        description={t.mods.emptyDesc2}
                      />
                    ) : (
                      <div><AnimatePresence initial={false}>
                        {mods.map((mod) => (
                          <ModItem
                            key={mod.filename}
                            name={mod.filename}
                            enabled={mod.enabled}
                            onToggle={onToggleMod}
                            info={sides.get(mod.filename)}
                            loading={sides.isChecking}
                            showIcon
                            selectMode={sel.selecting}
                            selected={sel.selected.has(mod.filename)}
                            onSelect={sel.toggle}
                          />
                        ))}
                      </AnimatePresence></div>
                    )}
                  </>
                )}
                <SelectionBar
                    open={sel.selecting}
                    count={sel.selected.size}
                    total={shown.length}
                    onSelectAll={(all) => sel.setAll(all ? shown.map((m) => m.filename) : [])}
                    onCancel={sel.stop}
                    onEnable={() => void act((names) => onBulkToggle(kind, names, true))}
                    onDisable={() => void act((names) => onBulkToggle(kind, names, false))}
                    onCheckUpdates={kind === "mods" ? checkUpdates : undefined}
                    onDelete={() => act((names) => onBulkDelete(kind, names))}
                    deleteLockedHint={isRunning ? t.selection.deleteLockedRunning : undefined}
                />
                <Dialog open={updates !== null} onOpenChange={(o) => !o && !applying && setUpdates(null)}>
                  <DialogContent className="max-w-md" onClose={applying ? undefined : () => setUpdates(null)}>
                    <DialogHeader>
                      <DialogTitle className="pr-8">{t.selection.updatesTitle(updates?.length ?? 0)}</DialogTitle>
                    </DialogHeader>
                    <p className="text-xs text-slate-400">{t.selection.updatesBody}</p>
                    <ul className="max-h-60 space-y-1 overflow-y-auto text-xs text-slate-200">
                      {updates?.map((u) => (
                        <li key={u.original_filename} className="break-all rounded-lg bg-white/5 px-3 py-2">
                          <span className="text-slate-400">{u.original_filename}</span>
                          <span className="px-1.5 text-slate-500">→</span>
                          <span>{u.new_filename}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="flex justify-end pt-2">
                      <Button size="sm" disabled={applying} onClick={() => void applyUpdates()} className="text-xs">
                        {t.selection.updateAll}
                      </Button>
                    </div>
                  </DialogContent>
                </Dialog>
              </motion.div>
  );
};
