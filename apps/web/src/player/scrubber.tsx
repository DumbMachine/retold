import { useRef, useState } from "react";

import { useMarks } from "@/player/marks";
import { cn } from "cn";

/**
 * The one scrubber: how far in, and where each visual begins. The line is cut at every scene, the
 * part under the pointer swells, and a tip says which scene is there and at what time. The audio
 * moves when the pointer is let go, to the place pressed and not to the start of the scene.
 * The arrow keys are the player's own, on every page, so none are handled here.
 *
 * Scrubber({ ratio, duration, onSeek, onHold?, thumb?, className? })
 */
export function Scrubber({
  ratio: live,
  duration,
  onSeek,
  onHold,
  thumb,
  className,
}: {
  /** How far in the audio is, from 0 to 1. */
  readonly ratio: number;
  readonly duration: number;
  readonly onSeek: (ratio: number) => void;
  /** The place being dragged to, and null when it is let go. */
  readonly onHold?: (ratio: number | null) => void;
  /** Always show the thumb, for a finger. */
  readonly thumb?: boolean;
  readonly className?: string;
}) {
  const marks = useMarks();
  const bar = useRef<HTMLDivElement>(null);
  const [held, setHeldState] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const known = duration > 0;
  const ratio = held ?? live;
  const pointed = known ? (held ?? over) : null;
  const parts = partsOf(marks);
  const partAt = (place: number) => Math.max(0, parts.findLastIndex((part) => part.from <= place));
  const lit = pointed === null ? -1 : partAt(pointed);
  const now = parts[partAt(ratio)];

  const setHeld = (next: number | null) => {
    setHeldState(next);
    onHold?.(next);
  };
  const at = (clientX: number): number => {
    const rect = bar.current?.getBoundingClientRect();
    return rect && rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0;
  };

  return (
    <div
      ref={bar}
      role="slider"
      tabIndex={0}
      data-ui="scrubber"
      aria-label="Place in this item"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(ratio * duration)}
      aria-valuetext={`${clockOf(ratio * duration)} of ${clockOf(duration)}${now?.title ? `, ${now.title}` : ""}`}
      className={cn("group relative touch-none rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/40", known && "cursor-pointer", className)}
      onPointerDown={(event) => {
        if (!known || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setHeld(at(event.clientX));
      }}
      onPointerMove={(event) => {
        if (held !== null) setHeld(at(event.clientX));
        if (event.pointerType !== "touch") setOver(at(event.clientX));
      }}
      onPointerUp={(event) => {
        if (held === null) return;
        onSeek(at(event.clientX));
        setHeld(null);
      }}
      onPointerCancel={() => {
        setHeld(null);
        setOver(null);
      }}
      onPointerLeave={() => setOver(null)}
    >
      {parts.map((part, index) => {
        const last = index === parts.length - 1;
        const filled = Math.min(1, Math.max(0, (ratio - part.from) / (part.to - part.from)));
        return (
          <span
            key={index}
            data-ui="scrub-part"
            className={cn(
              "absolute top-1/2 -translate-y-1/2 overflow-hidden rounded-[2px] bg-line transition-[height] duration-100",
              thumb ? "h-2.5" : "h-2",
              index === lit && (thumb ? "h-3.5" : "h-3"),
              index === 0 && "rounded-l-full",
              last && "rounded-r-full",
            )}
            style={{ left: `${part.from * 100}%`, width: `calc(${(part.to - part.from) * 100}% - ${last ? 0 : GAP_PX}px)` }}
          >
            <span className="block h-full bg-pen" style={{ width: `${filled * 100}%` }} />
          </span>
        );
      })}
      {known ? (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-pen bg-card transition-[scale,opacity]",
            thumb ? "size-5 shadow-[0_2px_0_var(--pen-lip)]" : "size-4 opacity-0 group-hover:opacity-100",
            held !== null && "scale-125 opacity-100",
          )}
          style={{ left: `${ratio * 100}%` }}
        />
      ) : null}
      {pointed !== null ? (
        // Moved back by its own share of the way along, so it never hangs off either end of the line.
        <span aria-hidden="true" data-ui="scrub-tip" className="pointer-events-none absolute bottom-full z-20 mb-1.5 flex w-max max-w-[min(26rem,100%)] flex-col rounded-xl border-2 border-line bg-popover px-3 py-1.5 text-popover-foreground shadow-lg" style={{ left: `${pointed * 100}%`, transform: `translateX(-${pointed * 100}%)` }}>
          {parts[lit]?.title ? <span className="line-clamp-2 text-[0.8125rem] leading-snug font-bold">{parts[lit].title}</span> : null}
          <span className="text-[0.6875rem] text-muted-foreground tabular-nums">
            {clockOf(pointed * duration)}
            {parts.length > 1 ? ` · Visual ${lit + 1} of ${parts.length}` : ""}
          </span>
        </span>
      ) : null}
    </div>
  );
}

/** The space between two parts of the line. */
const GAP_PX = 3;

interface Part {
  readonly from: number;
  readonly to: number;
  readonly title?: string;
}

/** The line as a run of parts that covers all of it. With fewer than two scenes it is one part with no name. */
function partsOf(marks: readonly { readonly at: number; readonly title: string }[]): readonly Part[] {
  if (marks.length < 2) return [{ from: 0, to: 1 }];
  return marks
    .map((mark, index) => ({ from: index === 0 ? 0 : mark.at, to: marks[index + 1]?.at ?? 1, title: mark.title }))
    .filter((part) => part.to > part.from);
}

export function clockOf(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
