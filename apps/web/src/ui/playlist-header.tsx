/**
 * PlaylistHeader: the head of every playlist page. A feed, a book, the day's issue and a hand-made playlist
 * all open with this, so the play control is always in the same place.
 *
 *   <PlaylistHeader cover={{ title, kind: "book" }} eyebrow="Book" title={title} meta="142 stories · 3 h 31 min · 12 heard"
 *     description={overview} progress={{ value: 0.08, label: "5 h left" }}
 *     play={{ state, label: "Continue", onPress }} actions={<IconButton …/>} menu={items} />
 *
 * Props (PlaylistHeaderProps):
 *   cover        CoverProps without size.
 *   eyebrow      the kind in a word: "Feed", "Book", "Playlist", "Today".
 *   title        the large title. This is the page's h1.
 *   meta         one line: count · total time · how much is heard.
 *   description  clamps to two lines, with "more" to open it.
 *   progress     { value 0..1, label?, detail? }: a bar under the meta line.
 *   play         { state: PlayState, label, onPress, disabled? }. label is the word shown beside nothing: it is
 *                what a screen reader hears and the tooltip ("Play", "Continue", "Pause").
 * The anatomy is fixed: cover with eyebrow, title and meta (a fixed height); then ONE action row, with the
 * quiet actions at the left and the play control at the right; then description, progress and children.
 *   actions      quiet secondary actions at the left of the action row (Following, check for new…).
 *   menu         MenuItem[] for More, which is drawn by the TopBar above, at its right, on every page.
 *   children     anything a page needs between the header and its rows, such as a notice or chips.
 */
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";

import { ProgressBar } from "./bits";
import { Cover, type CoverProps } from "./cover";
import type { MenuItem } from "./menu";
import { setHeadMenu } from "./top-bar";
import { PlayButton, type PlayState } from "./play-button";
import { cn } from "cn";

export interface PlaylistHeaderProps {
  readonly cover: Omit<CoverProps, "size" | "className">;
  readonly eyebrow?: string;
  readonly title: string;
  readonly meta?: ReactNode;
  readonly description?: string;
  readonly progress?: { readonly value?: number; readonly label?: string; readonly detail?: string };
  readonly play: { readonly state: PlayState; readonly label: string; readonly onPress: () => void; readonly disabled?: boolean };
  readonly actions?: ReactNode;
  readonly menu?: readonly MenuItem[];
  readonly children?: ReactNode;
}

export function PlaylistHeader({ cover, eyebrow, title, meta, description, progress, play, actions, menu, children }: PlaylistHeaderProps) {
  const [open, setOpen] = useState(false);
  // The More of a playlist page is in the bar above, the same corner on every page.
  useLayoutEffect(() => {
    setHeadMenu(menu && menu.length > 0 ? { items: menu, title } : null);
  });
  useEffect(() => () => setHeadMenu(null), []);
  return (
    <header data-ui="playlist-header" className="flex flex-col gap-3 px-4 pt-1 pb-2 md:px-6">
      {/* A fixed height, so the action row and its play control sit at the same place on every playlist page. */}
      <div className="flex h-[6.5rem] items-end gap-4 md:h-40">
        <Cover {...cover} size={96} className="md:hidden" />
        <Cover {...cover} size={160} className="hidden md:grid" />
        <div className="flex min-w-0 flex-1 flex-col gap-1 pb-0.5">
          {eyebrow ? <span className="t-eyebrow truncate">{eyebrow}</span> : null}
          <h1 className="t-page line-clamp-2 text-[1.625rem] md:text-[2.5rem]" title={title}>
            {title}
          </h1>
          {meta ? <p className="t-meta truncate">{meta}</p> : null}
        </div>
      </div>
      <div className="flex h-[4.5rem] items-center gap-1 pb-1" data-ui="header-actions">
        <div className="-ml-2.5 flex min-w-0 flex-1 items-center">
          {actions}
        </div>
        <span data-ui="header-play" className="grid shrink-0">
          <PlayButton size="lg" state={play.state} label={play.label} onPress={play.onPress} {...(play.disabled ? { disabled: true } : {})} />
        </span>
      </div>
      {description ? (
        <button type="button" aria-expanded={open} className="text-left text-[0.9375rem] leading-snug font-semibold text-muted-foreground" onClick={() => setOpen(!open)}>
          <span className={cn(!open && "line-clamp-2")}>{description}</span>
          {!open && description.length > 110 ? <span className="font-extrabold text-pen-ink"> more</span> : null}
        </button>
      ) : null}
      {progress ? <ProgressBar {...progress} /> : null}
      {children}
    </header>
  );
}
