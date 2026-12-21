import { House, Library as LibraryIcon, Plus, Sparkles, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";

import { loadTuner, saveTuner, type Tuner } from "@/bands";
import { AddSheet, openAdd } from "@/add-sheet";
import { BriefPage } from "@/brief-page";
import { ChatPage } from "@/chat-page";
import { GenerationActivity } from "@/components/generation-activity";
import { initialItemDensity, type ItemDensity } from "@/components/item-density-switch";
import { SystemStatusNote, SystemStatusPill, useSystemStatus } from "@/components/system-status";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CoverPage, IssuePage, Notice } from "@/cover-page";
import { ReadPage } from "@/read-page";
import { DiscoverHome } from "@/discover-home";
import { DiscoverFeedPage } from "@/discover-page";
import { EditorPage } from "@/editor-page";
import { FeedHomes } from "@/feed-cover";
import { HomePage } from "@/home-page";
import { dropTitle, issueTracks, useIssue } from "@/issue";
import { PostPage } from "@/pages";
import { SourcePage } from "@/source-page";
import { loadLibrary, workHome, type WorkSummary } from "@/library";
import { LibraryHome } from "@/library-home";
import { loadLists, type ListSummary } from "@/lists";
import { ListPage } from "@/list-page";
import { LibraryFeeder, WorkPage } from "@/work-page";
import { AlgorithmPage, PlaylistPage } from "@/playlist-page";
import { PlayerBar, PlayerProvider, usePlayer } from "@/player/player";
import { applyPreparationSetting, loadSpeechSettings, stopPreparation } from "@/player/prepare";
import { loadFeeds, type FeedSummary } from "@/reader";
import { go, goPlace, navigate, PLACE_ROOT, routeFromPath, useNav, usePath, type Place, type Route } from "@/router";
import { closeStage, leaveScreen, useScreen } from "@/screen";
import { RemoteControl } from "@/remote";
import { TrayLink } from "@/player/tray-link";
import { ReviewPage } from "@/review-page";
import { SettingsShell } from "@/settings-page";
import { NowPlaying } from "@/stage";
import { BackIssuesPage, StandPage } from "@/stand-page";
import { Agent, Cover, IconButton, Mark, PageScroller, TopBar, TrackSheets, type CoverKind } from "@/ui";
import { Gallery } from "@/ui/gallery";
import { Welcome, welcomeOnFirstRun } from "@/welcome";
import { UpNext } from "@/up-next";
import { cn } from "cn";

type Theme = "light" | "dark";

const PLACES: readonly { readonly id: Place; readonly label: string; readonly icon: LucideIcon }[] = [
  { id: "home", label: "Home", icon: House },
  { id: "library", label: "Library", icon: LibraryIcon },
  { id: "agent", label: "Agent", icon: Sparkles },
];

/**
 * The shell. A phone has the page, the mini player and three tabs. A wide screen has a rail at the left with the
 * three places and the library, the page beside it, and the player along the bottom. Every page opens with the
 * same TopBar. How moving between pages works is written at the top of router.ts.
 */
