const CLEARED_KEY = "hello-cleared";
const PASSED_KEY = "hello-passed";
const HEARD_KEY = "hello-heard";

export function itemKey(item: { readonly link?: string; readonly title: string; readonly publishedAt?: string }): string {
  return `${item.link ?? item.title}-${item.publishedAt ?? ""}`;
}

export function freshKeys(
  items: readonly { readonly key: string; readonly kept: boolean }[],
  cleared: readonly string[],
): string[] {
  const hidden = new Set(cleared);
  return items.filter((item) => !item.kept && !hidden.has(item.key)).map((item) => item.key);
}

export function readCleared(): Record<string, readonly string[]> {
  return readMap(CLEARED_KEY);
}

export function clearFeed(feedId: string, keys: readonly string[]): Record<string, readonly string[]> {
  const current = readCleared();
  const next = { ...current, [feedId]: [...new Set([...(current[feedId] ?? []), ...keys])] };
  writeMap(CLEARED_KEY, next);
  return next;
}

export function hasPassed(id: string): boolean {
  return readList(PASSED_KEY).includes(id);
}

export function passPlaylist(id: string): void {
  const current = readList(PASSED_KEY);
  if (current.includes(id)) return;
  writeList(PASSED_KEY, [...current, id].slice(-200));
}

function readMap(key: string): Record<string, readonly string[]> {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "") as unknown;
    if (!isRecord(parsed)) return {};
    const next: Record<string, string[]> = {};
    for (const [id, value] of Object.entries(parsed)) {
      if (Array.isArray(value) && value.every((item) => typeof item === "string")) next[id] = value;
    }
    return next;
  } catch {
    return {};
  }
}

function writeMap(key: string, value: Record<string, readonly string[]>): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be full or blocked. This visit still shows the list.
  }
}

function readList(key: string): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "") as unknown;
    return Array.isArray(parsed) && parsed.every((item) => typeof item === "string") ? parsed : [];
  } catch {
    return [];
  }
}

function writeList(key: string, value: readonly string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be full or blocked. Playback still continues.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Put back what was marked as heard, after an undo. */
export function restoreCleared(before: Record<string, readonly string[]>): Record<string, readonly string[]> {
  try {
    localStorage.setItem(CLEARED_KEY, JSON.stringify(before));
  } catch {
    // The undo lasts for this visit only.
  }
  return before;
}

/** A story of an issue, named so that the same story is the same on any page: its day, its section, and its title. */
export function storyKey(track: { readonly day?: string; readonly feedId: string; readonly title: string }): string {
  return `${track.day ?? ""}|${track.feedId}|${track.title}`;
}

/** Room for a few dozen whole books: a book is a hundred stories or more. */
const HEARD_LIMIT = 8000;

/**
 * The one name a track is heard under, whatever page lists it. A story of the issue keeps its day;
 * a story of a book is the same story retold or in its own words; a post is its feed and title.
 */
export function heardKey(track: { readonly day?: string; readonly feedId: string; readonly title: string }): string {
  return storyKey({ ...(track.day ? { day: track.day } : {}), feedId: track.feedId.replace(/^libtext:/, "lib:"), title: track.title });
}

const heardListeners = new Set<() => void>();
let heardCache: readonly string[] | null = null;

/** The stories the reader has heard or skipped. Today leaves them out, as a reader leaves out what was read. */
export function readHeard(): readonly string[] {
  heardCache ??= readList(HEARD_KEY);
  return heardCache;
}

export function setHeard(keys: readonly string[], heard: boolean): void {
  const current = readHeard();
  const next = heard ? [...new Set([...current, ...keys])].slice(-HEARD_LIMIT) : current.filter((key) => !keys.includes(key));
  if (next.length === current.length && next.every((key, index) => key === current[index])) return;
  heardCache = next;
  writeList(HEARD_KEY, next);
  for (const listener of heardListeners) listener();
}

export function subscribeHeard(listener: () => void): () => void {
  heardListeners.add(listener);
  return () => heardListeners.delete(listener);
}

/** A track counts as heard when it ran to its end, or when this share of it had played. Skipping it is not hearing it. */
export const HEARD_SHARE = 0.85;

/** How far into a track the listener got, for one left partway: seconds in, and its length. */
export interface Place {
  readonly t: number;
  readonly d: number;
}

const PLACE_KEY = "hello-places";
const PLACE_LIMIT = 400;
const placeListeners = new Set<() => void>();
let places: Record<string, Place> | null = null;
/** What the pages were last told. It changes only when they are told, so a row is not drawn again every second. */
let placesShown: Readonly<Record<string, Place>> = {};
let placesToldAt = 0;

function loadPlaces(): Record<string, Place> {
  if (places) return places;
  const next: Record<string, Place> = {};
  try {
    const parsed = JSON.parse(localStorage.getItem(PLACE_KEY) ?? "") as unknown;
    if (isRecord(parsed)) {
      for (const [key, value] of Object.entries(parsed)) {
        if (isRecord(value) && typeof value.t === "number" && typeof value.d === "number" && value.t > 0 && value.d > 0) next[key] = { t: value.t, d: value.d };
      }
    }
  } catch {
    // Nothing kept: every track starts at its beginning.
  }
  places = next;
  placesShown = { ...next };
  return next;
}

function tellPlaces(): void {
  placesShown = { ...loadPlaces() };
  placesToldAt = Date.now();
  for (const listener of placeListeners) listener();
}

/** Where each track left partway was left. Keys are heardKey names. */
export function readPlaces(): Readonly<Record<string, Place>> {
  loadPlaces();
  return placesShown;
}

/** The place kept for one track, read fresh. The player asks this when it starts a track. */
export function placeOf(key: string): Place | undefined {
  return loadPlaces()[key];
}

export function setPlace(key: string, t: number, d: number): void {
  const all = loadPlaces();
  const fresh = !(key in all);
  delete all[key];
  all[key] = { t: Math.round(t), d: Math.round(d) };
  const keys = Object.keys(all);
  for (const old of keys.slice(0, Math.max(0, keys.length - PLACE_LIMIT))) delete all[old];
  try {
    localStorage.setItem(PLACE_KEY, JSON.stringify(all));
  } catch {
    // Storage can be full or blocked. Playback still continues.
  }
  if (fresh || Date.now() - placesToldAt > 5000) tellPlaces();
}

export function clearPlaces(keys: readonly string[]): void {
  const all = loadPlaces();
  let changed = false;
  for (const key of keys) {
    if (key in all) {
      delete all[key];
      changed = true;
    }
  }
  if (!changed) return;
  try {
    localStorage.setItem(PLACE_KEY, JSON.stringify(all));
  } catch {
    // Storage can be full or blocked.
  }
  tellPlaces();
}

export function subscribePlaces(listener: () => void): () => void {
  placeListeners.add(listener);
  return () => placeListeners.delete(listener);
}
