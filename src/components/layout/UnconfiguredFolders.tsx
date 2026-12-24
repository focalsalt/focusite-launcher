import React, { lazy, Suspense, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { instanceService, type UnconfiguredFolder } from "@/services/instanceService";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";
import { useI18n } from "@/i18n";
import { useExitMount, useLastValue } from "@/lib/useExitMount";
import type { MinecraftInstance } from "@/types/navigation";

interface UnconfiguredFoldersProps {
  /** Kept current by the instance polling. */
  folders: UnconfiguredFolder[];
  /** Called after the folders or the instance list changed here, so both are read again. */
  onInstancesChanged: () => void;
}

type Folder = UnconfiguredFolder;

const CreateInstanceDialog = lazy(() =>
  import("@/components/instance/CreateInstanceDialog").then((m) => ({ default: m.CreateInstanceDialog })),
);

/**
 * Warning button for folders in the instances directory that have no config of ours. The dialog sets a folder
 * up as an instance or puts it on the ignore list. Renders nothing while there are no such folders.
 */
export const UnconfiguredFolders: React.FC<UnconfiguredFoldersProps> = ({ folders, onInstancesChanged }) => {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [setupId, setSetupId] = useState<string | null>(null);
  const setupMounted = useExitMount(setupId !== null);
  const adoptId = useLastValue(setupId);

  const setIgnored = async (id: string, ignored: boolean) => {
    try {
      await instanceService.setUnconfiguredFolderIgnored(id, ignored);
      onInstancesChanged();
    } catch (err) {
      toast(toUserMessage(err), "error");
    }
  };

  const handleSetUp = (created: MinecraftInstance) => {
    toast(t.shell.unconfiguredCreated(created.name), "success");
    setSetupId(null);
    onInstancesChanged();
  };

  if (folders.length === 0) return null;
  const pending = folders.filter((f) => !f.ignored);
  const ignored = folders.filter((f) => f.ignored);

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label={t.shell.unconfiguredFolders}
            className={
              pending.length > 0
                ? "relative flex h-5 w-5 items-center justify-center rounded-md text-warning-400 hover:bg-warning-500/10 active:scale-95 transition-all after:absolute after:-inset-0.5"
                : "relative flex h-5 w-5 items-center justify-center rounded-md text-slate-500 hover:text-white hover:bg-white/10 active:scale-95 transition-all after:absolute after:-inset-0.5"
            }
          >
            <AlertTriangle className="h-3.5 w-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="top">{t.shell.unconfiguredFolders}</TooltipContent>
      </Tooltip>

      {setupMounted && adoptId && (
        <Suspense fallback={null}>
          <CreateInstanceDialog
            key={adoptId}
            isOpen={setupId !== null}
            adoptFolder={adoptId}
            onClose={() => setSetupId(null)}
            onCreated={handleSetUp}
          />
        </Suspense>
      )}

      <Dialog open={open && setupId === null} onOpenChange={setOpen}>
        <DialogContent onClose={() => setOpen(false)} className="max-w-xl">
          <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-warning-400" />
                  {t.shell.unconfiguredTitle}
                </DialogTitle>
              </DialogHeader>
              <p className="text-xs leading-relaxed text-slate-400">{t.shell.unconfiguredDesc}</p>

              <FolderList
                folders={pending}
                actions={(f) => (
                  <>
                    <Button type="button" size="sm" variant="outline" className="text-xs" onClick={() => setIgnored(f.id, true)}>
                      {t.shell.unconfiguredIgnore}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      className="bg-brand text-xs font-semibold text-on-solid hover:bg-brand-hover"
                      disabled={!f.valid}
                      onClick={() => setSetupId(f.id)}
                    >
                      {t.shell.unconfiguredRecreate}
                    </Button>
                  </>
                )}
              />

              {ignored.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-2xs font-semibold text-slate-400">{t.shell.unconfiguredIgnoredHeading}</div>
                  <FolderList
                    folders={ignored}
                    actions={(f) => (
                      <Button type="button" size="sm" variant="ghost" className="text-xs text-slate-400 hover:text-white" onClick={() => setIgnored(f.id, false)}>
                        {t.shell.unconfiguredUnignore}
                      </Button>
                    )}
                  />
                </div>
              )}
            </>
        </DialogContent>
      </Dialog>
    </>
  );
};

const FolderList: React.FC<{ folders: Folder[]; actions: (folder: Folder) => React.ReactNode }> = ({ folders, actions }) => {
  const { t } = useI18n();
  return (
  <ul className="space-y-1.5">
    {folders.map((f) => (
      <li key={f.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/20 px-3 py-2">
        <div className="min-w-0">
          <div className="truncate text-xs text-slate-200" title={f.id}>{f.id}</div>
          {/* Visible text: a disabled Button takes no pointer events, so a title would never show. */}
          {!f.valid && <p className="text-2xs leading-relaxed text-warning-400">{t.shell.unconfiguredInvalidName}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">{actions(f)}</div>
      </li>
    ))}
  </ul>
  );
};
