import React from "react";
import { Check, Copy, ExternalLink, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";

interface DeviceCodePanelProps {
  userCode: string;
  isCopied: boolean;
  pollingStatus: string;
  onCopy: () => void;
  onOpenPage: () => void;
}

/** The code, the one button that opens the Microsoft page, and the waiting status. Shared by the welcome screen and the add-account dialog. */
export const DeviceCodePanel: React.FC<DeviceCodePanelProps> = ({ userCode, isCopied, pollingStatus, onCopy, onOpenPage }) => {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      <div className="space-y-2 text-center">
        <span className="text-xs text-slate-400">{t.auth.yourCode}</span>
        <div className="flex items-center justify-center gap-2">
          <span className="rounded-xl border border-brand-light/40 bg-scrim/60 px-4 py-2 font-mono text-2xl font-black tracking-widest text-brand-light shadow-inner">
            {userCode}
          </span>
          <Button
            size="icon"
            variant="outline"
            onClick={onCopy}
            aria-label={t.common.copy}
            className="h-10 w-10 border-white/10 bg-white/5 hover:bg-white/10"
          >
            {isCopied ? <Check className="h-4 w-4 text-success-400" /> : <Copy className="h-4 w-4 text-slate-300" />}
          </Button>
        </div>
      </div>

      <div className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-4 text-xs text-slate-300">
        <p className="text-center text-2xs text-slate-400">{t.auth.openPageHint}</p>
        <Button
          size="sm"
          onClick={onOpenPage}
          className="h-8 w-full gap-1.5 bg-brand text-xs font-semibold text-on-solid shadow-md shadow-brand/20 hover:bg-brand-hover"
        >
          <span>{t.auth.openPage}</span>
          <ExternalLink className="h-3 w-3" />
        </Button>
        <p className="text-center text-2xs">{t.auth.step2}</p>
      </div>

      <div className="flex items-center justify-center gap-2 pt-1 text-xs">
        <RefreshCw className="h-3.5 w-3.5 animate-spin text-brand-light" />
        <span>{pollingStatus}</span>
      </div>
    </div>
  );
};
