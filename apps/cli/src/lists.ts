import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { agentDirectory, findFeed, readPost } from "./feeds.ts";
import { readWork } from "./library.ts";
import { normalizeSpeech, SPOKEN_LIMIT } from "./tts.ts";

/**
 * Playlists the reader builds by hand, or asks the agent to build. A playlist is a name
 * and a run of tracks. A track is the player's own track, kept whole, so a playlist plays
 * with nothing else to fetch and a post that has left its feed still plays.
 */

export class ListRequestError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ListRequestError";
    this.status = status;
  }
}

export interface ListSource {
  readonly title: string;
  readonly url?: string;
}

/** The player's track, with two things a page can show beside it. */
export interface ListTrack {
  readonly feedId: string;
  readonly index: number;
  readonly title: string;
  readonly spoken: string;
  readonly feedName: string;
  /** A podcast episode's own sound. */
  readonly audio?: string;
  readonly playlistId?: string;
  readonly algorithmId?: string;
  readonly href?: string;
  readonly figure?: string;
  readonly day?: string;
  /** About how long it takes to hear. */
  readonly seconds?: number;
  /** Where a piece the agent wrote took its facts from. */
  readonly sources?: readonly ListSource[];
}

export interface List {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly tracks: readonly ListTrack[];
}

export interface ListSummary {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly count: number;
  /** About how long the whole playlist takes to hear. */
  readonly seconds: number;
  /** The first few tracks, for a row that says what is inside. */
  readonly titles: readonly string[];
}

/** What can be put in a playlist by naming it, without sending the whole track. */
export type ListItem =
  | { readonly kind: "post"; readonly feed: string; readonly index?: number; readonly url?: string }
  | { readonly kind: "story"; readonly work: string; readonly story: number }
  | { readonly kind: "piece"; readonly title: string; readonly text: string; readonly sources?: readonly ListSource[] };

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TRACK_LIMIT = 500;
const LIST_LIMIT = 200;
/** Spoken at about the rate the issue is measured at: 2.6 words a second. */
const WORDS_PER_SECOND = 2.6;

let chain: Promise<unknown> = Promise.resolve();
let writes = 0;

/** One change at a time. A change reads the file, so two at once would each undo the other. */
function withLists<T>(change: () => Promise<T>): Promise<T> {
  const run = chain.then(change);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Two tracks are the same thing to hear when they come from the same place under the same title. */
export function trackKey(track: { readonly feedId: string; readonly index: number; readonly title: string }): string {
  return `${track.feedId}|${track.index}|${track.title}`;
}

export function secondsOf(spoken: string): number {
  const words = spoken.split(/\s+/).filter(Boolean).length;
  return Math.max(5, Math.round(words / WORDS_PER_SECOND));
}

/** A track as the player needs it, or nothing when it could not be played. */
export function trackFrom(value: unknown): ListTrack | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.feedId !== "string" || !value.feedId || value.feedId.length > 120) return undefined;
  if (typeof value.index !== "number" || !Number.isInteger(value.index) || value.index < 0) return undefined;
  if (typeof value.title !== "string" || !value.title.trim()) return undefined;
  if (typeof value.spoken !== "string") return undefined;
  const spoken = normalizeSpeech(value.spoken, SPOKEN_LIMIT);
  if (!spoken) return undefined;
  const short = (field: unknown, limit: number): string | undefined => (typeof field === "string" && field.trim() ? field.trim().slice(0, limit) : undefined);
  const sources = Array.isArray(value.sources) ? value.sources.flatMap((item) => sourceFrom(item) ?? []).slice(0, 12) : [];
  const playlistId = short(value.playlistId, 80);
  const algorithmId = short(value.algorithmId, 80);
  const href = short(value.href, 2_000);
  const figure = short(value.figure, 16);
  const day = short(value.day, 10);
  const audio = short(value.audio, 2_000);
  return {
    feedId: value.feedId,
    index: value.index,
    title: value.title.trim().slice(0, 300),
    spoken,
    feedName: short(value.feedName, 200) ?? "",
    ...(audio && /^https?:\/\//.test(audio) ? { audio } : {}),
    ...(playlistId ? { playlistId } : {}),
    ...(algorithmId ? { algorithmId } : {}),
    ...(href ? { href } : {}),
    ...(figure ? { figure } : {}),
    ...(day ? { day } : {}),
    seconds: typeof value.seconds === "number" && value.seconds > 0 ? Math.round(value.seconds) : secondsOf(spoken),
    ...(sources.length > 0 ? { sources } : {}),
  };
}

