import React from "react";
import { Loader2 } from "lucide-react";
import { Tip } from "@/components/ui/tooltip";

/** Percentage ring of a running install; a spinner while there is nothing to count. */
export const InstallRing: React.FC<{ percent: number | null; label: string; onClick: () => void }> = ({ percent, label, onClick }) => {
  const rounded = percent === null ? null : Math.round(percent);
  return (
    <Tip label={label} className="absolute right-3 top-1/2 -translate-y-1/2">
      <button type="button" onClick={onClick} aria-label={label} className="relative flex h-8 w-8 items-center justify-center rounded-full text-brand-light hover:bg-white/10">
        {rounded === null ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <>
            <svg viewBox="0 0 36 36" className="absolute inset-0.5 -rotate-90" aria-hidden>
              <circle cx="18" cy="18" r="16" fill="none" strokeWidth="3" className="stroke-white/10" />
              <circle cx="18" cy="18" r="16" fill="none" strokeWidth="3" stroke="currentColor" pathLength="100" strokeDasharray={`${rounded} 100`} />
            </svg>
            <span className="font-mono text-3xs text-slate-200">{rounded}</span>
          </>
        )}
      </button>
    </Tip>
  );
};
