/**
 * Playing a whole thing from a list of things, where only its summary is in hand: a book from Home, a feed
 * from a Library row. Each of these fetches what it needs, builds the tracks, and hands them to the player.
 */
import { loadList } from "@/lists";
import { loadPassage, loadRoughPassage, loadWork, passageTrack, roughTrack, workTrack, type Work, type WorkSummary } from "@/library";
import { itemTrack, type Track } from "@/player/player";
import { loadFeed, type FeedHead, type FeedSummary } from "@/reader";
import { heardKey, itemKey } from "@/triage";

export { spanOf } from "@/ui/use-playlist";

/** A queue holds forty, so a long book hands over this many stories at a time. */
const HAND_OVER = 30;
/** Original words are fetched one run at a time, so only a few are handed over; LibraryFeeder brings the rest. */
const FETCHED = 4;

interface Plays {
  playTracks: (tracks: readonly Track[], index: number, from?: { readonly name: string; readonly href?: string }) => void;
  keep: (track: Track) => void;
}

/** How many stories of a work have been heard, from the keys of everything heard. */
export function heardInWork(heard: readonly string[], id: string): number {
  const lead = `|lib:${id}|`;
  let count = 0;
  for (const key of heard) if (key.startsWith(lead)) count += 1;
  return count;
}

/** How much there is to hear in a work: its stories, and the runs of text not in stories yet. */
export function piecesOf(work: WorkSummary): number {
  return work.stories + (work.passages ?? 0);
}

/** The first story of a work not heard yet that has been written, or -1. */
export function firstUnheard(work: Work, heard: ReadonlySet<string>): number {
  return work.stories.findIndex((story) => story.spoken && !heard.has(heardKey({ feedId: `lib:${work.id}`, title: story.title })));
}

/** Tells the app which story is about to be heard, so it is written before the rest. */
export function wantStory(id: string, index: number): void {
  void fetch(`/api/library/${id}/stories/${index}/want`, { method: "POST" }).catch(() => undefined);
}

export async function resumeWork(id: string): Promise<WorkSummary | undefined> {
  const response = await fetch(`/api/library/${id}/resume`, { method: "POST" });
  const body = (await response.json().catch(() => ({}))) as { work?: WorkSummary; error?: string };
  if (!response.ok) throw new Error(body.error ?? "Could not start it again");
  return body.work;
}

/** A work that is not being retold, or has no stories yet, from the first thing in it not heard, in its own words where it must be. */
async function ownTracks(work: Work, known: ReadonlySet<string>): Promise<Track[]> {
  const isHeard = (title: string) => known.has(heardKey({ feedId: `lib:${work.id}`, title }));
  const steps: (() => Track | Promise<Track | undefined>)[] = [];
  let fetched = 0;
  const add = (title: string, ready: Track | undefined, load: () => Promise<Track | undefined>) => {
    if (steps.length >= HAND_OVER || fetched >= FETCHED || isHeard(title)) return;
    if (!ready) fetched += 1;
    steps.push(() => ready ?? load());
  };
  work.stories.forEach((story, index) => add(story.title, workTrack(work, index), async () => passageTrack(work, index, await loadPassage(work.id, index))));
  for (const run of work.rough ?? []) add(run.title, undefined, async () => roughTrack(work, run, await loadRoughPassage(work.id, run.from, run.to)));
  return (await Promise.all(steps.map((step) => step()))).filter((track): track is Track => track !== undefined);
}

/** The stories of a work from the first one not heard, as tracks. */
export async function workTracks(id: string, heard: readonly string[]): Promise<Track[]> {
  const work = await loadWork(id);
  const known = new Set(heard);
  if (work.status === "original" || work.stories.length === 0) return ownTracks(work, known);
  const from = Math.max(0, firstUnheard(work, known));
  const tracks: Track[] = [];
  for (let index = from; index < work.stories.length && tracks.length < HAND_OVER; index += 1) {
    const track = workTrack(work, index);
    if (track) tracks.push(track);
  }
  const next = work.stories.findIndex((story, index) => index >= from && !story.spoken);
  if (next >= 0) wantStory(id, next);
  return tracks;
}

/** The posts of a feed not heard yet, newest first, as tracks. */
export async function feedTracks(id: string, cleared: readonly string[], heard: readonly string[] = []): Promise<Track[]> {
  const feed = await loadFeed(id);
  const hidden = new Set(cleared);
  const known = new Set(heard);
  const when = (value: string | undefined) => (value ? Date.parse(value) || 0 : 0);
  return feed.items
    .map((item, index) => ({ item, index }))
    .filter((entry) => !hidden.has(itemKey(entry.item)) && !known.has(heardKey({ feedId: id, title: entry.item.title })))
    .sort((left, right) => when(right.item.publishedAt) - when(left.item.publishedAt) || left.index - right.index)
    .slice(0, HAND_OVER)
    .map((entry) => itemTrack(id, feed.name, { ...entry.item, index: entry.index }));
}

/** One post of a feed as a track, found again by its title in case the feed has moved on. */
export async function postTrack(feedId: string, head: FeedHead): Promise<Track | undefined> {
  const feed = await loadFeed(feedId);
  const at = feed.items[head.index]?.title === head.title ? head.index : feed.items.findIndex((item) => item.title === head.title);
  const item = feed.items[at];
  return item ? itemTrack(feedId, feed.name, { ...item, index: at }) : undefined;
}

export async function listTracks(id: string): Promise<Track[]> {
  return [...(await loadList(id)).tracks].slice(0, 40);
}

/** Plays the tracks now, or puts them after what is already waiting. Says false when there was nothing to play. */
export function hand(player: Plays, tracks: readonly Track[], how: "play" | "queue", from?: { readonly name: string; readonly href?: string }): boolean {
  if (tracks.length === 0) return false;
  if (how === "play") player.playTracks(tracks, 0, from);
  else for (const track of tracks) player.keep(track);
  return true;
}

/** The newest posts across every feed that have not been heard or marked. */
export function newPosts(feeds: readonly FeedSummary[], cleared: Record<string, readonly string[]>, heard: readonly string[], limit: number): { readonly feed: FeedSummary; readonly head: FeedHead }[] {
  const rows: { feed: FeedSummary; head: FeedHead; at: number }[] = [];
  const known = new Set(heard);
  for (const feed of feeds) {
    const hidden = new Set(cleared[feed.id] ?? []);
    for (const head of feed.heads ?? []) {
      if (hidden.has(itemKey(head)) || known.has(heardKey({ feedId: feed.id, title: head.title }))) continue;
      rows.push({ feed, head, at: head.publishedAt ? Date.parse(head.publishedAt) || 0 : 0 });
    }
  }
  rows.sort((left, right) => right.at - left.at);
  // No more than two from one feed, so a busy site does not fill the list.
  const taken = new Map<string, number>();
  const out: { feed: FeedSummary; head: FeedHead }[] = [];
  for (const row of rows) {
    const count = taken.get(row.feed.id) ?? 0;
    if (count >= 2) continue;
    taken.set(row.feed.id, count + 1);
    out.push({ feed: row.feed, head: row.head });
    if (out.length >= limit) break;
  }
  return out;
}
