import React, { useState, useEffect } from "react";
import { motion } from "motion/react";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { Coffee, Cpu, FolderOpen, Info, MonitorSmartphone, RotateCcw, Terminal, Trash2, X } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { instanceService } from "@/services/instanceService";
import type { MinecraftInstance } from "@/types/navigation";
import type { JavaInstallationDto } from "@/services/instanceService";
import { SectionHeading, tabContentVariants } from "./shared";
import { LaunchOptionsSections } from "./LaunchOptionsSections";
import { toast } from "@/lib/toast";
import { toUserMessage } from "@/lib/errorMessage";
import { useI18n } from "@/i18n";
import { splitArgs } from "@/lib/launchOptions";
import { Tip } from "@/components/ui/tooltip";
import { SlidingIndicator, useSlidingIndicator } from "@/components/ui/sliding-indicator";
import { cn } from "@/lib/utils";

const RAM_MIN = 1024;
const RAM_MAX = 16384;
const RAM_TICKS = [
  { value: RAM_MIN, label: "1024 MB" },
  { value: 4096, label: "4096 MB" },
  { value: 8192, label: "8192 MB" },
  { value: RAM_MAX, label: "16384 MB" },
];

interface SettingsTabProps {
  instance: MinecraftInstance;
  maxRam: number;
  handleRamChange: (val: number) => void;
  handleRamCommit: (val: number) => void | Promise<void>;
  selectedJavaPath: string;
  handleJavaChange: (path: string) => void | Promise<void>;
  systemJavas: JavaInstallationDto[];
  showLogOnLaunch: boolean;
  handleToggleShowLog: (checked: boolean) => void | Promise<void>;
  onInstanceUpdated?: (updated: MinecraftInstance) => void;
  setIsDeleteDialogOpen: (open: boolean) => void;
  tabDirection: number;
  ref?: React.Ref<HTMLDivElement>;
}