export function App() {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const path = usePath();
  const route = routeFromPath(path);
  const nav = useNav();
  const status = useSystemStatus();
  const [feeds, setFeeds] = useState<readonly FeedSummary[] | null>(null);
  const [works, setWorks] = useState<readonly WorkSummary[]>([]);
  const [lists, setLists] = useState<readonly ListSummary[]>([]);
  const [density] = useState<ItemDensity>(initialItemDensity);
  const refreshLibrary = useRef<() => void>(() => {});
  const welcomed = useRef(false);

  // The tour opens by itself once, for someone who has not followed or added anything yet.
  useEffect(() => {
    if (welcomed.current || feeds === null) return;
    welcomed.current = true;
    if (feeds.length === 0 && works.length === 0) welcomeOnFirstRun();
  }, [feeds, works]);

  useEffect(() => {
    applyTheme(theme);
    localStorage.setItem("hello-theme", theme);
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    loadSpeechSettings()
      .then((settings) => {
        if (!cancelled) applyPreparationSetting(settings.ahead);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stopPreparation();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    function refresh() {
      loadFeeds()
        .then((next) => {
          if (!cancelled) setFeeds(next);
        })
        .catch(() => undefined);
      loadLibrary()
        .then((next) => {
          if (!cancelled) setWorks(next);
        })
        .catch(() => undefined);
      loadLists()
        .then((next) => {
          if (!cancelled) setLists(next);
        })
        .catch(() => undefined);
    }
    refresh();
    refreshLibrary.current = refresh;
    function onVisible() {
      if (document.visibilityState === "visible") refresh();
    }
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("hello:lists", refresh);
    // Sent when something in the library is added, renamed or removed, so the rail shows it as it is.
    window.addEventListener("hello:library", refresh);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("hello:lists", refresh);
      window.removeEventListener("hello:library", refresh);
    };
  }, [path]);

  // Going anywhere puts away the story screen, so the page asked for is the page seen.
  useEffect(() => {
    leaveScreen();
  }, [path]);

  const fills = route.kind === "editor" || route.kind === "chat";

  return (
    <PlayerProvider>
      <FeedHomes feeds={feeds} works={works}>
        <TooltipProvider>
          <div className="flex h-svh flex-col bg-background text-foreground md:bg-shell">
            <div className="flex min-h-0 flex-1 md:gap-2 md:p-2">
              <Rail place={nav.place} feeds={feeds} works={works} lists={lists} status={status} settings={route.kind === "settings"} path={path} />
              <div className="flex min-w-0 flex-1 flex-col bg-background md:overflow-hidden md:rounded-2xl">
                <SystemStatusNote status={status} />
                <PageScroller fills={fills}>
                  <div className={cn("mx-auto w-full max-w-[56rem]", fills ? "flex min-h-0 flex-1 flex-col" : "min-h-full pb-6")}>
                    <LegacyTop route={route} feeds={feeds} />
                    {fills ? <div className="flex min-h-0 flex-1 flex-col">{page(route, feeds, density, () => refreshLibrary.current(), theme, setTheme)}</div> : page(route, feeds, density, () => refreshLibrary.current(), theme, setTheme)}
                  </div>
                </PageScroller>
              </div>
            </div>
            <Overlays />
            <TrackSheets />
            <LibraryFeeder />
            <RemoteControl />
            <TrayLink />
            <AddSheet onChanged={() => refreshLibrary.current()} />
            <Welcome />
            <PlayerBar />
            <nav aria-label="Places" className="grid shrink-0 grid-cols-3 gap-2 rounded-t-2xl bg-card px-3 pb-[env(safe-area-inset-bottom)] md:hidden">
              {PLACES.map((item) => {
                // Settings belongs to no place, so no tab is lit there.
                const on = nav.place === item.id && route.kind !== "settings";
                return (
                  <a
                    key={item.id}
                    href={PLACE_ROOT[item.id]}
                    aria-current={on ? "page" : undefined}
                    className={cn("my-1.5 flex h-[calc(var(--tabs-height)-0.75rem)] flex-col items-center justify-center gap-0.5 rounded-2xl border-2 text-[0.625rem] font-black tracking-wider uppercase", on ? "chosen" : "border-transparent text-muted-foreground")}
                    onClick={(event) => pressPlace(event, item.id)}
                  >
                    {item.id === "agent" ? <Agent who="editor" size={24} /> : <item.icon className="size-[1.375rem]" strokeWidth={2.5} />}
                    {item.label}
                  </a>
                );
              })}
            </nav>
          </div>
        </TooltipProvider>
      </FeedHomes>
    </PlayerProvider>
  );
}

function pressPlace(event: MouseEvent<HTMLElement>, place: Place): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();
  leaveScreen();
  goPlace(place);
}

