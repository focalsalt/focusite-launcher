import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { CheckSquare, Power, PowerOff, RefreshCw, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tip } from "@/components/ui/tooltip";
import { SPRING_DIALOG } from "@/lib/motion";
import { useI18n } from "@/i18n";

/** Id of the element the page provides for the bar to sit in. */
export const SELECTION_SLOT_ID = "selection-slot";

/** Lets the page know whether a bar is showing, so it can keep its scroll fade off the bar. */
export const SelectionPresence = createContext<(shown: boolean) => void>(() => {});

/** Which rows are ticked while the list is in select mode. */
export function useFileSelection() {
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const toggle = useCallback((name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  }, []);
  const start = useCallback(() => setSelecting(true), []);
  const stop = useCallback(() => {
    setSelecting(false);
    setSelected(new Set());
  }, []);
  const setAll = useCallback((names: string[]) => setSelected(new Set(names)), []);
  return { selecting, selected, toggle, start, stop, setAll };
}

/** The header button every list shares: enters select mode, and leaves it again. Hidden for an empty list. */
export const SelectButton: React.FC<{ selecting: boolean; hasItems: boolean; onStart: () => void; onStop: () => void }> = ({
  selecting,
  hasItems,
  onStart,
  onStop,
}) => {
  const { t } = useI18n();
  if (!selecting && !hasItems) return null;
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={selecting ? onStop : onStart}
      className="text-xs h-8 border-white/10 bg-white/5 hover:bg-white/10"
    >
      {selecting ? <X className="h-3.5 w-3.5 mr-1.5" /> : <CheckSquare className="h-3.5 w-3.5 mr-1.5" />}
      {selecting ? t.common.cancel : t.selection.select}
    </Button>
  );
};

interface SelectionBarProps {
  /** Select mode is on; the bar slides in and out with it. */
  open: boolean;
  count: number;
  total: number;
  onSelectAll: (all: boolean) => void;
  onCancel: () => void;
  /** Omitted for lists whose entries cannot be switched off. */
  onEnable?: () => void;
  onDisable?: () => void;
  /** Only for lists whose entries can be checked for newer versions. */
  onCheckUpdates?: () => void | Promise<void>;
  /** Why checking for updates is off right now. */
  updatesLockedHint?: string;
  onDelete: () => void | Promise<void>;
  /** Why deleting is off right now (shown as a hint); omitted when deleting is allowed. */
  deleteLockedHint?: string;
}

/** Actions for the ticked rows, pinned to the bottom of the page. */
export const SelectionBar: React.FC<SelectionBarProps> = ({
  open,
  count,
  total,
  onSelectAll,
  onCancel,
  onEnable,
  onDisable,
  onCheckUpdates,
  updatesLockedHint,
  onDelete,
  deleteLockedHint,
}) => {
  const { t } = useI18n();
  const setPresence = useContext(SelectionPresence);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [checking, setChecking] = useState(false);
  // Leaving select mode clears the ticks at once; the bar keeps showing the last numbers while it slides out.
  const last = useRef({ count, total });
  if (open) last.current = { count, total };
  const shown = last.current;
  const none = shown.count === 0;

  useEffect(() => {
    setPresence(open);
    return () => setPresence(false);
  }, [open, setPresence]);

  const runCheck = async () => {
    setChecking(true);
    try {
      await onCheckUpdates?.();
    } finally {
      setChecking(false);
    }
  };

  const runDelete = async () => {
    setDeleting(true);
    try {
      await onDelete();
    } finally {
      setDeleting(false);
      setConfirming(false);
    }
  };

  const slot = document.getElementById(SELECTION_SLOT_ID);
  if (!slot) return null;

  // Rendered into the page's slot so it sits at the bottom of the page whatever the tab or list length.
  return createPortal(
    <>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={SPRING_DIALOG}
            className="flex items-center justify-between gap-3 border-t border-white/10 bg-slate-900/95 px-6 py-3 backdrop-blur"
          >
            <div className="flex items-center gap-3 text-xs text-slate-300">
              <span>{t.selection.selectedCount(shown.count)}</span>
              <button
                type="button"
                onClick={() => onSelectAll(shown.count !== shown.total)}
                className="text-brand-light hover:underline"
              >
                {shown.count === shown.total ? t.selection.clearAll : t.selection.selectAll}
              </button>
            </div>
            <div className="flex items-center gap-2">
              {onEnable && (
                <Button variant="outline" size="sm" disabled={none} onClick={onEnable} className="h-8 border-white/10 bg-white/5 text-xs hover:bg-white/10">
                  <Power className="mr-1.5 h-3.5 w-3.5" />
                  {t.selection.enable}
                </Button>
              )}
              {onDisable && (
                <Button variant="outline" size="sm" disabled={none} onClick={onDisable} className="h-8 border-white/10 bg-white/5 text-xs hover:bg-white/10">
                  <PowerOff className="mr-1.5 h-3.5 w-3.5" />
                  {t.selection.disable}
                </Button>
              )}
              {onCheckUpdates && (
                <Tip label={updatesLockedHint}>
                  {/* A disabled button gets no pointer events; pointer-events-none lets the Tip wrapper see the hover. */}
                  <Button variant="outline" size="sm" disabled={none || checking || !!updatesLockedHint} onClick={() => void runCheck()} className={`h-8 border-white/10 bg-white/5 text-xs hover:bg-white/10 ${updatesLockedHint ? "pointer-events-none" : ""}`}>
                    <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} />
                    {checking ? t.selection.updatesChecking : t.selection.checkUpdates}
                  </Button>
                </Tip>
              )}
              <span title={deleteLockedHint}>
                <Button variant="outline" size="sm" disabled={none || !!deleteLockedHint} onClick={() => setConfirming(true)} className="h-8 border-danger-500/30 bg-danger-500/10 text-xs text-danger-300 hover:bg-danger-500/20">
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  {t.selection.delete}
                </Button>
              </span>
              <Tip label={t.common.cancel}>
                <Button variant="ghost" size="sm" onClick={onCancel} aria-label={t.common.cancel} className="h-8 text-slate-400 hover:text-white">
                  <X className="h-3.5 w-3.5" />
                </Button>
              </Tip>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <Dialog open={confirming} onOpenChange={(o) => !o && !deleting && setConfirming(false)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t.selection.deleteTitle(shown.count)}</DialogTitle>
          </DialogHeader>
          <p className="text-xs leading-relaxed text-slate-300">{t.selection.deleteBody}</p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" disabled={deleting} onClick={() => setConfirming(false)} className="text-xs text-slate-400 hover:text-white">
              {t.common.cancel}
            </Button>
            <Button size="sm" disabled={deleting} onClick={runDelete} className="bg-danger-600 text-xs font-semibold text-on-solid hover:bg-danger-700">
              {t.selection.delete}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>,
    slot,
  );
};
