import { SPRING_LIST } from "@/lib/motion";
import React, { useState, useEffect, useRef } from "react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/button";
import { instanceService } from "@/services/instanceService";
import { Camera, ChevronLeft, ChevronRight, Copy, ExternalLink, FolderOpen, ImagePlus, Trash2 } from "lucide-react";
import { toAssetSrc } from "@/lib/assetUrl";
import type { MinecraftInstance } from "@/types/navigation";
import type { ScreenshotFileInfo } from "@/services/instanceService";
import { FramelessEmptyState, tabContentVariants } from "./shared";
import { useI18n } from "@/i18n";
import { Tip } from "@/components/ui/tooltip";
import { ContextMenu, type ContextMenuEntry } from "@/components/ui/context-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { copyImageToClipboard } from "@/lib/copyImage";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";
import { useLastValue } from "@/lib/useExitMount";
import { cn } from "@/lib/utils";
import { clickable } from "@/lib/clickable";

/** Shows a pulsing placeholder until the image has loaded, then fades it in. Only mounted for nearby cards. */
const ShotImage: React.FC<{ src?: string; alt: string }> = ({ src, alt }) => {
  const [loaded, setLoaded] = useState(false);
  return (
    <>
      {!loaded && <div className="absolute inset-0 animate-pulse bg-white/10" />}
      <img
        src={src}
        alt={alt}
        draggable={false}
        onLoad={() => setLoaded(true)}
        onError={() => setLoaded(true)}
        className={cn(
          "h-full w-full object-cover transition-opacity duration-300",
          loaded ? "opacity-100" : "opacity-0",
        )}
      />
    </>
  );
};

interface ScreenshotsTabProps {
  instance: MinecraftInstance;
  screenshots: ScreenshotFileInfo[];
  tabDirection: number;
  /** Lists the folder again after a screenshot was deleted. */
  onChanged: () => void;
  /** Makes the screenshot at `path` the instance's background image. */
  onSetBackground: (path: string) => Promise<void>;
  ref?: React.Ref<HTMLDivElement>;
}

const fileNameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

