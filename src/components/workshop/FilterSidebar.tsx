import React, { useMemo, useState } from "react";
import { Check, RotateCcw } from "lucide-react";
import { motion } from "motion/react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Checkbox } from "@/components/ui/checkbox";
import { MultiSelect } from "@/components/ui/multi-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { WorkshopCategory, WorkshopSearchFilters } from "@/services/workshopService";
import { formatCategory } from "@/lib/plainMarkdown";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

export type Sort = NonNullable<WorkshopSearchFilters["sort"]>;
export type Env = NonNullable<WorkshopSearchFilters["environment"]>;

/** Group and item order of the Modrinth website; anything unlisted keeps the API order after these. */
const HEADER_ORDER = ["loaders", "categories", "features", "resolutions", "performance impact"];
const ITEM_ORDER: Record<string, string[]> = {
  resolutions: ["8x-", "16x", "32x", "48x", "64x", "128x", "256x", "512x+"],
  "performance impact": ["potato", "low", "medium", "high", "screenshot"],
};
const rank = (list: string[], key: string) => {
  const i = list.indexOf(key);
  return i < 0 ? list.length : i;
};

interface FilterSidebarProps {
  sort: Sort;
  onSort: (s: Sort) => void;
  /** Empty set means "any version". */
  gameVersions: Set<string>;
  onGameVersions: (v: Set<string>) => void;
  /** Release versions, offered by default. */
  mcVersions: string[];
  /** Every version including snapshots, offered when "show all versions" is ticked. */
  allVersions: string[];
  /** Environment filter is shown only when a handler is given (mods). */
  env?: Env | null;
  onEnv?: (e: Env | null) => void;
  categories: WorkshopCategory[];
  picked: Set<string>;
  onToggleCategory: (name: string) => void;
  onReset: () => void;
  hasActive: boolean;
  className?: string;
}

/** Modrinth-style filter column shared by the workshop and the modpack importer. */
export const FilterSidebar: React.FC<FilterSidebarProps> = ({
  sort,
  onSort,
  gameVersions,
  onGameVersions,
  mcVersions,
  allVersions,
  env,
  onEnv,
  categories,
  picked,
  onToggleCategory,
  onReset,
  hasActive,
  className,
}) => {
  const { t } = useI18n();
  const [showAll, setShowAll] = useState(false);
  const toggleShowAll = (on: boolean) => {
    setShowAll(on);
    // Hiding the snapshots must not leave them filtering invisibly.
    if (!on) onGameVersions(new Set([...gameVersions].filter((v) => mcVersions.includes(v))));
  };

  const sortOptions: [Sort, string][] = [
    ["relevance", t.workshopWin.sortRelevance],
    ["downloads", t.workshopWin.sortDownloads],
    ["follows", t.workshopWin.sortFollows],
    ["newest", t.workshopWin.sortNewest],
    ["updated", t.workshopWin.sortUpdated],
  ];
  const envOptions: [Env | null, string][] = [
    [null, t.workshopWin.envAny],
    ["client", t.workshopWin.envClient],
    ["server", t.workshopWin.envServer],
  ];

  const grouped = useMemo(() => {
    const groups = new Map<string, WorkshopCategory[]>();
    categories.forEach((c) => groups.set(c.header, [...(groups.get(c.header) ?? []), c]));
    return [...groups.entries()]
      .map(([h, items]) => [h, ITEM_ORDER[h] ? [...items].sort((a, b) => rank(ITEM_ORDER[h], a.name) - rank(ITEM_ORDER[h], b.name)) : items] as const)
      .sort((a, b) => rank(HEADER_ORDER, a[0]) - rank(HEADER_ORDER, b[0]));
  }, [categories]);

  return (
    <aside className={cn("flex w-60 shrink-0 flex-col border-r border-white/10 bg-slate-950/60", className)}>
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 px-4">
        <span className="text-xs font-bold text-slate-200">{t.workshopWin.filtersTitle}</span>
        {hasActive && (
          <motion.button
            type="button"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            whileTap={{ scale: 0.94 }}
            onClick={onReset}
            className="flex items-center gap-1 text-2xs text-slate-400 hover:text-white"
          >
            <RotateCcw className="h-3 w-3" />
            {t.workshopWin.clearFilters}
          </motion.button>
        )}
      </div>
      <ScrollArea className="min-h-0 flex-1" viewportClassName="space-y-5 p-4">
        <div className="space-y-1.5">
          <label htmlFor="filter-sort" className="text-xs font-semibold text-slate-300">{t.workshopWin.sortLabel}</label>
          <Select value={sort} onValueChange={(v) => onSort(v as Sort)}>
            <SelectTrigger id="filter-sort" className="h-8">
              <SelectValue>{sortOptions.find(([v]) => v === sort)?.[1]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {sortOptions.map(([v, label]) => (
                <SelectItem key={v} value={v}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <span id="filter-version" className="text-xs font-semibold text-slate-300">{t.workshopWin.mcVersionLabel}</span>
          <MultiSelect
            labelledBy="filter-version"
            placeholder={t.workshopWin.envAny}
            options={(showAll ? allVersions : mcVersions).map((v) => ({ value: v, label: v }))}
            value={gameVersions}
            onChange={onGameVersions}
          />
          <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-2xs text-slate-400 hover:text-slate-200">
            <Checkbox checked={showAll} onCheckedChange={toggleShowAll} />
            {t.workshopWin.showAllVersions}
          </label>
        </div>

        {onEnv && (
          <div role="group" aria-labelledby="filter-env" className="space-y-1.5">
            <span id="filter-env" className="text-xs font-semibold text-slate-300">{t.workshopWin.envLabel}</span>
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-black/30 p-1">
              {envOptions.map(([v, label]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => onEnv(v)}
                  className={cn(
                    "rounded-lg px-1 py-1.5 text-2xs font-semibold transition-colors",
                    env === v ? "bg-brand text-on-solid" : "text-slate-400 hover:bg-white/10 hover:text-white",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {grouped.map(([header, items]) => (
          <div role="group" aria-labelledby={`filter-${header}`} key={header} className="space-y-1.5">
            <span id={`filter-${header}`} className="text-xs font-semibold text-slate-300">
              {formatCategory(header, t.workshopTags.headers)}
            </span>
            {header === "loaders" ? (
              <MultiSelect
                labelledBy={`filter-${header}`}
                placeholder={t.workshopWin.envAny}
                options={items.map((c) => ({ value: c.name, label: formatCategory(c.name, t.workshopTags.tags) }))}
                value={new Set(items.filter((c) => picked.has(c.name)).map((c) => c.name))}
                onChange={(next) => items.forEach((c) => next.has(c.name) !== picked.has(c.name) && onToggleCategory(c.name))}
              />
            ) : (
              <div className="space-y-0.5">
                {items.map((c) => {
                  const on = picked.has(c.name);
                  return (
                    <button
                      key={c.name}
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      onClick={() => onToggleCategory(c.name)}
                      className={cn(
                        "flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-xs transition-colors",
                        on ? "bg-brand/15 font-semibold text-brand-light" : "text-slate-400 hover:bg-white/5 hover:text-slate-100",
                      )}
                    >
                      <span>{formatCategory(c.name, t.workshopTags.tags)}</span>
                      {on && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </ScrollArea>
    </aside>
  );
};
