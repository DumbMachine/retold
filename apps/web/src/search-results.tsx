/**
 * What the Library's search finds in the words themselves: posts of the followed feeds, and stories of the library
 * in their retelling or the text they were cut from. Each is a TrackRow that plays when pressed, with the words
 * around what matched under its title. The names that match are listed above it by the Library itself.
 */
import { useEffect, useState } from "react";

import { loadWork, workTrack } from "@/library";
import { usePlayer, type Track } from "@/player/player";
import { navigate } from "@/router";
import { postTrack } from "@/shelf";
import { EmptyState, TrackRow, TrackRowSkeleton, say, trackActions, type CoverKind } from "@/ui";

interface PostHit {
  readonly feed: string;
  readonly feedName: string;
  readonly index: number;
  readonly title: string;
  readonly link?: string;
  readonly publishedAt?: string;
  readonly snippet: string;
}

interface StoryHit {
  readonly work: string;
  readonly workTitle: string;
  readonly kind: string;
  readonly index: number;
  readonly title: string;
  readonly snippet: string;
}

interface Found {
  readonly query: string;
  readonly posts: readonly PostHit[];
  readonly stories: readonly StoryHit[];
}

const KIND_COVER: Record<string, CoverKind> = { book: "book", video: "video", article: "article", file: "file" };

export function SearchResults({ query, names }: { readonly query: string; readonly names: number }) {
  const player = usePlayer();
  const [found, setFound] = useState<Found | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);

  useEffect(() => {
    const words = query.trim();
    if (words.length < 2) {
      setFound(null);
      return;
    }
    const stop = new AbortController();
    // Asked once typing pauses, not on every letter.
    const wait = window.setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(words)}`, { signal: stop.signal })
        .then((response) => (response.ok ? (response.json() as Promise<Found>) : Promise.reject(new Error("search"))))
        .then((next) => {
          setFound(next);
          setFailed(false);
        })
        .catch(() => !stop.signal.aborted && setFailed(true));
    }, 250);
    return () => {
      window.clearTimeout(wait);
      stop.abort();
    };
  }, [query]);

  if (query.trim().length < 2) return null;
  if (failed) return <p className="t-meta px-1 py-3">The words could not be searched. Check that the app is still running.</p>;
  if (!found || found.query !== query.trim())
    return (
      <div className="pt-2">
        <TrackRowSkeleton rows={3} lead="cover" />
      </div>
    );
  if (found.posts.length === 0 && found.stories.length === 0) {
    return names === 0 ? <EmptyState title="Nothing matches that" text="Nothing in your feeds or your library has those words. Try fewer of them." /> : null;
  }

  const play = (key: string, load: () => Promise<Track | undefined>, fallback?: string) => {
    setLoadingKey(key);
    load()
      .then((track) => {
        if (track) player.playNow(track);
        else if (fallback) navigate(fallback);
        else say("That has nothing to play yet.");
      })
      .catch(() => say("That could not be loaded."))
      .finally(() => setLoadingKey((current) => (current === key ? null : current)));
  };
  const stateOf = (key: string, track: { readonly feedId: string; readonly title: string }) => {
    if (loadingKey === key) return "preparing" as const;
    const current = player.track?.feedId === track.feedId && player.track.title === track.title;
    return current ? (player.preparing ? "preparing" : player.phase === "playing" ? "playing" : "paused") : "idle";
  };

  return (
    <div className="flex flex-col gap-4 pt-3" data-ui="search-results">
      {found.posts.length > 0 ? (
        <section className="flex flex-col gap-1">
          <h2 className="t-eyebrow px-1">In your feeds</h2>
          {found.posts.map((hit) => {
            const key = `post-${hit.feed}-${hit.index}`;
            const head = { index: hit.index, title: hit.title, ...(hit.link ? { link: hit.link } : {}), ...(hit.publishedAt ? { publishedAt: hit.publishedAt } : {}) };
            const stub: Track = { feedId: hit.feed, index: hit.index, title: hit.title, spoken: "", feedName: hit.feedName, href: `/feed/${hit.feed}/${hit.index}` };
            const load = () => postTrack(hit.feed, head);
            return (
              <TrackRow
                key={key}
                cover={{ title: hit.feedName, kind: "feed" }}
                title={hit.title}
                subtitle={`${hit.feedName} · ${hit.snippet}`}
                state={stateOf(key, stub)}
                onPlay={() => play(key, load)}
                menuTitle="Post"
                actions={trackActions(stub, { player, here: "/library", ...(hit.link ? { original: hit.link } : {}), load })}
              />
            );
          })}
        </section>
      ) : null}
      {found.stories.length > 0 ? (
        <section className="flex flex-col gap-1">
          <h2 className="t-eyebrow px-1">In your library</h2>
          {found.stories.map((hit) => {
            const key = `story-${hit.work}-${hit.index}`;
            const stub: Track = { feedId: `lib:${hit.work}`, index: hit.index, title: hit.title, spoken: "", feedName: hit.workTitle, href: `/library/${hit.work}` };
            const load = () => loadWork(hit.work).then((work) => workTrack(work, hit.index));
            return (
              <TrackRow
                key={key}
                cover={{ title: hit.workTitle, kind: KIND_COVER[hit.kind] ?? "article" }}
                title={hit.title}
                subtitle={`${hit.workTitle} · ${hit.snippet}`}
                state={stateOf(key, stub)}
                onPlay={() => play(key, load, `/library/${hit.work}`)}
                menuTitle="Story"
                actions={trackActions(stub, { player, here: "/library", load })}
              />
            );
          })}
        </section>
      ) : null}
    </div>
  );
}
