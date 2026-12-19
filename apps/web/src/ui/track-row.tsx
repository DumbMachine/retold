/**
 * TrackRow: THE row for anything that can be listened to. A feed's post, a book's story, a story of the day's
 * issue, a track of a playlist and a line of the queue are all this row.
 *
 * Pressing anywhere on the row plays it, and so does the quiet play glyph every track row carries at its right:
 * the glyph is what says "this plays", as the chevron on a ShelfRow says "this opens". Everything else that
 * can be done to it is in its More menu. Nothing on a row appears only on hover.
 *
 *   <TrackRow number={3} title="A Football Stadium Wedding" subtitle="3 min" state="playing" heard={false}
 *             onPlay={() => player.playTracks(tracks, 2)} actions={[{ label: "Add to queue", icon: ListPlus, onSelect }]} />
 *
 * Props (TrackRowProps):
 *   title      wraps to two lines.
 *   subtitle   one line: source · length · state. A string or nodes.
 *   number     the leading number, for an ordered list such as a book.     } give one of these three,
 *   cover      CoverProps without size, for a list of mixed things.        } or none
 *   figure     a short figure ("$90M") in the leading place.               }
 *   reserve    "figure" keeps the figure's place empty on a row that has none, so titles in one list line up.
 *   state      "idle" | "playing" | "paused" | "preparing" | "unavailable".
 *              playing, paused and preparing mean this is the current track: its title is in the accent
 *              and the bars take the leading place. unavailable is greyed and cannot be pressed.
 *   heard      dimmed, with a tick.
 *   progress   0..1 for something partly heard: a thin bar under the row.
 *   badge      a short word before the subtitle, in the accent ("New").
 *   trailing   a short quiet text at the right, such as a length ("3:12").
 *   onPlay     called when the row is pressed.
 *   actions    MenuItem[] for the More button. No actions, no button.
 *   menuTitle  one short word for what the row is ("Post", "Story"), shown above the row's own title at the head of its menu. Default "Track".
 *
 * TrackRowSkeleton({ rows?, lead? }) stands in for rows that are loading, at the same height.
 */
import { Check, Loader2 } from "lucide-react";
import type { ReactNode } from "react";

import { Cover, type CoverProps } from "./cover";
import { MoreButton, type MenuItem } from "./menu";
import { PlayButton } from "./play-button";
import { cn } from "cn";

export type TrackState = "idle" | "playing" | "paused" | "preparing" | "unavailable";

export interface TrackRowProps {
  readonly title: string;
  readonly subtitle?: ReactNode;
  /** 2 lets the subtitle wrap to a second line, for a row whose subtitle is a sentence (a story's summary). Default 1. */
  readonly subtitleLines?: 1 | 2;
  readonly number?: number;
  readonly cover?: Omit<CoverProps, "size" | "className">;
  readonly figure?: string;
  readonly reserve?: "figure";
  readonly state?: TrackState;
  readonly heard?: boolean;
  readonly progress?: number;
  readonly badge?: string;
  readonly trailing?: string;
  readonly onPlay: () => void;
  readonly actions?: readonly MenuItem[];
  readonly menuTitle?: string;
  readonly className?: string;
}

