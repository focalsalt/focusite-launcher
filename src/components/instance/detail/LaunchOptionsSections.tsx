import React, { useEffect, useId, useState } from "react";
import { Braces, Gamepad2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { instanceService } from "@/services/instanceService";
import type { MinecraftInstance } from "@/types/navigation";
import { formatEnvVars, parseEnvVars, splitArgs } from "@/lib/launchOptions";
import { toast } from "@/lib/toast";
import { toUserMessage } from "@/lib/errorMessage";
import { useI18n } from "@/i18n";
import { SectionHeading } from "./shared";

interface LaunchOptionsSectionsProps {
  instance: MinecraftInstance;
  onInstanceUpdated?: (updated: MinecraftInstance) => void;
  /** The JVM arguments section, shown beside the game arguments. */
  jvmArgs: React.ReactNode;
}

/** Environment variables, then the JVM and game arguments side by side. */
export const LaunchOptionsSections: React.FC<LaunchOptionsSectionsProps> = ({ instance, onInstanceUpdated, jvmArgs }) => {
  const { t } = useI18n();
  const id = useId();
  const [gameArgs, setGameArgs] = useState<string>("");
  const [envText, setEnvText] = useState<string>("");

  // Re-sync the editable fields when another instance is shown.
  useEffect(() => {
    setGameArgs(instance.customGameArgs?.join(" ") ?? "");
    setEnvText(formatEnvVars(instance.environmentVars));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instance.id]);

  const save = async (settings: Parameters<typeof instanceService.updateInstanceSettings>[1]) => {
    try {
      const updated = await instanceService.updateInstanceSettings(instance.id, settings);
      onInstanceUpdated?.(updated);
      const sent = settings.customGameArgs?.length ?? 0;
      const kept = updated.customGameArgs?.length ?? 0;
      if (settings.customGameArgs) setGameArgs((updated.customGameArgs ?? []).join(" "));
      toast(sent > kept ? t.instSettings.argsIgnored(sent - kept) : t.instSettings.jvmUpdated, "success");
    } catch (err) {
      toast(toUserMessage(err), "error");
    }
  };

  const saveEnv = () => {
    const parsed = parseEnvVars(envText);
    if ("invalidLine" in parsed) {
      toast(t.instSettings.envInvalid(parsed.invalidLine), "error");
      return;
    }
    void save({ environmentVars: parsed.vars });
  };

  return (
    <>
      <section className="space-y-3">
        <SectionHeading
          icon={<Braces className="h-4 w-4 text-brand-light" />}
          title={t.instSettings.envTitle}
          description={t.instSettings.envDesc}
        />
        <div className="flex items-start gap-2 pt-1">
          <textarea
            id={id}
            value={envText}
            onChange={(e) => setEnvText(e.target.value)}
            placeholder="NAME=value"
            aria-label={t.instSettings.envTitle}
            rows={3}
            spellCheck={false}
            className="w-full resize-y rounded-xl border border-white/10 bg-black/30 p-3 font-mono text-xs text-slate-100 placeholder:text-slate-400"
          />
          <Button size="sm" onClick={saveEnv} className="h-9 shrink-0 px-4 text-xs">
            {t.common.save}
          </Button>
        </div>
      </section>

      <div className="h-px w-full bg-white/5" />

      <div className="grid grid-cols-1 items-start gap-x-8 gap-y-8 lg:grid-cols-2">
        {jvmArgs}
        <section className="space-y-3">
          <SectionHeading
            icon={<Gamepad2 className="h-4 w-4 text-brand-light" />}
            title={t.instSettings.gameArgsTitle}
            description={t.instSettings.jvmHint}
          />
          <div className="flex items-start gap-2 pt-1">
            <textarea
 value={gameArgs}
 onChange={(e) => setGameArgs(e.target.value)}
 placeholder={t.instSettings.jvmPlaceholder}
 aria-label={t.instSettings.gameArgsTitle}
 rows={3}
 spellCheck={false}
 className="w-full resize-y rounded-xl border border-white/10 bg-black/30 p-3 font-mono text-xs text-slate-100 placeholder:text-slate-400"
 />
            <Button size="sm" onClick={() => void save({ customGameArgs: splitArgs(gameArgs) })} className="h-9 shrink-0 px-4 text-xs">
              {t.common.save}
            </Button>
          </div>
        </section>
      </div>
    </>
  );
};