export const SettingsTab: React.FC<SettingsTabProps> = ({
  instance,
  maxRam,
  handleRamChange,
  handleRamCommit,
  selectedJavaPath,
  handleJavaChange,
  systemJavas,
  showLogOnLaunch,
  handleToggleShowLog,
  onInstanceUpdated,
  setIsDeleteDialogOpen,
  tabDirection,
  ref,
}: SettingsTabProps) => {
  const { t } = useI18n();
  const [section, setSection] = useState<"general" | "advanced">("general");
  const pill = useSlidingIndicator(section);
  const [javaPathInput, setJavaPathInput] = useState<string>(selectedJavaPath);
  const [customJvmArgsInput, setCustomJvmArgsInput] = useState<string>(
    instance.customJvmArgs?.join(" ") ?? ""
  );

  // Re-sync the editable fields when another instance is shown.
  useEffect(() => {
    setJavaPathInput(selectedJavaPath);
    setCustomJvmArgsInput(instance.customJvmArgs?.join(" ") ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instance.id]);

  const [winW, setWinW] = useState<string>(instance.windowWidth ? String(instance.windowWidth) : "");
  const [winH, setWinH] = useState<string>(instance.windowHeight ? String(instance.windowHeight) : "");
  useEffect(() => {
    setWinW(instance.windowWidth ? String(instance.windowWidth) : "");
    setWinH(instance.windowHeight ? String(instance.windowHeight) : "");
  }, [instance.id, instance.windowWidth, instance.windowHeight]);

  // Both fields empty clears the size (the game picks its default); otherwise both are required.
  const [descInput, setDescInput] = useState<string>(instance.description ?? "");
  useEffect(() => setDescInput(instance.description ?? ""), [instance.id, instance.description]);

  const saveDescription = async () => {
    try {
      const updated = await instanceService.updateInstanceSettings(instance.id, { description: descInput });
      onInstanceUpdated?.(updated);
      toast(t.instSettings.descUpdated, "success");
    } catch (err) {
      toast(toUserMessage(err), "error");
    }
  };

  const saveWindowSize = async () => {
    const w = winW.trim();
    const h = winH.trim();
    const clearing = w === "" && h === "";
    const wn = Number(w);
    const hn = Number(h);
    if (!clearing && (!Number.isInteger(wn) || !Number.isInteger(hn) || wn <= 0 || hn <= 0)) {
      toast(t.instSettings.windowInvalid, "error");
      return;
    }
    try {
      const updated = await instanceService.updateInstanceSettings(instance.id, {
        windowWidth: clearing ? 0 : wn,
        windowHeight: clearing ? 0 : hn,
      });
      onInstanceUpdated?.(updated);
      toast(t.instSettings.windowUpdated, "success");
    } catch (err) {
      toast(toUserMessage(err), "error");
    }
  };

  const applyJavaPath = async (path: string) => {
    setJavaPathInput(path);
    await handleJavaChange(path);
  };

  const browseJava = async () => {
    try {
      const picked = await openFileDialog({
        multiple: false,
        filters: [{ name: t.instSettings.javaFilter, extensions: ["exe"] }],
      });
      if (picked && typeof picked === "string") {
        await applyJavaPath(picked);
      }
    } catch (err) {
      toast(t.errors.fileDialogFailed(toUserMessage(err)), "error");
    }
  };

  const saveJvmArgs = async () => {
    const parsed = splitArgs(customJvmArgsInput);
    try {
      const updated = await instanceService.updateInstanceSettings(instance.id, {
        customJvmArgs: parsed,
      });
      onInstanceUpdated?.(updated);
      const kept = updated.customJvmArgs ?? [];
      setCustomJvmArgsInput(kept.join(" "));
      toast(parsed.length > kept.length ? t.instSettings.argsIgnored(parsed.length - kept.length) : t.instSettings.jvmUpdated, "success");
    } catch (err) {
      toast(toUserMessage(err), "error");
    }
  };

  const divider = <div className="h-px w-full bg-white/5" />;

  return (
    <motion.div
      key="settings"
      custom={tabDirection}
      ref={ref}
      variants={tabContentVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      className="w-full space-y-8"
    >
      <div className="flex items-center justify-between pb-2 border-b border-white/5">
        <div className="relative flex items-center gap-1 rounded-xl bg-white/5 p-1 border border-white/10">
          <SlidingIndicator box={pill.box} className="top-1 bottom-1 rounded-lg bg-brand shadow-sm shadow-brand/50" />
          {(["general", "advanced"] as const).map((key) => (
            <button
              key={key}
              type="button"
              ref={pill.register(key)}
              onClick={() => setSection(key)}
              className={cn(
                "relative px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors",
                section === key ? "text-on-solid" : "text-slate-400 hover:text-slate-200",
              )}
            >
              <span className="relative z-10">{key === "general" ? t.instSettings.tabGeneral : t.instSettings.tabAdvanced}</span>
            </button>
          ))}
        </div>
      </div>

      {section === "general" ? (
        <>
      <div className="grid grid-cols-1 items-start gap-x-8 gap-y-8 lg:grid-cols-2">
      {/* 1. Memory */}
      <section className="space-y-3">
        <SectionHeading
          icon={<Cpu className="h-4 w-4 text-brand-light" />}
          title={t.instSettings.ramTitle}
          description={t.instSettings.ramDesc}
        />
        <div className="space-y-3 pt-1">
          <div className="flex justify-between text-xs">
            <span className="text-slate-400">{t.instSettings.maxHeap}</span>
            <span className="font-mono font-bold text-brand-light">{maxRam} MB</span>
          </div>
          <Slider value={maxRam} min={1024} max={16384} step={512} onChange={handleRamChange} onCommit={handleRamCommit} />
          <div className="relative h-4 font-mono text-3xs text-slate-400">
            {RAM_TICKS.map(({ value, label }) => (
              <span
                key={value}
                className="absolute whitespace-nowrap"
                style={{
                  left: `calc(8px + (100% - 16px) * ${(value - RAM_MIN) / (RAM_MAX - RAM_MIN)})`,
                  transform: value === RAM_MIN ? "none" : value === RAM_MAX ? "translateX(-100%)" : "translateX(-50%)",
                }}
              >
                {value === 4096 ? t.instSettings.recommended4096 : label}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 3.5 Default game window size */}
      <section className="space-y-3">
        <SectionHeading
          icon={<MonitorSmartphone className="h-4 w-4 text-brand-light" />}
          title={t.instSettings.windowTitle}
          description={t.instSettings.windowDesc}
        />
        <div className="flex items-center gap-2 pt-1">
          <Input
            type="number"
            min={1}
            inputMode="numeric"
            value={winW}
            onChange={(e) => setWinW(e.target.value)}
            placeholder={t.instSettings.windowWidth}
            aria-label={t.instSettings.windowWidth}
            className="h-9 w-32 border-white/10 bg-black/30 font-mono text-xs"
          />
          <X className="h-3 w-3 text-slate-400" aria-hidden />
          <Input
            type="number"
            min={1}
            inputMode="numeric"
            value={winH}
            onChange={(e) => setWinH(e.target.value)}
            placeholder={t.instSettings.windowHeight}
            aria-label={t.instSettings.windowHeight}
            className="h-9 w-32 border-white/10 bg-black/30 font-mono text-xs"
          />
          <Button
            size="sm"
            onClick={saveWindowSize}
            className="h-9 shrink-0 bg-brand px-4 text-xs text-on-solid hover:bg-brand-hover"
          >
            {t.common.save}
          </Button>
        </div>
        <p className="text-2xs text-slate-400">{t.instSettings.windowNote}</p>
      </section>

      {/* Description, shown as a hover tip in the instance header */}
      <section className="space-y-3 lg:col-span-2">
        <SectionHeading
          icon={<Info className="h-4 w-4 text-brand-light" />}
          title={t.instSettings.descTitle}
          description={t.instSettings.descDesc}
        />
        <div className="flex items-start gap-2 pt-1">
          <textarea
            rows={2}
            maxLength={500}
            value={descInput}
            onChange={(e) => setDescInput(e.target.value)}
            placeholder={t.instSettings.descPlaceholder}
            aria-label={t.instSettings.descTitle}
            className="w-full resize-y rounded-xl border border-white/10 bg-black/30 p-3 text-xs text-slate-200 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-brand/50"
          />
          <Button
            size="sm"
            onClick={saveDescription}
            disabled={descInput.trim() === (instance.description ?? "")}
            className="h-9 shrink-0 bg-brand px-4 text-xs text-on-solid hover:bg-brand-hover"
          >
            {t.common.save}
          </Button>
        </div>
      </section>
      </div>

      {divider}

      <div className="grid grid-cols-1 items-start gap-x-8 gap-y-8 lg:grid-cols-2">
      {/* 4. Live log window */}
      <section className="space-y-3">
        <SectionHeading
          icon={<Terminal className="h-4 w-4 text-brand-light" />}
          title={t.instSettings.logWindowTitle}
          description={t.instSettings.logWindowDesc}
        />
        <div className="flex items-center justify-between rounded-xl border border-white/5 bg-white/[0.03] p-4 text-xs">
          <div>
            <span className="font-semibold text-slate-200">{t.instSettings.showLogOnLaunch}</span>
            <p className="mt-1 text-2xs text-slate-400">{t.instSettings.logWindowNote}</p>
          </div>
          <Switch checked={showLogOnLaunch} onCheckedChange={handleToggleShowLog} />
        </div>
      </section>

      {/* 5. Danger zone */}
      <section className="space-y-4 rounded-2xl border border-danger-500/20 bg-danger-950/10 p-5">
        <div className="flex items-center gap-2">
          <Trash2 className="h-4 w-4 text-danger-500" />
          <h3 className="text-sm font-bold text-danger-300">{t.instSettings.dangerZone}</h3>
        </div>
        <p className="text-xs leading-relaxed text-slate-400">{t.instSettings.dangerDesc}</p>
        <Button
          variant="destructive"
          size="sm"
          onClick={() => setIsDeleteDialogOpen(true)}
          className="h-8 gap-2 rounded-lg px-3.5 text-xs font-semibold shadow-md shadow-danger-950/40"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>{t.instSettings.deleteThis}</span>
        </Button>
      </section>
      </div>
        </>
      ) : (
        <>
          <div className="rounded-xl border border-brand-light/20 bg-brand/10 p-3 text-xs text-brand-light leading-relaxed">
            {t.instSettings.advancedNote}
          </div>

      {/* 2. Java runtime: pick an executable path */}
      <section className="space-y-3">
        <SectionHeading
          icon={<Coffee className="h-4 w-4 text-warning-400" />}
          title={t.instSettings.javaTitle}
          description={t.instSettings.javaDesc}
        />
        <div className="space-y-2.5 pt-1">
          <div className="flex items-center gap-2">
            <Input
              value={javaPathInput}
              onChange={(e) => setJavaPathInput(e.target.value)}
              onBlur={() => {
                if (javaPathInput.trim() !== selectedJavaPath.trim()) void applyJavaPath(javaPathInput.trim());
              }}
              placeholder={t.instSettings.javaPathPlaceholder}
              className="h-9 flex-1 border-white/10 bg-black/30 font-mono text-xs"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={browseJava}
              className="h-9 shrink-0 gap-1.5 border-white/10 bg-white/5 text-xs hover:bg-white/10"
            >
              <FolderOpen className="h-3.5 w-3.5 text-brand-light" />
              {t.inst.browseEllipsis}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!javaPathInput}
              onClick={() => void applyJavaPath("")}
              className="h-9 shrink-0 gap-1.5 border-white/10 text-xs text-slate-400 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {t.instSettings.javaUseAuto}
            </Button>
          </div>
          <p className="text-2xs text-slate-400">
            {javaPathInput ? t.instSettings.javaCustomNote : t.instSettings.javaAutoNote}
          </p>

          {systemJavas.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-2xs text-slate-400">{t.instSettings.javaDetected}</span>
              <div className="flex flex-wrap gap-1.5">
                {systemJavas.map((j) => (
                  <Tip label={j.path}>
                    <button
                      key={j.path}
                      type="button"
                      onClick={() => void applyJavaPath(j.path)}
                      className={cn(
                        "rounded-lg border px-2.5 py-1 text-2xs transition-colors",
                        javaPathInput === j.path ? "border-brand-light bg-brand/15 text-brand-light" : "border-white/10 bg-white/5 text-slate-300 hover:bg-white/10",
                      )}
                    >
                      Java {j.major_version} ({j.vendor}) · {j.is_64_bit ? "64-bit" : "32-bit"}
                    </button>
                  </Tip>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {divider}

      <LaunchOptionsSections
        instance={instance}
        onInstanceUpdated={onInstanceUpdated}
        jvmArgs={
          <section className="space-y-3">
            <SectionHeading
              icon={<Terminal className="h-4 w-4 text-brand-light" />}
              title={t.instSettings.jvmTitle}
              description={t.instSettings.jvmHint}
            />
            <div className="flex items-start gap-2 pt-1">
              <textarea
 value={customJvmArgsInput}
 onChange={(e) => setCustomJvmArgsInput(e.target.value)}
 placeholder={t.instSettings.jvmPlaceholder}
 rows={3}
 spellCheck={false}
 className="w-full resize-y rounded-xl border border-white/10 bg-black/30 p-3 font-mono text-xs text-slate-100 placeholder:text-slate-400"
 />
              <Button
                size="sm"
                onClick={saveJvmArgs}
                className="h-9 shrink-0 bg-brand px-4 text-xs text-on-solid hover:bg-brand-hover"
              >
                {t.common.save}
              </Button>
            </div>
          </section>
        }
      />
        </>
      )}
    </motion.div>
  );
};
