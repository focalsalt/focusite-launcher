import React, { useState, useEffect, useCallback, useRef, useMemo, useReducer } from "react";
import { AnimatePresence, motion } from "motion/react";
import { fadeProps } from "@/lib/motion";
import { Search, Plus, Minus, Loader2, FileBox } from "lucide-react";
import { WindowBar } from "@/components/layout/WindowBar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { InstallListBar } from "@/components/workshop/InstallListBar";
import { useInstallPlan } from "@/components/workshop/useInstallPlan";
import { Input } from "@/components/ui/input";
import { Toaster } from "@/components/ui/Toaster";
import { instanceService } from "@/services/instanceService";
import { MinecraftInstance } from "@/types/navigation";
import {
  workshopService,
  WorkshopProjectSummary,
  WorkshopCategory,
} from "@/services/workshopService";
import { filtersReducer, initialFilters, initialResults, resultsReducer } from "@/lib/workshopReducers";
import { InstallPlanConfirmDialog } from "@/components/workshop/InstallPlanConfirmDialog";
import { SourceSwitch, type WorkshopSourceId } from "@/components/workshop/SourceSwitch";
import { ProjectRow } from "@/components/workshop/ProjectRow";
import { ProjectRowSkeleton } from "@/components/workshop/ProjectRowSkeleton";
import { FilterSidebar } from "@/components/workshop/FilterSidebar";
import { ProjectDetailPanel } from "@/components/workshop/ProjectDetailPanel";
import { useProjectDetail } from "@/components/workshop/useProjectDetail";
import { useVersionManifest } from "@/components/instance/VersionLoaderFields";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";
import { revealCurrentWindow } from "@/lib/tauriWindow";
import { useI18n } from "@/i18n";

type ProjectType = "mod" | "resourcepack" | "shader" | "datapack";

interface SelectedEntry {
  versionId: string;
  title: string;
  versionNumber: string;
}

const PAGE_SIZE = 30;

function readParam(key: string): string {
  try {
    const hash = window.location.hash;
    const q = hash.indexOf("?");
    const fromHash = q !== -1 ? new URLSearchParams(hash.substring(q)).get(key) : null;
    return fromHash ?? new URLSearchParams(window.location.search).get(key) ?? "";
  } catch {
    return "";
  }
}

// Modrinth treats loaders as search categories, so they ride the category filter.
const loaderGroup = (names: string[]): WorkshopCategory[] => names.map((name) => ({ name, header: "loaders" }));
const SHADER_LOADERS = loaderGroup(["canvas", "iris", "optifine", "vanilla"]);
const MOD_LOADERS = loaderGroup(["fabric", "forge", "neoforge", "quilt"]);

