import { useState } from "react";
import { useI18n } from "@/i18n";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";
import { listenJobProgress, newJobId } from "@/services/modpackService";
import { WORKSHOP_PROGRESS_EVENT, workshopService, InstallPlan, InstallPlanItem } from "@/services/workshopService";

/** Resolves the dependencies of the selected projects, then installs the confirmed plan. */
export function useInstallPlan(
  instanceId: string,
  projectType: "mod" | "resourcepack" | "shader" | "datapack",
  selected: Map<string, { versionId: string }>,
  onInstalled: () => void,
  world?: string,
) {
  const { t } = useI18n();
  const [planDialogOpen, setPlanDialogOpen] = useState<boolean>(false);
  const [installPlan, setInstallPlan] = useState<InstallPlan | null>(null);
  const [isResolvingPlan, setIsResolvingPlan] = useState<boolean>(false);
  const [isInstalling, setIsInstalling] = useState<boolean>(false);
  const [installProgress, setInstallProgress] = useState<{ current: number; total: number } | null>(null);

  const openPlanDialog = async () => {
    if (selected.size === 0 || !instanceId) return;
    setIsResolvingPlan(true);
    try {
      const pairs: [string, string][] = [...selected.entries()].map(([pid, e]) => [pid, e.versionId]);
      setInstallPlan(await workshopService.resolveInstallPlan(instanceId, pairs));
      setPlanDialogOpen(true);
    } catch (err) {
      toast(t.errors.resolveFailed(toUserMessage(err)), "error");
    } finally {
      setIsResolvingPlan(false);
    }
  };

  const executeInstall = async (finalItems: InstallPlanItem[]) => {
    if (!instanceId) return;
    setIsInstalling(true);
    setInstallProgress(null);
    const jobId = newJobId();
    const unlisten = await listenJobProgress(WORKSHOP_PROGRESS_EVENT, jobId, setInstallProgress);
    try {
      const count = await workshopService.executeInstallPlan(instanceId, projectType, finalItems, world, jobId);
      setPlanDialogOpen(false);
      onInstalled();
      toast(t.workshopWin.installedCount(count), "success");
    } catch (err) {
      toast(t.errors.installFailed(toUserMessage(err)), "error");
    } finally {
      unlisten();
      setIsInstalling(false);
    }
  };

  return {
    planDialogOpen,
    setPlanDialogOpen,
    installPlan,
    isResolvingPlan,
    isInstalling,
    installProgress,
    openPlanDialog,
    executeInstall,
  };
}
