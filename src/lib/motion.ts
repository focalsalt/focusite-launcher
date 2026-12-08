import type { Variants } from "motion/react";

// Shared motion. Rule: only the NEW content moves. It rises a few pixels from the side the user is heading
// to while fading in; the OLD content just fades out in place and fast. With AnimatePresence popLayout the
// two overlap briefly, and because the old one does not travel there is never a second, competing motion.
// `dir` is +1 when the user moves forward/down/right and -1 when moving back.
/** Tween durations in seconds. */
export const DURATION = { fast: 0.12, base: 0.15, slow: 0.2 } as const;
export const EASE = { enter: "easeOut", exit: "linear", inOut: "easeInOut" } as const;

const spring = (stiffness: number, damping: number, mass = 1) =>
  ({ type: "spring" as const, stiffness, damping, mass });

export const SPRING = spring(450, 35, 0.8);
/** Button hover / tap scale. */
export const SPRING_PRESS = spring(500, 25);
/** Switch knob. */
export const SPRING_TOGGLE = spring(600, 30);
export const SPRING_DIALOG = spring(450, 30);
export const SPRING_TOAST = spring(420, 34, 0.7);
/** Items that move or reorder: list rows, selection indicators. */
export const SPRING_LIST = spring(500, 36);
/** Side panels and drawers. */
export const SPRING_PANEL = spring(420, 40);

const FADE_IN = { duration: DURATION.slow, ease: EASE.enter };
const FADE_OUT = { duration: DURATION.fast, ease: EASE.exit };

const offset = (axis: "x" | "y", value: number) => (axis === "x" ? { x: value } : { y: value });

/** New content slides a short way in from the side the user is heading to; old content fades out in place. */
export function slideVariants(axis: "x" | "y", distance: number): Variants {
  return {
    initial: (dir: number) => ({ opacity: 0, ...offset(axis, dir * distance) }),
    animate: { opacity: 1, ...offset(axis, 0), transition: { ...SPRING, opacity: FADE_IN } },
    exit: { opacity: 0, transition: FADE_OUT },
  };
}

/** Pop-in for pages that are opened on top of the usual navigation (like the skin manager). */
export const scaleVariants: Variants = {
  initial: { opacity: 0, scale: 0.97 },
  animate: { opacity: 1, scale: 1, transition: { ...SPRING, opacity: FADE_IN } },
  exit: { opacity: 0, transition: FADE_OUT },
};

/** Something that appears and disappears in place (a button, a row of controls): fade only, nothing travels. */
export const fadeVariants: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: FADE_IN },
  exit: { opacity: 0, transition: FADE_OUT },
};
/** Spread onto a `motion` element to use `fadeVariants`. */
export const fadeProps = { variants: fadeVariants, initial: "initial", animate: "animate", exit: "exit" } as const;

/**
 * A list row that unfolds when added and folds away when removed, so the rows below follow it smoothly. The element must
 * clip (`overflow-hidden`) and carry its own spacing as padding (no margin), or the gap stays until it is gone. Wrap the
 * rows in `<AnimatePresence initial={false}>` so a list that is already there does not animate.
 */
export const collapseVariants: Variants = {
  initial: { opacity: 0, height: 0 },
  animate: { opacity: 1, height: "auto", transition: { height: SPRING_LIST, opacity: FADE_IN } },
  exit: { opacity: 0, height: 0, transition: FADE_OUT },
};