export const WorkshopWindow: React.FC = () => {
  const { t } = useI18n();
  const [instanceId] = useState<string>(() => readParam("instanceId"));
  const [projectType] = useState<ProjectType>(() => {
    const v = readParam("type");
    return v === "resourcepack" || v === "shader" || v === "datapack" ? v : "mod";
  });
  // The world a data pack is installed into.
  const [world] = useState<string>(() => readParam("world"));

  const [source, setSource] = useState<WorkshopSourceId>("modrinth");
  const [instance, setInstance] = useState<MinecraftInstance | null>(null);
  const [instanceReady, setInstanceReady] = useState<boolean>(!instanceId);

  // Filters
  const [queryInput, setQueryInput] = useState<string>("");
  const [query, setQuery] = useState<string>("");
  const [gameVersions, setGameVersions] = useState<Set<string>>(new Set());
  const [{ sort, env, picked }, dispatchFilter] = useReducer(filtersReducer, initialFilters);
  const [categories, setCategories] = useState<WorkshopCategory[]>([]);
  const { manifest } = useVersionManifest(true);

  // Results
  const [{ projects, isLoading, isLoadingMore, hasMore }, dispatchResults] = useReducer(resultsReducer, initialResults);

  // Detail panel
  const [activeProject, setActiveProject] = useState<WorkshopProjectSummary | null>(null);

  // Install list + dependency confirmation
  const [selected, setSelected] = useState<Map<string, SelectedEntry>>(new Map());
  useEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => void revealCurrentWindow()));
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    if (!instanceId) return;
    // A re-run of this effect must not apply the defaults twice (the loader pick is a toggle).
    let alive = true;
    instanceService
      .getInstance(instanceId)
      .then((inst) => {
        if (!inst || !alive) return;
        setInstance(inst);
        // Default the filters to the instance's own version and loader.
        if (inst.version !== "Custom") setGameVersions(new Set([inst.version]));
        const ld = String(inst.loader).toLowerCase();
        if (projectType === "mod" && MOD_LOADERS.some((l) => l.name === ld)) dispatchFilter({ type: "toggleCategory", name: ld });
      })
      .catch((err) => toast(toUserMessage(err), "error"))
      .finally(() => alive && setInstanceReady(true));
    return () => {
      alive = false;
    };
  }, [instanceId, projectType]);

  useEffect(() => {
    workshopService
      .listCategories(projectType)
      .then((cats) => setCategories(projectType === "shader" ? [...SHADER_LOADERS, ...cats] : projectType === "mod" ? [...MOD_LOADERS, ...cats] : cats))
      .catch((err) => toast(toUserMessage(err), "error"));
  }, [projectType]);

  // Authors often leave game versions un-updated, so other versions stay selectable (with a warning).
  const instanceVersion = instance && instance.version !== "Custom" ? instance.version : undefined;

  // Installable versions follow the instance's loader; other pack types have none.
  const loader = projectType === "mod" && instance?.loader ? String(instance.loader) : undefined;

  const { mcVersions, allVersions } = useMemo(() => {
    const all = (manifest?.versions ?? []).map((v) => v.id);
    const ids = (manifest?.versions ?? []).filter((v) => v.type === "release").map((v) => v.id);
    if (instance && instance.version !== "Custom" && !ids.includes(instance.version)) ids.unshift(instance.version);
    if (instance && instance.version !== "Custom" && !all.includes(instance.version)) all.unshift(instance.version);
    return { mcVersions: ids, allVersions: all };
  }, [manifest, instance]);

  const searchSeq = useRef(0);
  const runSearch = useCallback(
    async (offset: number) => {
      const seq = ++searchSeq.current;
      dispatchResults({ type: "started", offset });
      try {
        const results = await workshopService.searchProjects(
          query,
          projectType,
          [...gameVersions].join(",") || undefined,
          undefined,
          offset,
          PAGE_SIZE,
          { categories: [...picked], environment: env ?? undefined, sort },
        );
        if (seq !== searchSeq.current) return;
        dispatchResults({ type: "loaded", offset, results, pageSize: PAGE_SIZE });
      } catch (err) {
        if (seq !== searchSeq.current) return;
        dispatchResults({ type: "failed" });
        toast(toUserMessage(err, t.workshopWin.searchFailed), "error");
      }
    },
    [query, projectType, gameVersions, picked, env, sort, t],
  );

  // Any filter change restarts the search from the first page.
  useEffect(() => {
    if (!instanceReady) return;
    void runSearch(0);
  }, [instanceReady, runSearch]);

  // Typing searches by itself once the text has rested for a moment.
  useEffect(() => {
    const id = window.setTimeout(() => setQuery(queryInput.trim()), 300);
    return () => window.clearTimeout(id);
  }, [queryInput]);

  const activeId = activeProject?.id;
  const { detail, versions, versionId, setVersionId, isLoading: isLoadingDetail } = useProjectDetail(
    activeId,
    gameVersions.size === 1 ? [...gameVersions][0] : "",
    loader,
    activeId ? selected.get(activeId)?.versionId : undefined,
    // A project can also ship mod-loader files next to its data pack; only the data pack versions belong here.
    projectType === "datapack" ? (v) => v.loaders.includes("datapack") : undefined,
    instanceVersion,
  );

  const currentVersion = versions.find((v) => v.id === versionId);
  const isSelected = activeId ? selected.has(activeId) : false;

  const toggleSelected = () => {
    if (!activeProject) return;
    const next = new Map(selected);
    if (isSelected) {
      next.delete(activeProject.id);
    } else {
      if (!currentVersion) {
        toast(t.workshopWin.pickVersionFirst, "error");
        return;
      }
      next.set(activeProject.id, {
        versionId: currentVersion.id,
        title: activeProject.title,
        versionNumber: currentVersion.version_number,
      });
      toast(t.workshopWin.addedToast(activeProject.title), "success");
    }
    setSelected(next);
  };

  const changeVersion = (id: string) => {
    setVersionId(id);
    const v = versions.find((x) => x.id === id);
    const prev = activeId ? selected.get(activeId) : undefined;
    if (activeId && v && prev) {
      setSelected(new Map(selected).set(activeId, { ...prev, versionId: v.id, versionNumber: v.version_number }));
    }
  };

  const installFlow = useInstallPlan(instanceId, projectType, selected, () => setSelected(new Map()), world || undefined);

  const typeName =
    projectType === "mod"
      ? t.workshop.filterMods
      : projectType === "resourcepack"
        ? t.workshop.filterResourcePacks
        : projectType === "datapack"
          ? `${t.workshopWin.typeDatapack}${world ? ` · ${world}` : ""}`
          : t.workshopWin.typeShader;

  const toggleCategory = (name: string) => dispatchFilter({ type: "toggleCategory", name });

  const defaultVersion = instance && instance.version !== "Custom" ? instance.version : "";
  const defaultLoader = projectType === "mod" && loader && MOD_LOADERS.some((l) => l.name === loader.toLowerCase()) ? loader.toLowerCase() : "";
  const hasActiveFilters =
    [...picked].some((n) => n !== defaultLoader) ||
    (!!defaultLoader && !picked.has(defaultLoader)) ||
    env !== null ||
    sort !== "relevance" ||
    gameVersions.size !== (defaultVersion ? 1 : 0) ||
    (!!defaultVersion && !gameVersions.has(defaultVersion));
  const resetFilters = () => {
    dispatchFilter({ type: "reset" });
    if (defaultLoader) dispatchFilter({ type: "toggleCategory", name: defaultLoader });
    setGameVersions(new Set(defaultVersion ? [defaultVersion] : []));
  };

  return (
    <div className="flex h-screen w-screen flex-col bg-canvas text-slate-100 select-none">
      <WindowBar
        title={t.workshopWin.windowTitle(instance?.name || t.workshopWin.unknownInstance, typeName)}
        slot={<SourceSwitch value={source} onChange={setSource} />}
      />

      <div className="flex min-h-0 flex-1">
        <FilterSidebar
          sort={sort}
          onSort={(sort) => dispatchFilter({ type: "sort", sort })}
          gameVersions={gameVersions}
          onGameVersions={setGameVersions}
          mcVersions={mcVersions}
          allVersions={allVersions}
          env={env}
          onEnv={projectType === "mod" ? (env) => dispatchFilter({ type: "env", env }) : undefined}
          categories={categories}
          picked={picked}
          onToggleCategory={toggleCategory}
          onReset={resetFilters}
          hasActive={hasActiveFilters}
        />

        <main className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-white/10 px-4">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <Input
                placeholder={t.workshopWin.searchPlaceholder(typeName)}
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && setQuery(queryInput.trim())}
                className="h-8 pl-9"
              />
            </div>
            <Button size="sm" onClick={() => setQuery(queryInput.trim())} disabled={isLoading}>
              {t.workshopWin.search}
            </Button>
          </div>

          <ScrollArea className="min-h-0 flex-1" viewportClassName="p-4">
            {isLoading ? (
              <motion.div key="loading" {...fadeProps} className="space-y-2" aria-busy="true" aria-label={t.workshopWin.loading}>
                {Array.from({ length: 8 }, (_, i) => (
                  <ProjectRowSkeleton key={i} />
                ))}
              </motion.div>
            ) : projects.length === 0 ? (
              <motion.div key="empty" {...fadeProps} className="flex h-64 flex-col items-center justify-center text-slate-400">
                <FileBox className="mb-3 h-12 w-12 text-slate-600" />
                <p className="text-sm">{t.workshopWin.noResults}</p>
              </motion.div>
            ) : (
              <motion.div key="results" {...fadeProps} className="space-y-2">
                {projects.map((p) => (
                  <ProjectRow
                    key={p.id}
                    project={p}
                    active={p.id === activeId}
                    checked={selected.has(p.id)}
                    onSelect={setActiveProject}
                  />
                ))}
                {hasMore && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isLoadingMore}
                    onClick={() => void runSearch(projects.length)}
                    className="mx-auto mt-2 flex"
                  >
                    {isLoadingMore ? (
                      <>
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        {t.workshopWin.loadingMore}
                      </>
                    ) : (
                      t.workshopWin.loadMore
                    )}
                  </Button>
                )}
              </motion.div>
            )}
          </ScrollArea>
        </main>

        <AnimatePresence initial={false}>
          {activeProject && (
            <ProjectDetailPanel
              key="detail"
              project={activeProject}
              projectType={projectType}
              detail={detail}
              versions={versions}
              versionId={versionId}
              warnGameVersion={instanceVersion}
              onVersionChange={changeVersion}
              isLoading={isLoadingDetail}
              onClose={() => setActiveProject(null)}
              action={
                <Button
                  size="sm"
                  variant={isSelected ? "outline" : "default"}
                  disabled={!isSelected && !currentVersion}
                  onClick={toggleSelected}
                  className="w-full"
                >
                  {isSelected ? (
                    <>
                      <Minus className="mr-1.5 h-3.5 w-3.5" />
                      {t.workshopWin.removeFromList}
                    </>
                  ) : (
                    <>
                      <Plus className="mr-1.5 h-3.5 w-3.5" />
                      {t.workshopWin.addToList}
                    </>
                  )}
                </Button>
              }
            />
          )}
        </AnimatePresence>
      </div>

      <InstallListBar
        entries={[...selected.values()]}
        isResolving={installFlow.isResolvingPlan}
        onClear={() => setSelected(new Map())}
        onReview={installFlow.openPlanDialog}
      />

      <InstallPlanConfirmDialog
        open={installFlow.planDialogOpen}
        onOpenChange={installFlow.setPlanDialogOpen}
        plan={installFlow.installPlan}
        onConfirm={installFlow.executeInstall}
        isInstalling={installFlow.isInstalling}
        progress={installFlow.installProgress}
      />
      <Toaster position="top-center" />
    </div>
  );
};
