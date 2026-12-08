import * as React from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import type { LucideIcon } from "lucide-react";
import { scaleVariants } from "@/lib/motion";
import { placeMenu, type Placement } from "@/lib/menuPlacement";
import { cn } from "@/lib/utils";

export type ContextMenuEntry =
  | { label: string; icon?: LucideIcon; onSelect: () => void; danger?: boolean; disabled?: boolean }
  | { separator: true };

/** The entries, or a function that picks them from the click (an empty list opens nothing). */
type Entries = ContextMenuEntry[] | ((e: React.MouseEvent) => ContextMenuEntry[]);

/** Closes whichever menu is open, so a second right-click never leaves two. */
let closeOpenMenu: (() => void) | null = null;

const ITEM = "[role=menuitem]:not(:disabled)";

interface PanelProps {
  at: { x: number; y: number };
  entries: ContextMenuEntry[];
  onClose: () => void;
}

const MenuPanel: React.FC<PanelProps> = ({ at, entries, onClose }) => {
  const ref = React.useRef<HTMLDivElement>(null);
  const returnTo = React.useRef(document.activeElement as HTMLElement | null);
  const [place, setPlace] = React.useState<Placement>({ left: at.x, top: at.y, originX: "left", originY: "top" });

  // Measured before paint (offset sizes ignore the pop-in scale), so the menu never shows at the wrong spot.
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setPlace(placeMenu(at, { w: el.offsetWidth, h: el.offsetHeight }, { w: window.innerWidth, h: window.innerHeight }));
    el.focus({ preventScroll: true });
  }, [at]);

  React.useEffect(() => {
    const inside = (e: Event) => !!ref.current?.contains(e.target as Node);
    const closeOutside = (e: Event) => {
      if (!inside(e)) onClose();
    };
    const closeAlways = () => onClose();
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("contextmenu", closeOutside, true);
    document.addEventListener("scroll", closeAlways, true);
    window.addEventListener("blur", closeAlways);
    window.addEventListener("resize", closeAlways);
    const back = returnTo.current;
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("contextmenu", closeOutside, true);
      document.removeEventListener("scroll", closeAlways, true);
      window.removeEventListener("blur", closeAlways);
      window.removeEventListener("resize", closeAlways);
      // Focus goes back to where it was unless the chosen action (a dialog) already took it elsewhere.
      if (back?.isConnected && document.activeElement === document.body) back.focus({ preventScroll: true });
    };
  }, [onClose]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>(ITEM) ?? []);
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (e.key === "ArrowDown") next = current < 0 ? 0 : (current + 1) % items.length;
    else if (e.key === "ArrowUp") next = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    } else if (e.key === "Tab") {
      e.preventDefault();
      onClose();
      return;
    }
    if (next === null) return;
    e.preventDefault();
    items[next]?.focus();
  };

  return createPortal(
    <motion.div
      ref={ref}
      role="menu"
      tabIndex={-1}
      variants={scaleVariants}
      initial="initial"
      animate="animate"
      exit="exit"
      onKeyDown={onKeyDown}
      // The menu is a React child of the element it was opened on: keep its clicks from reaching that element's handlers.
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{ position: "fixed", left: place.left, top: place.top, zIndex: 100000, transformOrigin: `${place.originY} ${place.originX}` }}
      className="min-w-44 max-w-72 rounded-xl border border-white/15 bg-slate-950/95 p-1 text-xs text-slate-200 shadow-2xl outline-none backdrop-blur-md"
    >
      {entries.map((entry, i) => {
        if ("separator" in entry) return <div key={i} role="separator" className="my-1 h-px bg-white/10" />;
        const Icon = entry.icon;
        return (
          <button
            key={i}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onMouseMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => {
              onClose();
              entry.onSelect();
            }}
            className={cn(
              "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left outline-none transition-colors disabled:pointer-events-none disabled:opacity-40",
              entry.danger ? "text-danger-400 focus:bg-danger-500/10" : "focus:bg-white/10",
            )}
          >
            {Icon ? <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <span className="w-3.5 shrink-0" />}
            <span className="min-w-0 flex-1 truncate">{entry.label}</span>
          </button>
        );
      })}
    </motion.div>,
    document.body,
  );
};

/**
 * Wraps what the right-click lands on (it adds no element to the layout). The nearest menu wins, and the browser's own
 * menu is replaced only when there is something to show.
 */
export const ContextMenu: React.FC<{ items: Entries; children: React.ReactNode }> = ({ items, children }) => {
  const [open, setOpen] = React.useState<{ x: number; y: number; entries: ContextMenuEntry[] } | null>(null);

  const close = React.useCallback(() => setOpen(null), []);

  React.useEffect(() => () => {
    if (closeOpenMenu === close) closeOpenMenu = null;
  }, [close]);

  const onContextMenu = (e: React.MouseEvent) => {
    const entries = typeof items === "function" ? items(e) : items;
    if (entries.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    closeOpenMenu?.();
    closeOpenMenu = close;
    setOpen({ x: e.clientX, y: e.clientY, entries });
  };

  return (
    <div style={{ display: "contents" }} onContextMenu={onContextMenu}>
      {children}
      <AnimatePresence>{open && <MenuPanel key="menu" at={open} entries={open.entries} onClose={close} />}</AnimatePresence>
    </div>
  );
};
