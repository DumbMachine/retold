import { BookOpenText, Check, CircleCheck, ExternalLink, Eye, EyeOff, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { dropTitle } from "@/issue";
import { useFeed } from "@/pages";
import { itemTrack, usePlayer } from "@/player/player";
import type { FeedItem } from "@/reader";
import { goBack, navigate } from "@/router";
import { heardKey, itemKey, readCleared, setHeard } from "@/triage";
import { ConfirmSheet, EmptyState, Menu, InlineNotice, PlaylistHeader, TopBar, TrackRow, TrackRowSkeleton, agoOf, say, spanOf, trackActions, usePlaylist, type Entry, type MenuItem, wholeActions } from "@/ui";

const VISITED_KEY = "hello.visited";
const HIDE_KEY = "hello.feed.hideHeard";

/** One feed as a playlist that fills itself: its posts are the tracks, newest first. */
export function SourcePage({ id, onUnfollowed }: { readonly id: string; readonly onUnfollowed: () => void }) {
  const player = usePlayer();
  const { feed, error, reload } = useFeed(id);
  const [checking, setChecking] = useState(false);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [hideHeard, setHideHeard] = useState(() => readFlag(HIDE_KEY));
  const [lastVisit] = useState(() => visit(id));

  const name = feed?.name ?? "Feed";
  const rows = useMemo(() => {
    const items = feed?.items ?? [];
    const when = (item: FeedItem) => (item.publishedAt ? Date.parse(item.publishedAt) || 0 : 0);
    return items
      .map((item, index) => ({ item, index, at: when(item), track: itemTrack(id, feed?.name ?? "Feed", { ...item, index }) }))
      .sort((left, right) => right.at - left.at || left.index - right.index);
  }, [feed, id]);
  const entries = useMemo<Entry[]>(() => rows.map((row) => ({ key: heardKey(row.track), track: row.track })), [rows]);
  const run = usePlaylist(entries, { name: `feed:${id}` });

  // What an earlier version of this page marked as heard is carried over once.
  useEffect(() => {
    if (!feed) return;
    const old = new Set(readCleared()[id] ?? []);
    if (old.size === 0) return;
    const keys = feed.items.flatMap((item) => (old.has(itemKey(item)) ? [heardKey({ feedId: id, title: item.title })] : []));
    if (keys.length > 0) setHeard(keys, true);
  }, [feed, id]);

  if (error && !feed) {
    return (
      <>
        <TopBar title="Feed" />
        <div className="px-4 pt-6 md:px-6">
          <InlineNotice tone="problem" action={{ label: "Try again", onPress: () => void reload(false) }}>
            This feed could not be loaded.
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
          <TrackRowSkeleton rows={8} lead="none" />
        </div>
      </>
    );
  }

  const site = feed.siteUrl ?? feed.home;
  const here = `/feed/${id}`;
  const unheard = rows.filter((_, index) => !run.isHeard(index));
  const fresh = (row: (typeof rows)[number], index: number) => !run.isHeard(index) && index !== run.current && (lastVisit === null ? Date.now() - row.at < 7 * 86_400_000 : row.at > lastVisit);
  const freshCount = rows.filter(fresh).length;
  const shown = rows.map((row, index) => ({ row, index })).filter(({ index }) => !hideHeard || !run.isHeard(index));

  function check() {
    setChecking(true);
    setProblem(null);
    reload(true)
      .then(() => say("Checked for new posts."))
      .finally(() => setChecking(false));
  }

  const menu: MenuItem[] = [
    ...wholeActions(entries, player, feed.name),
    ...(entries.length > 0 ? (["-"] as const) : []),
    { label: "Check for new posts", icon: RefreshCw, disabled: checking, onSelect: check },
    { label: "Mark all as heard", icon: CircleCheck, disabled: unheard.length === 0, onSelect: () => setHeard(entries.map((entry) => entry.key), true) },
    {
      label: hideHeard ? "Show heard posts" : "Hide heard posts",
      icon: hideHeard ? Eye : EyeOff,
      onSelect: () => {
        writeFlag(HIDE_KEY, !hideHeard);
        setHideHeard(!hideHeard);
      },
    },
    ...(site ? [{ label: "Open the site", icon: ExternalLink, onSelect: () => window.open(site, "_blank", "noopener") }] : []),
    "-",
    { label: "Unfollow", icon: Trash2, destructive: true, onSelect: () => setAsking(true) },
  ];

  return (
    <>
      <TopBar title={name} />
      <PlaylistHeader
        cover={{ title: name, kind: "feed", ...(feed.home ?? feed.siteUrl ? { home: feed.home ?? feed.siteUrl } : {}) }}
        eyebrow="Feed"
        title={name}
        meta={[`${rows.length} ${rows.length === 1 ? "post" : "posts"}`, freshCount > 0 ? `${freshCount} new` : null, checking || feed.refreshing ? "checking now" : checkedAgo(feed.succeededAt)].filter(Boolean).join(" · ")}
        {...(feed.description ? { description: feed.description } : {})}
        {...(run.heardCount > 0 && rows.length > 0 ? { progress: { value: run.heardCount / rows.length, label: `${run.heardCount} of ${rows.length} heard` } } : {})}
        play={run.header}
        actions={
          <Menu
            items={[{ label: "Unfollow", icon: Trash2, destructive: true, onSelect: () => setAsking(true) }]}
            title={name}
            eyebrow="Following"
            label={`You follow ${name}`}
            align="start"
            className="mr-1 ml-2.5 inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-rule px-3.5 text-[0.8125rem] font-semibold text-muted-foreground [@media(hover:hover)]:hover:bg-muted"
          >
            <span data-ui="follow" className="inline-flex items-center gap-1">
              <Check className="size-3.5" aria-hidden="true" />
              Following
            </span>
          </Menu>
        }
        menu={menu}
      >
        {problem || run.problem ? <InlineNotice tone="problem">{problem ?? run.problem}</InlineNotice> : null}
        {feed.error && rows.length > 0 ? (
          <p className="t-meta flex flex-wrap items-baseline gap-x-2 text-[0.8125rem]" role="status">
            <span>{checking ? "Checking…" : "The last check for new posts did not get through. These are the posts saved before."}</span>
            {checking ? null : (
              <button type="button" className="font-semibold text-foreground underline underline-offset-4" onClick={check}>
                Check again
              </button>
            )}
          </p>
        ) : null}
      </PlaylistHeader>

      <div className="flex flex-col px-2 md:px-4">
        {shown.map(({ row, index }) => (
          <TrackRow
            key={itemKey(row.item)}
            title={row.item.title}
            subtitle={[agoOf(row.item.publishedAt), listenMinutes(row.item)].filter(Boolean).join(" · ")}
            state={run.stateOf(index)}
            heard={run.isHeard(index)}
            {...(fresh(row, index) ? { badge: "New" } : {})}
            onPlay={() => run.play(index)}
            menuTitle="Post"
            actions={trackActions(row.track, {
              player,
              heard: run.isHeard(index),
              here,
              ...(row.item.link ? { original: row.item.link } : {}),
              extra: [{ label: "Read the text", icon: BookOpenText, onSelect: () => navigate(`/feed/${id}/${row.index}`) }],
            })}
          />
        ))}
        {rows.length === 0 ? (
          feed.error ? (
            <div className="px-2 pt-2">
              <InlineNotice tone="problem" action={{ label: "Try again", onPress: check, busy: checking }}>
                This feed could not be read. The site may be down, or its address may have changed.
              </InlineNotice>
            </div>
          ) : (
            <EmptyState title="No posts right now" text="This feed lists nothing at the moment. New posts appear here by themselves." />
          )
        ) : null}
        {rows.length > 0 && shown.length === 0 ? <EmptyState title="All heard" text="Every post here has been heard. New ones appear by themselves." /> : null}
        {rows.length > 0 && site ? (
          <p className="t-meta px-2 pt-4 pb-2">
            That is everything this feed lists right now.{" "}
            <a className="text-foreground underline underline-offset-4" href={site} target="_blank" rel="noreferrer">
              Older posts are on its site
            </a>
          </p>
        ) : null}
      </div>

      <ConfirmSheet
        open={asking}
        title={`Unfollow ${name}?`}
        text="It leaves your library and is no longer read for the daily issue. Stories already written from it stay."
        confirm="Unfollow"
        destructive
        onClose={() => setAsking(false)}
        onConfirm={() => {
          dropTitle(id)
            .then((removed) => {
              try {
                sessionStorage.setItem("hello.unfollowed", JSON.stringify(removed));
              } catch {
                // Without it there is no undo message, and the feed can still be followed again.
              }
              setAsking(false);
              onUnfollowed();
              say(`Unfollowed ${name}.`);
              goBack();
            })
            .catch(() => {
              setAsking(false);
              setProblem("Could not unfollow that. Is the app still running?");
            });
        }}
      />
    </>
  );
}

/** How long a post takes to hear, when the feed carries its text. About a thousand characters a minute. */
export function listenMinutes(item: { readonly body?: string; readonly audio?: string; readonly audioSeconds?: number }): string | null {
  // A podcast runs as long as its episode, whatever its show notes say.
  if (item.audio) return item.audioSeconds ? spanOf(item.audioSeconds) : "Episode";
  const length = item.body?.length ?? 0;
  if (length < 600) return null;
  return `${Math.max(1, Math.min(20, Math.round(length / 1000)))} min`;
}

function checkedAgo(at: number | null): string {
  if (at === null) return "not checked yet";
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (minutes < 1) return "checked just now";
  if (minutes < 60) return `checked ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `checked ${hours} h ago`;
  return `checked ${Math.round(hours / 24)} days ago`;
}

/** When this feed's page was last opened, and a note that it is open now. */
function visit(id: string): number | null {
  try {
    const stored = JSON.parse(localStorage.getItem(VISITED_KEY) ?? "{}") as Record<string, number>;
    const last = typeof stored[id] === "number" ? stored[id] : null;
    localStorage.setItem(VISITED_KEY, JSON.stringify({ ...stored, [id]: Date.now() }));
    return last;
  } catch {
    return null;
  }
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    // The choice lasts for this visit.
  }
}
