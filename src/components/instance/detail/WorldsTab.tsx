import { DURATION } from "@/lib/motion";
import React, { useRef, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Button } from "@/components/ui/button";
import { instanceService } from "@/services/instanceService";
import { Archive, FolderOpen, HardDrive, Package, Pencil, Play, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { MinecraftInstance } from "@/types/navigation";
import type { WorldSummary } from "@/services/instanceService";
import { FramelessEmptyState, tabContentVariants } from "./shared";
import { DatapacksPanel } from "./DatapacksPanel";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";
import { useI18n } from "@/i18n";
import { useLastValue } from "@/lib/useExitMount";
import { Tip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** Datapacks exist since 1.13; unknown formats (snapshots, custom) are assumed to support them. */
function supportsDatapacks(version: string): boolean {
  const v = version.trim();
  const m = v.match(/^1\.(\d+)/);
  if (m) return parseInt(m[1], 10) >= 13;
  return !/^(a|b|c|rd-|inf-)/.test(v);
}

interface WorldsTabProps {
  instance: MinecraftInstance;
  worlds: WorldSummary[];
  onLaunch: (id: string, quickPlayType?: "singleplayer" | "multiplayer", quickPlayTarget?: string) => void;
  isLaunching: boolean;
  isRunning: boolean;
  refreshInstanceFiles: () => void;
  tabDirection: number;
  ref?: React.Ref<HTMLDivElement>;
}

export const WorldsTab: React.FC<WorldsTabProps> = ({ instance, worlds, onLaunch, isLaunching, isRunning, refreshInstanceFiles, tabDirection, ref }: WorldsTabProps) => {
  const { t, language } = useI18n();
  const [renameWorldTarget, setRenameWorldTarget] = useState<WorldSummary | null>(null);
  const [newWorldName, setNewWorldName] = useState<string>("");
  const [deleteTarget, setDeleteTarget] = useState<WorldSummary | null>(null);
  const shownDeleteTarget = useLastValue(deleteTarget);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [datapackWorld, setDatapackWorld] = useState<WorldSummary | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);

  /** The nearest ancestor that scrolls; the page switch changes the content height under it. */
  const scroller = () => {
    for (let el = anchor.current?.parentElement; el; el = el.parentElement) {
      const overflow = getComputedStyle(el).overflowY;
      if ((overflow === "auto" || overflow === "scroll") && el.scrollHeight > el.clientHeight) return el;
    }
    return null;
  };
  const openDatapacks = (world: WorldSummary) => {
    savedScroll.current = scroller()?.scrollTop ?? 0;
    setDatapackWorld(world);
  };
  // Runs once the old page has faded out: the shorter page would otherwise clamp the scroll position mid-animation.
  const moveScroll = () => {
    const top = datapackWorld ? 0 : savedScroll.current;
    requestAnimationFrame(() => scroller()?.scrollTo({ top }));
  };

  const confirmDeleteWorld = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await instanceService.deleteInstanceWorld(instance.id, deleteTarget.folder_name);
      setDeleteTarget(null);
      refreshInstanceFiles();
    } catch (err) {
      toast(t.errors.deleteFailed(toUserMessage(err)), "error");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <>
              <motion.div
                key="saves"
                custom={tabDirection}
                ref={ref}
                variants={tabContentVariants}
                initial="initial"
                animate="animate"
                exit="exit"
              >
              <div ref={anchor}>
              <AnimatePresence mode="wait" initial={false} onExitComplete={moveScroll}>
              {datapackWorld ? (
                <motion.div
                  key="datapacks"
                  initial={{ opacity: 0, x: 16 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 16 }}
                  transition={{ duration: DURATION.base }}
                >
                  <DatapacksPanel instanceId={instance.id} world={datapackWorld} onBack={() => setDatapackWorld(null)} />
                </motion.div>
              ) : (
              <motion.div
                key="world-list"
                initial={{ opacity: 0, x: -16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -16 }}
                transition={{ duration: DURATION.base }}
                className="space-y-4"
              >
                <div className="flex items-center justify-between pb-2 border-b border-white/5">
                  <div>
                    <h2 className="text-sm font-bold text-white">{t.worlds.title(worlds.length)}</h2>
                    <p className="text-xs text-slate-400">
                      {t.worlds.desc}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => instanceService.openInstanceDirectory(instance.id, "saves")}
                    className="text-xs h-8 border-white/10 bg-white/5 hover:bg-white/10"
                  >
                    <FolderOpen className="h-3.5 w-3.5 mr-1.5" />
                    {t.worlds.openSaves}
                  </Button>
                </div>

                {worlds.length === 0 ? (
                  <FramelessEmptyState
                    icon={HardDrive}
                    title={t.worlds.emptyTitle}
                    description={t.worlds.emptyDesc}
                  />
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {worlds.map((world) => {
                      const gameModeText =
                        world.game_mode === 1
                          ? t.worlds.gmCreative
                          : world.game_mode === 2
                          ? t.worlds.gmAdventure
                          : world.game_mode === 3
                          ? t.worlds.gmSpectator
                          : world.is_hardcore
                          ? t.worlds.gmHardcore
                          : t.worlds.gmSurvival;

                      const lastPlayedStr =
                        world.last_played > 0
                          ? new Date(world.last_played).toLocaleDateString(language)
                          : t.worlds.unknownTime;

                      return (
                        <div
                          key={world.folder_name}
                          className="flex flex-col justify-between rounded-xl border border-white/5 bg-white/[0.02] hover:bg-white/[0.04] p-3.5 transition-all"
                        >
                          <div className="flex items-start gap-3">
                            {world.icon_base64 ? (
                              <img
                                src={world.icon_base64}
                                alt={world.name}
                                className="h-12 w-12 rounded-lg object-cover bg-black/40 border border-white/10 shrink-0"
                              />
                            ) : (
                              <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-success-500/10 border border-success-500/20 text-brand-light shrink-0">
                                <HardDrive className="h-6 w-6" />
                              </div>
                            )}

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <h4 className="font-semibold text-white text-sm truncate">
                                  {world.name}
                                </h4>
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "text-3xs py-0 px-1.5",
                                    world.is_hardcore ? "border-danger-500/40 text-danger-400" : "border-success-500/30 text-success-400",
                                  )}
                                >
                                  {gameModeText}
                                </Badge>
                              </div>
                              <p className="text-xs text-slate-400 font-mono mt-0.5 truncate">
                                {world.folder_name} • {world.version_name}
                              </p>
                              <p className="text-2xs text-slate-400 mt-1">
                                {t.worlds.seedLabel}<span className="font-mono text-slate-300">{world.seed ?? "—"}</span> • {t.worlds.playedLabel}{lastPlayedStr}
                              </p>
                            </div>
                          </div>

                          <div className="mt-3.5 pt-2.5 border-t border-white/5 flex items-center justify-between text-xs">
                            <div className="flex items-center gap-1.5">
                              <Tip label={t.worlds.renameAttr}>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => {
                                    setRenameWorldTarget(world);
                                    setNewWorldName(world.name);
                                  }}
                                  className="h-7 px-2 text-slate-400 hover:text-white"
                                >
                                  <Pencil className="w-3.5 h-3.5 mr-1" />
                                  {t.worlds.rename}
                                </Button>
                              </Tip>

                              <Tip label={t.worlds.backupAttr}>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={async () => {
                                    try {
                                      // Starts outside the world's folder: a backup saved inside it is refused.
                                      const defaultPath = await instanceService
                                        .worldBackupDefaultPath(instance.id, world.name)
                                        .catch(() => `${world.name}_backup.zip`);
                                      const selectedPath = await saveFileDialog({
                                        defaultPath,
                                        filters: [{ name: t.worlds.zipFilter, extensions: ["zip"] }],
                                      });
                                      if (selectedPath) {
                                        await instanceService.backupInstanceWorld(
                                          instance.id,
                                          world.folder_name,
                                          selectedPath
                                        );
                                        toast(t.worlds.backupOk, "success");
                                      }
                                    } catch (err: any) {
                                      toast(t.errors.backupFailed(toUserMessage(err)), "error");
                                    }
                                  }}
                                  className="h-7 px-2 text-slate-400 hover:text-white"
                                >
                                  <Archive className="w-3.5 h-3.5 mr-1" />
                                  {t.worlds.backup}
                                </Button>
                              </Tip>

                              {supportsDatapacks(instance.version) && (
                                <Tip label={t.worlds.datapackAttr}>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => openDatapacks(world)}
                                    className="h-7 px-2 text-slate-400 hover:text-white"
                                  >
                                    <Package className="w-3.5 h-3.5 mr-1" />
                                    {t.worlds.datapack}
                                  </Button>
                                </Tip>
                              )}

                              <Tip label={t.worlds.deleteAttr}>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setDeleteTarget(world)}
                                  className="h-7 px-2 text-slate-400 hover:text-danger-400"
                                  aria-label={t.worlds.deleteAttr}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              </Tip>
                            </div>

                            <Button
                              size="sm"
                              onClick={() => onLaunch(instance.id, "singleplayer", world.folder_name)}
                              disabled={isLaunching || isRunning}
                              className="bg-brand hover:bg-brand-hover text-on-solid font-medium h-7 px-3 text-xs shadow-sm shadow-brand/30"
                            >
                              <Play className="w-3.5 h-3.5 mr-1 fill-current" />
                              {t.worlds.quickPlay}
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </motion.div>
              )}
              </AnimatePresence>
              </div>
              </motion.div>
        {/* 重新命名世界存檔對話框 */}
        <Dialog open={!!renameWorldTarget} onOpenChange={(open) => !open && setRenameWorldTarget(null)}>
          <DialogContent className="max-w-md bg-slate-900 border-white/10 text-white">
            <DialogHeader>
              <DialogTitle className="text-sm font-bold flex items-center gap-2">
                <Pencil className="w-4 h-4 text-brand-light" />
                {t.worlds.renameDialogTitle}
              </DialogTitle>
            </DialogHeader>
            <div className="py-2">
              <label htmlFor="world-name" className="text-xs text-slate-400 mb-1.5 block">{t.worlds.nameLabel}</label>
              <Input id="world-name"
                value={newWorldName}
                onChange={(e) => setNewWorldName(e.target.value)}
                className="bg-white/5 border-white/10 text-xs"
                placeholder={t.worlds.newNamePlaceholder}
              />
            </div>
            <DialogFooter className="gap-2">
              <Button variant="outline" size="sm" onClick={() => setRenameWorldTarget(null)} className="border-white/10 text-xs">
                {t.common.cancel}
              </Button>
              <Button
                size="sm"
                onClick={async () => {
                  if (!renameWorldTarget || !newWorldName.trim()) return;
                  await instanceService.renameInstanceWorld(instance.id, renameWorldTarget.folder_name, newWorldName.trim());
                  setRenameWorldTarget(null);
                  refreshInstanceFiles();
                }}
                className="bg-brand hover:bg-brand-hover text-on-solid text-xs"
              >
                {t.worlds.confirmRename}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

      <Dialog open={!!deleteTarget} onOpenChange={(open) => !open && !isDeleting && setDeleteTarget(null)}>
        <DialogContent className="max-w-md bg-slate-900 border-white/10 text-white">
          <DialogHeader>
            <DialogTitle className="text-sm font-bold flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-danger-400" />
              {t.worlds.deleteDialogTitle}
            </DialogTitle>
          </DialogHeader>
          <p className="text-xs text-slate-300 leading-relaxed py-2">
            {t.worlds.deleteConfirm(shownDeleteTarget?.name ?? "")}
          </p>
          <DialogFooter className="gap-2">
            <Button variant="outline" size="sm" disabled={isDeleting} onClick={() => setDeleteTarget(null)} className="border-white/10 text-xs">
              {t.common.cancel}
            </Button>
            <Button size="sm" disabled={isDeleting} onClick={confirmDeleteWorld} variant="destructive" className="text-xs">
              {isDeleting ? t.worlds.deleting : t.worlds.deleteForever}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
