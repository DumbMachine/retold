import type { PointerEvent as ReactPointerEvent, RefObject } from "react";

/**
 * Dragging a sheet down by its top row puts it away. The handler goes on the row; the sheet is what moves.
 * A press that does not move is still a press on whatever button is under it. A drag past `far` pixels,
 * or a quick flick, calls `onAway`; anything less springs back.
 */
export function dragDown(sheet: RefObject<HTMLElement | null>, onAway: () => void, far = 130): (event: ReactPointerEvent<HTMLElement>) => void {
  return (down) => {
    if (down.button !== 0) return;
    const from = down.clientY;
    const began = down.timeStamp;
    const id = down.pointerId;
    let by = 0;
    const move = (event: PointerEvent) => {
      if (event.pointerId !== id || !sheet.current) return;
      const next = Math.max(0, event.clientY - from);
      if (by === 0 && next < 8) return;
      by = next;
      sheet.current.style.transition = "none";
      sheet.current.style.transform = `translateY(${by}px)`;
    };
    const end = (event: PointerEvent) => {
      if (event.pointerId !== id) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      const node = sheet.current;
      if (!node || by === 0) return;
      // The press that ends a drag is not a press on the button it began on.
      const swallow = (click: MouseEvent) => {
        click.stopPropagation();
        click.preventDefault();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      const speed = by / Math.max(1, event.timeStamp - began);
      node.style.transition = "";
      if (event.type === "pointerup" && (by > far || (by > 30 && speed > 0.5))) {
        // It goes the rest of the way down from where the finger left it.
        node.style.transform = "translateY(100%)";
        window.setTimeout(onAway, 190);
      } else node.style.transform = "";
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
}
