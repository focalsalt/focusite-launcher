export interface Point {
  x: number;
  y: number;
}
export interface Size {
  w: number;
  h: number;
}
export interface Placement {
  left: number;
  top: number;
  /** Side of the menu that stays at the pointer, so the pop-in grows away from it. */
  originX: "left" | "right";
  originY: "top" | "bottom";
}

/** `v` kept within [min, max]; when the range is empty (nothing fits) `min` wins. */
const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

/** Where a menu of `menu` size opens for a click at `at`: below-right of it, flipped to the other side when it would not fit. */
export function placeMenu(at: Point, menu: Size, view: Size, margin = 8): Placement {
  const flipX = at.x + menu.w + margin > view.w;
  const flipY = at.y + menu.h + margin > view.h;
  return {
    left: clamp(flipX ? at.x - menu.w : at.x, margin, view.w - menu.w - margin),
    top: clamp(flipY ? at.y - menu.h : at.y, margin, view.h - menu.h - margin),
    originX: flipX ? "right" : "left",
    originY: flipY ? "bottom" : "top",
  };
}
