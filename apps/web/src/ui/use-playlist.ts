/**
 * usePlaylist: how every playlist page behaves, in one place. A feed, a book, the day's issue and a
 * hand-made playlist give it their entries and get back the same play control and the same rows.
 *
 *   const run = usePlaylist(entries, { name: `feed:${id}` });
 *   <PlaylistHeader play={run.header} … />
 *   <TrackRow state={run.stateOf(i)} heard={run.isHeard(i)} onPlay={() => run.play(i)} … />
 *
 * Entry: { key, track?, load? }
 *   key    the name it is heard under: heardKey(track).
 *   track  the track, when its text is already on the page.
 *   load   for an entry whose text has to be fetched first (a book's own words). One of track or load;
 *          an entry with neither cannot be played and its row is "unavailable".
 *
 * options: name says which playlist this is ("lib:{id}", "feed:{id}", "issue:{day}", "list:{id}"); title is the playlist's
 * own name, which Now Playing shows as "Playing from …" (pass it whenever the tracks' own source is not the playlist:
 * a hand-made playlist of posts); href is its page (default: the page play was pressed on); feed (default true)
 * lets the page top the queue up while it is open.
 *
 * The rules:
 *   The header says Play when nothing here is heard, Continue when some is, and Pause while this is playing.
 *   Play and Continue start at the first entry not heard yet. When all are heard, at the first.
 *   Pressing a row plays it and lines up the entries after it that are not heard yet.
 *   A heard row stays where it is. The one playing is never shown as heard.
 *   Heard means it ran to its end or most of it played. Skipping is not hearing. One left partway keeps its place:
 *   shareOf(i) is how far in, and playing it again takes it up there.
 *   The queue holds forty, so a long run is handed over a window at a time; with `feed` (the default)
 *   the page tops the queue up while it is open. A book is topped up by LibraryFeeder whatever page is open.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { usePlayer, type Track, type TrackFrom } from "@/player/player";
import { clearPlaces, heardKey, readHeard, readPlaces, setHeard, subscribeHeard, subscribePlaces } from "@/triage";

import type { PlayState } from "./play-button";
import type { TrackState } from "./track-row";

export interface Entry {
  readonly key: string;
  readonly track?: Track;
  readonly load?: () => Promise<Track | undefined>;
}

export interface PlaylistRun {
  readonly header: { readonly state: PlayState; readonly label: string; readonly onPress: () => void; readonly disabled?: boolean };
  /** The entry that is the player's current track, or -1. */
  readonly current: number;
  readonly playing: boolean;
  readonly heardCount: number;
  /** The first entry not heard yet, or -1 when all are. */
  readonly next: number;
  readonly problem: string | null;
  isHeard: (index: number) => boolean;
  stateOf: (index: number) => TrackState;
  play: (index: number) => void;
  playAll: () => void;
  /** The track of an entry, fetched when it has to be. For a row's More menu. */
  resolve: (index: number) => Promise<Track | undefined>;
  /** How far into an entry left partway the listener got, from 0 to 1. Zero for one not begun, heard, or playing. */
  shareOf: (index: number) => number;
  /** Marks this entry and every one before it as heard. */
  markThrough: (index: number) => void;
  /** Marks nothing here as heard and forgets every place kept, so Play starts at the first again. */
  startOver: () => void;
}

/** How many tracks a press hands to the player. The queue holds forty and keeps a few heard ones behind. */
const WINDOW = 30;
/** How many entries are fetched before the first sound when their text is not on the page. */
const EAGER = 4;

