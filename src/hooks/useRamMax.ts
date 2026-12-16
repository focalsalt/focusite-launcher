import { useEffect, useState } from "react";
import { instanceService } from "@/services/instanceService";
import { RAM_FALLBACK_MAX, ramLimit } from "@/lib/systemMemory";

/** The largest selectable max heap on this machine. */
export function useRamMax(): number {
  const [max, setMax] = useState(RAM_FALLBACK_MAX);
  useEffect(() => {
    instanceService
      .getSystemMemoryMb()
      .then((mb) => mb > 0 && setMax(ramLimit(mb)))
      .catch(() => {});
  }, []);
  return max;
}
