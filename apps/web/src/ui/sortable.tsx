/**
 * Sortable: rows that can be put in another order by a handle at their left. The handle is pressed and dragged,
 * with a finger or a mouse; the row follows, the others make room, and letting go settles it. The queue and a
 * hand-made playlist use it. A row's menu should still offer Move up and Move down, for whoever cannot drag.
 *
 *   <Sortable items={tracks} keyOf={(t) => t.id} nameOf={(t) => t.title}
 *             onArrange={(item, slot) => move(item, slot)} render={(item, index) => <TrackRow … />} />
 *
 * Props: items, keyOf(item), nameOf(item) for the handle's label, onArrange(item, slot) with the slot the item
 * was dropped at (0 is first), render(item, index). With one item there is nothing to arrange and no handle.
 */
import { GripVertical } from "lucide-react";
import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import { cn } from "cn";

export function Sortable<T>({
  items,
  keyOf,
  nameOf,
  onArrange,
  render,
}: {
  readonly items: readonly T[];
  readonly keyOf: (item: T) => string;
  readonly nameOf: (item: T) => string;
  readonly onArrange: (item: T, slot: number) => void;
  readonly render: (item: T, index: number) => ReactNode;
}) {
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  const [drag, setDrag] = useState<{ readonly from: number; readonly by: number; readonly to: number; readonly size: number } | null>(null);

  function begin(index: number, down: ReactPointerEvent<HTMLButtonElement>) {
    if (down.button !== 0) return;
    down.preventDefault();
    down.stopPropagation();
    const id = down.pointerId;
    const from = down.clientY;
    const tops = rows.current.slice(0, items.length).map((node) => node?.getBoundingClientRect() ?? null);
    const size = tops[index]?.height ?? 56;
    let to = index;
    setDrag({ from: index, by: 0, to, size });
    const move = (event: PointerEvent) => {
      if (event.pointerId !== id) return;
      const by = event.clientY - from;
      const own = tops[index];
      const middle = own ? own.top + own.height / 2 + by : 0;
      to = index;
      tops.forEach((rect, at) => {
        if (!rect || at === index) return;
        const centre = rect.top + rect.height / 2;
        if (at < index && middle < centre) to = Math.min(to, at);
        if (at > index && middle > centre) to = Math.max(to, at);
      });
      setDrag({ from: index, by, to, size });
    };
    const end = (event: PointerEvent) => {
      if (event.pointerId !== id) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      setDrag(null);
      const item = items[index];
      if (event.type === "pointerup" && item !== undefined && to !== index) onArrange(item, to);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  return (
    <div data-ui="sortable">
      {items.map((item, index) => {
        const lifted = drag?.from === index;
        const shift = !drag || lifted ? 0 : drag.from < index && index <= drag.to ? -drag.size : drag.to <= index && index < drag.from ? drag.size : 0;
        return (
          <div
            key={keyOf(item)}
            ref={(node) => {
              rows.current[index] = node;
            }}
            className={cn("relative flex items-center", lifted ? "z-10 rounded-lg bg-card shadow-lg" : drag ? "transition-transform duration-150" : "")}
            style={lifted ? { transform: `translateY(${drag.by}px)` } : shift ? { transform: `translateY(${shift}px)` } : undefined}
          >
            {items.length > 1 ? (
              <button
                type="button"
                aria-label={`Drag to reorder ${nameOf(item)}`}
                title="Drag to reorder"
                data-ui="drag-handle"
                className="grid h-11 w-7 shrink-0 cursor-grab touch-none place-items-center text-muted-foreground/70 active:cursor-grabbing"
                onPointerDown={(event) => begin(index, event)}
              >
                <GripVertical className="size-4" aria-hidden="true" />
              </button>
            ) : null}
            <div className="min-w-0 flex-1">{render(item, index)}</div>
          </div>
        );
      })}
    </div>
  );
}