/** The rail of a wide screen: the three places, then everything in the library, one press away. */
function Rail({
  place,
  feeds,
  works,
  lists,
  status,
  settings,
  path,
}: {
  readonly place: Place;
  readonly feeds: readonly FeedSummary[] | null;
  readonly works: readonly WorkSummary[];
  readonly lists: readonly ListSummary[];
  readonly status: ReturnType<typeof useSystemStatus>;
  readonly settings: boolean;
  readonly path: string;
}) {
  return (
    <aside className="hidden w-(--rail-width) shrink-0 flex-col overflow-hidden rounded-2xl bg-card md:flex">
      <a href="/" className="flex h-[4.5rem] shrink-0 items-center px-6 text-[1.625rem]" aria-label="Retold, home" onClick={(event) => pressPlace(event, "home")}>
        <Mark size={30} wordmark />
      </a>
      <nav aria-label="Places" className="flex shrink-0 flex-col gap-1.5 px-4 pt-1">
        {PLACES.map((item) => {
          const on = place === item.id && !settings;
          return (
            <a
              key={item.id}
              href={PLACE_ROOT[item.id]}
              aria-current={on ? "page" : undefined}
              className={cn("flex h-12 items-center gap-4 rounded-2xl border-2 px-3.5 text-[0.875rem] font-black tracking-wider uppercase", on ? "chosen" : "border-transparent text-muted-foreground hover:bg-muted")}
              onClick={(event) => pressPlace(event, item.id)}
            >
              {item.id === "agent" ? <Agent who="editor" size={26} /> : <item.icon className="size-6" strokeWidth={2.5} />}
              {item.label}
            </a>
          );
        })}
      </nav>
      <div className="flex shrink-0 items-center justify-between pt-6 pr-3.5 pb-1 pl-6">
        <p className="t-eyebrow">In your library</p>
        <button type="button" aria-label="Add to your library" title="Add" className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-foreground/8 hover:text-foreground" onClick={() => openAdd()}>
          <Plus className="size-[1.125rem]" strokeWidth={2} />
        </button>
      </div>
      <div className="scrollbar-hide flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-4 pb-3">
        {lists
          .filter((list) => list.id === "liked")
          .map((list) => (
            <RailLink key="list-liked" href="/list/liked" on={path === "/list/liked"} title={list.name} kind="liked" />
          ))}
        {works.map((work) => (
          <RailLink key={`work-${work.id}`} href={`/library/${work.id}`} on={path === `/library/${work.id}`} title={work.title} kind={work.kind === "book" ? "book" : work.kind === "video" ? "video" : "article"} {...(workHome(work) ? { home: workHome(work) } : {})} />
        ))}
        {lists.filter((list) => list.id !== "liked").map((list) => (
          <RailLink key={`list-${list.id}`} href={`/list/${list.id}`} on={path === `/list/${list.id}`} title={list.name} kind="playlist" />
        ))}
        {(feeds ?? []).map((feed) => (
          <RailLink key={`feed-${feed.id}`} href={`/feed/${feed.id}`} on={path === `/feed/${feed.id}`} title={feed.name} kind="feed" {...(feed.home ? { home: feed.home } : {})} />
        ))}
        {feeds !== null && feeds.length === 0 && works.length === 0 && lists.length === 0 ? <p className="t-meta px-2.5 py-1">Nothing yet. Press + to follow a site, add a book, or make a playlist.</p> : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1 px-4 py-2 empty:hidden">
        <SystemStatusPill status={status} />
        <GenerationActivity />
      </div>
    </aside>
  );
}

function RailLink({ href, on, title, kind, home }: { readonly href: string; readonly on: boolean; readonly title: string; readonly kind: CoverKind; readonly home?: string }) {
  return (
    <a href={href} aria-current={on ? "page" : undefined} className={cn("flex h-11 shrink-0 items-center gap-3 rounded-xl px-2 text-[0.875rem] font-bold", on ? "bg-muted text-foreground" : "text-foreground/75 hover:bg-muted hover:text-foreground")} onClick={(event) => go(event, href)}>
      <Cover title={title} kind={kind} size={28} {...(home ? { home } : {})} />
      <span className="truncate">{title}</span>
    </a>
  );
}

/**
 * The top bar of a page that has not been rebuilt on the shared parts yet. A page that draws its own TopBar
 * is taken out of this function (return null for its kind), and when the last one is, this goes.
 */
function LegacyTop({ route, feeds }: { readonly route: Route; readonly feeds: readonly FeedSummary[] | null }) {
  switch (route.kind) {
    case "feeds":
    case "library":
    case "editor":
    case "back":
    case "stand":
    case "discover":
    case "brief":
    case "settings":
      return null;
    case "issue":
      return null;
    case "read":
      return null;
    case "discover-feed":
    case "post":
    case "work":
    case "list":
      return null;
    case "feed":
      // A feed that is not followed shows a notice, which has no bar of its own.
      return feeds && !feeds.some((feed) => feed.id === route.id) ? <TopBar title="Feed" /> : null;
    case "chat":
      return <TopBar title="Chat" titleShown="always" />;
    case "playlist":
    case "algorithm":
      return <TopBar title="Made by the agent" />;
    case "missing":
      return <TopBar />;
    case "gallery":
    case "review":
      return null;
    default: {
      const unreachable: never = route;
      return unreachable;
    }
  }
}

/** The story page and Up next open over whatever page is showing. */
function Overlays() {
  const player = usePlayer();
  const screen = useScreen();
  const track = player.track;
  const story = track?.feedId.startsWith("band:") === true;
  const { issue } = useIssue(track?.day, story);

  // A story finished after play was pressed is added to the end of what is playing.
  useEffect(() => {
    if (issue && issue.today && story && track?.day === issue.day) player.extend(issueTracks(issue));
  }, [issue, story, track?.day, player]);

  // With nothing left to play there is nothing to show.
  useEffect(() => {
    if (screen.stage && !track) closeStage();
  }, [screen.stage, track]);

  return (
    <>
      <NowPlaying open={screen.stage} />
      {screen.upNext ? <UpNext /> : null}
    </>
  );
}

function page(route: Route, feeds: readonly FeedSummary[] | null, density: ItemDensity, onLibrary: () => void, theme: Theme, onTheme: (theme: Theme) => void) {
  switch (route.kind) {
    case "feeds":
      return <HomePage />;
    case "issue":
      return <IssuePage {...(route.day ? { day: route.day } : {})} />;
    case "stand":
      return <StandPage />;
    case "back":
      return <BackIssuesPage />;
    case "editor":
      return <EditorPage onLibrary={onLibrary} />;
    case "brief":
      return <BriefPage />;
    case "chat":
      return <ChatPage id={route.id} onLibrary={onLibrary} onSession={() => undefined} />;
    case "discover":
      return <DiscoverHome onSaved={onLibrary} />;
    case "discover-feed":
      return <DiscoverFeedPage id={route.id} onSaved={onLibrary} />;
    case "feed": {
      const known = feeds?.find((feed) => feed.id === route.id);
      if (feeds && !known) return <Notice title="You do not follow that feed" text="It may have been unfollowed, or the address is wrong." action={{ href: "/library?kind=feeds", label: "See your feeds" }} />;
      return <SourcePage id={route.id} onUnfollowed={onLibrary} />;
    }
    case "post":
      return <PostPage id={route.id} index={route.index} />;
    case "playlist":
      return (
        <Padded>
          <PlaylistPage id={route.id} onLibrary={onLibrary} />
        </Padded>
      );
    case "algorithm":
      return (
        <Padded>
          <AlgorithmPage id={route.id} onLibrary={onLibrary} />
        </Padded>
      );
    case "settings":
      return <SettingsShell theme={theme} onTheme={onTheme} />;
    case "library":
      return <LibraryHome onLibrary={onLibrary} />;
    case "work":
      return <WorkPage id={route.id} />;
    case "gallery":
      return <Gallery />;
    case "review":
      return <ReviewPage />;
    case "list":
      return <ListPage id={route.id} />;
    case "read":
      return <ReadPage {...(route.day ? { day: route.day } : {})} />;
    case "missing":
      return <Notice title="There is no page here" text="That address does not lead anywhere in this app." action={{ href: "/", label: "Go Home" }} />;
    default: {
      const unreachable: never = route;
      return unreachable;
    }
  }
}

function Padded({ children }: { readonly children: React.ReactNode }) {
  return <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-5 sm:p-8">{children}</div>;
}

export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
}

function initialTheme(): Theme {
  const stored = localStorage.getItem("hello-theme");
  if (stored === "light" || stored === "dark") return stored;
  return "light";
}
