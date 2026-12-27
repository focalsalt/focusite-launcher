import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import { slideVariants } from "@/lib/motion";
import type { SettingsSubNav } from "@/types/navigation";
import {
  Download,
  DownloadCloud,
  ShieldCheck,
  Info,
  Key,
  AlertTriangle,
  Eye,
  EyeOff,
  Languages,
  Palette,
  FolderOpen,
  HardDrive,
  RotateCcw,
  Upload,
  RefreshCw,
  Sparkles,
  MapPin,
  Users,
  UserRound,
  Network,
  Newspaper,
  Package,
  Send,
  Server,
  FolderSearch,
  SlidersHorizontal,
} from "lucide-react";
import { open as openFileDialog, save as saveFileDialog } from "@tauri-apps/plugin-dialog";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { settingsService } from "@/services/settingsService";
import { modpackService } from "@/services/modpackService";
import { Progress } from "@/components/ui/progress";
import { ProgressDialog } from "@/components/ui/progress-dialog";
import { useI18n } from "@/i18n";
import { themeService, ThemePack, DEFAULT_THEME_ID } from "@/services/themeService";
import { ThemeSwatches } from "@/components/settings/ThemeSwatches";
import { InstanceDefaultsForm } from "@/components/settings/InstanceDefaultsForm";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { updaterService, UpdateCheckResult } from "@/services/updaterService";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";
import { useAppVersion } from "@/lib/useAppVersion";
import { cn } from "@/lib/utils";

const LANGUAGES = [
  ["zh-TW", "繁體中文 (台灣)"],
  ["en-US", "English (US)"],
] as const;

const subTabVariants = slideVariants("x", 16);

