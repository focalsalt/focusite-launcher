import { Skeleton } from "@/components/ui/skeleton";

/** Placeholder with the same layout as `ProjectRow`, so results replace it without a jump. */
export function ProjectRowSkeleton() {
  return (
    <div className="flex w-full items-start gap-3 rounded-xl border border-white/5 bg-white/[0.02] p-3">
      <Skeleton className="h-14 w-14 shrink-0 rounded-xl" />
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-2/3" />
        <div className="flex gap-1.5 pt-0.5">
          <Skeleton className="h-4 w-14 rounded-full" />
          <Skeleton className="h-4 w-12 rounded-full" />
        </div>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <Skeleton className="h-3 w-10" />
        <Skeleton className="h-3 w-8" />
      </div>
    </div>
  );
}
