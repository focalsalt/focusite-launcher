import React from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useI18n } from "@/i18n";
import type { JobProgress } from "@/services/modpackService";

export interface TransferStage {
  key: string;
  label: string;
}

interface TransferProgressProps {
  stages: TransferStage[];
  progress: JobProgress | null;
  /** Shown while a cancel is pending; the button stays disabled. */
  cancelling: boolean;
  onCancel: () => void;
}

/** Steps that report bytes; the others report a count of files. */
const BYTE_STEPS = new Set(["download", "read", "copy", "pack"]);

/** Name of the running stage and one bar, with every stage one click away; shared by the import and export dialogs. */
export const TransferProgress: React.FC<TransferProgressProps> = ({ stages, progress, cancelling, onCancel }) => {
  const { t } = useI18n();
  const [confirming, setConfirming] = React.useState<boolean>(false);

  // A first click only asks; the second click within a few seconds cancels.
  React.useEffect(() => {
    if (!confirming) return;
    const id = window.setTimeout(() => setConfirming(false), 4000);
    return () => window.clearTimeout(id);
  }, [confirming]);

  const finished = progress?.step === "done";
  const found = progress ? stages.findIndex((s) => s.key === progress.step) : -1;
  const activeIdx = Math.min(Math.max(found, 0), stages.length - 1);

  return (
    <div className="space-y-4">
      <Progress
        label={stages[activeIdx]?.label ?? ""}
        value={progress?.current}
        max={progress?.total}
        done={finished}
        bytesPerSec={progress?.speedBytesPerSec}
        isBytes={!!progress && BYTE_STEPS.has(progress.step)}
        note={progress?.retry ? t.transfer.retrying(progress.retry) : undefined}
        stages={stages}
        activeStage={stages[activeIdx]?.key}
        groups={progress?.groups?.map((g) => ({
          key: g.key,
          label: t.transfer.groupLabels[g.key as keyof typeof t.transfer.groupLabels] ?? g.key,
          value: g.done,
          max: g.total,
        }))}
        message={progress?.message}
      />

      <div className="flex justify-center pt-1">
        <Button
          type="button"
          variant={confirming ? "destructive" : "glass"}
          size="sm"
          disabled={cancelling || finished}
          onClick={() => {
            if (confirming) {
              setConfirming(false);
              onCancel();
            } else {
              setConfirming(true);
            }
          }}
        >
          {cancelling ? t.transfer.cancelling : confirming ? t.transfer.cancelConfirm : t.transfer.cancel}
        </Button>
      </div>
    </div>
  );
};
