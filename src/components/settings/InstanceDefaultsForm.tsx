import React, { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { settingsService, type InstanceDefaults } from "@/services/settingsService";
import { splitArgs } from "@/lib/launchOptions";
import { toast } from "@/lib/toast";
import { toUserMessage } from "@/lib/errorMessage";
import { useI18n } from "@/i18n";
import { RAM_MIN, ramTicks } from "@/lib/systemMemory";
import { useRamMax } from "@/hooks/useRamMax";

const RAM_DEFAULT = 4096;

const toForm = (defaults: InstanceDefaults = {}) => ({
  // The minimum is not editable here; it is passed through unchanged.
  min: defaults.minMemoryMb ?? 0,
  max: Math.max(RAM_MIN, defaults.maxMemoryMb ?? RAM_DEFAULT),
  jvm: defaults.customJvmArgs?.join(" ") ?? "",
});

/** Values a newly created instance starts with. An empty field keeps the built-in default. */
export const InstanceDefaultsForm: React.FC = () => {
  const { t } = useI18n();
  const id = useId();
  const [form, setForm] = useState(() => toForm());
  const ramMax = useRamMax();
  const shownMax = Math.min(form.max, ramMax);

  useEffect(() => {
    settingsService
      .getSettings()
      .then((cfg) => setForm(toForm(cfg.instanceDefaults)))
      .catch((err) => toast(toUserMessage(err), "error"));
  }, []);

  const field = (key: "jvm") => ({
    id: `${id}-${key}`,
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setForm((f) => ({ ...f, [key]: e.target.value })),
  });

  const label = (key: "jvm", text: string) => (
    <label htmlFor={`${id}-${key}`} className="text-xs font-semibold text-slate-300">
      {text}
    </label>
  );

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const saved = await settingsService.updateSettings({
        instanceDefaults: {
          minMemoryMb: form.min || undefined,
          maxMemoryMb: shownMax,
          customJvmArgs: splitArgs(form.jvm),
        },
      });
      // The backend clamps out-of-range values: show what was stored.
      setForm(toForm(saved.instanceDefaults));
      toast(t.settings.saved, "success");
    } catch (err) {
      toast(toUserMessage(err), "error");
    }
  };

  return (
    <form onSubmit={save} className="space-y-3">
      <div className="grid grid-cols-1 items-start gap-x-8 gap-y-4 lg:grid-cols-2">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-300">{t.settings.defaultsMaxMemory}</span>
          <span className="font-mono text-xs text-brand-light">{shownMax} MB</span>
        </div>
        <Slider
          value={shownMax}
          min={RAM_MIN}
          max={ramMax}
          step={512}
          onChange={(max) => setForm((f) => ({ ...f, max }))}
        />
        <div className="relative h-4 font-mono text-3xs text-slate-400">
          {ramTicks(ramMax).map((v) => (
            <span
              key={v}
              className="absolute whitespace-nowrap"
              style={{
                left: `calc(8px + (100% - 16px) * ${(v - RAM_MIN) / Math.max(1, ramMax - RAM_MIN)})`,
                transform: v === RAM_MIN ? "none" : v === ramMax ? "translateX(-100%)" : "translateX(-50%)",
              }}
            >
              {v === RAM_DEFAULT ? t.instSettings.recommended4096 : `${v} MB`}
            </span>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        {label("jvm", t.instSettings.jvmTitle)}
        <textarea
 {...field("jvm")}
 placeholder={t.instSettings.jvmPlaceholder}
 rows={3}
 spellCheck={false}
 className="w-full resize-y rounded-xl border border-white/10 bg-black/30 p-3 font-mono text-xs text-slate-100 placeholder:text-slate-400"
 />
      </div>
      </div>
      <div className="flex justify-end">
        <Button type="submit" size="sm" className="h-8 px-4 text-xs">
          {t.common.save}
        </Button>
      </div>
    </form>
  );
};
