import React from "react";
import { Progress } from "@/components/ui/progress";
import { useI18n } from "@/i18n";

/** Order of the backend's `auth-login-step` events. */
const STEPS = ["microsoft", "xbl", "xsts", "minecraft", "profile", "saving"] as const;

/** The running step shown while the Xbox / Minecraft login chain runs; this stage cannot be cancelled. */
export const LoginSteps: React.FC<{ step: string }> = ({ step }) => {
  const { t } = useI18n();
  const labels: Record<(typeof STEPS)[number], string> = {
    microsoft: t.auth.stepMicrosoft,
    xbl: t.auth.stepXbl,
    xsts: t.auth.stepXsts,
    minecraft: t.auth.stepMinecraft,
    profile: t.auth.stepProfile,
    saving: t.auth.stepSaving,
  };
  const current = STEPS.indexOf(step as (typeof STEPS)[number]);
  return (
    <div className="space-y-3 py-1">
      <p className="text-center text-xs text-slate-400">{t.auth.verifyingNote}</p>
      <div className="flex justify-center rounded-xl border border-white/10 bg-white/5 p-4">
        <Progress showBar={false} expandable={false} label={labels[STEPS[Math.max(current, 0)]]} />
      </div>
    </div>
  );
};
