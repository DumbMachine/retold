/**
 * Likes: the heart on whatever is playing and in every track's More. A liked track goes first in the Liked
 * playlist (`/list/liked`), which the app makes on the first like. The page keeps which tracks are liked so
 * every heart shows the same, and asks the program once when it opens.
 *
 *   useLiked(track)       whether this track is liked
 *   toggleLike(track)     likes or unlikes it, and says so on the line above the player
 */
import { useSyncExternalStore } from "react";

import type { Track } from "@/player/player";

export const LIKED_LIST = "liked";

let keys = new Set<string>();
let asked = false;
const listeners = new Set<() => void>();

const keyOf = (track: { readonly feedId: string; readonly index: number; readonly title: string }) => `${track.feedId}|${track.index}|${track.title}`;

function publish(next: Set<string>): void {
  keys = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!asked) {
    asked = true;
    void fetch("/api/likes")
      .then((response) => (response.ok ? response.json() : { keys: [] }))
      .then((body: unknown) => {
        const list = typeof body === "object" && body !== null && "keys" in body && Array.isArray(body.keys) ? body.keys.filter((key): key is string => typeof key === "string") : [];
        publish(new Set([...list, ...keys]));
      })
      .catch(() => undefined);
  }
  return () => listeners.delete(listener);
}

export function useLiked(track: Track | null | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => (track ? keys.has(keyOf(track)) : false),
    () => false,
  );
}

export function isLiked(track: Track): boolean {
  return keys.has(keyOf(track));
}

/** A track with no text yet cannot be kept whole, so it cannot be liked until it has some. */
export function canLike(track: Track | null | undefined): track is Track {
  return Boolean(track && (track.spoken.trim() || track.audio));
}

/** Likes or unlikes a track. The heart changes at once and goes back if the program refuses. */
export async function toggleLike(track: Track): Promise<boolean> {
  const key = keyOf(track);
  const liked = !keys.has(key);
  const next = new Set(keys);
  if (liked) next.add(key);
  else next.delete(key);
  publish(next);
  const { from: _from, via: _via, ...kept } = track;
  try {
    const response = await fetch("/api/likes", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ track: { ...kept, spoken: kept.spoken || kept.title }, liked }) });
    if (!response.ok) throw new Error("refused");
    // The first like makes the Liked playlist, and every count of it changes: the rail and the Library read again.
    window.dispatchEvent(new Event("hello:lists"));
  } catch {
    const back = new Set(keys);
    if (liked) back.delete(key);
    else back.add(key);
    publish(back);
    throw new Error(liked ? "Could not like that." : "Could not unlike that.");
  }
  return liked;
}
