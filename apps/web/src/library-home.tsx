/**
 * Library: everything the reader has, as one list. A feed, a book, an article, a video and a playlist are
 * all ShelfRows, and pressing one opens its page. The kind shown is in the address (/library?kind=feeds),
 * so a link can open the Library on feeds alone and Back returns to the same filter.
 */
import { ArrowDownAZ, Clock, Download, FileUp, ListMusic, ListPlus, ListStart, Newspaper, Play, Plus, RefreshCw, Rss, SlidersHorizontal, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from "react";

import { openAdd } from "@/add-sheet";
import { addTitle, dropTitle, importOpml, loadStand, type Stand } from "@/issue";
import { KIND_WORD, bookPlace, workHome, loadLibrary, removeWork, retellCost, retellWork, useWorks, type WorkSummary } from "@/library";
import { loadLists, removeList, type ListSummary } from "@/lists";
import { usePlayer } from "@/player/player";
import { refreshAllFeeds } from "@/reader";
import { ReviewCard } from "@/review-page";
import { SearchResults } from "@/search-results";
import { RootActions } from "@/root-actions";
import { navigate, useQuery } from "@/router";
import { feedTracks, hand, heardInWork, listTracks, piecesOf, resumeWork, spanOf, workTracks } from "@/shelf";
import { readCleared, readHeard, subscribeHeard } from "@/triage";
import { Chip, ConfirmSheet, EmptyState, InlineNotice, Menu, ShelfRow, ShelfRowSkeleton, TopBar, addToPlaylist, addWorkToIssue, playNext, say, type CoverKind, type MenuItem } from "@/ui";
import { modelSentence, useModel } from "@/ui/model-notice";

type Kind = "all" | "feeds" | "books" | "playlists" | "pieces";
type Sort = "recent" | "name";

const SORT_KEY = "hello.library.sort";

export const WORK_COVER: Record<WorkSummary["kind"], CoverKind> = { book: "book", article: "article", video: "video", file: "file" };

/** A work's cover: its title and kind, and its site's icon when it came from the web. */
export function workCover(work: Pick<WorkSummary, "title" | "kind" | "origin">): { readonly title: string; readonly kind: CoverKind; readonly home?: string } {
  const home = workHome(work);
  return { title: work.title, kind: WORK_COVER[work.kind], ...(home ? { home } : {}) };
}

export function isPreparing(work: WorkSummary): boolean {
  return work.status === "reading" || work.status === "cutting" || work.status === "writing" || work.status === "paused";
}

/**
 * What is said under a work that is still being prepared, in the reader's words: how many stories can be heard,
 * and how long the rest will take. The program's own sentence talks of passages and cuts, so it is not shown.
 */
export function preparingLine(work: WorkSummary): { readonly label: string; readonly value?: number } {
  const progress = work.progress;
  // The program's own sentence, when it is in plain words (older ones spoke of cuts and passages).
  if (progress?.detail && !/\b(cut|passages?)\b/i.test(progress.detail) && work.status !== "reading") {
    const ready = progress.secondsLeft !== undefined && progress.secondsLeft > 0 ? ` · ready in about ${spanOf(progress.secondsLeft)}` : "";
    return { label: `${progress.detail}${ready}`, value: progress.fraction };
  }
  const left = progress?.secondsLeft !== undefined && progress.secondsLeft > 0 ? ` · ready in about ${spanOf(progress.secondsLeft)}` : "";
  if (work.status === "reading" || progress?.stage === "reading") return { label: progress?.detail ?? "Reading it" };
  if (work.stories === 0) return { label: `Finding the stories in it${left}`, ...(progress ? { value: progress.fraction } : {}) };
  const ready = work.written >= work.stories ? `All ${work.stories} stories retold` : `${work.written} of ${work.stories} stories retold`;
  return { label: `${ready}${left}`, ...(progress ? { value: progress.fraction } : {}) };
}

interface Asked {
  readonly title: string;
  readonly text: string;
  readonly yes: string;
  readonly run: () => Promise<unknown>;
}

const KINDS = ["all", "feeds", "books", "playlists", "pieces"] as const;

export function LibraryHome({ onLibrary }: { readonly onLibrary: () => void }) {
  const player = usePlayer();
  const heard = useSyncExternalStore(subscribeHeard, readHeard);
  const [stand, setStand] = useState<Stand | null>(null);
  const [works, setWorks] = useState<readonly WorkSummary[] | null>(null);
  const [lists, setLists] = useState<readonly ListSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked_ = useQuery("kind");
  const kind: Kind = KINDS.includes(asked_ as Kind) ? (asked_ as Kind) : "all";
  const model = useModel();
  // Where each started book is, read the same way the book's own page reads it.
  const started = (works ?? []).filter((work) => work.stories > 0 && heardInWork(heard, work.id) > 0).map((work) => work.id);
  const details = useWorks(started);
  const [sort, setSort] = useState<Sort>(() => readChoice<Sort>(SORT_KEY, ["recent", "name"], "recent"));
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<{ readonly tone: "info" | "working" | "problem"; readonly text: string; readonly undo?: () => void } | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [asking, setAsking] = useState(false);
  const [over, setOver] = useState(false);
  const opml = useRef<HTMLInputElement>(null);
  const tick = useRef(0);

  function pull(): void {
    loadStand()
      .then(setStand)
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Your library could not be loaded."));
    loadLibrary()
      .then(setWorks)
      .catch(() => setWorks((current) => current ?? []));
    loadLists()
      .then(setLists)
      .catch(() => setLists((current) => current ?? []));
  }

  useEffect(() => {
    pull();
    try {
      const raw = sessionStorage.getItem("hello.unfollowed");
      sessionStorage.removeItem("hello.unfollowed");
      const removed = raw ? (JSON.parse(raw) as { id?: string; name?: string; url?: string; description?: string }) : null;
      if (removed?.name && removed.url) offerBack({ name: removed.name, url: removed.url, ...(removed.id ? { id: removed.id } : {}), ...(removed.description ? { description: removed.description } : {}) });
    } catch {
      // No message, then.
    }
    // Once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const again = () => void loadLists().then(setLists).catch(() => undefined);
    window.addEventListener("hello:lists", again);
    return () => window.removeEventListener("hello:lists", again);
  }, []);

  // While something is being prepared its row moves, so the list is read again every few seconds.
  const preparing = (works ?? []).some((work) => work.status === "reading" || work.status === "cutting" || work.status === "writing");
  useEffect(() => {
    if (!preparing) return;
    const timer = window.setInterval(() => {
      loadLibrary()
        .then(setWorks)
        .catch(() => undefined);
    }, 4_000);
    return () => window.clearInterval(timer);
  }, [preparing]);

  function choose(next: Kind): void {
    navigate(next === "all" ? "/library" : `/library?kind=${next}`);
  }

  function offerBack(feed: { readonly id?: string; readonly name: string; readonly url: string; readonly description?: string }): void {
    setNotice({
      tone: "info",
      text: `You unfollowed ${feed.name}.`,
      undo: () => {
        setNotice({ tone: "working", text: `Following ${feed.name} again…` });
        addTitle(feed)
          .then(() => {
            setNotice(null);
            pull();
            onLibrary();
          })
          .catch(() => setNotice({ tone: "problem", text: `${feed.name} could not be followed again.` }));
      },
    });
  }

  function play(load: () => Promise<Parameters<typeof hand>[1]>, how: "play" | "queue", name: string, href?: string): void {
    const mine = ++tick.current;
    setNotice({ tone: "working", text: how === "play" ? `Getting ${name} ready…` : `Adding ${name} to the queue…` });
    load()
      .then((tracks) => {
        const done = hand(player, tracks, how, { name, ...(href ? { href } : {}) });
        if (mine !== tick.current) return;
        setNotice(done ? null : { tone: "info", text: `There is nothing left to hear in ${name}.` });
        if (done && how === "queue") say(tracks.length === 1 ? "Added to queue." : `Added ${tracks.length} to queue.`);
      })
      .catch((caught: unknown) => setNotice({ tone: "problem", text: caught instanceof Error ? caught.message : `${name} could not be played.` }));
  }

  /** The same three every playlist's own menu opens with, for a row that stands for the whole of one. */
  function whole(load: () => Promise<Parameters<typeof hand>[1]>, name: string, disabled = false): MenuItem[] {
    const tracksOf = () => load().then((tracks) => [...tracks].slice(0, 40));
    const failed = () => setNotice({ tone: "problem", text: `${name} could not be read.` });
    return [
      {
        label: "Play next",
        icon: ListStart,
        disabled,
        onSelect: () =>
          void tracksOf()
            .then((tracks) => {
              for (const track of [...tracks].reverse()) playNext(player, track);
              say(tracks.length === 0 ? "Nothing in it can be played yet." : `${tracks.length} from ${name} will play next.`);
            })
            .catch(failed),
      },
      { label: "Add to queue", icon: ListPlus, disabled, onSelect: () => play(load, "queue", name) },
      {
        label: "Add to playlist…",
        icon: ListMusic,
        disabled,
        onSelect: () =>
          void tracksOf()
            .then((tracks) => (tracks.length === 0 ? say("Nothing in it can be played yet.") : addToPlaylist(tracks)))
            .catch(failed),
      },
    ];
  }

  function confirm(): void {
    if (!asked) return;
    setAsking(true);
    asked
      .run()
      .then(() => {
        pull();
        onLibrary();
      })
      .catch((caught: unknown) => setNotice({ tone: "problem", text: caught instanceof Error ? caught.message : "That did not work." }))
      .finally(() => {
        setAsking(false);
        setAsked(null);
      });
  }

  function checkAll(): void {
    setNotice({ tone: "working", text: "Checking every feed for new posts…" });
    refreshAllFeeds()
      .then(() => {
        setNotice({ tone: "info", text: "Every feed has been checked." });
        pull();
        onLibrary();
      })
      .catch(() => setNotice({ tone: "problem", text: "The feeds could not be checked. Try again in a moment." }));
  }

  function onOpml(file: File | undefined): void {
    if (!file) return;
    setNotice({ tone: "working", text: "Importing…" });
    file
      .text()
      .then(importOpml)
      .then((result) => {
        const parts = [`Imported ${result.added.length}.`];
        if (result.skipped.length > 0) parts.push(`${result.skipped.length} you already follow.`);
        if (result.failed.length > 0) parts.push(`${result.failed.length} could not be read.`);
        setNotice({ tone: "info", text: parts.join(" ") });
        pull();
        onLibrary();
      })
      .catch((caught: unknown) => setNotice({ tone: "problem", text: caught instanceof Error ? caught.message : "That file could not be read." }));
  }

  function onDrop(event: DragEvent): void {
    event.preventDefault();
    setOver(false);
    const file = event.dataTransfer.files[0];
    if (file) openAdd({ file });
  }

  const cleared = readCleared();
  const needle = query.trim().toLowerCase();
  const titles = stand?.titles ?? [];
  const counts = {
    feeds: titles.length,
    books: (works ?? []).filter((work) => work.kind === "book").length,
    playlists: (lists ?? []).length,
    pieces: (works ?? []).filter((work) => work.kind !== "book").length,
  };

  interface Row {
    readonly key: string;
    readonly name: string;
    readonly at: number;
    readonly node: ReactNode;
  }
  const rows: Row[] = [];

  if (kind === "all" || kind === "books" || kind === "pieces") {
    for (const work of works ?? []) {
      if (kind === "books" && work.kind !== "book") continue;
      if (kind === "pieces" && work.kind === "book") continue;
      const done = heardInWork(heard, work.id);
      const full = details.get(work.id);
      const place = full ? bookPlace(full, heard, { playing: player.track }) : null;
      const failed = work.status === "error";
      const paused = work.status === "paused";
      const resting = work.status === "original";
      const busy = work.status === "reading" || work.status === "cutting" || work.status === "writing";
      const count = work.stories > 0 ? `${work.stories} ${work.stories === 1 ? "story" : "stories"}` : null;
      const meta = failed ? (
        <span className="text-destructive">{plain(work.error) ?? "This could not be read."}</span>
      ) : (
        place && place.started ? place.text : [KIND_WORD[work.kind], count, resting && done > 0 ? `${done} of ${piecesOf(work)} heard` : null, lengthOfWork(work), resting ? "original words" : null].filter(Boolean).join(" · ")
      );
      const working = busy ? preparingLine(work) : undefined;
      const waiting = paused ? `${work.stories > 0 ? `${work.written} of ${work.stories} stories retold. ` : ""}${sentence(modelSentence(model.ok ? { state: "down" } : model))}` : undefined;
      rows.push({
        key: `work-${work.id}`,
        name: work.title,
        at: work.addedAt,
        node: (
          <ShelfRow
            href={`/library/${work.id}`}
            cover={workCover(work)}
            title={work.title}
            meta={meta}
            menuTitle={KIND_WORD[work.kind]}
            {...(working ? { detail: working.label, ...(working.value !== undefined ? { progress: working.value } : {}) } : waiting ? { detail: waiting } : place && place.started ? { progress: place.share } : work.stories > 0 && done > 0 && done < work.stories ? { progress: done / work.stories } : {})}
            actions={[
              { label: "Play", icon: Play, disabled: piecesOf(work) === 0, onSelect: () => play(() => workTracks(work.id, readHeard()), "play", work.title, `/library/${work.id}`) },
              ...whole(() => workTracks(work.id, readHeard()), work.title, piecesOf(work) === 0),
              ...(work.kind !== "book" && piecesOf(work) > 0 ? [{ label: "Add to today's issue", icon: Newspaper, hint: "As one story", onSelect: () => addWorkToIssue(work.id) }] : []),
              ...(work.status === "original" && work.retell
                ? [
                    {
                      label: "Retell",
                      icon: Sparkles,
                      hint: retellCost(work.retell, true),
                      onSelect: () =>
                        void retellWork(work.id)
                          .then(pull)
                          .catch((caught: unknown) => setNotice({ tone: "problem", text: caught instanceof Error ? caught.message : `${work.title} could not be retold.` })),
                    },
                  ]
                : []),
              ...(paused || failed
                ? ([
                    {
                      label: "Try again now",
                      icon: RefreshCw,
                      onSelect: () => {
                        void resumeWork(work.id)
                          .then(pull)
                          .catch(() => setNotice({ tone: "problem", text: `${work.title} could not be started again.` }));
                      },
                    },
                  ] as const)
                : []),
              "-",
              { label: "Remove from library", icon: Trash2, destructive: true, onSelect: () => setAsked({ title: `Remove ${work.title}?`, text: "Its stories and what was written from it are deleted. Recordings already made stay until they are cleared.", yes: "Remove", run: () => removeWork(work.id) }) },
            ]}
          />
        ),
      });
    }
  }
  if (kind === "all" || kind === "playlists") {
    for (const list of lists ?? []) {
      rows.push({
        key: `list-${list.id}`,
        name: list.name,
        at: list.updatedAt,
        node: (
          <ShelfRow
            href={`/list/${list.id}`}
            cover={{ title: list.name, kind: list.id === "liked" ? "liked" : "playlist" }}
            title={list.name}
            meta={["Playlist", `${list.count} ${list.count === 1 ? "track" : "tracks"}`, list.seconds > 0 ? spanOf(list.seconds) : null].filter(Boolean).join(" · ")}
            menuTitle="Playlist"
            actions={[
              { label: "Play", icon: Play, disabled: list.count === 0, onSelect: () => play(() => listTracks(list.id), "play", list.name, `/list/${list.id}`) },
              ...whole(() => listTracks(list.id), list.name, list.count === 0),
              "-",
              { label: "Delete playlist", icon: Trash2, destructive: true, onSelect: () => setAsked({ title: `Delete ${list.name}?`, text: "The playlist goes. What is in it stays where it came from.", yes: "Delete", run: () => removeList(list.id) }) },
            ]}
          />
        ),
      });
    }
  }
  if (kind === "all" || kind === "feeds") {
    for (const title of titles) {
      rows.push({
        key: `feed-${title.id}`,
        name: title.name,
        // Feeds have no date of their own: the ones with the most new posts come first among feeds, after what was added by hand.
        at: title.fresh,
        node: (
          <ShelfRow
            href={`/feed/${title.id}`}
            cover={{ title: title.name, kind: "feed", ...(title.home ? { home: title.home } : {}) }}
            title={title.name}
            meta={title.error ? <span className="text-destructive">The last check for new posts failed</span> : title.fresh > 0 ? `Feed · ${title.fresh} new` : "Feed"}
            menuTitle="Feed"
            actions={[
              { label: "Play", icon: Play, onSelect: () => play(() => feedTracks(title.id, cleared[title.id] ?? [], readHeard()), "play", title.name, `/feed/${title.id}`) },
              ...whole(() => feedTracks(title.id, cleared[title.id] ?? [], readHeard()), title.name),
              "-",
              {
                label: "Unfollow",
                icon: Trash2,
                destructive: true,
                onSelect: () =>
                  setAsked({
                    title: `Unfollow ${title.name}?`,
                    text: "Its posts leave your library and your daily issue. You can follow it again at any time.",
                    yes: "Unfollow",
                    run: () => dropTitle(title.id).then((removed) => offerBack(removed)),
                  }),
              },
            ]}
          />
        ),
      });
    }
  }

  const shown = rows.filter((row) => !needle || row.name.toLowerCase().includes(needle));
  const isFeed = (row: Row) => row.key.startsWith("feed-");
  shown.sort((left, right) => {
    // Liked stays first, as it does in every music app.
    if ((left.key === "list-liked") !== (right.key === "list-liked")) return left.key === "list-liked" ? -1 : 1;
    if (sort === "name") return left.name.localeCompare(right.name);
    if (isFeed(left) !== isFeed(right)) return isFeed(left) ? 1 : -1;
    return right.at - left.at || left.name.localeCompare(right.name);
  });

  const loading = stand === null || works === null || lists === null;
  const nothing = !loading && titles.length === 0 && (works ?? []).length === 0 && (lists ?? []).length === 0;

  const menu: MenuItem[] = [
    { label: "Recently added first", icon: Clock, checked: sort === "recent", onSelect: () => (setSort("recent"), localStorage.setItem(SORT_KEY, "recent")) },
    { label: "A to Z", icon: ArrowDownAZ, checked: sort === "name", onSelect: () => (setSort("name"), localStorage.setItem(SORT_KEY, "name")) },
    "-",
    { label: "Check all feeds for new posts", icon: RefreshCw, disabled: titles.length === 0, onSelect: checkAll },
    { label: "Import feeds from an OPML file", icon: FileUp, onSelect: () => opml.current?.click() },
    { label: "Export feeds as OPML", icon: Download, disabled: titles.length === 0, onSelect: () => (window.location.href = "/api/opml") },
  ];

  return (
    <div
      className="relative flex min-h-full flex-col"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setOver(false);
      }}
      onDrop={onDrop}
    >
      <TopBar
        title="Library"
        actions={
          <RootActions
            search={{
              on: searching,
              label: "Search your library",
              toggle: () => {
                setSearching(!searching);
                setQuery("");
              },
            }}
          />
        }
      />
      <input ref={opml} type="file" accept=".opml,.xml,text/xml,application/xml,text/x-opml" className="sr-only" tabIndex={-1} aria-label="OPML file to import" onChange={(event) => (onOpml(event.target.files?.[0]), (event.target.value = ""))} />

      <div className="flex flex-col gap-3 px-4 pb-2 md:px-6">
        <h1 className="t-page">Library</h1>
        {searching ? (
          <input
            autoFocus
            type="search"
            value={query}
            placeholder="Search your library"
            aria-label="Search your library"
            className="h-11 w-full rounded-xl border border-rule bg-background px-3.5 text-base outline-none focus-visible:border-foreground"
            onChange={(event) => setQuery(event.target.value)}
          />
        ) : null}
        {nothing ? null : (
          <div className="flex items-center gap-1">
          <div className="chips-fade scrollbar-hide -ml-4 flex min-w-0 flex-1 gap-2 overflow-x-auto pr-6 pl-4 md:ml-0 md:pl-0" role="group" aria-label="Show">
            <Chip label="All" on={kind === "all"} onPress={() => choose("all")} />
            <Chip label="Feeds" count={counts.feeds} on={kind === "feeds"} onPress={() => choose("feeds")} />
            <Chip label="Books" count={counts.books} on={kind === "books"} onPress={() => choose("books")} />
            <Chip label="Playlists" count={counts.playlists} on={kind === "playlists"} onPress={() => choose("playlists")} />
            <Chip label="Articles & videos" count={counts.pieces} on={kind === "pieces"} onPress={() => choose("pieces")} />
          </div>
            <Menu items={menu} title="Sort and manage" label="Sort and manage your library" className="grid size-10 shrink-0 place-items-center rounded-full text-foreground/80 active:bg-muted [@media(hover:hover)]:hover:bg-muted">
              <SlidersHorizontal className="size-5" strokeWidth={1.75} />
            </Menu>
          </div>
        )}
        {notice ? (
          <InlineNotice tone={notice.tone} {...(notice.undo ? { action: { label: "Undo", onPress: notice.undo } } : notice.tone !== "working" ? { action: { label: "OK", onPress: () => setNotice(null) } } : {})}>
            {notice.text}
          </InlineNotice>
        ) : null}
        {error && stand === null ? <InlineNotice tone="problem" action={{ label: "Try again", onPress: () => (setError(null), pull()) }}>{error}</InlineNotice> : null}
      </div>

      {kind === "books" && !needle ? (
        <div className="px-4 pb-2 empty:hidden md:px-6">
          <ReviewCard />
        </div>
      ) : null}
      <div className="flex flex-col px-2 md:px-4">
        {loading && !error ? (
          <ShelfRowSkeleton rows={7} />
        ) : nothing ? (
          <EmptyState icon={Plus} title="Your library is empty" text="Follow a site, add a book or a link, or make a playlist. Everything you add is something to listen to." action={{ label: "Add something", onPress: () => openAdd() }} />
        ) : shown.length === 0 && needle ? null : shown.length === 0 ? (
          <EmptyState
            title={needle ? "Nothing matches that" : kind === "playlists" ? "No playlists yet" : kind === "books" ? "No books yet" : kind === "feeds" ? "You follow no feeds yet" : "Nothing here yet"}
            text={needle ? "Try fewer letters, or another kind." : kind === "playlists" ? "A playlist is a list you build yourself, or ask the agent to build." : kind === "books" ? "Upload a PDF or an EPUB and it is cut into stories you can hear in order." : "Paste a site's address and its posts arrive by themselves."}
            {...(needle ? {} : { action: { label: kind === "playlists" ? "New playlist" : "Add", onPress: () => openAdd(kind === "playlists" ? { mode: "playlist" } : {}) } })}
          />
        ) : (
          <div className="grid grid-cols-1">
            {shown.map((row) => (
              <div key={row.key} className="min-w-0">
                {row.node}
              </div>
            ))}
          </div>
        )}
        {!loading && !nothing && needle ? <SearchResults query={query} names={shown.length} /> : null}
        {!loading && !nothing && !needle && (kind === "all" || kind === "feeds") ? (
          <ShelfRow href="/discover" cover={{ title: "Find more feeds", kind: "feed" }} title="Find more feeds" meta="Publications picked out by subject" />
        ) : null}
      </div>

      {over ? (
        <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-2xl border-2 border-dashed border-pen bg-background/90">
          <p className="t-section">Drop the file to add it</p>
        </div>
      ) : null}

      <ConfirmSheet open={asked !== null} title={asked?.title ?? ""} {...(asked ? { text: asked.text } : {})} confirm={asked?.yes ?? "Remove"} destructive busy={asking} onConfirm={confirm} onClose={() => (asking ? undefined : setAsked(null))} />
    </div>
  );
}

function readChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const stored = localStorage.getItem(key);
    return allowed.includes(stored as T) ? (stored as T) : fallback;
  } catch {
    return fallback;
  }
}

/** The length of a whole work retold, as one number everywhere: the program's own total when it gives one. */
export function lengthOfWork(work: WorkSummary): string | null {
  // With nothing retold, how long it takes to hear is how long its own words take.
  if (work.status === "original" && work.written === 0 && work.originalSeconds) return spanOf(work.originalSeconds);
  const total = work.retoldSeconds ?? work.seconds;
  if (!total || total <= 0) return null;
  return `${work.retoldEstimated ? "about " : ""}${spanOf(total)}`;
}

function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A failure in plain words: anything in brackets or with an underscore is the program talking to itself. */
export function plain(error: string | undefined): string | undefined {
  const text = error?.replace(/\s*\(.*?\)\s*/g, " ").trim();
  return text && !/_/.test(text) ? text : undefined;
}