export function usePlaylist(entries: readonly Entry[], options: { readonly feed?: boolean; readonly name?: string; readonly title?: string; readonly href?: string } = {}): PlaylistRun {
  const player = usePlayer();
  const heardKeys = useSyncExternalStore(subscribeHeard, readHeard);
  const places = useSyncExternalStore(subscribePlaces, readPlaces);
  const heard = useMemo(() => new Set(heardKeys), [heardKeys]);
  const [loading, setLoading] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const feeding = useRef(false);
  // Where this run is from, as the player and Now Playing say it: the playlist's own name and the page it was started on.
  const from: TrackFrom | undefined = options.title ? { name: options.title, href: options.href ?? window.location.pathname } : undefined;

  /** Hands a run to the player in place of the last one. What the listener queued by hand stays next in line. */
  function hand(tracks: readonly Track[]) {
    player.playTracks(tracks, 0, from);
  }

  const onAir = player.track ? heardKey(player.track) : null;
  const current = onAir === null ? -1 : entries.findIndex((entry) => entry.key === onAir);
  const playing = current >= 0 && player.phase === "playing";
  const isHeard = (index: number) => index !== current && heard.has(entries[index]?.key ?? "");
  const playable = (entry: Entry | undefined) => entry !== undefined && (entry.track !== undefined || entry.load !== undefined);
  const heardCount = entries.reduce((sum, _, index) => sum + (isHeard(index) ? 1 : 0), 0);
  const next = entries.findIndex((entry, index) => !heard.has(entry.key) && index !== current && playable(entry));

  async function resolve(index: number): Promise<Track | undefined> {
    const entry = entries[index];
    if (!entry) return undefined;
    return entry.track ?? (entry.load ? await entry.load() : undefined);
  }

  /** The tracks from one entry on: the first is awaited, a few after it are fetched with it, the rest must already have their text. */
  async function gather(order: readonly number[]): Promise<Track[]> {
    const eager = await Promise.all(order.slice(0, EAGER).map((index) => resolve(index).catch(() => undefined)));
    const rest = order.slice(EAGER).map((index) => entries[index]?.track);
    return [...eager, ...rest].filter((track): track is Track => track !== undefined && track.spoken.length > 0);
  }

  function play(index: number) {
    setProblem(null);
    if (index === current) {
      player.toggle();
      return;
    }
    if (!playable(entries[index]) || loading !== null) return;
    const order = [index, ...entries.flatMap((entry, at) => (at > index && !heard.has(entry.key) && playable(entry) ? [at] : []))].slice(0, WINDOW);
    const first = entries[index]?.track;
    if (first && order.slice(0, EAGER).every((at) => entries[at]?.track)) {
      hand(order.flatMap((at) => (entries[at]?.track ? [entries[at].track] : [])));
      return;
    }
    setLoading(index);
    gather(order)
      .then((tracks) => {
        if (tracks.length === 0 || heardKey(tracks[0] as Track) !== entries[index]?.key) setProblem("That could not be loaded. Try again in a moment.");
        else hand(tracks);
      })
      .finally(() => setLoading(null));
  }

  function playAll() {
    if (current >= 0) {
      player.toggle();
      return;
    }
    const first = next >= 0 ? next : entries.findIndex(playable);
    if (first >= 0) play(first);
  }

  // While the page is open, a long playlist keeps the queue topped up behind what is playing.
  const feed = options.feed ?? true;
  useEffect(() => {
    // One track the listener queued from here is not this playlist being played.
    if (!feed || current < 0 || feeding.current || player.track?.via === "queue") return;
    const ahead = player.queue.slice(player.cursor + 1);
    const keys = new Set(entries.map((entry) => entry.key));
    // Only when this run is what is playing: the next in line, or the one before, is from here too.
    const neighbour = ahead[0] ?? player.queue[player.cursor - 1];
    if (neighbour && !keys.has(heardKey(neighbour))) return;
    const mine = ahead.filter((track) => keys.has(heardKey(track)));
    if (mine.length >= 4 || player.queue.length >= 38) return;
    const lastKey = mine.length > 0 ? heardKey(mine[mine.length - 1] as Track) : onAir;
    const after = entries.findIndex((entry) => entry.key === lastKey);
    const order = entries.flatMap((entry, at) => (at > after && !heard.has(entry.key) && playable(entry) ? [at] : [])).slice(0, 8);
    if (order.length === 0) return;
    feeding.current = true;
    Promise.all(order.map((index) => resolve(index).catch(() => undefined)))
      .then((tracks) => {
        const more = tracks.filter((track): track is Track => track !== undefined && track.spoken.length > 0);
        player.extend(more, from);
      })
      .finally(() => {
        feeding.current = false;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed, current, player.cursor, player.queue.length, entries.length]);

  const state: PlayState = current >= 0 ? (player.preparing ? "preparing" : playing ? "playing" : "idle") : loading !== null ? "preparing" : "idle";
  const partway = current >= 0 || (heardCount > 0 && heardCount < entries.length);
  return {
    header: { state, label: playing ? "Pause" : partway ? "Continue" : "Play", onPress: playAll, ...(entries.some(playable) ? {} : { disabled: true }) },
    current,
    playing,
    heardCount,
    next,
    problem,
    isHeard,
    stateOf: (index) => {
      if (index === current) return player.preparing ? "preparing" : playing ? "playing" : "paused";
      if (loading === index) return "preparing";
      return playable(entries[index]) ? "idle" : "unavailable";
    },
    play,
    playAll,
    resolve,
    shareOf: (index) => {
      const key = entries[index]?.key ?? "";
      const place = places[key];
      return place && index !== current && !heard.has(key) && place.d > 0 ? Math.min(1, place.t / place.d) : 0;
    },
    markThrough: (index) => {
      setHeard(entries.slice(0, index + 1).map((entry) => entry.key), true);
    },
    startOver: () => {
      const keys = entries.map((entry) => entry.key);
      setHeard(keys, false);
      clearPlaces(keys);
    },
  };
}

/** A length in the fewest words: "45 sec", "6 min", "3 h 31 min". */
export function spanOf(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  if (seconds < 50) return `${Math.max(5, Math.round(seconds / 5) * 5)} sec`;
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}
