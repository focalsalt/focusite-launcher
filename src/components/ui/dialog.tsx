import * as React from "react";
import { motion, AnimatePresence, type HTMLMotionProps } from "motion/react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { DURATION, SPRING_DIALOG } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n";
import { useFocusTrap } from "@/hooks/useFocusTrap";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preventBackdropClose?: boolean;
  /** Whether Escape closes it. Follows `preventBackdropClose` unless set, so a dialog can block only the backdrop. */
  closeOnEscape?: boolean;
  children: React.ReactNode;
}

/** Id that `DialogTitle` takes, so the dialog is named after it. */
const DialogTitleId = React.createContext<string | undefined>(undefined);

export const Dialog: React.FC<DialogProps> = ({
  open,
  onOpenChange,
  preventBackdropClose = false,
  closeOnEscape = !preventBackdropClose,
  children,
}) => {
  const ref = React.useRef<HTMLDivElement>(null);
  const titleId = React.useId();
  useFocusTrap(ref, open, closeOnEscape ? () => onOpenChange(false) : undefined);

  // Portal to <body> so an ancestor transform (page transitions) or scroll container can't
  // become the containing block of the `fixed` overlay.
  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          className="fixed inset-x-0 bottom-0 top-9 z-50 flex items-center justify-center p-4 outline-none"
        >
          {/* Backdrop with Motion Fade (strictly below top-9 WindowBar) */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: DURATION.base }}
            onClick={() => {
              if (!preventBackdropClose) {
                onOpenChange(false);
              }
            }}
            className="fixed inset-x-0 bottom-0 top-9 bg-scrim/60 backdrop-blur-sm"
          />

          {/* Modal Content with Motion Zoom & Spring */}
          <DialogTitleId.Provider value={titleId}>{children}</DialogTitleId.Provider>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export interface DialogContentProps
  extends Omit<HTMLMotionProps<"div">, "ref" | "children"> {
  children?: React.ReactNode;
  onClose?: () => void;
}

export const DialogContent = React.forwardRef<
  HTMLDivElement,
  DialogContentProps
>(({ className, children, onClose, ...props }, ref) => {
  const { t } = useI18n();
  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, scale: 0.95, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      // Tween out: a spring's settle tail keeps the invisible overlay mounted, blocking clicks for ~0.5s.
      exit={{ opacity: 0, scale: 0.95, y: 8, transition: { duration: DURATION.base } }}
      transition={SPRING_DIALOG}
      className={cn(
        "relative z-10 w-full max-w-md max-h-full overflow-y-auto rounded-2xl border border-white/15 bg-slate-900 p-6 shadow-2xl space-y-4",
        className
      )}
      {...props}
    >
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label={t.common.close}
          className="absolute right-4 top-4 rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-slate-200 transition-colors"
        >
          <X className="h-4 w-4" />
        </button>
      )}
      {children}
    </motion.div>
  );
});
DialogContent.displayName = "DialogContent";

export const DialogHeader: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  ...props
}) => (
  <div
    className={cn("flex flex-col space-y-1.5 text-left", className)}
    {...props}
  />
);

export const DialogTitle: React.FC<React.HTMLAttributes<HTMLHeadingElement>> = ({
  className,
  ...props
}) => (
  <h3
    id={React.useContext(DialogTitleId)}
    className={cn("text-lg font-bold tracking-tight text-slate-100", className)}
    {...props}
  />
);

export const DialogDescription: React.FC<
  React.HTMLAttributes<HTMLParagraphElement>
> = ({ className, ...props }) => (
  <p className={cn("text-xs text-slate-400", className)} {...props} />
);

export const DialogFooter: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  ...props
}) => (
  <div
    className={cn(
      "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2 pt-2",
      className
    )}
    {...props}
  />
);
