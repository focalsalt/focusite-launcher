import React, { useEffect } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { instanceService } from "@/services/instanceService";
import { FolderOpen, Layers, Palette, ShoppingBag } from "lucide-react";
import { SelectButton, SelectionBar, useFileSelection } from "./SelectionBar";
import { workshopService } from "@/services/workshopService";
import type { MinecraftInstance, PackFileInfo, VersionCapabilities } from "@/types/navigation";
import { FramelessEmptyState, tabContentVariants, PackItem } from "./shared";
import { useI18n } from "@/i18n";
import { SlidingIndicator, useSlidingIndicator } from "@/components/ui/sliding-indicator";
import { cn } from "@/lib/utils";

interface PacksTabProps {
  instance: MinecraftInstance;
  caps: VersionCapabilities;
  resourcepacks: PackFileInfo[];
  shaderpacks: PackFileInfo[];
  resourceShaderTab: "packs" | "shaders";
  resourceShaderDir: number;
  handleResourceShaderChange: (tab: "packs" | "shaders") => void;
  onBulkDelete: (kind: "resourcepacks" | "shaderpacks", filenames: string[]) => Promise<void>;
  onTogglePack: (kind: "resourcepacks" | "shaderpacks", filename: string, enabled: boolean) => void | Promise<void>;
  tabDirection: number;
  ref?: React.Ref<HTMLDivElement>;
}

