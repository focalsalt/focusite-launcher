import { useEffect, useRef, useState } from "react";
import { listenSafe } from "@/lib/listenSafe";
import { type Install, type InstanceProvisionProgress, recordInstall } from "@/lib/progress";

/**
 * Every running install, and which one the progress window shows. The window opens by itself only for an
 * instance the user pressed Play on; closing it leaves the install running.
 */
export function useInstallProgress(launchingIds: Record<string, boolean>, onFinishedHidden: (id: string) => void) {
  const [installs, setInstalls] = useState<Record<string, Install>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  // Read by the long-lived listener.
  const latest = useRef({ installs, openId, launchingIds, onFinishedHidden });
  latest.current = { ...latest.current, openId, launchingIds, onFinishedHidden };

  const apply = (next: Record<string, Install>) => {
    latest.current.installs = next;
    setInstalls(next);
    setOpenId((id) => (id && next[id] ? id : null));
  };

  useEffect(
    () =>
      listenSafe<InstanceProvisionProgress>("instance-install-progress", ({ payload }) => {
        const { installs: current, launchingIds, openId, onFinishedHidden } = latest.current;
        const id = payload.instance_id;
        const isNew = !current[id] || current[id].progress.step === "done";
        apply(recordInstall(current, payload));
        if (payload.step === "done") {
          if (openId !== id) onFinishedHidden(id);
          // Held briefly so the full bar is seen.
          setTimeout(() => {
            const now = latest.current.installs;
            if (now[id]?.progress.step !== "done") return;
            const { [id]: _finished, ...rest } = now;
            apply(rest);
          }, 600);
        } else if (payload.step !== "error" && isNew && launchingIds[id]) {
          setOpenId(id);
        }
      }),
    [],
  );

  return { installs, openId, open: setOpenId, close: () => setOpenId(null) };
}