function sourceFrom(value: unknown): ListSource | undefined {
  if (!isRecord(value) || typeof value.title !== "string" || !value.title.trim()) return undefined;
  const url = typeof value.url === "string" && /^https?:\/\//.test(value.url) ? value.url.slice(0, 2_000) : undefined;
  return { title: value.title.trim().slice(0, 200), ...(url ? { url } : {}) };
}

function tracksFrom(value: unknown): ListTrack[] {
  if (!Array.isArray(value)) throw new ListRequestError("Expected a list of tracks");
  const tracks: ListTrack[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const track = trackFrom(item);
    if (!track) throw new ListRequestError("A track needs feedId, index, title and spoken text");
    if (seen.has(trackKey(track))) continue;
    seen.add(trackKey(track));
    tracks.push(track);
  }
  if (tracks.length > TRACK_LIMIT) throw new ListRequestError(`A playlist holds ${TRACK_LIMIT} tracks at most`);
  return tracks;
}

export function summaryOf(list: List): ListSummary {
  return {
    id: list.id,
    name: list.name,
    ...(list.description ? { description: list.description } : {}),
    createdAt: list.createdAt,
    updatedAt: list.updatedAt,
    count: list.tracks.length,
    seconds: list.tracks.reduce((sum, track) => sum + (track.seconds ?? secondsOf(track.spoken)), 0),
    titles: list.tracks.slice(0, 4).map((track) => track.title),
  };
}

export async function listLists(root = agentDirectory()): Promise<ListSummary[]> {
  return (await readAll(root)).map(summaryOf).sort((left, right) => right.updatedAt - left.updatedAt);
}

export async function readList(id: string, root = agentDirectory()): Promise<List | undefined> {
  return (await readAll(root)).find((list) => list.id === id);
}

export async function createList(input: { readonly name?: unknown; readonly description?: unknown; readonly tracks?: unknown }, root = agentDirectory()): Promise<List> {
  const name = nameFrom(input.name);
  const description = descriptionFrom(input.description);
  const tracks = input.tracks === undefined ? [] : tracksFrom(input.tracks);
  return withLists(async () => {
    const all = await readAll(root);
    if (all.length >= LIST_LIMIT) throw new ListRequestError(`There can be ${LIST_LIMIT} playlists at most`);
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "playlist";
    let id = base;
    for (let suffix = 2; all.some((list) => list.id === id); suffix += 1) id = `${base}-${suffix}`;
    const now = Date.now();
    const list: List = { id, name, ...(description ? { description } : {}), createdAt: now, updatedAt: now, tracks };
    await writeAll(root, [...all, list]);
    return list;
  });
}

/** Rename a playlist, describe it, or replace its tracks whole (which is how a page reorders and removes). */
export async function updateList(id: string, change: { readonly name?: unknown; readonly description?: unknown; readonly tracks?: unknown }, root = agentDirectory()): Promise<List> {
  const name = change.name === undefined ? undefined : nameFrom(change.name);
  const description = change.description === undefined ? undefined : descriptionFrom(change.description);
  const tracks = change.tracks === undefined ? undefined : tracksFrom(change.tracks);
  return mutate(id, root, (list) => {
    const { description: kept, ...rest } = list;
    const said = description === undefined ? kept : description;
    return { ...rest, ...(name !== undefined ? { name } : {}), ...(said ? { description: said } : {}), ...(tracks ? { tracks } : {}) };
  });
}

/** Put tracks at the end. One already there, by where it came from and its title, is left where it is. */
export async function appendTracks(id: string, value: unknown, root = agentDirectory()): Promise<{ readonly list: List; readonly added: number }> {
  const tracks = tracksFrom(Array.isArray(value) ? value : [value]);
  let added = 0;
  const list = await mutate(id, root, (current) => {
    const have = new Set(current.tracks.map(trackKey));
    const fresh = tracks.filter((track) => !have.has(trackKey(track)));
    if (current.tracks.length + fresh.length > TRACK_LIMIT) throw new ListRequestError(`A playlist holds ${TRACK_LIMIT} tracks at most`);
    added = fresh.length;
    return { ...current, tracks: [...current.tracks, ...fresh] };
  });
  return { list, added };
}