export const PacksTab: React.FC<PacksTabProps> = ({ instance, caps, resourcepacks, shaderpacks, resourceShaderTab, resourceShaderDir, handleResourceShaderChange, onBulkDelete, onTogglePack, tabDirection, ref }: PacksTabProps) => {
  const pill = useSlidingIndicator(resourceShaderTab);
  const { t } = useI18n();
  const sel = useFileSelection();
  const kind = caps.supportsShaderpacks && resourceShaderTab === "shaders" ? "shaderpacks" : "resourcepacks";
  const shown = kind === "shaderpacks" ? shaderpacks : resourcepacks;
  // Ticks belong to one list: leaving it drops them.
  useEffect(() => sel.stop(), [kind, sel.stop]);
  const act = async (run: (names: string[]) => void | Promise<void>) => {
    await run([...sel.selected]);
    sel.stop();
  };
  const onToggleResource = (name: string, on: boolean) => void onTogglePack("resourcepacks", name, on);
  const onToggleShader = (name: string, on: boolean) => void onTogglePack("shaderpacks", name, on);
  const selectButton = (
    <SelectButton selecting={sel.selecting} hasItems={shown.length > 0} onStart={sel.start} onStop={sel.stop} />
  );

  return (
              <motion.div
                key="resourcepacks"
                custom={tabDirection}
                ref={ref}
                variants={tabContentVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className="space-y-6"
              >
                {!caps.supportsShaderpacks ? (
                  <>
                    <div className="flex items-center justify-between pb-2 border-b border-white/5">
                      <div>
                        <h2 className="text-sm font-bold text-white">
                          {caps.packFolderKind === "texturepacks"
                            ? t.packs.titleTexture
                            : t.packs.titleResource}
                        </h2>
                        <p className="text-xs text-slate-400">
                          {caps.packFolderKind === "texturepacks"
                            ? t.packs.descTexture
                            : t.packs.descResource}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                      {selectButton}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          instanceService.openInstanceDirectory(
                            instance.id,
                            caps.packFolderKind === "texturepacks" ? "texturepacks" : "resourcepacks"
                          )
                        }
                        className="text-xs h-8 border-white/10 bg-white/5 hover:bg-white/10"
                      >
                        <FolderOpen className="h-3.5 w-3.5 mr-1.5" />
                        {t.packs.openFolder(caps.packFolderKind === "texturepacks" ? "texturepacks" : "resourcepacks")}
                      </Button>
                      </div>
                    </div>

                    {resourcepacks.length === 0 ? (
                      <FramelessEmptyState
                        icon={Palette}
                        title={t.packs.emptyTitle}
                        description={t.packs.emptyDynamicDesc(caps.packFolderKind === "texturepacks" ? "texturepacks/" : "resourcepacks/")}
                      />
                    ) : (
                      <div className="space-y-1.5">
                        {resourcepacks.map((pack) => (
                          <PackItem key={pack.filename} pack={pack} icon={Palette} onToggle={onToggleResource} select={sel.selecting ? { checked: sel.selected.has(pack.filename), onToggle: () => sel.toggle(pack.filename) } : undefined} />
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {/* 二級水平 Sub-Nav */}
                    <div className="flex items-center justify-between pb-2 border-b border-white/5">
                      <div className="relative flex items-center gap-1 rounded-xl bg-white/5 p-1 border border-white/10">
                        <SlidingIndicator box={pill.box} className="top-1 bottom-1 rounded-lg bg-brand shadow-sm shadow-brand/50" />
                        <button
                          type="button"
                          ref={pill.register("packs")}
                          onClick={() => handleResourceShaderChange("packs")}
                          className={cn(
                            "relative px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors",
                            resourceShaderTab === "packs" ? "text-on-solid" : "text-slate-400 hover:text-slate-200",
                          )}
                        >
                          <span className="relative z-10 flex items-center gap-1.5">
                            <Palette className="h-3.5 w-3.5" />
                            {t.packs.tabPacks}
                          </span>
                        </button>

                        <button
                          type="button"
                          ref={pill.register("shaders")}
                          onClick={() => handleResourceShaderChange("shaders")}
                          className={cn(
                            "relative px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors",
                            resourceShaderTab === "shaders" ? "text-on-solid" : "text-slate-400 hover:text-slate-200",
                          )}
                        >
                          <span className="relative z-10 flex items-center gap-1.5">
                            <Layers className="h-3.5 w-3.5" />
                            {t.packs.shaderTab}
                          </span>
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        {selectButton}
                        {resourceShaderTab === "packs" ? (
                          <>
                            <Button
                              size="sm"
                              onClick={() => workshopService.openWorkshopWindow(instance.id, "resourcepack")}
                              className="text-xs h-8 bg-brand hover:bg-brand-hover text-on-solid font-medium"
                            >
                              <ShoppingBag className="h-3.5 w-3.5 mr-1.5" />
                              {t.packs.openResourceWorkshop}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                instanceService.openInstanceDirectory(
                                  instance.id,
                                  caps.packFolderKind === "texturepacks" ? "texturepacks" : "resourcepacks"
                                )
                              }
                              className="text-xs h-8 border-white/10 bg-white/5 hover:bg-white/10"
                            >
                              <FolderOpen className="h-3.5 w-3.5 mr-1.5" />
                              {t.packs.openFolder(caps.packFolderKind === "texturepacks" ? "texturepacks" : "resourcepacks")}
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              size="sm"
                              onClick={() => workshopService.openWorkshopWindow(instance.id, "shader")}
                              className="text-xs h-8 bg-brand hover:bg-brand-hover text-on-solid font-medium"
                            >
                              <ShoppingBag className="h-3.5 w-3.5 mr-1.5" />
                              {t.packs.openShaderWorkshop}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => instanceService.openInstanceDirectory(instance.id, "shaderpacks")}
                              className="text-xs h-8 border-white/10 bg-white/5 hover:bg-white/10"
                            >
                              <FolderOpen className="h-3.5 w-3.5 mr-1.5" />
                              {t.packs.openShaderFolder}
                            </Button>
                          </>
                        )}
                      </div>
                    </div>

                    <AnimatePresence mode="popLayout" custom={resourceShaderDir}>
                      {resourceShaderTab === "packs" ? (
                        <motion.div
                          key="packs"
                          custom={resourceShaderDir}
                          variants={tabContentVariants}
                          initial="initial"
                          animate="animate"
                          exit="exit"
                          className="space-y-4"
                        >
                          {resourcepacks.length === 0 ? (
                            <FramelessEmptyState
                              icon={Palette}
                              title={t.packs.emptyTitle}
                              description={t.packs.emptyDesc}
                            />
                          ) : (
                            <div className="space-y-1.5">
                              {resourcepacks.map((pack) => (
                                <PackItem key={pack.filename} pack={pack} icon={Palette} onToggle={onToggleResource} select={sel.selecting ? { checked: sel.selected.has(pack.filename), onToggle: () => sel.toggle(pack.filename) } : undefined} />
                              ))}
                            </div>
                          )}
                        </motion.div>
                      ) : (
                        <motion.div
                          key="shaders"
                          custom={resourceShaderDir}
                          variants={tabContentVariants}
                          initial="initial"
                          animate="animate"
                          exit="exit"
                          className="space-y-4"
                        >
                          {shaderpacks.length === 0 ? (
                            <FramelessEmptyState
                              icon={Layers}
                              title={t.packs.emptyShadersTitle}
                              description={t.packs.emptyShadersDesc}
                            />
                          ) : (
                            <div className="space-y-1.5">
                              {shaderpacks.map((pack) => (
                                <PackItem key={pack.filename} pack={pack} icon={Layers} onToggle={onToggleShader} select={sel.selecting ? { checked: sel.selected.has(pack.filename), onToggle: () => sel.toggle(pack.filename) } : undefined} />
                              ))}
                            </div>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </>
                )}
                <SelectionBar
                    open={sel.selecting}
                    count={sel.selected.size}
                    total={shown.length}
                    onSelectAll={(all) => sel.setAll(all ? shown.map((p) => p.filename) : [])}
                    onCancel={sel.stop}
                    onDelete={() => act((names) => onBulkDelete(kind, names))}
                />
              </motion.div>
  );
};
