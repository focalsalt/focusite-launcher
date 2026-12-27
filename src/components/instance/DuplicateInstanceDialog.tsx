import React, { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { ProgressDialog } from "@/components/ui/progress-dialog";
import { instanceService } from "@/services/instanceService";
import { MinecraftInstance } from "@/types/navigation";
import { useI18n } from "@/i18n";
import { toUserMessage } from "@/lib/errorMessage";

interface DuplicateInstanceDialogProps {
  /** The instance to copy; the dialog is open while this is set. */
  instance: MinecraftInstance | null;
  onClose: () => void;
  onDuplicated: (copy: MinecraftInstance) => void;
}

/** Asks for the new instance's name, then copies the instance. */
export const DuplicateInstanceDialog: React.FC<DuplicateInstanceDialogProps> = ({ instance, onClose, onDuplicated }) => {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!instance) return;
    setName(t.inst.copySuffix(instance.name));
    setError(null);
  }, [instance, t]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instance) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t.instances.dupNameEmpty);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onDuplicated(await instanceService.duplicateInstance(instance.id, trimmed));
      onClose();
    } catch (err) {
      setError(toUserMessage(err, t.instances.dupFailed));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
    <Dialog open={!!instance} onOpenChange={(open) => !open && onClose()}>
      <DialogContent onClose={onClose} className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Copy className="h-4 w-4 text-brand-light" />
            {t.inst.duplicateTitle}
          </DialogTitle>
        </DialogHeader>

        {error && (
          <div className="rounded-lg bg-danger-500/10 border border-danger-500/20 px-3 py-2 text-xs text-danger-400">{error}</div>
        )}

        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="duplicate-name" className="text-xs text-slate-300">{t.inst.newInstanceName}</label>
            <Input
              id="duplicate-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.inst.dupPlaceholder}
              autoFocus
            />
          </div>
          <p className="text-2xs text-slate-400 leading-relaxed">{t.inst.dupHint}</p>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose} className="text-xs">
              {t.common.cancel}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={busy}
              className="bg-brand hover:bg-brand-hover text-on-solid text-xs font-semibold"
            >
              {busy ? t.inst.duplicating : t.inst.confirmDuplicate}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
    <ProgressDialog open={busy} title={t.inst.duplicateTitle} description={name}>
      <Progress label={t.inst.duplicating} />
    </ProgressDialog>
    </>
  );
};