export function PlayingBars({ on }: { readonly on: boolean }) {
  return (
    <span className="playing-bars" data-on={on} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

export function TrackRow({ title, subtitle, subtitleLines, number, cover, figure, reserve, state = "idle", heard, progress, badge, trailing, onPlay, actions, menuTitle, className }: TrackRowProps) {
  const current = state === "playing" || state === "paused" || state === "preparing";
  const off = state === "unavailable";
  const mark = state === "preparing" ? <Loader2 className="size-4 animate-spin text-pen-ink motion-reduce:animate-none" /> : current ? <PlayingBars on={state === "playing"} /> : null;
  const said = state === "playing" ? "Playing" : state === "paused" ? "Paused" : state === "preparing" ? "Getting ready" : heard ? "Heard" : null;
  return (
    <div
      // The whole row lights up under the pointer, its play control and More included, and darkens while pressed.
      className={cn("group/row relative flex min-h-14 items-center rounded-2xl transition-colors [@media(hover:hover)]:hover:bg-muted/70 has-[>button:first-child:active]:bg-muted", className)}
      data-ui="track-row" data-state={state} data-heard={heard ? "true" : undefined}>
      <button
        type="button"
        disabled={off}
        aria-current={current ? "true" : undefined}
        aria-label={`${title}${said ? `, ${said.toLowerCase()}` : ""}`}
        className={cn("flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 pr-1 pl-2 text-left disabled:opacity-45")}
        onClick={onPlay}
      >
        {cover ? (
          <span className="relative shrink-0">
            <Cover {...cover} size={40} className={cn(heard && !current && "opacity-60")} />
            {mark ? <span className="absolute inset-0 grid place-items-center rounded-xl bg-background/85">{mark}</span> : null}
          </span>
        ) : figure !== undefined || reserve === "figure" ? (
          <span className={cn("grid w-12 shrink-0 place-items-center text-[0.9375rem] leading-none font-black tabular-nums", current ? "text-pen-ink" : heard ? "text-muted-foreground" : "text-foreground")}>{mark ?? figure ?? <span aria-hidden="true" className="size-1 rounded-full bg-foreground/25" />}</span>
        ) : number !== undefined ? (
          <span className={cn("grid w-7 shrink-0 place-items-center text-sm font-extrabold tabular-nums", heard && !mark ? "text-pen-ink" : "text-muted-foreground")}>{mark ?? (heard ? <Check className="size-[1.125rem]" strokeWidth={3.5} aria-hidden="true" /> : number)}</span>
        ) : mark ? (
          <span className="grid w-5 shrink-0 place-items-center">{mark}</span>
        ) : null}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={cn("t-row line-clamp-2", current ? "text-pen-ink" : heard ? "text-muted-foreground" : "text-foreground")}>{title}</span>
          {subtitle || badge || (heard && number === undefined) ? (
            <span className={cn("t-meta flex min-w-0 gap-1.5", subtitleLines === 2 ? "items-start" : "items-center")}>
              {heard && number === undefined && !current ? <Check className="size-3.5 shrink-0 text-pen-ink" strokeWidth={3.5} aria-hidden="true" /> : null}
              {badge ? <span className="shrink-0 rounded-md bg-pen-soft px-1.5 py-px text-[0.6875rem] font-black tracking-wide text-pen-ink uppercase">{badge}</span> : null}
              {subtitle ? <span className={subtitleLines === 2 ? "line-clamp-2" : "truncate"}>{subtitle}</span> : null}
            </span>
          ) : null}
        </span>
        {trailing ? <span className="t-meta shrink-0 pl-1 tabular-nums">{trailing}</span> : null}
      </button>
      <span data-ui="row-play" className="grid w-11 shrink-0 place-items-center pb-[3px]">
        <PlayButton tone="quiet" size="sm" state={state === "playing" ? "playing" : state === "preparing" ? "preparing" : "idle"} label={`${state === "playing" ? "Pause" : "Play"} ${title}`} onPress={onPlay} {...(off ? { disabled: true } : {})} />
      </span>
      {actions?.length ? <MoreButton items={actions} label={`More for ${title}`} title={title} eyebrow={menuTitle ?? "Track"} /> : <span className="w-2 shrink-0" />}
      {progress !== undefined && progress > 0 && progress < 1 ? (
        <span className="pointer-events-none absolute right-14 bottom-0.5 left-2 h-1 overflow-hidden rounded-full bg-line" aria-hidden="true">
          <span className="block h-full rounded-full bg-pen" style={{ width: `${Math.round(progress * 100)}%` }} />
        </span>
      ) : null}
    </div>
  );
}

export function TrackRowSkeleton({ rows = 6, lead = "number" }: { readonly rows?: number; readonly lead?: "number" | "cover" | "none" }) {
  return (
    <div aria-hidden="true" className="flex flex-col">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex min-h-14 items-center gap-3 py-2 pr-2 pl-2">
          {lead === "cover" ? <span className="size-10 shrink-0 animate-pulse rounded-xl bg-muted" /> : lead === "number" ? <span className="mx-1.5 size-4 shrink-0 animate-pulse rounded bg-muted" /> : null}
          <span className="flex flex-1 flex-col gap-2">
            <span className="h-3.5 animate-pulse rounded bg-muted" style={{ width: `${55 + ((index * 17) % 35)}%` }} />
            <span className="h-3 w-1/3 animate-pulse rounded bg-muted/70" />
          </span>
        </div>
      ))}
    </div>
  );
}
