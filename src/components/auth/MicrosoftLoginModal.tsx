import React, { useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { RefreshCw, AlertCircle } from "lucide-react";
import { UserAccount } from "@/types/navigation";
import { useI18n } from "@/i18n";
import { useDeviceCodeLogin } from "./useDeviceCodeLogin";
import { LoginSteps } from "./LoginSteps";
import { DeviceCodePanel } from "./DeviceCodePanel";
import { cn } from "@/lib/utils";

interface MicrosoftLoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (account: UserAccount) => void;
}

export const MicrosoftLoginModal: React.FC<MicrosoftLoginModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
}) => {
  const { t } = useI18n();
  const {
    deviceInfo,
    isStarting,
    errorMessage,
    errorCategory,
    isCopied,
    pollingStatus,
    loginStep,
    start: startLoginFlow,
    stop,
    copyCode: handleCopyCode,
    openVerificationPage: handleOpenLink,
  } = useDeviceCodeLogin((account) => {
    onSuccess(account);
    onClose();
  });

  useEffect(() => {
    if (isOpen) startLoginFlow();
    else stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Once the Xbox / Minecraft chain runs, the dialog can no longer be dismissed.
  const verifying = loginStep !== null && !errorMessage;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && !verifying && onClose()} preventBackdropClose>
      <DialogContent
        className="max-w-md border-white/10 bg-slate-900/95 text-slate-100 backdrop-blur-xl"
        onClose={verifying ? undefined : onClose}
      >
        <DialogHeader>
          <DialogTitle className="pr-8 text-lg font-bold text-slate-100">
            {t.auth.modalTitle}
          </DialogTitle>
        </DialogHeader>

        {errorMessage ? (
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3 rounded-xl border border-danger-500/30 bg-danger-950/30 p-3.5 text-xs text-danger-200">
              <AlertCircle className="h-5 w-5 shrink-0 text-danger-400" />
              <div className="space-y-1">
                <p className="font-semibold">
                  {errorCategory === "missing_config"
                    ? t.auth.configIncomplete
                    : errorCategory === "expired"
                    ? t.auth.codeTimeout
                    : t.auth.connFailed}
                </p>
                <p className="leading-relaxed text-danger-300/90">{errorMessage}</p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="glass" size="sm" onClick={onClose}>
                {t.auth.closeForNow}
              </Button>
              <Button
                size="sm"
                onClick={startLoginFlow}
                disabled={isStarting}
                className="gap-1.5 bg-brand hover:bg-brand-hover text-on-solid"
              >
                <RefreshCw className={cn("h-3.5 w-3.5", isStarting && "animate-spin")} />
                {errorCategory === "expired"
                  ? t.auth.refetchCode
                  : errorCategory === "missing_config"
                  ? t.auth.recheck
                  : t.common.retry}
              </Button>
            </div>
          </div>
        ) : verifying ? (
          <LoginSteps step={loginStep!} />
        ) : (
          <div className="space-y-5 py-1">
            {isStarting && !deviceInfo && (
              <div className="flex flex-col items-center justify-center py-8 space-y-3">
                <RefreshCw className="h-6 w-6 animate-spin text-brand-light" />
                <p className="text-xs">{pollingStatus}</p>
              </div>
            )}

            {deviceInfo && (
              <DeviceCodePanel
                userCode={deviceInfo.user_code}
                isCopied={isCopied}
                pollingStatus={pollingStatus}
                onCopy={handleCopyCode}
                onOpenPage={handleOpenLink}
              />
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
