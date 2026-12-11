import React, { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChevronDown, DownloadCloud } from "lucide-react";
import { listenSafe } from "@/lib/listenSafe";
import { useI18n } from "@/i18n";

export interface InstanceProvisionProgress {
  instance_id: string;
  step: "manifest" | "client_jar" | "libraries" | "assets" | "java" | "loader" | "done" | "error";
  message: string;
  current: number;
  total: number;
  percentage: number;
  speed_bytes_per_sec: number;
}

interface LaunchInstallModalProps {
  activeInstanceId: string | null;
}

/** Provision steps and the dictionary key of each stage name. */
const STAGE_LABELS = {
  manifest: "stepManifest",
  client_jar: "stepClient",
  libraries: "stepLibraries",
  assets: "stepAssets",
  java: "stepJava",
  loader: "stepLoader",
} as const;

export const LaunchInstallModal: React.FC<LaunchInstallModalProps> = ({
  activeInstanceId,
}) => {
  const { t } = useI18n();
  const [progress, setProgress] = useState<InstanceProvisionProgress | null>(null);
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [details, setDetails] = useState<boolean>(false);

  useEffect(() => {
    return listenSafe<InstanceProvisionProgress>("instance-install-progress", (event) => {
      const payload = event.payload;
      if (activeInstanceId && payload.instance_id !== activeInstanceId) {
        return;
      }

      if (payload.step === "error") {
        setIsOpen(false);
      } else if (payload.step === "done") {
        setProgress(payload);
        setTimeout(() => {
          setIsOpen(false);
        }, 600);
      } else {
        setProgress(payload);
        setIsOpen(true);
      }
    });
  }, [activeInstanceId]);

  // Keep the last progress after closing so the exit animation still has content to show.
  if (!progress) {
    return null;
  }

  const stageKey = STAGE_LABELS[progress.step as keyof typeof STAGE_LABELS];
  const stageName = stageKey ? t.install[stageKey] : progress.message;

  return (
    <Dialog open={isOpen} onOpenChange={() => {}}>
      <DialogContent className="max-w-md border-white/10 bg-slate-950/95 text-slate-100 backdrop-blur-xl">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <DownloadCloud className="h-5 w-5 text-brand-light animate-pulse" />
            <DialogTitle className="text-base font-bold text-white">
              {t.install.title}
            </DialogTitle>
          </div>
        </DialogHeader>

        {/* 進度資訊 */}
        <div className="space-y-2 pt-2">
          <div className="flex items-center justify-between text-xs">
            <span role="status" className="text-slate-300 font-medium truncate max-w-[280px]">
              {stageName}
            </span>
            <span className="font-mono text-brand-light font-bold">
              {progress.percentage.toFixed(0)}%
            </span>
          </div>

          {/* 自訂平滑進度條 */}
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full bg-gradient-to-r from-brand to-brand-light transition-all duration-300 ease-out"
              style={{ width: `${Math.min(100, Math.max(0, progress.percentage))}%` }}
            />
          </div>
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
            <div className="space-y-1 rounded-xl border border-white/5 bg-white/[0.03] p-3 font-mono text-2xs text-slate-400">
              <p className="truncate">{progress.message}</p>
              <div className="flex items-center justify-between">
                <span>{progress.total > 0 ? `${progress.current} / ${progress.total}` : ""}</span>
                {progress.speed_bytes_per_sec > 0 && (
                  <span>{(progress.speed_bytes_per_sec / (1024 * 1024)).toFixed(1)} MB/s</span>
                )}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
