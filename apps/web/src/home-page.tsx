/**
 * Home: what to listen to now. In order, each part absent when it has nothing to show:
 * what was playing and what is half heard, today's issue, what is still being prepared and what could not be,
 * the newest posts from the feeds, and the library as a row of covers.
 * With nothing followed and nothing added, it says what the app is and offers the three ways in.
 */
import { ReviewCard } from "@/review-page";
import { BookOpen, ChevronRight, Plus, Rss, Sparkles, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "cn";

import { openAdd } from "@/add-sheet";
import { EDITOR_DRAFT_KEY } from "@/components/chat/composer";
import { useFeedHome } from "@/feed-cover";
import { issueTracks, useIssue, type Issue } from "@/issue";
import { bookPlace, loadLibrary, useWorks, type WorkSummary } from "@/library";
import { isPreparing, plain, preparingLine, WORK_COVER } from "@/library-home";
import { loadLists, type ListSummary } from "@/lists";
import { trackCover, usePlaybackClock, usePlayer, type Track } from "@/player/player";
import { loadFeeds, type FeedSummary } from "@/reader";
import { RootActions } from "@/root-actions";
import { go, navigate } from "@/router";
import { heardInWork, newPosts, piecesOf, postTrack, resumeWork, workTracks } from "@/shelf";
import { heardKey, readCleared, readHeard, subscribeHeard } from "@/triage";
import { agoOf, Cover, InlineNotice, ModelNotice, PlayButton, ProgressBar, ShelfRow, spanOf, TopBar, TrackRow, TrackRowSkeleton, trackActions, useModel, type CoverProps, type PlayState } from "@/ui";
import { modelSentence } from "@/ui/model-notice";

export function HomePage() {
  const player = usePlayer();
  const heard = useSyncExternalStore(subscribeHeard, readHeard);
  const { issue } = useIssue(undefined);
  const [feeds, setFeeds] = useState<readonly FeedSummary[] | null>(null);
  const [works, setWorks] = useState<readonly WorkSummary[] | null>(null);
  const [lists, setLists] = useState<readonly ListSummary[] | null>(null);
  const [cleared] = useState(() => readCleared());
  const model = useModel();
  // Home does not move under the finger: what Continue holds is decided when the page opens and kept for the visit.
  const [opened] = useState(() => ({ track: player.track, heard: readHeard() }));
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const asked = useRef(0);

  function pull(): void {
    loadFeeds()
      .then(setFeeds)
      .catch(() => setFeeds((current) => current ?? []));
    loadLibrary()
      .then(setWorks)
      .catch(() => setWorks((current) => current ?? []));
    loadLists()
      .then(setLists)
      .catch(() => setLists((current) => current ?? []));
  }

  useEffect(pull, []);

  const moving = (works ?? []).some((work) => work.status === "reading" || work.status === "cutting" || work.status === "writing");
  useEffect(() => {
    if (!moving) return;
    const timer = window.setInterval(() => {
      loadLibrary()
        .then(setWorks)
        .catch(() => undefined);
    }, 4_000);
    return () => window.clearInterval(timer);
  }, [moving]);

  /** Fetches what a press needs, shows the row as getting ready meanwhile, and says so plainly when it fails. */
  function fetchThen(key: string, load: () => Promise<readonly Track[]>, act: (tracks: readonly Track[]) => void, name: string): void {
    const mine = ++asked.current;
    setLoadingKey(key);
    setProblem(null);
    load()
      .then((tracks) => {
        if (tracks.length === 0) setProblem(`There is nothing ready to hear in ${name} yet.`);
        else act(tracks);
      })
      .catch(() => setProblem(`${name} could not be loaded. Check that the app is still running.`))
      .finally(() => {
        if (mine === asked.current) setLoadingKey(null);
      });
  }

  function tryAgain(work: WorkSummary): void {
    setProblem(null);
    resumeWork(work.id)
      .then((next) => setWorks((current) => (current && next ? current.map((item) => (item.id === next.id ? next : item)) : current)))
      .catch(() => setProblem(`${work.title} could not be started again. Check that the app is still running.`));
  }

  const loading = feeds === null || works === null || lists === null;
  const track = player.track;
  const known = new Set(heard);
  const was = opened.track;
  const playingWork = was?.feedId.startsWith("lib:") ? was.feedId.slice(4) : was?.feedId.startsWith("libtext:") ? was.feedId.slice(8) : null;
  const partway = (works ?? []).filter((work) => work.id !== playingWork && (work.status === "original" ? piecesOf(work) : work.stories) > 0 && heardInWork(opened.heard, work.id) > 0 && heardInWork(opened.heard, work.id) < (work.status === "original" ? piecesOf(work) : work.stories));
  const preparing = (works ?? []).filter(isPreparing);
  const failed = (works ?? []).filter((work) => work.status === "error");
  const posts = newPosts(feeds ?? [], cleared, heard, 8);
  const firstRun = !loading && (feeds ?? []).length === 0 && (works ?? []).length === 0 && (lists ?? []).length === 0 && !track;
  const paused = preparing.filter((work) => work.status === "paused");
  // One place for a book on every screen: the same reading the book's own page and Now Playing use.
  const details = useWorks([...partway.map((work) => work.id), ...(playingWork ? [playingWork] : [])]);
  function placeFor(work: WorkSummary): { readonly text: string; readonly share: number } {
    const full = details.get(work.id);
    const place = full ? bookPlace(full, heard, { playing: track }) : null;
    // One that plays in its original words is counted in passages, with any stories retold before it was left.
    if (work.status === "original" && (work.passages ?? 0) > 0) {
      const total = piecesOf(work);
      const past = Math.min(heardInWork(heard, work.id), total);
      return { text: `${work.stories > 0 ? "Piece" : "Passage"} ${Math.min(past + 1, total)} of ${total} · original words`, share: past / total };
    }
    if (place) return { text: place.text, share: place.share };
    const done = Math.min(heardInWork(heard, work.id), work.stories);
    return { text: `Story ${Math.min(done + 1, work.stories)} of ${work.stories}`, share: work.stories > 0 ? done / work.stories : 0 };
  }
  const playingFull = playingWork ? details.get(playingWork) : undefined;
  const playingPlace = playingFull && track?.feedId === `lib:${playingWork}` ? bookPlace(playingFull, heard, { playing: track }) : null;
  const first = was && track ? null : partway[0];
  const others = first ? partway.slice(1, 4) : partway.slice(0, 3);
  const primary =
    was && track ? (
      <NowCard track={track} {...(playingPlace ? { place: playingPlace.text } : {})} />
    ) : first ? (
      <ContinueCard
        href={`/library/${first.id}`}
        cover={{ title: first.title, kind: WORK_COVER[first.kind] }}
        title={first.title}
        meta={placeFor(first).text}
        progress={placeFor(first).share}
        state={loadingKey === `work-${first.id}` ? "preparing" : "idle"}
        label={`Continue ${first.title}`}
        onPress={() => fetchThen(`work-${first.id}`, () => workTracks(first.id, readHeard()), (tracks) => player.playTracks(tracks, 0, { name: first.title, href: `/library/${first.id}` }), first.title)}
      />
    ) : null;

  return (
    <div className="flex flex-col">
      <TopBar title={firstRun ? "Home" : greeting()} tabTitle="Home" actions={<RootActions />} />
      {firstRun ? (
        <FirstRun />
      ) : (
        <div className="flex flex-col gap-7 pt-1 pb-4">
          <h1 className="t-page px-4 md:px-6">{greeting()}</h1>
          {problem ? (
            <div className="px-4 md:px-6">
              <InlineNotice tone="problem" action={{ label: "OK", onPress: () => setProblem(null) }}>
                {problem}
              </InlineNotice>
            </div>
          ) : null}

          {primary ? (
            <Block title="Continue">
              <div className="px-4 md:px-6">{primary}</div>
              {others.length > 0 ? (
                <div className="flex flex-col px-2 pt-1 md:px-4" data-ui="jump-back">
                  <p className="t-eyebrow px-2 pt-2 pb-1">Jump back in</p>
                  {others.map((work) => {
                    const place = placeFor(work);
                    return <ShelfRow key={work.id} href={`/library/${work.id}`} cover={{ title: work.title, kind: WORK_COVER[work.kind] }} title={work.title} meta={place.text} progress={place.share} />;
                  })}
                </div>
              ) : null}
            </Block>
          ) : null}

          <div className="px-4 empty:hidden md:px-6">
            <ReviewCard />
          </div>

          {(feeds ?? []).length > 0 || (issue && issueTracks(issue).length > 0) ? <IssueBlock issue={issue} known={known} newest={() => Promise.all(posts.map(({ feed, head }) => postTrack(feed.id, head))).then((found) => found.filter((item): item is Track => item !== undefined))} /> : null}

          {preparing.length > 0 ? (
            <Block title="Being prepared">
              <div className="flex flex-col px-2 md:px-4">
                {preparing.map((work) => {
                  const line = preparingLine(work);
                  const waiting = work.status === "paused";
                  const text = work.progress?.stages?.[0];
                  const ready = work.stories > 0 ? `${work.written} of ${work.stories} stories retold` : text?.state === "done" ? text.name : "Not started yet";
                  return (
                    <ShelfRow
                      key={work.id}
                      href={`/library/${work.id}`}
                      cover={{ title: work.title, kind: WORK_COVER[work.kind] }}
                      agent={{ who: work.stories === 0 || work.status === "reading" ? "cutter" : "teller", mood: waiting ? "asleep" : "working" }}
                      title={work.title}
                      meta={waiting ? ready : line.label}
                      {...(waiting ? { detail: "Waiting for the model. It carries on by itself." } : line.value !== undefined ? { progress: line.value } : {})}
                    />
                  );
                })}
              </div>
            </Block>
          ) : null}

          {failed.length > 0 ? (
            <Block title="Could not be prepared">
              <div className="flex flex-col px-2 md:px-4">
                {failed.map((work) => (
                  <ShelfRow
                    key={work.id}
                    href={`/library/${work.id}`}
                    cover={{ title: work.title, kind: WORK_COVER[work.kind] }}
                    title={work.title}
                    meta={<span className="text-destructive">{plain(work.error) ?? "This could not be read."}</span>}
                    trailing={
                      <button type="button" className="btn btn-line lip-sm mr-2 mb-[3px] h-9 shrink-0 px-3.5 text-xs" aria-label={`Try ${work.title} again`} onClick={() => tryAgain(work)}>
                        Try again
                      </button>
                    }
                  />
                ))}
              </div>
            </Block>
          ) : null}

          {loading ? (
            <Block title="New from your feeds">
              <div className="px-2 md:px-4">
                <TrackRowSkeleton rows={4} lead="cover" />
              </div>
            </Block>
          ) : posts.length > 0 ? (
            <Block title="New from your feeds" more={{ href: "/library?kind=feeds", label: "All feeds" }}>
              <div className="flex flex-col px-2 md:px-4">
                {posts.map(({ feed, head }) => {
                  const key = `post-${feed.id}-${head.index}`;
                  const current = track?.feedId === feed.id && track.title === head.title;
                  const load = () => postTrack(feed.id, head).then((found) => (found ? [found] : []));
                  const stub: Track = { feedId: feed.id, index: head.index, title: head.title, spoken: "", feedName: feed.name };
                  return (
                    <TrackRow
                      key={key}
                      cover={{ title: feed.name, kind: "feed", ...(feed.home ? { home: feed.home } : {}) }}
                      title={head.title}
                      subtitle={[feed.name, agoOf(head.publishedAt)].filter(Boolean).join(" · ")}
                      state={loadingKey === key ? "preparing" : current ? (player.preparing ? "preparing" : player.phase === "playing" ? "playing" : "paused") : "idle"}
                      onPlay={() => (current ? player.toggle() : fetchThen(key, load, (tracks) => tracks[0] && player.playNow(tracks[0]), head.title))}
                      menuTitle="Post"
                      actions={trackActions(stub, { player, heard: false, here: "/", ...(head.link ? { original: head.link } : {}), load: () => postTrack(feed.id, head) })}
                    />
                  );
                })}
              </div>
            </Block>
          ) : null}

          {!loading ? <Shelf works={works ?? []} lists={lists ?? []} feeds={feeds ?? []} /> : null}
        </div>
      )}
    </div>
  );
}

function greeting(): string {
  const hour = new Date().getHours();
  return hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Block({ title, more, children }: { readonly title: string; readonly more?: { readonly href: string; readonly label: string }; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex min-h-9 items-center justify-between gap-3 px-4 md:px-6">
        <h2 className="t-section">{title}</h2>
        {more ? (
          <a href={more.href} className="-mr-1 inline-flex h-9 items-center gap-0.5 rounded-xl pl-2 text-[0.8125rem] font-black tracking-wider text-pen-ink uppercase" onClick={(event) => go(event, more.href)}>
            {more.label}
            <ChevronRight className="size-4" strokeWidth={3} aria-hidden="true" />
          </a>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function ContinueCard({
  href,
  cover,
  title,
  meta,
  progress,
  state,
  label,
  onPress,
}: {
  readonly href?: string;
  readonly cover: Omit<CoverProps, "size" | "className">;
  readonly title: string;
  readonly meta: string;
  readonly progress: number;
  readonly state: PlayState;
  readonly label: string;
  readonly onPress: () => void;
}) {
  const body = (
    <>
      <Cover {...cover} size={56} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="t-row truncate">{title}</span>
        <span className="t-meta line-clamp-2">{meta}</span>
        <ProgressBar size="sm" value={progress} />
      </span>
    </>
  );
  return (
    <div className={cn("flex min-w-0 items-center gap-2 card-line p-2 pr-3", href && "transition-colors [@media(hover:hover)]:hover:bg-muted/50 has-[>a:active]:bg-muted")}>
      {href ? (
        <a href={href} className="flex min-w-0 flex-1 items-center gap-3" onClick={(event) => go(event, href)}>
          {body}
        </a>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-3">{body}</div>
      )}
      <PlayButton size="md" state={state} label={label} onPress={onPress} />
    </div>
  );
}

/** What the player holds: the thing that was playing when the app was last open, at the place it had reached. */
function NowCard({ track, place }: { readonly track: Track; readonly place?: string }) {
  const player = usePlayer();
  const clock = usePlaybackClock();
  const home = useFeedHome(track.feedId);
  const left = clock.duration > 0 ? Math.max(0, clock.duration - clock.currentTime) : 0;
  const state: PlayState = player.preparing ? "preparing" : player.phase === "playing" ? "playing" : "idle";
  return (
    <ContinueCard
      {...(track.href?.startsWith("/") ? { href: track.href } : {})}
      cover={trackCover(track, home)}
      title={track.title}
      meta={place ? `${track.feedName} · ${place}` : [track.feedName, left > 0 ? `${spanOf(left)} left in this one` : null].filter(Boolean).join(" · ")}
      progress={clock.duration > 0 ? clock.currentTime / clock.duration : 0}
      state={state}
      label={state === "idle" ? `Continue ${track.title}` : `Pause ${track.title}`}
      onPress={player.toggle}
    />
  );
}

/**
 * Today's issue as a card that is always in the same place: pressing it opens the issue, and its play control
 * plays it. Under it, the first three stories not heard yet. With no stories it still stands, and says why.
 */
function IssueBlock({ issue, known, newest }: { readonly issue: Issue | null; readonly known: ReadonlySet<string>; readonly newest: () => Promise<Track[]> }) {
  const player = usePlayer();
  const model = useModel();
  const [busy, setBusy] = useState(false);
  const tracks = issue ? issueTracks(issue) : [];
  const stories = issue ? issue.sections.flatMap((section) => section.stories.map((story) => ({ section, story }))) : [];
  const writing = !!issue && (issue.status === "running" || issue.sections.some((section) => section.status === "running"));

  const isHeard = (track: Track) => known.has(heardKey(track));
  const sameAs = (track: Track) => player.track?.feedId === track.feedId && player.track.title === track.title && player.track.day === track.day;
  const unheard = tracks.map((item, index) => ({ item, index })).filter((entry) => !isHeard(entry.item) || sameAs(entry.item));
  const inIssue = tracks.some(sameAs);
  const state: PlayState = busy ? "preparing" : inIssue ? (player.preparing ? "preparing" : player.phase === "playing" ? "playing" : "idle") : "idle";
  const left = unheard.reduce((sum, entry) => sum + (stories[entry.index]?.story.seconds ?? 0), 0);
  const all = unheard.length === tracks.length;
  const lead = issue ? String(Number(issue.day.slice(8, 10))) : undefined;
  const date = new Date(issue ? `${issue.day}T12:00:00` : Date.now()).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  const empty = tracks.length === 0;

  function start(): void {
    if (empty) {
      // Nothing written yet: the newest posts themselves are what there is to hear.
      setBusy(true);
      void newest()
        .then((found) => {
          if (found.length > 0) player.playTracks(found, 0, { name: "the newest posts", href: "/library?kind=feeds" });
        })
        .finally(() => setBusy(false));
      return;
    }
    if (inIssue) {
      player.toggle();
      return;
    }
    const run = unheard.length > 0 ? unheard.map((entry) => entry.item) : tracks;
    player.playTracks(run, 0, { name: "today's issue", href: "/issue" });
  }

  const meta = empty
    ? model.ok
      ? writing
        ? "Being written now · play the newest posts meanwhile"
        : "Not written yet · play the newest posts meanwhile"
      : "Not written yet · play the newest posts meanwhile"
    : unheard.length === 0
      ? `All ${tracks.length} stories heard`
      : all
        ? `${tracks.length} ${tracks.length === 1 ? "story" : "stories"} · ${spanOf(left)}`
        : `${unheard.length} of ${tracks.length} left · ${spanOf(left)}`;

  return (
    <Block title="Today's issue" more={{ href: "/stand/back", label: "Past issues" }}>
      <div className="mx-4 flex flex-col card-line md:mx-6" data-ui="issue-card">
        <div className="m-1.5 mb-0 flex items-center gap-3 rounded-2xl p-1.5 pr-1.5 transition-colors [@media(hover:hover)]:hover:bg-muted/70 has-[>a:active]:bg-muted">
          <a href="/issue" className="flex min-w-0 flex-1 items-center gap-3" onClick={(event) => go(event, "/issue")}>
            <Cover title={date} kind="issue" size={56} {...(lead ? { figure: lead } : {})} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="t-row truncate">{date}</span>
              <span className="t-meta line-clamp-2">{meta}</span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-muted-foreground/60" strokeWidth={2.75} aria-hidden="true" />
          </a>
          <PlayButton size="md" state={state} label={empty ? "Play the newest posts" : state === "idle" ? (all ? "Play today's issue" : "Continue today's issue") : "Pause today's issue"} onPress={start} />
        </div>
        {empty && !model.ok ? <ModelNotice className="px-2 pb-2" what="Today's issue" /> : null}
        {unheard.length > 0 ? (
          <div className="mt-1.5 flex flex-col border-t-2 border-line p-1.5">
            {unheard.slice(0, 3).map(({ item, index }) => {
              const found = stories[index];
              const current = sameAs(item);
              return (
                <TrackRow
                  key={`${item.feedId}-${item.index}-${item.title}`}
                  number={index + 1}
                  title={item.title}
                  subtitle={[found && !found.section.implicit ? found.section.name : null, found?.story.seconds ? spanOf(found.story.seconds) : null].filter(Boolean).join(" · ")}
                  state={current ? (player.preparing ? "preparing" : player.phase === "playing" ? "playing" : "paused") : "idle"}
                  onPlay={() => (current ? player.toggle() : player.playTracks(unheard.map((entry) => entry.item), unheard.findIndex((entry) => entry.index === index), { name: "today's issue", href: "/issue" }))}
                  menuTitle="Story"
                  actions={trackActions(item, { player, heard: false, here: "/" })}
                />
              );
            })}
          </div>
        ) : null}
      </div>
    </Block>
  );
}

/** The library as covers: the newest books and playlists first, then the feeds, then a tile that adds. */
function Shelf({ works, lists, feeds }: { readonly works: readonly WorkSummary[]; readonly lists: readonly ListSummary[]; readonly feeds: readonly FeedSummary[] }) {
  const made = [
    ...works.map((work) => ({ key: `w-${work.id}`, href: `/library/${work.id}`, at: work.addedAt, cover: { title: work.title, kind: WORK_COVER[work.kind] } as Omit<CoverProps, "size" | "className">, title: work.title })),
    ...lists.map((list) => ({ key: `l-${list.id}`, href: `/list/${list.id}`, at: list.updatedAt, cover: { title: list.name, kind: "playlist" } as Omit<CoverProps, "size" | "className">, title: list.name })),
  ].sort((left, right) => right.at - left.at);
  const followed = feeds.map((feed) => ({ key: `f-${feed.id}`, href: `/feed/${feed.id}`, at: 0, cover: { title: feed.name, kind: "feed", ...(feed.home ? { home: feed.home } : {}) } as Omit<CoverProps, "size" | "className">, title: feed.name }));
  const tiles = [...made, ...followed].slice(0, 14);
  if (tiles.length === 0) return null;
  return (
    <Block title="Your library" more={{ href: "/library", label: "See all" }}>
      <div className="scrollbar-hide flex gap-3 overflow-x-auto px-4 pb-1 md:px-6">
        {tiles.map((tile) => (
          <a key={tile.key} href={tile.href} className="flex w-24 shrink-0 flex-col gap-1.5" onClick={(event) => go(event, tile.href)}>
            <Cover {...tile.cover} size={96} />
            <span className="line-clamp-2 text-[0.8125rem] leading-tight font-medium">{tile.title}</span>
          </a>
        ))}
        <button type="button" className="flex w-24 shrink-0 flex-col gap-1.5 text-left" onClick={() => openAdd()}>
          <span className="grid size-24 place-items-center rounded-lg border border-dashed border-rule text-muted-foreground">
            <Plus className="size-7" strokeWidth={1.5} />
          </span>
          <span className="text-[0.8125rem] leading-tight font-medium">Add</span>
        </button>
      </div>
    </Block>
  );
}

function FirstRun() {
  function ask(): void {
    try {
      sessionStorage.setItem(EDITOR_DRAFT_KEY, "");
    } catch {
      // The box opens empty either way.
    }
    navigate("/editor");
  }
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 pt-6 pb-8 md:px-6">
      <div className="flex flex-col gap-3">
        <h1 className="t-page">Anything you want to read, as something to listen to.</h1>
        <p className="text-base leading-relaxed text-muted-foreground">Follow the sites you read and their posts arrive here as audio. Add a book, an article or a video, and it is cut into stories you can hear in order, each with a screen that shows what is being said.</p>
      </div>
      <div className="flex flex-col gap-2">
        <Way icon={Rss} title="Follow a site" text="Paste its address. New posts come in by themselves." onPress={() => openAdd()} />
        <Way icon={BookOpen} title="Add a book or a link" text="A PDF, an EPUB, an article or a YouTube video." onPress={() => openAdd()} />
        <Way icon={Sparkles} title="Ask the agent" text="Have it find sources, or write a series that teaches a subject." onPress={ask} />
      </div>
    </div>
  );
}

function Way({ icon: Icon, title, text, onPress }: { readonly icon: LucideIcon; readonly title: string; readonly text: string; readonly onPress: () => void }) {
  return (
    <button type="button" className="card-line lip flex min-h-[4.5rem] items-center gap-4 p-3 text-left [--lip-colour:var(--line)] [@media(hover:hover)]:hover:bg-muted" onClick={onPress}>
      <span className="grid size-12 shrink-0 place-items-center rounded-[14px] bg-pen text-on-pen shadow-[inset_0_-4px_0_var(--pen-lip)]">
        <Icon className="size-6" strokeWidth={2.5} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="t-row text-base">{title}</span>
        <span className="t-meta">{text}</span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground/60" strokeWidth={2.75} aria-hidden="true" />
    </button>
  );
}
