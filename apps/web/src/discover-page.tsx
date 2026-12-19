import { Check, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { ItemMenu } from "@/components/item-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  loadDiscover,
  loadPublication,
  loadPublicationText,
  savePublication,
  type DiscoverCatalog,
  type DiscoverPreview,
  type DiscoverSource,
} from "@/discover";
import { FeedCover } from "@/feed-cover";
import { usePlayer } from "@/player/player";
import { spokenText } from "@/player/speech";
import { go, navigate } from "@/router";
import { heardKey } from "@/triage";
import { EmptyState, InlineNotice, PlaylistHeader, TopBar, TrackRow, TrackRowSkeleton, agoOf, say, trackActions, usePlaylist, type Entry } from "@/ui";

/** A feed not yet followed: the same playlist page as any feed, with Follow in place of what a followed feed offers. */
export function DiscoverFeedPage({ id, onSaved }: { readonly id: string; readonly onSaved: () => void }) {
  const player = usePlayer();
  const [publication, setPublication] = useState<DiscoverPreview | null>(null);
  const [error, setError] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [following, setFollowing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(false);
    loadPublication(id)
      .then((next) => {
        if (cancelled) return;
        setPublication(next);
        setSavedId(next.savedId);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [id, tick]);

  const name = publication?.name ?? "Feed";
  const feedId = `discover:${id}`;
  // A post here is not saved anywhere, so its text is read when it is about to play.
  const entries = useMemo<Entry[]>(
    () =>
      (publication?.items ?? []).map((item) => ({
        key: heardKey({ feedId, title: item.title }),
        load: async () => {
          const text = await loadPublicationText(id, item.index);
          return { feedId, index: item.index, title: item.title, spoken: spokenText(text.trim() ? text : item.title), feedName: publication?.name ?? "Feed", ...(item.link ? { href: item.link } : {}), ...(item.audio ? { audio: item.audio } : {}) };
        },
      })),
    [publication, id, feedId],
  );
  const run = usePlaylist(entries, { name: `discover:${id}` });

  if (error && !publication) {
    return (
      <>
        <TopBar title="Feed" />
        <div className="px-4 pt-6 md:px-6">
          <InlineNotice tone="problem" action={{ label: "Try again", onPress: () => setTick((current) => current + 1) }}>
            This feed could not be read just now.
          </InlineNotice>
        </div>
      </>
    );
  }
  if (!publication) {
    // The name was on the row that led here, so the page can say what it is before its posts arrive.
    const known = storedName(id) ?? "Feed";
    return (
      <>
        <TopBar title={known} />
        <PlaylistHeader cover={{ title: known, kind: "feed" }} eyebrow="Feed" title={known} meta="Reading its latest posts…" play={{ state: "preparing", label: "Play", onPress: () => undefined, disabled: true }} />
        <div className="px-2 md:px-4">
          <TrackRowSkeleton rows={8} lead="none" />
        </div>
      </>
    );
  }

  function follow() {
    setFollowing(true);
    setProblem(null);
    savePublication(id)
      .then((feed) => {
        setSavedId(feed.id || id);
        onSaved();
        say(`Following ${name}.`, `/feed/${feed.id || id}`);
      })
      .catch(() => setProblem("Could not follow that just now."))
      .finally(() => setFollowing(false));
  }

  return (
    <>
      <TopBar title={name} />
      <PlaylistHeader
        cover={{ title: name, kind: "feed", ...(publication.site ? { home: publication.site } : {}) }}
        eyebrow="Feed"
        title={name}
        meta={[publication.author, `${publication.items.length} ${publication.items.length === 1 ? "post" : "posts"}`].filter(Boolean).join(" · ")}
        {...(publication.description ? { description: publication.description } : {})}
        play={run.header}
        actions={
          savedId ? (
            <button type="button" data-ui="follow" className="mr-1 ml-2.5 inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-rule px-3.5 text-[0.8125rem] font-semibold text-muted-foreground" onClick={() => navigate(`/feed/${savedId}`)}>
              <Check className="size-3.5" aria-hidden="true" />
              Following
            </button>
          ) : (
            <button type="button" data-ui="follow" disabled={following} className="btn btn-pen lip-sm mr-1 ml-2.5 h-9 px-3.5 shrink-0 items-center text-[0.8125rem] disabled:opacity-50" onClick={follow}>
              {following ? "Following…" : "Follow"}
            </button>
          )
        }
        menu={publication.site ? [{ label: "Open the site", icon: ExternalLink, onSelect: () => window.open(publication.site, "_blank", "noopener") }] : []}
      >
        {problem || run.problem ? <InlineNotice tone="problem">{problem ?? run.problem}</InlineNotice> : null}
      </PlaylistHeader>
      <div className="flex flex-col px-2 md:px-4">
        {publication.items.map((item, index) => (
          <TrackRow
            key={item.index}
            title={item.title}
            subtitle={[agoOf(item.publishedAt), item.summary].filter(Boolean).join(" · ")}
            state={run.stateOf(index)}
            heard={run.isHeard(index)}
            onPlay={() => run.play(index)}
            menuTitle="Post"
            actions={trackActions(
              { feedId, index: item.index, title: item.title, spoken: "", feedName: name, ...(item.link ? { href: item.link } : {}) },
              { player, heard: run.isHeard(index), here: `/discover/${id}`, load: () => run.resolve(index), ...(item.link ? { original: item.link } : {}) },
            )}
          />
        ))}
        {publication.items.length === 0 ? <EmptyState title="No posts right now" text="This feed lists nothing at the moment." /> : null}
      </div>
    </>
  );
}

function storedName(id: string): string | null {
  try {
    return sessionStorage.getItem(`hello.discover.name:${id}`);
  } catch {
    return null;
  }
}
