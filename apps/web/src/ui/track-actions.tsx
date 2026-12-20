/**
 * What can be done to a track, the same on every row in the app, and the sheet that adds one to a playlist.
 *
 *   <TrackRow … actions={trackActions(track, { player, heard, here: `/library/${work.id}` })} />
 *
 * trackActions(track, ctx) returns MenuItem[]:
 *   Play next · Add to queue · Add to playlist… · Like / Remove from Liked · Mark as heard / not heard · Open the original ·
 *   Go to where it is from · then whatever the page adds in ctx.extra (after a rule).
 * ctx:
 *   player   the value of usePlayer().
 *   heard    whether the row shows as heard. Defaults to what the heard store says.
 *   here     the address of the page showing the row, so "Go to…" is left out when the track lives here.
 *   original an address outside the app for this track (a post's own page).
 *   extra    MenuItem[] the page adds, such as "Remove from this playlist".
 *   load     for a row whose text is not on the page yet: resolves the track to play or add.
 *
 * <TrackSheets /> is mounted once by the shell. It draws the Add to playlist sheet and the one-line
 * confirmation that follows ("Added to Sales basics"). addToPlaylist(tracks) opens the sheet from anywhere;
 * say(text) shows a confirmation.
 */
import { ArrowUpRight, Check, CircleCheck, CornerDownRight, ExternalLink, Heart, HeartOff, ListEnd, ListPlus, ListStart, Newspaper, Plus, Undo2 } from "lucide-react";
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";

import { canLike, isLiked } from "@/likes";
import { addTracks, createList, loadLists, type ListSummary } from "@/lists";
import type { Track } from "@/player/player";
import { navigate } from "@/router";
import { heardKey, readHeard, setHeard } from "@/triage";

import { likeOrUnlike } from "./like-button";
import { ActionSheet, type MenuItem } from "./menu";

interface PlayerLike {
  readonly track: Track | null;
  readonly queue: readonly Track[];
  readonly cursor: number;
  playNow: (track: Track) => void;
  keep: (track: Track) => void;
  move: (track: Track, by: -1 | 1) => void;
  playNext?: (track: Track) => void;
}

export interface TrackActionContext {
  readonly player: PlayerLike;
  readonly heard?: boolean;
  readonly here?: string;
  readonly original?: string;
  readonly extra?: readonly MenuItem[];
  readonly load?: () => Promise<Track | undefined>;
}

function same(left: Track | null | undefined, right: Track): boolean {
  return !!left && left.feedId === right.feedId && left.index === right.index && left.title === right.title;
}

/** Puts a track straight after the one playing. With nothing in the queue, it simply plays. */
export function playNext(player: PlayerLike, track: Track): void {
  if (player.queue.length === 0) {
    player.playNow(track);
    return;
  }
  if (same(player.track, track)) return;
  if (player.playNext) {
    player.playNext(track);
    return;
  }
  player.keep(track);
  // keep puts it behind what the reader queued earlier; forty steps up is the whole queue.
  for (let step = 0; step < 40; step += 1) player.move(track, -1);
}