/** The playlist a heart fills. It is made by the first like and keeps the newest like first. */
export const LIKED_ID = "liked";

/** The keys of every liked track, so a page can show which hearts are full. */
export async function likedKeys(root = agentDirectory()): Promise<string[]> {
  const list = (await readAll(root)).find((item) => item.id === LIKED_ID);
  return list ? list.tracks.map(trackKey) : [];
}

/** Like or unlike one track. A like puts it first in Liked; unliking takes it out wherever it is. */
export async function setLiked(value: unknown, liked: boolean, root = agentDirectory()): Promise<{ readonly liked: boolean; readonly count: number }> {
  const [track] = tracksFrom([value]);
  if (!track) throw new ListRequestError("That cannot be liked");
  return withLists(async () => {
    const all = await readAll(root);
    const now = Date.now();
    const current = all.find((item) => item.id === LIKED_ID) ?? { id: LIKED_ID, name: "Liked", description: "Everything you pressed the heart on, newest first.", createdAt: now, updatedAt: now, tracks: [] };
    const key = trackKey(track);
    const rest = current.tracks.filter((item) => trackKey(item) !== key);
    const tracks = liked ? [track, ...rest].slice(0, TRACK_LIMIT) : rest;
    const next: List = { ...current, updatedAt: now, tracks };
    const others = all.filter((item) => item.id !== LIKED_ID);
    // Liked comes first among the playlists, as it does in every music app.
    await writeAll(root, [next, ...others]);
    return { liked, count: tracks.length };
  });
}

export function removeList(id: string, root = agentDirectory()): Promise<List> {
  return withLists(async () => {
    const all = await readAll(root);
    const list = all.find((item) => item.id === id);
    if (!list) throw new ListRequestError("Unknown playlist", 404);
    await writeAll(
      root,
      all.filter((item) => item.id !== id),
    );
    return list;
  });
}

/**
 * The track for something named and not sent: a post of a followed feed, a story of a
 * work in the library, or a piece written for this playlist. Each is built the way the
 * page builds it, so what was heard and the story screen are the same wherever it plays.
 */
