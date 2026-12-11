import React from "react";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

/** Where the workshop reads projects from. Add an entry here when another source is supported. */
export const WORKSHOP_SOURCES = [{ id: "modrinth", label: "Modrinth" }] as const;
export type WorkshopSourceId = (typeof WORKSHOP_SOURCES)[number]["id"];

/** Source tabs shown in the window bar. */
export const SourceSwitch: React.FC<{ value: WorkshopSourceId; onChange: (id: WorkshopSourceId) => void }> = ({ value, onChange }) => {
  const { t } = useI18n();
  return (
    <div role="tablist" aria-label={t.workshopWin.sourceLabel} className="flex items-center gap-0.5 rounded-lg bg-white/5 p-0.5">
      {WORKSHOP_SOURCES.map((s) => (
        <button
          key={s.id}
          type="button"
          role="tab"
          tabIndex={-1}
          aria-selected={value === s.id}
          onClick={() => onChange(s.id)}
          className={cn(
            "rounded-md px-2.5 py-0.5 text-2xs font-semibold transition-colors",
            value === s.id ? "bg-brand text-on-solid" : "text-slate-400 hover:text-slate-200",
          )}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
};
