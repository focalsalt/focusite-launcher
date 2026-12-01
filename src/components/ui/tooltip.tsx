import { DURATION, EASE } from "@/lib/motion";
import * as React from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence, type HTMLMotionProps } from "motion/react";
import { cn } from "@/lib/utils";

interface TooltipContextType {
  open: boolean;
  setOpen: (open: boolean) => void;
  delayDuration: number;
  triggerRect: DOMRect | null;
  setTriggerRect: (rect: DOMRect | null) => void;
}

const TooltipContext = React.createContext<TooltipContextType | null>(null);

export interface TooltipProviderProps {
  children: React.ReactNode;
  delayDuration?: number;
}

export const TooltipProvider: React.FC<TooltipProviderProps> = ({
  children,
}) => {
  return <>{children}</>;
};

export interface TooltipProps {
  children: React.ReactNode;
  delayDuration?: number;
  className?: string;
}

export const Tooltip: React.FC<TooltipProps> = ({
  children,
  delayDuration = 200,
  className,
}) => {
  const [open, setOpen] = React.useState<boolean>(false);
  const [triggerRect, setTriggerRect] = React.useState<DOMRect | null>(null);

  return (
    <TooltipContext.Provider
      value={{ open, setOpen, delayDuration, triggerRect, setTriggerRect }}
    >
      <div className={cn("relative inline-flex", className)}>{children}</div>
    </TooltipContext.Provider>
  );
};

export interface TooltipTriggerProps
  extends React.HTMLAttributes<HTMLDivElement> {
  asChild?: boolean;
}

export const TooltipTrigger = React.forwardRef<
  HTMLDivElement,
  TooltipTriggerProps