export async function trackForItem(listId: string, item: ListItem, root = agentDirectory()): Promise<ListTrack> {
  if (item.kind === "post") {
    const source = await findFeed(item.feed);
    if (!source) throw new ListRequestError(`There is no followed source with the id ${item.feed}`, 404);
    let index = item.index;
    if (index === undefined && item.url) {
      for (let at = 0; at < 200 && index === undefined; at += 1) {
        const found = await readPost(item.feed, at);
        if (!found) break;
        if (found.item.link === item.url) index = at;
      }
    }
    const post = index === undefined ? undefined : await readPost(item.feed, index);
    if (!post || index === undefined) throw new ListRequestError("That post is not in the source now", 404);
    const spoken = normalizeSpeech(post.item.body?.trim() ? post.item.body : post.item.title, SPOKEN_LIMIT) || post.item.title;
    return {
      feedId: item.feed,
      index,
      title: post.item.title,
      spoken,
      feedName: source.name,
      ...(post.item.audio ? { audio: post.item.audio } : {}),
      href: `/feed/${item.feed}/${index}`,
      seconds: secondsOf(spoken),
      ...(post.item.link ? { sources: [{ title: post.item.title, url: post.item.link }] } : {}),
    };
  }
  if (item.kind === "story") {
    const work = await readWork(item.work, root);
    if (!work) throw new ListRequestError(`There is nothing in the library with the id ${item.work}`, 404);
    // Stories are numbered from one where people see them.
    const index = item.story - 1;
    const story = work.stories[index];
    if (!story) throw new ListRequestError(`${work.title} has ${work.stories.length} stories`, 404);
    if (!story.spoken) throw new ListRequestError(`Story ${item.story} of ${work.title} has not been written yet`, 409);
    const spoken = normalizeSpeech(story.spoken, SPOKEN_LIMIT);
    return { feedId: `lib:${work.id}`, index, title: story.title, spoken, feedName: work.title, href: `/library/${work.id}`, seconds: story.seconds ?? secondsOf(spoken) };
  }
  const title = item.title.trim().slice(0, 300);
  const spoken = normalizeSpeech(item.text.replace(/[*_#`>]/g, ""), SPOKEN_LIMIT);
  if (!title || !spoken) throw new ListRequestError("A written piece needs a title and its text");
  const list = await readList(listId, root);
  if (!list) throw new ListRequestError("Unknown playlist", 404);
  // A written piece belongs to its playlist. Its number is one past the highest given so far, so it never changes.
  const own = list.tracks.filter((track) => track.feedId === `list:${listId}`);
  const index = own.reduce((highest, track) => Math.max(highest, track.index + 1), 0);
  const sources = (item.sources ?? []).flatMap((source) => sourceFrom(source) ?? []).slice(0, 12);
  return { feedId: `list:${listId}`, index, title, spoken, feedName: list.name, href: `/list/${listId}`, seconds: secondsOf(spoken), ...(sources.length > 0 ? { sources } : {}) };
}

/** Add named things to a playlist, in order. What could not be added is said, and the rest still goes in. */
export async function addItems(id: string, items: readonly ListItem[], root = agentDirectory()): Promise<{ readonly list: List; readonly added: string[]; readonly problems: string[] }> {
  if (!(await readList(id, root))) throw new ListRequestError("Unknown playlist", 404);
  const added: string[] = [];
  const problems: string[] = [];
  let list: List | undefined;
  for (const item of items) {
    try {
      const track = await trackForItem(id, item, root);
      const result = await appendTracks(id, track, root);
      list = result.list;
      if (result.added > 0) added.push(track.title);
      else problems.push(`"${track.title}" is already in the playlist`);
    } catch (error: unknown) {
      problems.push(error instanceof Error && error.message ? error.message : "Could not add one item");
    }
  }
  const now = list ?? (await readList(id, root));
  if (!now) throw new ListRequestError("Unknown playlist", 404);
  return { list: now, added, problems };
}

function mutate(id: string, root: string, change: (list: List) => List): Promise<List> {
  return withLists(async () => {
    const all = await readAll(root);
    const current = all.find((item) => item.id === id);
    if (!current) throw new ListRequestError("Unknown playlist", 404);
    const next = { ...change(current), updatedAt: Date.now() };
    await writeAll(
      root,
      all.map((item) => (item.id === id ? next : item)),
    );
    return next;
  });
}

function nameFrom(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new ListRequestError("A playlist needs a name");
  return value.trim().replace(/\s+/g, " ").slice(0, 80);
}

function descriptionFrom(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") throw new ListRequestError("Expected the description as text");
  return value.trim().replace(/\s+/g, " ").slice(0, 400);
}

function listFrom(value: unknown): List | undefined {
  if (!isRecord(value) || typeof value.id !== "string" || !ID.test(value.id) || typeof value.name !== "string" || !Array.isArray(value.tracks)) return undefined;
  const createdAt = typeof value.createdAt === "number" ? value.createdAt : 0;
  return {
    id: value.id,
    name: value.name,
    ...(typeof value.description === "string" && value.description ? { description: value.description } : {}),
    createdAt,
    updatedAt: typeof value.updatedAt === "number" ? value.updatedAt : createdAt,
    tracks: value.tracks.flatMap((item) => trackFrom(item) ?? []),
  };
}

function listsPath(root: string): string {
  return path.join(root, "lists.json");
}

async function readAll(root: string): Promise<List[]> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(listsPath(root), "utf8"));
  } catch {
    return [];
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.lists)) return [];
  return parsed.lists.flatMap((item) => listFrom(item) ?? []);
}

async function writeAll(root: string, lists: readonly List[]): Promise<void> {
  const file = listsPath(root);
  await mkdir(path.dirname(file), { recursive: true });
  writes += 1;
  const temp = `${file}.${process.pid}.${writes}.partial`;
  await writeFile(temp, JSON.stringify({ lists }, null, 2));
  await rename(temp, file);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
