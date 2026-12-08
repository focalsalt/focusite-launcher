import React from "react";
import { clearInstanceAction, useInstanceAction } from "@/lib/instanceActions";
import { useLastValue } from "@/lib/useExitMount";
import { DuplicateInstanceDialog } from "./DuplicateInstanceDialog";
import { DeleteInstanceDialog } from "./detail/DeleteInstanceDialog";
import { ExportInstanceDialog } from "./ExportInstanceDialog";
import type { MinecraftInstance } from "@/types/navigation";

interface InstanceActionHostProps {
  onDuplicated: (copy: MinecraftInstance) => void;
  onDeleted: (id: string) => void;
}

/**
 * The dialogs behind the instance right-click menus (copy, delete, export). Mounted once, so the sidebar can open them
 * on any page.
 */
export const InstanceActionHost: React.FC<InstanceActionHostProps> = ({ onDuplicated, onDeleted }) => {
  const request = useInstanceAction();
  // Kept after closing, so the dialog can play its exit animation.
  const shown = useLastValue(request);
  if (!shown) return null;
  const { instance } = shown;
  return (
    <>
      <DuplicateInstanceDialog
        instance={request?.kind === "duplicate" ? instance : null}
        onClose={clearInstanceAction}
        onDuplicated={onDuplicated}
      />
      <DeleteInstanceDialog
        instance={instance}
        open={request?.kind === "delete"}
        onOpenChange={(open) => !open && clearInstanceAction()}
        onDeleted={() => onDeleted(instance.id)}
      />
      <ExportInstanceDialog
        isOpen={request?.kind === "export"}
        onClose={clearInstanceAction}
        instanceId={instance.id}
        instanceName={instance.name}
      />
    </>
  );
};
