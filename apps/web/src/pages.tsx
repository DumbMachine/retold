import { Sparkles } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { itemTrack, usePlayer } from "@/player/player";
import { loadFeed, refreshFeed, summarizePost, type FeedDocument, type PostSummary } from "@/reader";
import { navigate } from "@/router";
import { heardKey, readHeard, subscribeHeard } from "@/triage";
import { EmptyState, InlineNotice, PlaylistHeader, TopBar, TrackRowSkeleton, agoOf, trackActions } from "@/ui";

/** One feed's document, read again while the app is still fetching it. */
export function useFeed(id: string): { readonly feed: FeedDocument | null; readonly error: string | null; readonly reload: (force: boolean) => Promise<void> } {
  const [feed, setFeed] = useState<FeedDocument | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async (force: boolean) => {
    try {
      const next = force ? await refreshFeed(id) : await loadFeed(id);
      setFeed(next);
      setError(next.items.length === 0 && next.error ? next.error : null);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Could not read that feed");
    }
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    let polls = 0;
    setFeed(null);
    setError(null);
    const pull = () => {
      loadFeed(id)
        .then((next) => {
          if (cancelled) return;
          setFeed(next);
          setError(next.items.length === 0 && next.error ? next.error : null);
          if (!next.refreshing || polls >= 40) return;
          polls += 1;
          timer = window.setTimeout(pull, 1500);
        })
        .catch((caught: unknown) => {
          if (!cancelled) setError(caught instanceof Error ? caught.message : "Could not read that feed");
        });
    };
    pull();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [id]);

  return { feed, error, reload };
}

export function PostPage({ id, index }: { readonly id: string; readonly index: number }) {
  const { feed, error, reload } = useFeed(id);
  const player = usePlayer();
  const heardKeys = useSyncExternalStore(subscribeHeard, readHeard);
  const [summary, setSummary] = useState<PostSummary | null>(null);
  const [summaryError, setSummaryError] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    setSummary(null);
    setSummaryError(false);
  }, [id, index]);

  const item = feed?.items[index];

  if (error && !feed) {
    return (
      <>
        <TopBar title="Post" />
        <div className="px-4 pt-6 md:px-6">
          <InlineNotice tone="problem" action={{ label: "Try again", onPress: () => void reload(false) }}>
            This post could not be loaded.
          </InlineNotice>
        </div>
      </>
    );
  }
  if (!feed) {
    return (
      <>
        <TopBar />
        <div className="px-2 pt-28 md:px-4">
          <TrackRowSkeleton rows={4} lead="none" />
        </div>
      </>
    );
  }
  if (!item) {
    return (
      <>
        <TopBar title={feed.name} />
        <EmptyState title="That post is not in this feed any more" text="Feeds list only their latest posts." action={{ label: `Go to ${feed.name}`, onPress: () => navigate(`/feed/${id}`) }} />
      </>
    );
  }

  const track = itemTrack(id, feed.name, { ...item, index });
  const current = player.isCurrent(id, index);
  const playing = current && player.phase === "playing";
  const minutes = item.body && item.body.length >= 600 ? `${Math.max(1, Math.min(20, Math.round(item.body.length / 1000)))} min` : null;

  function summarise() {
    setPending(true);
    setSummaryError(false);
    summarizePost(id, index)
      .then(setSummary)
      .catch(() => setSummaryError(true))
      .finally(() => setPending(false));
  }

  return (
    <>
      <TopBar title={item.title} />
      <PlaylistHeader
        cover={{ title: feed.name, kind: "feed", ...(feed.home ?? feed.siteUrl ? { home: feed.home ?? feed.siteUrl } : {}) }}
        eyebrow={feed.name}
        title={item.title}
        meta={[agoOf(item.publishedAt), minutes].filter(Boolean).join(" · ")}
        play={{ state: current && player.preparing ? "preparing" : playing ? "playing" : "idle", label: playing ? "Pause" : current ? "Continue" : "Play", onPress: () => player.playNow(track) }}
        menu={trackActions(track, {
          player,
          heard: heardKeys.includes(heardKey(track)),
          ...(item.link ? { original: item.link } : {}),
          extra: item.body && !summary ? [{ label: pending ? "Summarising…" : "Summarise it", icon: Sparkles, disabled: pending, onSelect: summarise }] : [],
        })}
      >
        {pending ? <InlineNotice tone="working">Writing a summary…</InlineNotice> : null}
        {summaryError ? (
          <InlineNotice tone="problem" action={{ label: "Try again", onPress: summarise }}>
            The summary could not be written just now.
          </InlineNotice>
        ) : null}
        {summary ? (
          <div className="flex max-w-prose flex-col gap-1 border-l-2 border-pen pl-4">
            <p className="t-eyebrow text-pen-ink">In short</p>
            <p className="font-serif text-lg leading-snug">{summary.summary}</p>
          </div>
        ) : null}
      </PlaylistHeader>
      <article className="px-4 pt-2 pb-6 md:px-6">
        {item.body ? (
          <div className="flex max-w-prose flex-col gap-4 font-serif text-[1.0625rem] leading-7">
            {item.body
              .split(/\n{2,}/)
              .filter((paragraph) => paragraph.trim())
              .map((paragraph, at) => (
                <p key={at} className="whitespace-pre-wrap">
                  {paragraph.trim()}
                </p>
              ))}
          </div>
        ) : (
          <p className="t-meta">This feed carries only the headline. Open the original from More to read it; playing it reads the page aloud when the page can be fetched.</p>
        )}
      </article>
    </>
  );
}
