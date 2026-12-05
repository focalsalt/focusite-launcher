import React, { useCallback, useEffect, useState } from "react";
import { ArrowLeft, FolderOpen, Package, ShoppingBag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tooltip";
import { instanceService, type DatapackEntry, type WorldSummary } from "@/services/instanceService";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";
import { useI18n } from "@/i18n";
import { workshopService } from "@/services/workshopService";
import { FramelessEmptyState, PackItem, TabSkeleton } from "./shared";
import { SelectButton, SelectionBar, useFileSelection } from "./SelectionBar";

interface DatapacksPanelProps {
  instanceId: string;
  world: WorldSummary;
  onBack: () => void;
}

/** Datapacks of one world, laid out like the resource-pack page. */
export const DatapacksPanel: React.FC<DatapacksPanelProps> = ({ instanceId, world, onBack }) => {
  const { t } = useI18n();
  const [packs, setPacks] = useState<DatapackEntry[] | null>(null);

  const sel = useFileSelection();

  /** Deletes the ticked packs one by one; the first failure is shown after the rest were tried. */
  const deleteSelected = async () => {
    const results = await Promise.allSettled(
      [...sel.selected].map((name) => instanceService.deleteWorldDatapack(instanceId, world.folder_name, name)),
    );
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) toast(t.errors.deleteFailed(toUserMessage(failed.reason)), "error");
    sel.stop();
    load();
  };

  const load = useCallback(() => {
    instanceService
      .listWorldDatapacks(instanceId, world.folder_name)
      .then(setPacks)
      .catch((err) => {
        setPacks([]);
        toast(toUserMessage(err), "error");
      });
  }, [instanceId, world.folder_name]);

  useEffect(() => {
    setPacks(null);
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between pb-2 border-b border-white/5">
        <div className="flex items-center gap-3">
          <Tip label={t.worlds.datapackBack}>
            <Button variant="ghost" size="sm" onClick={onBack} aria-label={t.worlds.datapackBack} className="h-8 w-8 p-0 text-slate-300 hover:text-white">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Tip>
          <div>
            <h2 className="text-sm font-bold text-white">{t.worlds.datapackTitle(world.name)}</h2>
            <p className="text-xs text-slate-400">{t.worlds.datapackDesc}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <SelectButton selecting={sel.selecting} hasItems={!!packs?.length} onStart={sel.start} onStop={sel.stop} />
          <Button
            size="sm"
            onClick={() => workshopService.openWorkshopWindow(instanceId, "datapack", world.folder_name)}
            className="text-xs h-8 bg-brand hover:bg-brand-hover text-on-solid font-medium"
          >
            <ShoppingBag className="h-3.5 w-3.5 mr-1.5" />
            {t.worlds.datapackOpenWorkshop}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => instanceService.openWorldDatapacksDir(instanceId, world.folder_name)}
            className="text-xs h-8 border-white/10 bg-white/5 hover:bg-white/10"
          >
            <FolderOpen className="h-3.5 w-3.5 mr-1.5" />
            {t.worlds.datapackOpenFolder}
          </Button>
        </div>
      </div>
      <SelectionBar
        open={sel.selecting}
        count={sel.selected.size}
        total={packs?.length ?? 0}
        onSelectAll={(all) => sel.setAll(all ? (packs ?? []).map((p) => p.file_name) : [])}
        onCancel={sel.stop}
        onDelete={deleteSelected}
      />

      {packs === null ? (
        <TabSkeleton />
      ) : packs.length === 0 ? (
        <FramelessEmptyState icon={Package} title={t.worlds.datapackEmptyTitle} description={t.worlds.datapackEmptyDesc} />
      ) : (
        <div className="space-y-1.5">
          {packs.map((p) => (
            <PackItem
              key={p.file_name}
              pack={{ filename: p.file_name, sizeBytes: p.size_bytes, isDirectory: p.is_dir, icon: p.icon }}
              icon={Package}
              select={sel.selecting ? { checked: sel.selected.has(p.file_name), onToggle: () => sel.toggle(p.file_name) } : undefined}
            />
          ))}
        </div>
      )}

    </div>
  );
};
