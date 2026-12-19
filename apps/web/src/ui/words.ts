/**
 * The words the whole app uses for the same things, so no two pages say them differently.
 *   spanOf(seconds)  a length: "40 sec", "6 min", "3 h 31 min". (It lives in use-playlist.ts; use it for every length.)
 *   agoOf(iso)       an age: "47 min ago", "3 h ago", "yesterday", "4 days ago", then the date.
 *   trackWord(track) what a track row is, in one word, for the heading of its More sheet: "Post", "Story", "Track".
 */
export function agoOf(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return undefined;
  const minutes = Math.round((Date.now() - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(days > 300 ? { year: "numeric" } : {}) });
}

export function trackWord(track: { readonly feedId: string }): string {
  const kind = track.feedId.includes(":") ? track.feedId.slice(0, track.feedId.indexOf(":")) : "feed";
  if (kind === "feed" || kind === "discover") return "Post";
  if (kind === "lib" || kind === "libtext" || kind === "band") return "Story";
  return "Track";
}
