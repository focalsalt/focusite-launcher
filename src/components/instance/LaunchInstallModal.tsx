import React, { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DownloadCloud } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { type Install, stageLabel } from "@/lib/progress";
import { useI18n } from "@/i18n";
import { instanceService } from "@/services/instanceService";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";

interface LaunchInstallModalProps {
  /** The install being looked at; undefined keeps the window closed. */
  install: Install | undefined;
  /** Hides the window; the install carries on. */
  onClose: () => void;
  instanceName: (id: string) => string;
}

/** A first click only asks; the second within a few seconds cancels. Mounted anew for every instance. */
const CancelInstallButton: React.FC<{ instanceId: string; disabled: boolean }> = ({ instanceId, disabled }) => {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "confirming" | "cancelling">("idle");

  useEffect(() => {
    if (state !== "confirming") return;
    const id = window.setTimeout(() => setState("idle"), 4000);
    return () => window.clearTimeout(id);
  }, [state]);

  const onClick = () => {
    if (state !== "confirming") return setState("confirming");
    setState("cancelling");
    instanceService.cancelInstall(instanceId).catch((err) => {
      setState("idle");
      toast(toUserMessage(err), "error");
    });
  };

  return (
    <div className="flex justify-center pt-1">
      <Button type="button" variant={state === "confirming" ? "destructive" : "glass"} size="sm" disabled={disabled || state === "cancelling"} onClick={onClick}>
        {state === "cancelling" ? t.transfer.cancelling : state === "confirming" ? t.transfer.cancelConfirm : t.transfer.cancel}
      </Button>
    </div>
  );
};

export const LaunchInstallModal: React.FC<LaunchInstallModalProps> = ({ install, onClose, instanceName }) => {
  const { t } = useI18n();
  // Keep the last one after closing so the exit animation still has content to show.
  const shown = useRef(install);
  if (install) shown.current = install;

  if (!shown.current) {
    return null;
  }

  const { progress, seen } = shown.current;

  return (
    // The X and Escape hide it; a backdrop click does nothing.
    <Dialog open={!!install} onOpenChange={(open) => !open && onClose()} preventBackdropClose closeOnEscape>
      <DialogContent onClose={onClose} className="max-w-md border-white/10 bg-slate-950/95 text-slate-100 backdrop-blur-xl">
        <DialogHeader>
          <div className="flex items-center gap-2 pr-8">
            <DownloadCloud className="h-5 w-5 text-brand-light animate-pulse" />
            <DialogTitle className="text-base font-bold text-white">{t.install.title}</DialogTitle>
          </div>
          <p className="truncate text-xs text-slate-400">{instanceName(progress.instance_id)}</p>
        </DialogHeader>

        {/* 只有客戶端核心與安裝程式以位元組計（後端只在此時回報速度）。key：每個實例的詳細資訊各自從收合開始 */}
        <Progress
          key={progress.instance_id}
          className="pt-2"
          label={stageLabel(progress.step, t.install, progress.message)}
          value={progress.current}
          max={progress.total}
          bytesPerSec={progress.speed_bytes_per_sec}
          isBytes={progress.step === "client_jar" || progress.step === "loader"}
          done={progress.step === "done"}
          stages={seen.map((key) => ({ key, label: stageLabel(key, t.install, key) }))}
          activeStage={progress.step}
          message={progress.message}
        />
        <CancelInstallButton key={`cancel-${progress.instance_id}`} instanceId={progress.instance_id} disabled={progress.step === "done"} />
      </DialogContent>
    </Dialog>
  );
};