>(({ className, children, asChild: _asChild, ...props }, forwardedRef) => {
  const ctx = React.useContext(TooltipContext);
  const internalRef = React.useRef<HTMLDivElement | null>(null);
  const timeoutRef = React.useRef<number | null>(null);

  if (!ctx) {
    throw new Error("TooltipTrigger must be used within a Tooltip");
  }

  const setRefs = React.useCallback(
    (node: HTMLDivElement | null) => {
      internalRef.current = node;
      if (typeof forwardedRef === "function") {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    },
    [forwardedRef]
  );

  // Measure the real child: the wrapper collapses (or sits elsewhere) when the child is absolutely
  // positioned or transformed.
  const measure = () => {
    const node = internalRef.current;
    if (!node) return null;
    return (node.firstElementChild ?? node).getBoundingClientRect();
  };

  const updateRectAndOpen = () => {
    const rect = measure();
    if (rect) ctx.setTriggerRect(rect);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = window.setTimeout(() => {
      const r = measure();
      if (r) ctx.setTriggerRect(r);
      ctx.setOpen(true);
    }, ctx.delayDuration);
  };

  const close = React.useCallback(() => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    ctx.setOpen(false);
  }, [ctx]);

  // mouseleave is not delivered when the trigger moves, re-renders or is covered, so while the
  // tooltip is open we also watch the pointer globally and close as soon as it is outside.
  React.useEffect(() => {
    if (!ctx.open) return;
    const onMove = (e: PointerEvent) => {
      const node = internalRef.current;
      if (!node || !node.isConnected || !node.contains(e.target as Node)) close();
    };
    const onAny = () => close();
    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("pointerdown", onAny, true);
    document.addEventListener("scroll", onAny, true);
    window.addEventListener("blur", onAny);
    document.addEventListener("keydown", onAny, true);
    return () => {
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("pointerdown", onAny, true);
      document.removeEventListener("scroll", onAny, true);
      window.removeEventListener("blur", onAny);
      document.removeEventListener("keydown", onAny, true);
    };
  }, [ctx.open, close]);

  // Follow the trigger while open (layout animations, hover scaling, page transitions move it).
  React.useEffect(() => {
    if (!ctx.open) return;
    let raf = 0;
    const tick = () => {
      const r = measure();
      const prev = ctx.triggerRect;
      if (r && (!prev || r.left !== prev.left || r.top !== prev.top || r.width !== prev.width || r.height !== prev.height)) {
        ctx.setTriggerRect(r);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.open, ctx.triggerRect]);

  React.useEffect(
    () => () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    },
    []
  );

  return (
    <div
      ref={setRefs}
      onMouseEnter={updateRectAndOpen}
      onMouseLeave={close}
      onFocus={(e) => {
        // Only keyboard focus opens the tooltip; a click-focused button must not re-open it.
        if ((e.target as HTMLElement).matches?.(":focus-visible")) updateRectAndOpen();
      }}
      onBlur={close}
      className={cn("inline-flex", className)}
      {...props}
    >
      {children}
    </div>
  );
});
TooltipTrigger.displayName = "TooltipTrigger";

export interface TooltipContentProps
  extends Omit<HTMLMotionProps<"div">, "ref"> {
  side?: "top" | "bottom";
  sideOffset?: number;
}

export const TooltipContent = React.forwardRef<
  HTMLDivElement,
  TooltipContentProps
>(({ className, side = "top", sideOffset = 8, children, style, ...props }, ref) => {
  const ctx = React.useContext(TooltipContext);
  const [mounted, setMounted] = React.useState<boolean>(false);
  const [width, setWidth] = React.useState<number>(0);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const setRefs = React.useCallback(
    (node: HTMLDivElement | null) => {
      if (node) setWidth(node.offsetWidth);
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref]
  );

  if (!ctx || !mounted || typeof document === "undefined") {
    return null;
  }

  const { open, triggerRect } = ctx;

  let top = 0;
  let left = 0;
  let placeBottom = side === "bottom";

  if (triggerRect) {
    const vw = window.innerWidth;

    // Flip below the trigger only when there is no room above (the tip is about 32px tall).
    if (triggerRect.top < 48) {
      placeBottom = true;
    } else if (placeBottom && triggerRect.bottom + sideOffset + 48 > window.innerHeight) {
      // Requested below but the window ends there.
      placeBottom = false;
    }

    if (placeBottom) {
      top = triggerRect.bottom + sideOffset;
    } else {
      top = triggerRect.top - sideOffset;
    }

    // 水平置中於 Trigger，並限制邊距防止超出視窗
    const rawCenter = triggerRect.left + triggerRect.width / 2;
    // Keep the whole tip inside the viewport using its measured width (a fixed 140px guess pushed
    // short tips far away from their button).
    const half = width / 2 + 8;
    left = Math.max(half, Math.min(vw - half, rawCenter));
  }

  return createPortal(
    <AnimatePresence>
      {open && triggerRect && (
        <motion.div
          ref={setRefs}
          // Centering uses motion's own `x` (not style.transform): motion builds the whole transform
          // from its values, so a CSS translateX would be overwritten and the tip would sit off-centre.
          initial={{
            opacity: 0,
            scale: 0.95,
            x: "-50%",
            y: placeBottom ? -4 : 4,
          }}
          animate={{
            opacity: 1,
            scale: 1,
            x: "-50%",
            y: 0,
          }}
          exit={{
            opacity: 0,
            scale: 0.95,
            x: "-50%",
          }}
          transition={{ duration: DURATION.base, ease: EASE.enter }}
          style={{
            position: "fixed",
            top: placeBottom ? top : undefined,
            bottom: placeBottom ? undefined : window.innerHeight - top,
            left,
            // Without this a fixed box near the right edge shrinks to the remaining width and wraps early.
            width: "max-content",
            zIndex: 99999,
            ...style,
          }}
          className={cn(
            "pointer-events-none rounded-xl border border-white/15 bg-slate-950/95 px-2.5 py-1.5 text-xs text-slate-200 shadow-2xl backdrop-blur-md max-w-[340px]",
            className
          )}
          {...props}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
});
TooltipContent.displayName = "TooltipContent";

export interface TipProps {
  /** Tooltip text; without it the children render untouched. */
  label?: React.ReactNode;
  side?: "top" | "bottom";
  /** Applied to the wrapper, e.g. to keep an absolutely positioned or full-width child working. */
  className?: string;
  children: React.ReactNode;
}

/** Tooltip + trigger + content in one: wrap any element to give it a hover/focus tip. */
export const Tip: React.FC<TipProps> = ({ label, side, className, children }) =>
  label ? (
    <Tooltip className={className}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  ) : (
    <>{children}</>
  );
