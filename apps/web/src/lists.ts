import type { Track } from "@/player/player";

/** A track in a playlist: the player's own track, with two things a row can show. */
export interface ListTrack extends Track {
  /** About how long it takes to hear. */
  readonly seconds?: number;
  /** Where a piece the agent wrote took its facts from. */
  readonly sources?: readonly { readonly title: string; readonly url?: string }[];
}

export interface ListSummary {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly count: number;
  readonly seconds: number;
  /** The first few tracks. */
  readonly titles: readonly string[];
}

export interface List {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly tracks: readonly ListTrack[];
}

/** Something named for the server to turn into a track, in place of sending the whole track. */
export type ListItem =
  | { readonly kind: "post"; readonly feed: string; readonly index?: number; readonly url?: string }
  | { readonly kind: "story"; readonly work: string; readonly story: number }
  | { readonly kind: "piece"; readonly title: string; readonly text: string; readonly sources?: readonly { readonly title: string; readonly url?: string }[] };

/** Two tracks are the same thing to hear when they come from the same place under the same title. */
export function trackKey(track: { readonly feedId: string; readonly index: number; readonly title: string }): string {
  return `${track.feedId}|${track.index}|${track.title}`;
}

export async function loadLists(): Promise<readonly ListSummary[]> {
  return (await call<{ lists: ListSummary[] }>("/api/lists", "GET")).lists;
}

export async function loadList(id: string): Promise<List> {
  return (await call<{ list: List }>(`/api/lists/${encodeURIComponent(id)}`, "GET")).list;
}

export async function createList(name: string, options: { readonly description?: string; readonly tracks?: readonly Track[] } = {}): Promise<List> {
  return (await call<{ list: List }>("/api/lists", "POST", { name, ...options })).list;
}

/** Rename, describe, or replace the tracks whole: that is how a page reorders and removes. */
export async function updateList(id: string, change: { readonly name?: string; readonly description?: string; readonly tracks?: readonly Track[] }): Promise<List> {
  return (await call<{ list: List }>(`/api/lists/${encodeURIComponent(id)}`, "PATCH", change)).list;
}

/** Put tracks at the end. `added` is how many were not already there. */
export function addTracks(id: string, tracks: readonly Track[]): Promise<{ readonly list: List; readonly added: number }> {
  return call(`/api/lists/${encodeURIComponent(id)}/tracks`, "POST", { tracks });
}

/** Add things by name and let the server build the tracks. */
export function addItems(id: string, items: readonly ListItem[]): Promise<{ readonly list: List; readonly added: number; readonly problems: readonly string[] }> {
  return call(`/api/lists/${encodeURIComponent(id)}/tracks`, "POST", { items });
}

export async function removeList(id: string): Promise<void> {
  await call(`/api/lists/${encodeURIComponent(id)}`, "DELETE");
}

async function call<T>(url: string, method: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const parsed = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) throw new Error(parsed.error ?? "Could not reach the app");
  return parsed as T;
}