export function trackActions(track: Track, ctx: TrackActionContext): MenuItem[] {
  const key = heardKey(track);
  const heard = ctx.heard ?? readHeard().includes(key);
  const resolve = ctx.load ?? (() => Promise.resolve(track));
  const withTrack = (run: (ready: Track) => void) => () => {
    void resolve()
      .then((ready) => {
        if (ready?.spoken) run(ready);
        else say("That has no text to play yet.");
      })
      .catch(() => say("Could not load that."));
  };
  // In the queue means the listener put it there. The rest of the playlist being played is not "queued".
  const liked = canLike(track) && isLiked(track);
  const queued = ctx.player.queue.slice(ctx.player.cursor + 1).some((item) => item.via === "queue" && same(item, track));
  const items: MenuItem[] = [
    {
      label: "Play next",
      icon: ListStart,
      onSelect: withTrack((ready) => {
        playNext(ctx.player, ready);
        say("Will play next.");
      }),
    },
    {
      label: queued ? "In your queue" : "Add to queue",
      icon: queued ? Check : ListEnd,
      disabled: queued,
      onSelect: withTrack((ready) => {
        ctx.player.keep(ready);
        say("Added to queue.");
      }),
    },
    { label: "Add to playlist…", icon: ListPlus, onSelect: withTrack((ready) => addToPlaylist([ready])) },
    liked
      ? { label: "Remove from Liked", icon: HeartOff, onSelect: () => likeOrUnlike(track) }
      : { label: "Like", icon: Heart, onSelect: withTrack((ready) => likeOrUnlike(ready)) },
    "-",
    heard ? { label: "Mark as not heard", icon: Undo2, onSelect: () => setHeard([key], false) } : { label: "Mark as heard", icon: CircleCheck, onSelect: () => setHeard([key], true) },
  ];
  const original = ctx.original ?? (track.href && /^https?:\/\//.test(track.href) ? track.href : undefined);
  // Only a post can be added: an issue's own stories are in one already, and a book is not news.
  if (!track.playlistId && !track.algorithmId && (!track.feedId.includes(":") || track.feedId.startsWith("discover:"))) {
    items.splice(2, 0, { label: "Add to today's issue", icon: Newspaper, onSelect: withTrack((ready) => addToIssue(ready, original)) });
  }
  if (original) items.push({ label: "Open the original", icon: ExternalLink, onSelect: () => window.open(original, "_blank", "noopener") });
  const home = homeOf(track);
  // Today's issue is at /issue and at its day's address: both are "here".
  const there = home && ctx.here === "/issue" && home.href.startsWith("/issue") ? "/issue" : home?.href;
  if (home && there !== ctx.here) items.push({ label: home.label, icon: home.href === track.href ? ArrowUpRight : CornerDownRight, onSelect: () => navigate(home.href) });
  if (ctx.extra?.length) items.push("-", ...ctx.extra);
  return items;
}

/** The page a track belongs to: its book, its feed, the issue of its day, or its playlist. */
/**
 * The same three for a whole playlist, for the menu in its head: everything in it goes next, to the end of
 * the queue, or into a playlist. A long one hands over its first forty, which is what a queue holds.
 */
export function wholeActions(entries: readonly { readonly track?: Track; readonly load?: () => Promise<Track | undefined> }[], player: PlayerLike, name: string): MenuItem[] {
  if (entries.length === 0) return [];
  const all = async (): Promise<Track[]> => {
    const found = await Promise.all(entries.slice(0, 40).map((entry) => entry.track ?? entry.load?.().catch(() => undefined)));
    return found.filter((track): track is Track => track !== undefined);
  };
  const told = (count: number, where: string) => say(count === 0 ? "Nothing in it can be played yet." : `${count} from ${short(name)} ${where}.`);
  return [
    {
      label: "Play next",
      icon: ListStart,
      onSelect: () =>
        void all().then((tracks) => {
          // The last one put next is the first heard, so they go in from the end.
          for (const track of [...tracks].reverse()) playNext(player, track);
          told(tracks.length, "will play next");
        }),
    },
    {
      label: "Add to queue",
      icon: ListEnd,
      onSelect: () =>
        void all().then((tracks) => {
          for (const track of tracks) if (!same(player.track, track)) player.keep(track);
          told(tracks.length, "added to the queue");
        }),
    },
    { label: "Add to playlist…", icon: ListPlus, onSelect: () => void all().then((tracks) => (tracks.length > 0 ? addToPlaylist(tracks) : told(0, ""))) },
  ];
}

function addToIssue(track: Track, url: string | undefined): void {
  sendToIssue({ title: track.title, text: track.spoken, feed: track.feedId, feedName: track.feedName, ...(url ? { url } : {}) });
}

/** An article or a video of the library, told as one short story of today's issue. */
export function addWorkToIssue(id: string): void {
  sendToIssue({ work: id });
}

function sendToIssue(what: Record<string, unknown>): void {
  void fetch("/api/issue/add", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(what),
  })
    .then(async (response) => {
      if (!response.ok) throw new Error();
      const body = (await response.json()) as { already?: boolean };
      say(body.already ? "Already in today's issue." : "Added to today's issue.", "/issue");
    })
    .catch(() => say("Could not add that."));
}

export function homeOf(track: Track): { readonly href: string; readonly label: string } | undefined {
  const [kind, id] = [track.feedId.slice(0, track.feedId.indexOf(":")), track.feedId.slice(track.feedId.indexOf(":") + 1)];
  if (kind === "lib" || kind === "libtext") return { href: `/library/${id}`, label: `Go to ${short(track.feedName)}` };
  if (kind === "band") return { href: track.day ? `/issue/${track.day}` : "/issue", label: "Go to that day's issue" };
  if (kind === "list") return { href: `/list/${id}`, label: `Go to ${short(track.feedName)}` };
  if (track.playlistId || track.algorithmId || track.feedId.includes(":")) return track.href && track.href.startsWith("/") ? { href: track.href, label: "Go to where it is from" } : undefined;
  return { href: `/feed/${track.feedId}`, label: `Go to ${short(track.feedName)}` };
}

function short(name: string): string {
  return name.length > 28 ? `${name.slice(0, 27).trimEnd()}…` : name;
}

// One sheet and one line of confirmation for the whole app, opened from anywhere.

interface Sheets {
  readonly adding: readonly Track[] | null;
  readonly said: { readonly text: string; readonly href?: string; readonly at: number } | null;
}

let sheets: Sheets = { adding: null, said: null };
const listeners = new Set<() => void>();

function put(next: Sheets): void {
  sheets = next;
  for (const listener of listeners) listener();
}

export function addToPlaylist(tracks: readonly Track[]): void {
  if (tracks.length > 0) put({ ...sheets, adding: tracks });
}

/** One quiet line above the player, gone in a few seconds. href makes it a link to what was changed. */
export function say(text: string, href?: string): void {
  put({ ...sheets, said: { text, ...(href ? { href } : {}), at: Date.now() } });
}

