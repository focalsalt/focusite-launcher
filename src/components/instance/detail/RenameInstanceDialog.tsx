import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useI18n } from "@/i18n";
import { toUserMessage } from "@/lib/errorMessage";
import { toast } from "@/lib/toast";
import { instanceService } from "@/services/instanceService";
import { MinecraftInstance } from "@/types/navigation";

interface RenameInstanceDialogProps {
  instance: MinecraftInstance;
  /** The name typed in place; this dialog only asks whether the folder follows it. */
  newName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated?: (updated: MinecraftInstance) => void;
}

export const RenameInstanceDialog: React.FC<RenameInstanceDialogProps> = ({
  instance,
  newName,
  open,
  onOpenChange,
  onUpdated,
}) => {
  const { t } = useI18n();
  const [isRenaming, setIsRenaming] = useState<boolean>(false);

  const executeRename = async (renameFolder: boolean) => {
    setIsRenaming(true);
    try {
      const updated = await instanceService.renameInstance(instance.id, newName, renameFolder);
      onUpdated?.(updated);
      onOpenChange(false);
    } catch (err: unknown) {
      toast(toUserMessage(err), "error");
    } finally {
      setIsRenaming(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} preventBackdropClose closeOnEscape>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t.inst.confirmFolderRename}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <p className="text-xs text-slate-300 leading-relaxed">
            {t.inst.renameNotice(newName)}
            <br />
            {t.inst.syncFolderQuestion}
          </p>
          <div className="rounded-xl border border-white/10 bg-black/30 p-3 text-xs space-y-1">
            <div className="text-slate-400">{t.inst.currentFolder}<span className="font-mono text-slate-200">{instance.id}</span></div>
            <div className="text-slate-400">{t.inst.newFolder}<span className="font-mono text-brand-light">{newName}</span></div>
          </div>
          <div className="flex flex-col gap-2 pt-2">
            <Button
              type="button"
              size="sm"
              disabled={isRenaming}
              onClick={() => executeRename(true)}
              className="bg-brand hover:bg-brand-hover text-on-solid text-xs font-semibold"
            >
              {isRenaming ? t.inst.renaming : t.inst.syncFolderRename}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isRenaming}
              onClick={() => executeRename(false)}
              className="text-xs border-white/15 bg-white/5 hover:bg-white/10 text-slate-300"
            >
              {t.inst.displayOnly}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isRenaming}
              onClick={() => onOpenChange(false)}
              className="text-xs text-slate-400 hover:text-white"
            >
              {t.common.cancel}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