export const SettingsView: React.FC<{ subNav: SettingsSubNav; direction?: number }> = ({ subNav, direction = 1 }) => {
  const appVersion = useAppVersion();
  const { language, setLanguage, t } = useI18n();
  const [enableBmclapi, setEnableBmclapi] = useState<boolean>(false);
  const [campLocation, setCampLocation] = useState<boolean>(false);
  const [curseforgeApiKey, setCurseforgeApiKey] = useState<string>("");
  const [showApiKey, setShowApiKey] = useState<boolean>(false);
  // True when imports have a key from any source, including the environment or the build.
  const [keyConfigured, setKeyConfigured] = useState<boolean>(false);
  const refreshKeyConfigured = () => modpackService.curseforgeKeyConfigured().then(setKeyConfigured).catch(() => {});
  const [isLoading, setIsLoading] = useState<boolean>(true);

  // Theme packs live in <app data>\themes; the active one is remembered by id.
  const [themes, setThemes] = useState<ThemePack[]>([]);
  const [activeThemeId, setActiveThemeId] = useState<string>(() => themeService.getActiveThemeId());
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Updater
  const [isCheckingUpdate, setIsCheckingUpdate] = useState<boolean>(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [isInstallingUpdate, setIsInstallingUpdate] = useState<boolean>(false);
  // `null` until the download reports a size.
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);

  useEffect(() => {
    settingsService
      .getSettings()
      .then((cfg) => {
        setEnableBmclapi(cfg.enableBmclapiMirror);
        setCampLocation(cfg.locationEnabled === true);
        setCurseforgeApiKey(cfg.curseforgeApiKey || "");
        void refreshKeyConfigured();
        setIsLoading(false);
      })
      .catch((err) => {
        console.error("Failed to load settings:", err);
        setIsLoading(false);
      });
  }, []);

  const [instancesDir, setInstancesDir] = useState<string>("");

  useEffect(() => {
    settingsService.getInstancesDir().then(setInstancesDir).catch(() => {});
  }, []);

  const applyInstancesDir = async (dir: string) => {
    try {
      await settingsService.updateSettings({ instancesDir: dir });
      setInstancesDir(await settingsService.getInstancesDir());
      toast(t.settings.instancesDirChanged, "success");
    } catch (err) {
      toast(toUserMessage(err), "error");
    }
  };

  const handleChooseInstancesDir = async () => {
    const picked = await openFileDialog({ directory: true, multiple: false, defaultPath: instancesDir || undefined });
    if (typeof picked === "string") await applyInstancesDir(picked);
  };

  const handleToggleBmclapi = async (checked: boolean) => {
    setEnableBmclapi(checked);
    try {
      await settingsService.updateSettings({ enableBmclapiMirror: checked });
    } catch (err) {
      console.error("Failed to update mirror setting:", err);
      setEnableBmclapi(!checked);
      toast(t.errors.mirrorFailed(toUserMessage(err)), "error");
    }
  };

  const handleToggleCampLocation = async (checked: boolean) => {
    setCampLocation(checked);
    try {
      await settingsService.updateSettings({ locationEnabled: checked });
    } catch (err) {
      console.error("Failed to update camp location setting:", err);
      setCampLocation(!checked);
      toast(toUserMessage(err), "error");
    }
  };

  const handleSaveApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await settingsService.updateSettings({ curseforgeApiKey: curseforgeApiKey.trim() || null });
      void refreshKeyConfigured();
      toast(t.settings.saved, "success");
    } catch (err) {
      console.error("Failed to save CurseForge API Key:", err);
      toast(t.errors.apiKeySaveFailed(toUserMessage(err)), "error");
    }
  };

  const loadThemes = () =>
    themeService
      .listThemes()
      .then(setThemes)
      .catch((err) => toast(toUserMessage(err), "error"));

  useEffect(() => {
    void loadThemes();
  }, []);

  const handleSelectTheme = (id: string) => {
    const pack = themes.find((p) => p.id === id);
    if (!pack) return;
    setActiveThemeId(id);
    themeService.applyTheme(pack);
    toast(t.settings.themeApplied, "success");
  };

  const handleResetTheme = () => {
    setActiveThemeId(DEFAULT_THEME_ID);
    themeService.resetToDefault();
    toast(t.settings.themeApplied, "success");
  };

  const handleImportThemeFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const imported = await themeService.importThemeJson(await file.text());
      await loadThemes();
      setActiveThemeId(imported.id);
      themeService.applyTheme(imported);
      toast(t.settings.themeApplied, "success");
    } catch (err) {
      toast(t.errors.themeImportFailed(toUserMessage(err)), "error");
    }
  };

  const handleExportTheme = async () => {
    const id = activeThemeId;
    try {
      const path = await saveFileDialog({
        defaultPath: `${id}.focusite-theme.json`,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!path) return;
      await themeService.exportTheme(path, themes.find((p) => p.id === id)?.name ?? id);
      toast(t.settings.themeExported, "success");
    } catch (err) {
      toast(toUserMessage(err), "error");
    }
  };

  const handleCheckUpdates = async () => {
    setIsCheckingUpdate(true);
    try {
      const res = await updaterService.checkForUpdates();
      setUpdateResult(res);
      if (!res.available) {
        toast(t.settings.upToDate, "success");
      }
    } catch (err: any) {
      toast(t.errors.updateCheckFailed(toUserMessage(err)), "error");
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!updateResult?.available) return;
    setIsInstallingUpdate(true);
    setUpdateProgress(null);
    try {
      await updaterService.downloadAndInstall((downloaded, total) => {
        const pct = total > 0 ? Math.round((downloaded / total) * 100) : 0;
        setUpdateProgress(pct);
      });
      // Where the installer does not end the app, the progress dialog must still close.
      setUpdateResult(null);
    } catch (err: any) {
      toast(t.errors.updateInstallFailed(toUserMessage(err)), "error");
    } finally {
      setIsInstallingUpdate(false);
    }
  };

  return (
    <AnimatePresence mode="popLayout" custom={direction} initial={false}>
      <motion.div
        key={subNav}
        custom={direction}
        variants={subTabVariants}
        initial="initial"
        animate="animate"
        exit="exit"
        className="w-full space-y-8 pb-10 select-none"
      >
      {subNav === "general" ? (
        <>
      <div className="grid grid-cols-1 items-start gap-x-8 gap-y-8 lg:grid-cols-2">
      {/* 1. Language */}
      <SettingsSection icon={<Languages className="h-4 w-4 text-brand-light" />} title={t.settings.language} description={t.settings.languageDesc}>
        <div className="max-w-xs">
          <Select value={language} onValueChange={(code) => setLanguage(code as typeof language)}>
            <SelectTrigger aria-label={t.settings.language} className="h-9">
              <SelectValue>{LANGUAGES.find(([code]) => code === language)?.[1]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map(([code, label]) => (
                <SelectItem key={code} value={code}>
                  <span lang={code}>{label}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </SettingsSection>

      {/* 2. Appearance: theme packs from the themes folder */}
      <SettingsSection
        icon={<Palette className="h-4 w-4 text-brand-light" />}
        title={t.settings.theme}
        description={
          <>
            {t.settings.themeDescBefore}
            <kbd className="px-1 py-0.5 rounded bg-black/40 border border-white/10 font-mono text-3xs">Ctrl+Shift+R</kbd>
            {t.settings.themeDescAfter}
          </>
        }
      >
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <Select value={activeThemeId} onValueChange={handleSelectTheme}>
              <SelectTrigger>
                <SelectValue>{themes.find((p) => p.id === activeThemeId)?.name ?? activeThemeId}</SelectValue>
              </SelectTrigger>
              <SelectContent className="max-h-64">
                {themes.map((pack) => (
                  <SelectItem key={pack.id} value={pack.id} extraRight={<ThemeSwatches pack={pack} />}>
                    {pack.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button variant="ghost" size="sm" onClick={handleResetTheme} className="h-9 shrink-0 gap-1 text-xs text-slate-400 hover:text-danger-400">
            <RotateCcw className="h-3.5 w-3.5" /> {t.settings.restoreDefaultTheme}
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileInputRef} type="file" accept=".json" onChange={handleImportThemeFile} className="hidden" />
          <Button variant="outline" size="sm" onClick={() => fileInputRef.current?.click()} className="h-8 text-xs gap-1 border-white/10 text-slate-300 hover:text-white">
            <Upload className="h-3.5 w-3.5" /> {t.settings.importTheme}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void themeService.openThemesDir()} className="h-8 text-xs gap-1 border-white/10 text-slate-300 hover:text-white">
            <FolderOpen className="h-3.5 w-3.5" /> {t.settings.openThemesFolder}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void loadThemes()} className="h-8 text-xs gap-1 border-white/10 text-slate-300 hover:text-white">
            <RefreshCw className="h-3.5 w-3.5" /> {t.settings.reloadThemes}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void handleExportTheme()} className="h-8 text-xs gap-1 border-white/10 text-slate-300 hover:text-white">
            <Download className="h-3.5 w-3.5" /> {t.settings.exportTheme}
          </Button>
        </div>
      </SettingsSection>
      </div>

      <Divider />

      {/* Instance storage folder */}
      <SettingsSection icon={<HardDrive className="h-4 w-4 text-brand-light" />} title={t.settings.instancesDir} description={t.settings.instancesDirDesc}>
        <div className="flex items-center gap-2">
          <Input readOnly value={instancesDir} className="h-9 flex-1 border-white/10 bg-black/30 font-mono text-xs" />
          <Button type="button" size="sm" variant="outline" onClick={handleChooseInstancesDir} className="h-9 gap-1.5 border-white/10 text-xs text-slate-200 hover:text-white">
            <FolderOpen className="h-3.5 w-3.5" /> {t.settings.chooseFolder}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => void applyInstancesDir("")} className="h-9 gap-1.5 text-xs text-slate-400 hover:text-white">
            <RotateCcw className="h-3.5 w-3.5" /> {t.settings.resetDefault}
          </Button>
        </div>
      </SettingsSection>

      <Divider />

      <SettingsSection
        icon={<SlidersHorizontal className="h-4 w-4 text-brand-light" />}
        title={t.settings.defaultsTitle}
        description={t.settings.defaultsDesc}
      >
        <InstanceDefaultsForm />
      </SettingsSection>

      <Divider />

      {/* 6. About and updates */}
      <SettingsSection
        icon={<ShieldCheck className="h-4 w-4 text-success-400" />}
        title={t.settings.licenseUpdates}
      >
        <div className="flex items-center justify-between rounded-xl border border-white/5 bg-black/20 p-3 text-xs">
          <div className="flex items-center gap-2 text-slate-300">
            <Info className="h-4 w-4 text-brand-light" />
            <span>
              {t.settings.runningVersion}
              <strong className="font-mono text-slate-100">Focusite {appVersion}</strong>
            </span>
          </div>
          <Button size="sm" variant="outline" onClick={handleCheckUpdates} disabled={isCheckingUpdate || isInstallingUpdate} className="h-8 gap-1.5 border-white/10 text-xs text-slate-200 hover:text-white">
            <RefreshCw className={cn("h-3.5 w-3.5", isCheckingUpdate && "animate-spin")} />
            <span>{isCheckingUpdate ? t.settings.checkingUpdates : t.settings.checkUpdates}</span>
          </Button>
        </div>

        {updateResult?.available && (
          <div className="space-y-3 rounded-xl border border-success-500/30 bg-success-950/40 p-4 text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-success-300">
                <Sparkles className="h-4 w-4 text-brand-light" />
                <span>{t.settings.newVersion(updateResult.version ?? "")}</span>
              </div>
              <Button size="sm" onClick={handleInstallUpdate} disabled={isInstallingUpdate} className="h-8 bg-brand text-xs text-on-solid hover:bg-brand-hover">
                {isInstallingUpdate ? t.settings.updating(updateProgress ?? 0) : t.settings.downloadAndUpdate}
              </Button>
            </div>
            {updateResult.body && (
              <ScrollArea className="max-h-32 rounded-lg bg-black/30">
                <div className="whitespace-pre-wrap p-2.5 font-mono text-2xs text-slate-300">{updateResult.body}</div>
              </ScrollArea>
            )}
          </div>
        )}
        <ProgressDialog open={isInstallingUpdate} title={t.settings.downloadAndUpdate} description={updateResult?.version}>
          <Progress label={t.settings.updating(updateProgress ?? 0)} value={updateProgress ?? undefined} max={100} />
        </ProgressDialog>
      </SettingsSection>
        </>
      ) : (
        <>
      <p className="text-xs leading-relaxed text-slate-400">{t.privacy.intro}</p>

      <PrivacyGroup title={t.privacy.optionalGroup} description={t.privacy.optionalGroupDesc} />

      <PrivacyCard
        icon={<MapPin className="h-4 w-4" />}
        title={t.settings.campTitle}
        description={t.settings.campLocationDesc}
        status={{ on: campLocation, label: campLocation ? t.privacy.on : t.privacy.off }}
        right={<Switch checked={campLocation} onCheckedChange={handleToggleCampLocation} disabled={isLoading} aria-label={t.settings.campLocation} />}
        access={t.privacy.campAccess}
        sent={t.privacy.campSent}
        risk={t.privacy.campRisk}
      />

      <PrivacyCard
        icon={<Users className="h-4 w-4" />}
        title={t.privacy.presenceTitle}
        description={t.privacy.presenceWhere}
        access={t.privacy.presenceAccess}
        sent={t.privacy.presenceSent}
        risk={t.privacy.presenceRisk}
      />

      <PrivacyCard
        icon={<DownloadCloud className="h-4 w-4" />}
        title={t.settings.mirrorTitle}
        description={t.settings.mirrorDesc}
        status={{ on: enableBmclapi, label: enableBmclapi ? t.privacy.on : t.privacy.off }}
        right={<Switch checked={enableBmclapi} onCheckedChange={handleToggleBmclapi} disabled={isLoading} aria-label={t.settings.mirrorTitle} />}
        access={t.privacy.mirrorAccess}
        sent={t.privacy.mirrorSent}
        risk={t.privacy.mirrorRisk}
      >
        {enableBmclapi && (
          <div className="flex items-center gap-1.5 text-2xs text-warning-400/90">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{t.settings.mirrorWarning}</span>
          </div>
        )}
      </PrivacyCard>

      <PrivacyCard
        icon={<Key className="h-4 w-4" />}
        title={t.settings.integrations}
        status={{ on: keyConfigured, label: keyConfigured ? t.privacy.keySet : t.privacy.keyUnset }}
        access={t.privacy.keyAccess}
        sent={t.privacy.keySent}
        risk={t.privacy.keyRisk}
      >
        <form onSubmit={handleSaveApiKey} className="space-y-2">
          <label htmlFor="curseforge-key" className="text-xs font-semibold text-slate-300">{t.settings.curseforgeKeyLabel}</label>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Input id="curseforge-key"
                type={showApiKey ? "text" : "password"}
                value={curseforgeApiKey}
                onChange={(e) => setCurseforgeApiKey(e.target.value)}
                placeholder={t.settings.curseforgeKeyPlaceholder}
                className="h-9 border-white/10 bg-black/30 pr-10 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => setShowApiKey(!showApiKey)}
                aria-label={showApiKey ? t.settings.hideKey : t.settings.showKey}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 transition-colors hover:text-slate-200"
              >
                {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <Button type="submit" size="sm" className="h-9 bg-brand px-4 text-xs font-semibold text-on-solid hover:bg-brand-hover">
              {t.settings.saveKey}
            </Button>
          </div>
          <p className="text-2xs leading-relaxed text-slate-400">{t.settings.keyDesc}</p>
          {keyConfigured && !curseforgeApiKey.trim() && (
            <p className="text-2xs leading-relaxed text-slate-400">{t.settings.keyOtherSource}</p>
          )}
        </form>
      </PrivacyCard>

      <PrivacyGroup title={t.privacy.fixedGroup} description={t.privacy.fixedGroupDesc} />

      <PrivacyCard
        icon={<UserRound className="h-4 w-4" />}
        title={t.privacy.accountTitle}
        access={t.privacy.accountAccess}
        sent={t.privacy.accountSent}
        risk={t.privacy.accountRisk}
      />

      <PrivacyCard
        icon={<Network className="h-4 w-4" />}
        title={t.privacy.p2pTitle}
        access={t.privacy.p2pAccess}
        sent={t.privacy.p2pSent}
        risk={t.privacy.p2pRisk}
      />

      <PrivacyCard
        icon={<Package className="h-4 w-4" />}
        title={t.privacy.workshopTitle}
        access={t.privacy.workshopAccess}
        sent={t.privacy.workshopSent}
        risk={t.privacy.workshopRisk}
      />

      <PrivacyCard
        icon={<Server className="h-4 w-4" />}
        title={t.privacy.serversTitle}
        access={t.privacy.serversAccess}
        sent={t.privacy.serversSent}
        risk={t.privacy.serversRisk}
      />

      <PrivacyCard
        icon={<FolderSearch className="h-4 w-4" />}
        title={t.privacy.downloadsTitle}
        access={t.privacy.downloadsAccess}
        sent={t.privacy.downloadsSent}
        risk={t.privacy.downloadsRisk}
      />

      <PrivacyCard
        icon={<Newspaper className="h-4 w-4" />}
        title={t.privacy.contentTitle}
        access={t.privacy.contentAccess}
        sent={t.privacy.contentSent}
        risk={t.privacy.contentRisk}
      />

      <PrivacyCard
        icon={<RefreshCw className="h-4 w-4" />}
        title={t.privacy.updateTitle}
        access={t.privacy.updateAccess}
        sent={t.privacy.updateSent}
        risk={t.privacy.updateRisk}
      />
        </>
      )}
      </motion.div>
    </AnimatePresence>
  );
};

/** Heading of a group of privacy cards. */
const PrivacyGroup: React.FC<{ title: string; description: string }> = ({ title, description }) => (
  <div className="flex items-baseline gap-3 border-b border-white/5 pb-2 pt-2">
    <h2 className="text-xs font-bold uppercase tracking-wider text-brand-light">{title}</h2>
    <p className="text-2xs text-slate-400">{description}</p>
  </div>
);

/** One feature: what it reads, where it sends it and what could go wrong, with its switch or status on top. */
const PrivacyCard: React.FC<{
  icon: React.ReactNode;
  title: string;
  description?: string;
  status?: { on: boolean; label: string };
  right?: React.ReactNode;
  access: string;
  sent: string;
  risk: string;
  children?: React.ReactNode;
}> = ({ icon, title, description, status, right, access, sent, risk, children }) => {
  const { t } = useI18n();
  const cells = [
    { label: t.privacy.accessLabel, text: access, Icon: Eye, box: "border-white/5 bg-black/20", tone: "text-slate-300", head: "text-slate-400" },
    { label: t.privacy.sentLabel, text: sent, Icon: Send, box: "border-white/5 bg-black/20", tone: "text-slate-300", head: "text-slate-400" },
    { label: t.privacy.riskLabel, text: risk, Icon: AlertTriangle, box: "border-warning-400/20 bg-warning-400/5", tone: "text-warning-300/90", head: "text-warning-400" },
  ];
  return (
    <section className="space-y-3">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-brand/30 bg-brand/10 text-brand-light">{icon}</div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-white">{title}</h3>
              {status && (
                <span
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-3xs font-semibold",
                    status.on ? "border-brand/40 bg-brand/15 text-brand-light" : "border-white/10 bg-white/5 text-slate-400",
                  )}
                >
                  {status.label}
                </span>
              )}
            </div>
            {description && <p className="max-w-3xl text-2xs leading-relaxed text-slate-400">{description}</p>}
          </div>
        </div>
        {right}
      </div>
      {children}
      <dl className="grid gap-2 md:grid-cols-3">
        {cells.map(({ label, text, Icon, box, tone, head }) => (
          <div key={label} className={cn("space-y-1 rounded-xl border p-3 text-2xs leading-relaxed", box)}>
            <dt className={cn("flex items-center gap-1.5 font-semibold", head)}>
              <Icon className="h-3 w-3" aria-hidden="true" />
              {label}
            </dt>
            <dd className={tone}>{text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
};

const Divider: React.FC = () => <div className="h-px w-full bg-white/5" />;

/** Flat settings section: heading row (icon, title, description, optional right slot) and content. */
const SettingsSection: React.FC<{
  icon: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
}> = ({ icon, title, description, right, children }) => (
  <section className="space-y-4">
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          {icon}
          <h2 className="text-sm font-bold text-white">{title}</h2>
        </div>
        {description && <p className="text-xs leading-relaxed text-slate-400">{description}</p>}
      </div>
      {right}
    </div>
    {children}
  </section>
);
