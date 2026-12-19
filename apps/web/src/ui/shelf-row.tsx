/**
 * ShelfRow: the row for something that is OPENED, not played: a feed, a book, a playlist, a past issue,
 * a publication on Find feeds. It ends in a chevron, as a TrackRow ends in the play glyph, so the two are
 * never mistaken for each other. Pressing the row opens it.
 *
 *   <ShelfRow cover={{ title, kind: "book" }} title={title} meta="Book · 142 stories · 12 heard" href={`/library/${id}`}
 *             progress={0.08} actions={[{ label: "Play", icon: Play, onSelect }]} menuTitle="Book" />
 *
 * Props (ShelfRowProps):
 *   cover      CoverProps without size. Drawn at 56 px.
 *   title      one or two lines.
 *   meta       one line: kind · count · state. A string or nodes.
 *   badge      a short word before the meta, in the accent ("6 new").
 *   href       where pressing goes (through the router). Or give onOpen.
 *   onOpen     called on press instead of going to href.
 *   progress   0..1, a thin bar under the meta: how much is heard, or how far preparing it has got.
 *   detail     a second quiet line under the bar, such as what is being done to it.
 *   actions    MenuItem[] for a More button before the chevron.
 *   menuTitle  the sheet's heading: one short word ("Feed", "Book", "Playlist").
 *   trailing   a node in place of the More button, such as a Follow button.
 *   agent      { who, mood }: the agent at work on it, on the corner of the cover. Only while the model prepares it.
 *
 * ShelfRowSkeleton({ rows? }) stands in while a shelf loads.
 */
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

import { go } from "@/router";

import { Agent, type AgentMood, type AgentName } from "./cast";
import { Cover, type CoverProps } from "./cover";
import { MoreButton, type MenuItem } from "./menu";
import { cn } from "cn";

export interface ShelfRowProps {
  readonly cover: Omit<CoverProps, "size" | "className">;
  readonly title: string;
  readonly meta?: ReactNode;
  readonly badge?: string;
  readonly href?: string;
  readonly onOpen?: () => void;
  readonly progress?: number;
  readonly detail?: ReactNode;
  readonly actions?: readonly MenuItem[];
  readonly menuTitle?: string;
  readonly trailing?: ReactNode;
  /** The agent at work on it, sat on the corner of the cover. Only for something the model is preparing. */
  readonly agent?: { readonly who: AgentName; readonly mood: AgentMood };
  readonly className?: string;
}

export function ShelfRow({ cover, title, meta, badge, href, onOpen, progress, detail, actions, menuTitle, trailing, agent, className }: ShelfRowProps) {
  const body = (
    <>
      <span className="relative shrink-0">
        <Cover {...cover} size={56} />
        {agent ? <Agent who={agent.who} mood={agent.mood} size={30} className="absolute -right-2.5 -bottom-2" /> : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="t-row line-clamp-2 text-foreground">{title}</span>
        {meta || badge ? (
          <span className="t-meta flex min-w-0 items-center gap-1.5">
            {badge ? <span className="shrink-0 rounded-md bg-pen-soft px-1.5 py-px text-[0.6875rem] font-black tracking-wide text-pen-ink uppercase">{badge}</span> : null}
            {meta ? <span className="line-clamp-2">{meta}</span> : null}
          </span>
        ) : null}
        {progress !== undefined ? (
          <span className="mt-1.5 block h-2 w-full max-w-64 overflow-hidden rounded-full bg-line" aria-hidden="true">
            <span className="block h-full rounded-full bg-pen" style={{ width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%` }} />
          </span>
        ) : null}
        {detail ? <span className="t-meta line-clamp-2">{detail}</span> : null}
      </span>
    </>
  );
  const pressable = "flex min-w-0 flex-1 items-center gap-3 self-stretch py-2.5 pr-1 pl-2 text-left";
  return (
    <div className={cn("relative flex min-h-[4.5rem] items-center rounded-2xl transition-colors [@media(hover:hover)]:hover:bg-muted/70 has-[>:first-child:active]:bg-muted", className)} data-ui="shelf-row">
      {href && !onOpen ? (
        <a href={href} className={pressable} onClick={(event) => go(event, href)}>
          {body}
        </a>
      ) : (
        <button type="button" className={pressable} onClick={onOpen}>
          {body}
        </button>
      )}
      {trailing ?? (actions?.length ? <MoreButton items={actions} label={`More for ${title}`} title={menuTitle ?? title} /> : null)}
      <ChevronRight data-ui="row-open" className="mr-2 size-5 shrink-0 text-muted-foreground/60" strokeWidth={2.75} aria-hidden="true" />
    </div>
  );
}

export function ShelfRowSkeleton({ rows = 6 }: { readonly rows?: number }) {
  return (
    <div aria-hidden="true" className="flex flex-col">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex min-h-[4.5rem] items-center gap-3 py-2 pr-2 pl-2">
          <span className="size-14 shrink-0 animate-pulse rounded-2xl bg-muted" />
          <span className="flex flex-1 flex-col gap-2">
            <span className="h-3.5 animate-pulse rounded bg-muted" style={{ width: `${45 + ((index * 19) % 35)}%` }} />
            <span className="h-3 w-1/3 animate-pulse rounded bg-muted/70" />
          </span>
        </div>
      ))}
    </div>
  );
}