export const ScreenshotsTab: React.FC<ScreenshotsTabProps> = ({ instance, screenshots, tabDirection, onChanged, onSetBackground, ref }: ScreenshotsTabProps) => {
  const { t } = useI18n();
  const [currentScreenshotIdx, setCurrentScreenshotIdx] = useState<number>(0);
  const [deleteTarget, setDeleteTarget] = useState<ScreenshotFileInfo | null>(null);
  const shownDeleteTarget = useLastValue(deleteTarget);

  const shotMenu = (sc: ScreenshotFileInfo): ContextMenuEntry[] => [
    {
      label: t.contextMenu.openImage,
      icon: ExternalLink,
      onSelect: () => instanceService.openInstanceScreenshot(instance.id, fileNameOf(sc.path)).catch((err) => toast(toUserMessage(err), "error")),
    },
    { label: t.contextMenu.setAsBackground, icon: ImagePlus, onSelect: () => void onSetBackground(sc.path) },
    {
      label: t.contextMenu.copyImage,
      icon: Copy,
      onSelect: () =>
        copyImageToClipboard(toAssetSrc(sc.path) ?? sc.path).then(
          () => toast(t.contextMenu.imageCopied, "success"),
          (err) => toast(t.contextMenu.imageCopyFailed(toUserMessage(err)), "error"),
        ),
    },
    { separator: true },
    { label: t.contextMenu.deleteScreenshot, icon: Trash2, danger: true, onSelect: () => setDeleteTarget(sc) },
  ];

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    try {
      await instanceService.deleteInstanceScreenshot(instance.id, fileNameOf(target.path));
      onChanged();
    } catch (err) {
      toast(t.errors.deleteFailed(toUserMessage(err)), "error");
    }
  };

  // Arrow keys switch screenshots while this tab is mounted.
  useEffect(() => {
    if (screenshots.length === 0) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") {
        setCurrentScreenshotIdx((cur) => (cur > 0 ? cur - 1 : screenshots.length - 1));
      } else if (e.key === "ArrowRight") {
        setCurrentScreenshotIdx((cur) => (cur < screenshots.length - 1 ? cur + 1 : 0));
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [screenshots.length]);

  // Wheel / trackpad swipe flips through the images; the cooldown keeps one gesture to one step.
  const lastWheelAt = useRef<number>(0);

  // The card size follows the stage: as large as the height allows (16:9), never wider than the width allows.
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setStage({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [screenshots.length === 0]);
  const cardW = Math.max(160, Math.min(stage.w * 0.7, stage.h * 0.82 * (16 / 9)));
  const handleWheel = (e: React.WheelEvent) => {
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    const now = Date.now();
    if (Math.abs(delta) < 4 || now - lastWheelAt.current < 220 || screenshots.length < 2) return;
    lastWheelAt.current = now;
    setCurrentScreenshotIdx((cur) =>
      delta > 0 ? (cur + 1) % screenshots.length : (cur - 1 + screenshots.length) % screenshots.length,
    );
  };

  return (
              <motion.div
                key="screenshots"
                custom={tabDirection}
                ref={ref}
                variants={tabContentVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className="flex h-full flex-col gap-3"
              >
                {screenshots.length === 0 ? (
                  <div className="flex min-h-0 flex-1 items-center justify-center">
                    <FramelessEmptyState
                      icon={Camera}
                      title={t.shots.emptyTitle}
                      description={t.shots.emptyDesc}
                    />
                  </div>
                ) : (
                  <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden">
                    <Tip label={t.shots.prev} className="absolute left-2 top-1/2 z-30 -translate-y-1/2">
                      <button
                        type="button"
                        onClick={() => setCurrentScreenshotIdx((cur) => (cur > 0 ? cur - 1 : screenshots.length - 1))}
                        className="fc-dark flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-scrim/60 text-on-solid shadow-2xl backdrop-blur-md transition-all hover:bg-white/20 active:scale-95"
                        aria-label={t.shots.prev}
                      >
                        <ChevronLeft className="h-5 w-5" />
                      </button>
                    </Tip>
                    <Tip label={t.shots.next} className="absolute right-2 top-1/2 z-30 -translate-y-1/2">
                      <button
                        type="button"
                        onClick={() => setCurrentScreenshotIdx((cur) => (cur < screenshots.length - 1 ? cur + 1 : 0))}
                        className="fc-dark flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-scrim/60 text-on-solid shadow-2xl backdrop-blur-md transition-all hover:bg-white/20 active:scale-95"
                        aria-label={t.shots.next}
                      >
                        <ChevronRight className="h-5 w-5" />
                      </button>
                    </Tip>

                    {/* Shows n-1, n, n+1 (wrapping around); farther cards wait invisibly so they glide in */}
                    <div
                      ref={stageRef}
                      onWheel={handleWheel}
                      className="relative flex h-full min-h-[240px] w-full items-center justify-center [mask-image:linear-gradient(to_right,transparent,black_12%,black_88%,transparent)]"
                    >
                      {screenshots.map((sc, idx) => {
                        // Signed circular distance: the last image sits left of the first and vice versa.
                        const count = screenshots.length;
                        let diff = (((idx - currentScreenshotIdx) % count) + count) % count;
                        if (diff > count / 2) diff -= count;
                        const distance = Math.abs(diff);
                        if (distance > 2) return null;
                        const isCurrent = diff === 0;

                        return (
                          <ContextMenu key={sc.path} items={() => shotMenu(sc)}>
                          <motion.div
                            {...clickable(() => setCurrentScreenshotIdx(idx))}
                            tabIndex={distance > 1 ? -1 : 0}
                            aria-label={sc.name}
                            aria-current={isCurrent}
                            initial={false}
                            animate={{
                              x: diff * cardW * 0.58,
                              scale: isCurrent ? 1 : 0.78,
                              opacity: isCurrent ? 1 : distance === 1 ? 0.5 : 0,
                            }}
                            transition={SPRING_LIST}
                            style={{ width: cardW, zIndex: 10 - distance, pointerEvents: distance > 1 ? "none" : "auto" }}
                            className={cn(
                              "absolute aspect-video cursor-pointer select-none overflow-hidden rounded-2xl border",
                              isCurrent ? "border-brand-light/70 shadow-[0_0_36px_color-mix(in_srgb,var(--fc-highlight)_30%,transparent)]" : "border-white/10",
                            )}
                          >
                            <ShotImage src={toAssetSrc(sc.path)} alt={sc.name} />

                            {isCurrent && (
                              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-scrim/95 via-scrim/60 to-transparent p-4">
                                <p className="truncate text-sm font-bold text-on-solid drop-shadow">{sc.name}</p>
                              </div>
                            )}
                          </motion.div>
                          </ContextMenu>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Bottom row: position dots in the middle, folder shortcut on the right */}
                <div className="relative flex shrink-0 items-center justify-center py-1">
                  <div className="z-20 flex items-center gap-1.5">
                    {screenshots.map((_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setCurrentScreenshotIdx(idx)}
                        aria-label={t.shots.goTo(idx + 1)}
                        aria-current={idx === currentScreenshotIdx}
                        className={cn(
                          "transition-all duration-300",
                          idx === currentScreenshotIdx ? "h-1.5 w-6 rounded-full bg-brand-light" : "h-1.5 w-1.5 rounded-full bg-white/20 hover:bg-white/40",
                        )}
                      />
                    ))}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => instanceService.openInstanceDirectory(instance.id, "screenshots")}
                    className="absolute right-0 h-8 border-white/10 bg-white/5 text-xs hover:bg-white/10"
                  >
                    <FolderOpen className="mr-1.5 h-3.5 w-3.5" />
                    {t.shots.openFolder}
                  </Button>
                </div>

                <Dialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
                  <DialogContent onClose={() => setDeleteTarget(null)} className="max-w-sm">
                    <DialogHeader>
                      <DialogTitle className="flex items-center gap-2 text-danger-400">
                        <Trash2 className="h-4 w-4" />
                        {t.contextMenu.deleteScreenshotTitle}
                      </DialogTitle>
                    </DialogHeader>
                    <p className="text-xs leading-relaxed text-slate-300">{t.contextMenu.deleteScreenshotBody(shownDeleteTarget?.name ?? "")}</p>
                    <div className="flex justify-end gap-2 pt-3">
                      <Button type="button" variant="outline" size="sm" onClick={() => setDeleteTarget(null)} className="text-xs">
                        {t.common.cancel}
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={() => void confirmDelete()}
                        className="bg-danger-600 hover:bg-danger-700 text-on-solid text-xs font-semibold"
                      >
                        {t.common.delete}
                      </Button>
                    </div>
                  </DialogContent>
                </Dialog>
              </motion.div>
  );
};