export function TrackSheets() {
  const state = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => sheets,
  );

  useEffect(() => {
    if (!state.said) return;
    const said = state.said;
    const timer = window.setTimeout(() => {
      if (sheets.said === said) put({ ...sheets, said: null });
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [state.said]);

  return (
    <>
      <AddToPlaylist tracks={state.adding} onClose={() => put({ ...sheets, adding: null })} />
      {state.said ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tabs-height,3rem)+5.25rem)] z-[90] flex justify-center px-4 md:bottom-28">
          <div role="status" className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-full bg-foreground py-2 pr-4 pl-4 text-sm text-background shadow-lg motion-safe:animate-[fade-in_140ms_ease-out]">
            <span className="min-w-0 truncate">{state.said.text}</span>
            {state.said.href ? (
              <button
                type="button"
                className="shrink-0 font-semibold underline underline-offset-4"
                onClick={() => {
                  const href = state.said?.href;
                  put({ ...sheets, said: null });
                  if (href) navigate(href);
                }}
              >
                Open
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

/** The sheet that puts tracks into one of the reader's playlists, or into a new one. */
export function AddToPlaylist({ tracks, onClose }: { readonly tracks: readonly Track[] | null; readonly onClose: () => void }) {
  const [lists, setLists] = useState<readonly ListSummary[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const open = tracks !== null;

  useEffect(() => {
    if (!open) return;
    setProblem(null);
    setNaming(false);
    setName("");
    loadLists()
      .then((next) => {
        setLists(next);
        if (next.length === 0) setNaming(true);
      })
      .catch(() => setProblem("Could not load your playlists."));
  }, [open]);

  function done(list: { readonly id: string; readonly name: string }, added: number, total: number) {
    onClose();
    window.dispatchEvent(new Event("hello:lists"));
    say(added === 0 ? `Already in ${list.name}.` : total > 1 ? `Added ${added} to ${list.name}.` : `Added to ${list.name}.`, `/list/${list.id}`);
  }

  function addTo(list: ListSummary) {
    if (!tracks || busy) return;
    setBusy(true);
    addTracks(list.id, tracks)
      .then((result) => done(list, result.added, tracks.length))
      .catch((caught: unknown) => setProblem(caught instanceof Error ? caught.message : "Could not add that."))
      .finally(() => setBusy(false));
  }

  function create(event: FormEvent) {
    event.preventDefault();
    const title = name.trim();
    if (!tracks || !title || busy) return;
    setBusy(true);
    createList(title, { tracks })
      .then((list) => done(list, tracks.length, tracks.length))
      .catch((caught: unknown) => setProblem(caught instanceof Error ? caught.message : "Could not make that playlist."))
      .finally(() => setBusy(false));
  }

  const what = tracks?.length === 1 ? tracks[0]?.title : tracks ? `${tracks.length} things` : undefined;
  return (
    <ActionSheet open={open} onClose={onClose} title="Add to playlist">
      <div className="flex flex-col px-2 pb-4">
        {what ? <p className="truncate px-3 pb-2 text-xs text-muted-foreground">{what}</p> : null}
        {problem ? <p className="px-3 pb-2 text-sm text-destructive">{problem}</p> : null}
        {naming ? (
          <form className="flex items-center gap-2 px-3 py-1.5" onSubmit={create}>
            <input
              autoFocus
              value={name}
              maxLength={80}
              aria-label="Name of the new playlist"
              placeholder="Name the playlist"
              className="h-11 min-w-0 flex-1 rounded-lg border border-rule bg-background px-3 text-[0.9375rem] outline-none focus:border-foreground"
              onChange={(event) => setName(event.target.value)}
            />
            <button type="submit" disabled={!name.trim() || busy} className="btn btn-pen lip h-11 shrink-0 disabled:opacity-40">
              Create
            </button>
          </form>
        ) : (
          <button type="button" className="flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left text-[0.9375rem] font-semibold transition-colors active:bg-muted [@media(hover:hover)]:hover:bg-muted/70" onClick={() => setNaming(true)}>
            <span className="grid size-10 shrink-0 place-items-center rounded-md bg-muted">
              <Plus className="size-5" />
            </span>
            New playlist
          </button>
        )}
        {lists === null && !problem ? <p className="px-3 py-3 text-sm text-muted-foreground">Loading…</p> : null}
        {(lists ?? []).map((list) => (
          <button key={list.id} type="button" disabled={busy} className="flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left transition-colors active:bg-muted disabled:opacity-50 [@media(hover:hover)]:hover:bg-muted/70" onClick={() => addTo(list)}>
            <span className="grid size-10 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
              <ListPlus className="size-5" strokeWidth={1.75} />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-[0.9375rem]">{list.name}</span>
              <span className="text-xs text-muted-foreground">
                {list.count} {list.count === 1 ? "track" : "tracks"}
              </span>
            </span>
          </button>
        ))}
      </div>
    </ActionSheet>
  );
}
