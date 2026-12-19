import { ArrowLeftRight, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Gauge, Lightbulb, Link2, ListMusic, Moon, PenLine, Play, RotateCcw, RotateCw, Settings, SkipBack, SkipForward, SquareArrowOutUpRight, Timer } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { sendFeedback, undoEdges, type StorySource } from "@/bands";
import { useFeedHome } from "@/feed-cover";
import { useIsMobile } from "@/hooks/use-mobile";
import { storyOf, useIssue } from "@/issue";
import { ROUGH_BASE, bookPlace, loadPassage, passageTrack, stageStory, useWork, workTrack } from "@/library";
import { PLAYBACK_RATES, trackCover, usePlaybackClock, usePlayer, type Sleep, type Track } from "@/player/player";
import { setMarks } from "@/player/marks";
import { Scrubber, clockOf } from "@/player/scrubber";
import { navigate } from "@/router";
import { closeStage, leaveScreen, openUpNext, useScreen } from "@/screen";
import { dragDown } from "@/sheet-drag";
import { splitSentences } from "@/sentences";
import { readHeard, subscribeHeard } from "@/triage";
import { ActionSheet, Cover, Emblem, IconButton, Menu, MoreButton, PlayButton, say, spanOf, type MenuItem, type PlayState, LikeButton } from "@/ui";
import { KeyLine, SceneCard, SceneChecker, keyLineOf } from "@/stage-visuals";
import { hasVisuals, requestVisuals, useVisuals } from "@/visuals";
import { cn } from "cn";

/**
 * Now Playing: the screen for whatever is playing. A post, a story of the issue, a story of a book
 * and a track of a playlist all have it, because all of them are a text being read.
 *
 * On a phone it is a sheet over everything: a row to put it away, the canvas, the title, the scrubber
 * and the transport. On a wide screen it fills the page beside the rail, and the bar below keeps the transport.
 *
 * The canvas shows the visuals or the words, never both, at every width. It opens on the visuals, and the
 * scrubber is cut where each scene begins. A visual is a scene drawn for this text,
 * shown in a frame that can reach nothing. The voice gives no word timings, so the place in the
 * text is the share of the audio played times the length of the text.
 */

// A scene comes up a moment before its words, so the eye is there when the ear arrives.
const LEAD_CHARS = 12;
// Shorter than this and there is nothing to draw.
const DRAW_MIN = 200;

type Mode = "visuals" | "words";

interface Shown {
  readonly at: number;
  readonly title: string;
  readonly html?: string;
  readonly id?: string;
  readonly rev?: number;
  /** The closing card: what to remember. Drawn by the page itself, not by the model. */
  readonly card?: Remember;
}

/** What to keep from a story, and from the part it closes when it is the part's last. */
interface Remember {
  readonly takeaway?: string;
  readonly part?: { readonly title: string; readonly points: readonly string[]; readonly test?: { readonly work: string; readonly part: number } };
}

interface Playing {
  /** The text the scenes and the words are placed in. */
  readonly text: string;
  readonly from: { readonly name: string; readonly href: string };
  /** Where this is in what it belongs to: "Story 13 of 142 · Part 2: Aden". */
  readonly place?: string;
  /** The same place as badges, for a story of a book. */
  readonly facts?: { readonly story: string; readonly part?: string; readonly left?: string; readonly retold: boolean };
  readonly sources: readonly StorySource[];
  readonly why?: string;
  /** The section feedback on this story goes to. */
  readonly band?: string;
  /** The text the story was written from, for facts the audio left out. */
  readonly context?: readonly string[];
  /** False until the story's own record has loaded, so the drawing is not asked for with half the facts. */
  readonly settled: boolean;
  /** A story of a book or of the issue: its drawing is asked for when it starts, whether or not the screen is open. */
  readonly story: boolean;
  readonly remember?: Remember;
  /** A story of a book can be heard retold or in the book's own words. This makes the other one. */
  readonly other?: { readonly to: "retold" | "original"; readonly make: () => Promise<Track | undefined> };
}

/** What is known about the track beyond the track itself: where it is from and what it was made from. */
function usePlaying(track: Track | null): Playing | null {
  const band = track?.feedId.startsWith("band:") === true;
  const libId = track ? /^lib(?:text)?:(.+)$/.exec(track.feedId)?.[1] : undefined;
  const retold = track?.feedId.startsWith("lib:") === true;
  const { issue } = useIssue(track?.day, band);
  const { work } = useWork(libId, Boolean(libId));
  const heard = useSyncExternalStore(subscribeHeard, readHeard);
  const [passage, setPassage] = useState<{ readonly key: string; readonly text: string } | null>(null);
  const passageKey = retold && libId && track ? `${libId}:${track.index}` : "";

  useEffect(() => {
    if (!passageKey || !libId || !track) return;
    let cancelled = false;
    loadPassage(libId, track.index)
      .then((text) => {
        if (!cancelled) setPassage({ key: passageKey, text });
      })
      .catch(() => {
        if (!cancelled) setPassage({ key: passageKey, text: "" });
      });
    return () => {
      cancelled = true;
    };
    // The key says which passage; the track object changes more often than that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passageKey]);

  return useMemo(() => {
    if (!track) return null;
    if (band) {
      const found = issue ? storyOf(issue, track) : undefined;
      return {
        text: found?.story.spoken ?? track.spoken,
        from: fromOf(track, { name: track.day && issue && !issue.today ? `The issue of ${track.day}` : "Today's issue", href: track.href?.startsWith("/") ? track.href : "/issue" }),
        place: track.feedName,
        sources: found?.story.sources ?? [],
        ...(found?.story.why ? { why: found.story.why } : {}),
        band: track.feedId.slice(5),
        ...(found ? { context: found.story.sources.map((source) => source.title) } : {}),
        settled: Boolean(found),
        story: true,
      };
    }
    if (libId) {
      const rough = track.index >= ROUGH_BASE;
      const told = work && retold ? stageStory(work, track) : undefined;
      const count = work?.stories.length ?? 0;
      const part = rough ? -1 : (work?.parts?.findIndex((item) => item.first <= track.index && track.index <= item.last) ?? -1);
      const inPart = part >= 0 ? work?.parts?.[part] : undefined;
      const left = work && !rough ? bookPlace(work, heard, { original: !retold, current: track.index }) : null;
      // Where this is in the book, and which words are being heard: the retelling, or the book's own.
      const place = rough
        ? "Original words · not yet arranged into stories"
        : [count > 0 ? `Story ${track.index + 1} of ${count}` : null, inPart ? `Part ${part + 1}: ${inPart.title}` : null, left ? `${Math.round(left.share * 100)}%` : null, left && left.secondsLeft > 0 ? `${spanOf(left.secondsLeft)} left` : null, retold ? "Retold" : "Original words"].filter(Boolean).join(" · ");
      const known = passage && passage.key === passageKey ? passage.text : undefined;
      const story = rough ? undefined : work?.stories[track.index];
      const closes = inPart && inPart.last === track.index && inPart.remember && inPart.remember.length > 0 ? { title: inPart.title, points: inPart.remember, ...(work && inPart.questions && inPart.questions.length > 0 ? { test: { work: work.id, part } } : {}) } : undefined;
      const remember: Remember | undefined = story?.takeaway || closes ? { ...(story?.takeaway ? { takeaway: story.takeaway } : {}), ...(closes ? { part: closes } : {}) } : undefined;
      return {
        text: told?.spoken ?? track.spoken,
        from: fromOf(track, { name: track.feedName, href: `/library/${libId}` }),
        ...(place ? { place } : {}),
        ...(!rough && count > 0 ? { facts: { story: `${track.index + 1} of ${count}`, ...(inPart ? { part: `${part + 1}. ${inPart.title}` } : {}), ...(left && left.secondsLeft > 0 ? { left: spanOf(left.secondsLeft) } : {}), retold } } : {}),
        sources: told?.sources ?? [],
        ...(told?.why ? { why: told.why } : {}),
        ...(known ? { context: [known] } : {}),
        settled: retold ? Boolean(work) && known !== undefined : true,
        story: retold,
        ...(remember ? { remember } : {}),
        ...(work && !rough && story && (retold || story.spoken)
          ? {
              other: {
                to: retold ? ("original" as const) : ("retold" as const),
                make: async () => (retold ? passageTrack(work, track.index, await loadPassage(work.id, track.index)) : workTrack(work, track.index)),
              },
            }
          : {}),
      };
    }
    const list = /^list:(.+)$/.exec(track.feedId)?.[1];
    const href = list ? `/list/${list}` : track.playlistId ? `/playlist/${track.playlistId}` : /^[a-z0-9-]+$/.test(track.feedId) ? `/feed/${track.feedId}` : track.href?.startsWith("/") ? track.href : "/";
    return { text: track.spoken, from: fromOf(track, { name: track.feedName, href }), sources: [], settled: true, story: false };
  }, [track, band, issue, libId, retold, work, passage, passageKey, heard]);
}

/** The playlist a track was started from, when the player was told; otherwise where the track itself lives. */
function fromOf(track: Track, own: { readonly name: string; readonly href: string }): { readonly name: string; readonly href: string } {
  return track.from ? { name: track.from.name, href: track.from.href ?? own.href } : own;
}

/**
 * Mounted for as long as the app is. A drawing costs a call to the model, so it is asked for only when it will be seen:
 * for a story of a book or of the issue when it starts, and for anything else when this screen is open on Visuals.
 * The one after is drawn ahead only while the screen is open.
 */
export function NowPlaying({ open }: { readonly open: boolean }) {
  const player = usePlayer();
  const track = player.track;
  const playing = usePlaying(track);
  const [mode, setModeState] = useState<Mode>(readMode);
  const setMode = (next: Mode) => {
    setModeState(next);
    writeMode(next);
  };
  // The book's own words are not drawn: the visuals follow the retelling.
  // A podcast plays its own sound, which its show notes do not follow, so it is not drawn either.
  const can = Boolean(track && !track.audio && playing && playing.settled && player.begun && playing.text.length >= DRAW_MIN && !/^libtext:/.test(track.feedId));
  // Scenes already here stay on the scrubber when the words are shown or the screen is put away.
  const draws = can && (playing?.story === true || (open && mode === "visuals") || hasVisuals(playing?.text ?? ""));
  const visuals = useVisuals(playing?.text, { ...(track ? { title: track.title } : {}), ...(playing?.context ? { context: playing.context } : {}), enabled: draws });

  const next = player.queue[player.cursor + 1];
  const nextText = open && mode === "visuals" && player.phase === "playing" && next && !next.audio && next.spoken.length >= DRAW_MIN ? next.spoken : "";
  const nextTitle = next?.title;
  useEffect(() => {
    if (!nextText) return;
    const wait = window.setTimeout(() => void requestVisuals(nextText, nextTitle ? { title: nextTitle } : {}).catch(() => undefined), 4000);
    return () => window.clearTimeout(wait);
  }, [nextText, nextTitle]);

  // A scene that failed to draw is left out.
  const [broken, setBroken] = useState<readonly string[]>([]);
  const text = playing?.text ?? "";
  const remember = playing?.remember;
  const scenes = useMemo(() => shownScenes(visuals.scenes.filter((scene) => !broken.includes(scene.html)), text.length, remember), [visuals.scenes, broken, text.length, remember]);
  useEffect(() => setMarks(scenes.map((scene) => ({ at: scene.at / Math.max(1, text.length), title: scene.title }))), [scenes, text.length]);
  useEffect(() => () => setMarks([]), []);

  if (!open || !track || !playing) return null;
  // Why there is nothing drawn, in one quiet line. Null while it may still come, empty while it is not known yet.
  const original = playing.other?.to === "retold" || /^libtext:/.test(track.feedId);
  const quiet = original
    ? "Visuals come with the retold version."
    : playing.text.length < DRAW_MIN
      ? "This one is too short to draw."
      : !can
        ? ""
        : !draws
          ? null
          : visuals.status === "unavailable"
            ? (visuals.reason ?? "The visuals are not being drawn just now. They are tried again by themselves.")
            : visuals.status === "none"
              ? (visuals.error ?? "There are no visuals for this one.")
              : null;
  // When nothing is drawn the canvas shows the story's key line.
  return (
    <>
    {draws && visuals.key && visuals.whole ? <SceneChecker setKey={visuals.key} scenes={visuals.all} /> : null}
    <Sheet
      track={track}
      playing={playing}
      scenes={scenes}
      onBroken={(html) => setBroken((list) => (list.includes(html) ? list : [...list, html]))}
      drawing={draws && visuals.status === "drawing"}
      progress={draws && (visuals.status === "drawing" || visuals.more) ? (visuals.progress ?? null) : null}
      quiet={quiet}
      mode={mode}
      onMode={setMode}
    />
    </>
  );
}

/** The drawn scenes, and the card that closes them: the last tenth of the story, after every drawn scene. */
function shownScenes(drawn: readonly Shown[], length: number, remember: Remember | undefined): readonly Shown[] {
  const last = drawn[drawn.length - 1];
  if (!remember || !last) return drawn;
  const at = Math.max(Math.round(length * 0.9), last.at + Math.round(length * 0.04));
  return at < length ? [...drawn, { at, title: "What to remember", card: remember }] : drawn;
}

function Sheet({
  track,
  playing,
  scenes,
  onBroken,
  drawing,
  progress,
  quiet,
  mode: chosen,
  onMode,
}: {
  readonly track: Track;
  readonly playing: Playing;
  readonly scenes: readonly Shown[];
  readonly onBroken: (html: string) => void;
  readonly drawing: boolean;
  /** "2 of 5 drawn", while more scenes are on their way. */
  readonly progress: string | null;
  readonly quiet: string | null;
  readonly mode: Mode;
  readonly onMode: (mode: Mode) => void;
}) {
  const player = usePlayer();
  const clock = usePlaybackClock();
  const phone = useIsMobile();
  const theme = useEdition();
  const beside = useScreen().upNext;
  const home = useFeedHome(track.feedId);
  const cover = trackCover(track, home);
  // Until the listener presses one, Visuals is shown only when there is something to see or it is on its way.
  const [picked, setPicked] = useState<Mode | null>(null);
  const [panel, setPanel] = useState<"sources" | "feedback" | null>(null);
  // A note is about the story that was on screen when it was opened, even if the next one starts.
  const [noteFor, setNoteFor] = useState<{ readonly title: string; readonly band: string } | null>(null);
  const [closing, setClosing] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);

  const setMode = (next: Mode) => {
    setPicked(next);
    onMode(next);
  };
  useEffect(() => setPicked(null), [track.feedId, track.index, track.title]);

  const close = useCallback(() => {
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (calm) {
      closeStage();
      return;
    }
    setClosing(true);
    window.setTimeout(closeStage, 200);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const mode: Mode = picked ?? (chosen === "visuals" && (scenes.length > 0 || drawing) ? "visuals" : chosen === "visuals" && !quiet && playing.story ? "visuals" : "words");

  const length = Math.max(1, playing.text.length);
  const ratio = clock.duration > 0 ? Math.min(1, clock.currentTime / clock.duration) : 0;
  const position = ratio * length;
  let active = scenes.length > 0 ? 0 : -1;
  for (let index = 0; index < scenes.length; index += 1) {
    if ((scenes[index]?.at ?? 0) - LEAD_CHARS <= position) active = index;
  }
  const scene = active >= 0 ? scenes[active] : undefined;
  const sceneEnd = scenes[active + 1]?.at ?? length;
  const through = scene ? Math.min(1, Math.max(0, (position - scene.at) / Math.max(1, sceneEnd - scene.at))) : 0;

  // Go to a scene by seeking just past where it starts, so it is that scene and not the one before.
  function goScene(index: number) {
    const target = scenes[index];
    if (!target) return;
    player.seek(index === 0 ? 0 : Math.min(0.999, (target.at + 2) / length));
  }

  const state: PlayState = player.preparing ? "preparing" : player.phase === "playing" ? "playing" : "idle";
  const pauses = state !== "idle";

  function leaveTo(href: string) {
    leaveScreen();
    navigate(href);
  }

  // The same story in its other telling, taken up at the same share of it.
  const [switching, setSwitching] = useState(false);
  const other = playing.other;
  function switchVersion() {
    if (!other || switching) return;
    const share = clock.duration > 0 ? clock.currentTime / clock.duration : 0;
    setSwitching(true);
    other
      .make()
      .then((made) => {
        if (made) player.swap(made, share);
        else say(other.to === "retold" ? "This story has not been retold yet." : "The book's own words could not be loaded.");
      })
      .catch(() => say("That could not be loaded just now."))
      .finally(() => setSwitching(false));
  }

  const menu: MenuItem[] = [
    ...(other ? [{ label: other.to === "retold" ? "Hear this story retold" : "Hear this story in the original words", icon: ArrowLeftRight, hint: "Carries on from the same place", onSelect: switchVersion }] : []),
    { label: `Go to ${playing.from.name}`, icon: SquareArrowOutUpRight, onSelect: () => leaveTo(playing.from.href) },
    ...(track.href?.startsWith("/") && track.href !== playing.from.href ? [{ label: "Open its page", icon: ExternalLink, onSelect: () => leaveTo(track.href ?? "/") }] : []),
    ...(playing.sources.length > 0 ? [{ label: playing.sources.length > 1 ? `Sources (${playing.sources.length})` : "Source", icon: Link2, hint: "What this was written from", onSelect: () => setPanel("sources") }] : []),
    ...(playing.band
      ? [
          {
            label: "Feedback on this story",
            icon: PenLine,
            hint: "Tell the agent what to change",
            onSelect: () => {
              setNoteFor({ title: track.title, band: playing.band ?? "" });
              setPanel("feedback");
            },
          },
        ]
      : []),
  ];

  const canvas = (
    <Canvas
      key={`${track.feedId}:${track.index}:${track.title}`}
      mode={mode}
      onMode={setMode}
      scenes={scenes}
      active={active}
      through={through}
      onScene={goScene}
      theme={theme}
      text={playing.text}
      position={position}
      drawing={drawing}
      progress={progress}
      quiet={quiet}
      {...(other?.to === "retold" ? { onRetold: switchVersion } : {})}
      cover={<Cover {...cover} size={160} />}
      {...(playing.remember ? { remember: playing.remember } : {})}
      onBroken={onBroken}
    />
  );

  const titleBlock = (
    <div className="flex min-w-0 flex-col gap-0.5">
      <div className="flex min-w-0 items-start gap-2">
        <h2 className="line-clamp-2 min-w-0 flex-1 font-serif text-[1.375rem] leading-[1.15] font-medium tracking-tight">{track.title}</h2>
        <LikeButton track={track} className="-mt-1.5 -mr-2" />
      </div>
      {playing.facts && !player.error && !player.preparing ? (
        <p data-ui="facts" className="flex min-w-0 items-center gap-x-1.5 text-[0.8125rem] leading-snug text-muted-foreground">
          <span className={cn("inline-flex shrink-0 items-center gap-1 font-bold", playing.facts.retold ? "text-pen-ink" : "text-foreground/70")}>
            <Emblem kind={playing.facts.retold ? "retold" : "original"} size={16} />
            {playing.facts.retold ? "Retold" : "Original"}
          </span>
          <Dot />
          <span className="shrink-0 tabular-nums">{playing.facts.story}</span>
          {playing.facts.left ? (
            <>
              <Dot />
              <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
                <Emblem kind="clock" size={16} />
                {playing.facts.left}
              </span>
            </>
          ) : null}
          {playing.facts.part ? (
            <>
              <Dot />
              <span className="min-w-0 truncate">{playing.facts.part}</span>
            </>
          ) : null}
        </p>
      ) : (
        <p className={cn("line-clamp-2 text-[0.8125rem] leading-snug", player.error ? "text-destructive" : "text-muted-foreground")}>{player.error ?? (player.preparing ? (player.waitNote ?? (track.audio ? "Loading the episode…" : "Getting the voice ready…")) : (playing.place ?? track.feedName))}</p>
      )}
      {other && phone ? (
        <button type="button" disabled={switching} data-ui="version-switch" className="mt-1 inline-flex h-8 items-center gap-1.5 self-start rounded-full border border-rule px-3 text-xs font-semibold text-foreground/80 disabled:opacity-50" onClick={switchVersion}>
          <ArrowLeftRight className="size-3.5" aria-hidden="true" />
          {other.to === "retold" ? "Switch to retold" : "Switch to original words"}
        </button>
      ) : null}
    </div>
  );

  const top = (
    <div
      className={cn("shrink-0 touch-none", phone ? "h-(--topbar-height)" : "min-h-(--topbar-height) py-2")}
      onPointerDown={phone ? dragDown(sheet, closeStage) : undefined}
    >
      <div className={cn("flex w-full items-center gap-1 px-1 md:px-4", phone && "h-full")}>
      <button type="button" aria-label="Put this screen away" title="Put this screen away" data-ui="back" className="grid size-11 shrink-0 place-items-center rounded-full text-foreground active:bg-muted [@media(hover:hover)]:hover:bg-muted" onClick={close}>
        <ChevronDown className="size-7" strokeWidth={2.75} />
      </button>
      {phone ? (
        <button type="button" className="flex min-w-0 flex-1 flex-col items-center px-1 text-center leading-tight" onClick={() => leaveTo(playing.from.href)}>
          <span className="text-[0.625rem] font-semibold tracking-[0.12em] text-muted-foreground uppercase">Playing from</span>
          <span className="max-w-full truncate text-[0.8125rem] font-semibold">{playing.from.name}</span>
        </button>
      ) : (
        <div className="min-w-0 flex-1 px-2">{titleBlock}</div>
      )}
      <ModeSwitch mode={mode} onMode={setMode} />
      <MoreButton items={menu} label={`More for ${track.title}`} title={track.title} />
      <IconButton label="Settings" onPress={() => leaveTo("/settings")}>
        <Settings strokeWidth={1.75} />
      </IconButton>
      </div>
    </div>
  );

  return (
    <>
      <div
        ref={sheet}
        role="dialog"
        aria-label={`Now playing: ${track.title}`}
        className={cn(
          "fixed z-[60] flex flex-col bg-background transition-transform duration-200 ease-out",
          phone
            ? "inset-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] motion-safe:animate-[sheet-up_230ms_cubic-bezier(0.2,0.8,0.2,1)]"
            : cn("top-2 bottom-[calc(var(--player-height)+1.5rem)] left-[calc(var(--rail-width)+1rem)] z-40 rounded-2xl motion-safe:animate-[fade-in_160ms_ease-out]", beside ? "right-[25rem]" : "right-2"),
          closing && (phone ? "translate-y-full" : "opacity-0 transition-opacity"),
        )}
      >
        {phone ? <span aria-hidden="true" className="pointer-events-none absolute top-1 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-foreground/15" /> : null}
        {top}
        {canvas}
        {phone ? (
          <div className="flex shrink-0 flex-col gap-2 px-5 pt-3 pb-3">
            <div className="touch-none" onPointerDown={dragDown(sheet, closeStage)}>
              {titleBlock}
            </div>
            <PhoneScrubber />
            <div className="flex items-center justify-between">
              <Skip label="Back 15 seconds" seconds={-15} />
              <IconButton label="Previous" onPress={player.previous} className="size-12">
                <SkipBack className="size-6! fill-current" />
              </IconButton>
              <PlayButton size="lg" state={state} label={pauses ? `Pause ${track.title}` : `Play ${track.title}`} onPress={player.toggle} className="size-16!" />
              <IconButton label="Next" onPress={player.next} className="size-12">
                <SkipForward className="size-6! fill-current" />
              </IconButton>
              <Skip label="Forward 30 seconds" seconds={30} />
            </div>
            <div className="-mx-2 grid grid-cols-3 items-center">
              <span className="justify-self-start">
                <SpeedMenu />
              </span>
              <span className="justify-self-center">
                <SleepMenu />
              </span>
              <button type="button" className="inline-flex h-11 items-center gap-1.5 justify-self-end rounded-full px-3 text-sm font-semibold text-foreground/80 active:bg-muted" onClick={openUpNext}>
                <ListMusic className="size-5" strokeWidth={1.75} aria-hidden="true" />
                Queue
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <ActionSheet open={panel === "sources"} onClose={() => setPanel(null)} title="What this was written from">
        <Sources sources={playing.sources} {...(playing.why ? { why: playing.why } : {})} onLeave={leaveTo} />
      </ActionSheet>
      <ActionSheet open={panel === "feedback" && noteFor !== null} onClose={() => setPanel(null)} title="Feedback on this story">
        {noteFor ? <Feedback key={noteFor.title} story={noteFor.title} band={noteFor.band} moved={noteFor.title !== track.title} onDone={() => setPanel(null)} /> : null}
      </ActionSheet>
    </>
  );
}

function Dot() {
  return (
    <span aria-hidden="true" className="shrink-0 text-muted-foreground/50">
      ·
    </span>
  );
}

/** The middle of the screen: the scene for where the voice is, or every sentence with the spoken one lit. */
function Canvas({
  mode,
  onMode,
  scenes,
  active,
  through,
  onScene,
  theme,
  text,
  position,
  drawing,
  progress,
  quiet,
  onRetold,
  cover,
  remember,
  onBroken,
}: {
  readonly mode: Mode;
  readonly onMode: (mode: Mode) => void;
  readonly scenes: readonly Shown[];
  readonly active: number;
  readonly through: number;
  readonly onScene: (index: number) => void;
  readonly theme: "light" | "dark";
  readonly text: string;
  readonly position: number;
  readonly drawing: boolean;
  readonly progress: string | null;
  readonly quiet: string | null;
  /** Given for a story heard in the book's own words: switches it to the retelling, which has visuals. */
  readonly onRetold?: () => void;
  readonly cover: ReactNode;
  readonly remember?: Remember;
  readonly onBroken: (html: string) => void;
}) {
  const player = usePlayer();
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLButtonElement>(null);
  const sentences = useMemo(() => splitSentences(text), [text]);
  const length = Math.max(1, text.length);
  const current = Math.max(
    0,
    sentences.findIndex((sentence) => sentence.start <= position && position < sentence.end),
  );
  const scene = active >= 0 ? scenes[active] : undefined;
  // How tall a drawn scene may be: the canvas, less its own margins and the line under it.
  const [room, setRoom] = useState(0);
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setRoom(Math.max(0, node.clientHeight - 44));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    if (mode !== "words") return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    line.current?.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
  }, [current, mode]);

  // A new scene starts at its top.
  useEffect(() => {
    if (mode === "visuals" && box.current) box.current.scrollTop = 0;
  }, [active, mode]);

  // A scene taller than the canvas fades at the foot until its end is reached.
  const [below, setBelow] = useState(false);
  useEffect(() => {
    const node = box.current;
    if (!node || mode !== "visuals") {
      setBelow(false);
      return;
    }
    const measure = () => setBelow(node.scrollHeight - node.scrollTop - node.clientHeight > 20);
    measure();
    node.addEventListener("scroll", measure, { passive: true });
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    if (node.firstElementChild) watch.observe(node.firstElementChild);
    return () => {
      node.removeEventListener("scroll", measure);
      watch.disconnect();
    };
  }, [active, mode, scenes]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1">
        <div ref={box} className="h-full overflow-y-auto overscroll-contain">
          {mode === "words" ? (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-5 pt-6 pb-[45%] md:px-6">
              {sentences.map((sentence, index) => (
                <button
                  key={sentence.start}
                  ref={index === current ? line : undefined}
                  type="button"
                  className={cn("text-left font-serif text-[1.375rem] leading-[1.3] text-foreground/30 transition-colors duration-300 md:text-[1.75rem]", index === current && "text-foreground")}
                  onClick={() => {
                    // Just inside the sentence, so it is this one that lights up, and it is heard.
                    player.seek(Math.min(0.999, (sentence.start + 2) / length));
                    if (player.phase !== "playing") player.toggle();
                  }}
                >
                  {sentence.text}
                </button>
              ))}
              {remember ? <RememberCard remember={remember} className="mt-6" /> : null}
            </div>
          ) : scene?.html ? (
            <SceneCard key={scene.id ? `${scene.id}:${scene.rev ?? 0}` : scene.html} html={scene.html} title={scene.title} theme={theme} through={through} room={room} progress={progress} onBroken={onBroken} />
          ) : scene?.card ? (
            <div key="remember" className="mx-auto flex min-h-full w-full max-w-xl flex-col justify-center px-5 py-6 motion-safe:animate-[fade-in_220ms_ease-out]">
              <RememberCard remember={scene.card} />
            </div>
          ) : (
            <KeyLine
              {...keyLineOf(text, remember?.takeaway)}
              busy={drawing}
              note={drawing ? (progress ? `Drawing the visuals · ${progress}` : "Drawing the visuals") : onRetold ? quiet : (quiet ?? "The visuals for this are drawn when you ask for them here.")}
            >
              {drawing ? null : onRetold ? (
                <button type="button" className="h-9 rounded-full border border-rule px-4 text-sm font-medium" onClick={onRetold}>
                  Switch this story to retold
                </button>
              ) : (
                <button type="button" className="h-9 rounded-full border border-rule px-4 text-sm font-medium" onClick={() => onMode("words")}>
                  Follow the words
                </button>
              )}
            </KeyLine>
          )}
        </div>
        {below && !(mode === "visuals" && scene?.html) ? <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-linear-to-t from-background to-transparent" /> : null}
        {mode === "words" ? (
          <>
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-10 bg-linear-to-b from-background to-transparent" />
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-t from-background to-transparent" />
          </>
        ) : null}
        {mode === "visuals" && scenes.length > 1 ? (
          <>
            <EdgeStep side="left" label="Previous visual" disabled={active <= 0} onPress={() => onScene(active - 1)} />
            <EdgeStep side="right" label="Next visual" disabled={active >= scenes.length - 1} onPress={() => onScene(active + 1)} />
          </>
        ) : null}
      </div>
    </div>
  );
}

/** A strip down each side of the canvas. Pressing it goes to the scene before or after; a wide screen shows an arrow beside the scene. */
function EdgeStep({ side, label, disabled, onPress }: { readonly side: "left" | "right"; readonly label: string; readonly disabled: boolean; readonly onPress: () => void }) {
  if (disabled) return null;
  return (
    <button type="button" aria-label={label} title={label} className={cn("group absolute inset-y-0 z-10 flex w-7 items-center justify-center md:w-12", side === "left" ? "left-0 md:left-[max(0px,calc(50%-27rem))]" : "right-0 md:right-[max(0px,calc(50%-27rem))]")} onClick={onPress}>
      <span className="hidden size-9 place-items-center rounded-full border border-hairline bg-card text-muted-foreground shadow-sm group-hover:text-foreground md:grid">{side === "left" ? <ChevronLeft className="size-5" /> : <ChevronRight className="size-5" />}</span>
    </button>
  );
}

/** The scrubber with a thumb for a finger, and the time on each side under it. */
function PhoneScrubber() {
  const player = usePlayer();
  const clock = usePlaybackClock();
  const [held, setHeld] = useState<number | null>(null);
  const live = clock.duration > 0 ? Math.min(1, clock.currentTime / clock.duration) : 0;
  const ratio = held ?? live;
  return (
    <div className="flex flex-col">
      <Scrubber thumb ratio={live} duration={clock.duration} onSeek={player.seek} onHold={setHeld} className="h-7" />
      <div className="flex justify-between text-[0.6875rem] text-muted-foreground tabular-nums">
        <span>{clockOf(ratio * clock.duration)}</span>
        <span>{clock.duration > 0 ? `-${clockOf(Math.max(0, clock.duration - ratio * clock.duration))}` : "--:--"}</span>
      </div>
    </div>
  );
}

function Skip({ label, seconds }: { readonly label: string; readonly seconds: number }) {
  const player = usePlayer();
  const Icon = seconds < 0 ? RotateCcw : RotateCw;
  return (
    <button type="button" aria-label={label} title={label} className="relative grid size-12 place-items-center rounded-full text-foreground/80 active:bg-muted" onClick={() => player.skip(seconds)}>
      <Icon className="size-7" strokeWidth={1.5} />
      <span className="absolute text-[0.5625rem] font-bold tabular-nums">{Math.abs(seconds)}</span>
    </button>
  );
}

function SpeedMenu() {
  const player = usePlayer();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label={`Speed, ${player.rate}×`} className="inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-foreground/80 tabular-nums" onClick={() => setOpen(true)}>
        <Gauge className="size-5" strokeWidth={1.75} />
        {player.rate}× speed
      </button>
      <ActionSheet open={open} onClose={() => setOpen(false)} title="Speed">
        <div className="flex flex-wrap gap-2 px-5 pt-1 pb-5" role="group" aria-label="Speed">
          {PLAYBACK_RATES.map((rate) => (
            <button
              key={rate}
              type="button"
              aria-pressed={player.rate === rate}
              className={cn("lip-sm h-10 min-w-14 rounded-xl border-2 px-3 text-sm font-black tabular-nums", player.rate === rate ? "chosen [--lip-colour:var(--pen-line)]" : "border-line bg-card text-foreground")}
              onClick={() => {
                player.setRate(rate);
                setOpen(false);
              }}
            >
              {rate}×
            </button>
          ))}
        </div>
      </ActionSheet>
    </>
  );
}

function SleepMenu() {
  const player = usePlayer();
  const on = player.sleep.kind !== "off";
  return (
    <Menu
      label={on ? "Sleep timer, on" : "Sleep timer"}
      title="Sleep timer"
      className={cn("inline-flex h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold", on ? "text-pen-ink" : "text-foreground/80")}
      items={sleepItems(player.sleep, player.setSleep)}
    >
      <Moon className="size-5" strokeWidth={1.75} />
      {player.sleep.kind === "end" ? "End of story" : player.sleep.kind === "time" ? `${Math.max(1, Math.round((player.sleep.until - Date.now()) / 60_000))} min` : "Sleep"}
    </Menu>
  );
}

function sleepItems(sleep: Sleep, set: (sleep: Sleep) => void): MenuItem[] {
  return [
    { label: "Stop at the end of this one", icon: Moon, checked: sleep.kind === "end", onSelect: () => set({ kind: "end" }) },
    { label: "Stop in 15 minutes", icon: Timer, checked: sleep.kind === "time" && sleep.until - Date.now() <= 15 * 60_000, onSelect: () => set({ kind: "time", until: Date.now() + 15 * 60_000 }) },
    { label: "Stop in 30 minutes", icon: Timer, checked: sleep.kind === "time" && sleep.until - Date.now() > 15 * 60_000, onSelect: () => set({ kind: "time", until: Date.now() + 30 * 60_000 }) },
    { label: "Keep playing", icon: Play, checked: sleep.kind === "off", onSelect: () => set({ kind: "off" }) },
  ];
}

function Sources({ sources, why, onLeave }: { readonly sources: readonly StorySource[]; readonly why?: string; readonly onLeave: (href: string) => void }) {
  return (
    <div className="flex flex-col gap-3 px-5 pb-5">
      <p className="text-sm text-muted-foreground">
        Written by AI from {sources.length === 1 ? "this" : `these ${sources.length}`}, and from nothing else. Open one to check a figure against the original.
      </p>
      {why ? <p className="text-sm">{why}</p> : null}
      <ul className="flex flex-col">
        {sources.map((source, index) => (
          <li key={index} className="flex flex-col gap-0.5 border-t border-hairline py-3">
            <span className="text-[0.9375rem] leading-snug font-semibold">{source.title}</span>
            <span className="text-xs text-muted-foreground">
              {source.feedName}
              {source.publishedAt ? ` · ${new Date(source.publishedAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}` : ""}
            </span>
            <span className="flex flex-wrap items-center gap-x-5 text-sm">
              {source.url ? (
                <a className="inline-flex min-h-10 items-center gap-1 font-medium underline underline-offset-4" href={source.url} target="_blank" rel="noreferrer">
                  Open the original
                  <ExternalLink className="size-3.5" />
                </a>
              ) : null}
              {source.feed ? (
                <button type="button" className="inline-flex min-h-10 items-center underline underline-offset-4" onClick={() => onLeave(`/feed/${source.feed}`)}>
                  More from {source.feedName}
                </button>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const MARKS: readonly { readonly label: string; readonly say: string }[] = [
  { label: "More like this", say: "More like this. I want more stories like this one." },
  { label: "Not for me", say: "Not for me. I do not want stories like this one." },
  { label: "Wrong section", say: "This story is in the wrong section." },
  { label: "Too long", say: "This was too long. Tell stories like this one more briefly." },
  { label: "Too shallow", say: "This was too shallow. I wanted more depth and detail on a story like this." },
  { label: "This looks wrong", say: "Something in this story looks wrong or unsupported. Be stricter: only state a figure the source post states, say which source it is from, and say when a figure is the company's own claim." },
];

/** Feedback on one story: one press or one sentence, and the agent says what it changed. */
function Feedback({ story, band, moved, onDone }: { readonly story: string; readonly band: string; readonly moved: boolean; readonly onDone: () => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  const [undone, setUndone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function send(say: string) {
    if (busy || !say.trim()) return;
    setBusy(true);
    setError(null);
    sendFeedback(say.trim(), band, story)
      .then((result) => {
        setReply(result.reply ?? "Noted.");
        setUndone(false);
        setText("");
      })
      .catch(() => setError("That did not go through. Try again."))
      .finally(() => setBusy(false));
  }

  return (
    <div className="flex flex-col gap-3 px-5 pb-5">
      <p className="text-sm text-muted-foreground">
        About “{story}”.{moved ? " The next story has started; this is still about that one." : ""}
      </p>
      {reply ? (
        <>
          <p className="text-[0.9375rem] leading-snug">{reply}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-pen lip h-10" onClick={onDone}>
              Done
            </button>
            {undone ? null : (
              <button
                type="button"
                className="h-10 rounded-full border border-rule px-5 text-sm"
                onClick={() => {
                  void undoEdges()
                    .then(() => {
                      setUndone(true);
                      setReply("Undone. Nothing was changed.");
                    })
                    .catch(() => setError("Could not undo that."));
                }}
              >
                Undo
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {MARKS.map((mark) => (
              <button key={mark.label} type="button" disabled={busy} className="h-10 rounded-full border border-rule px-3.5 text-sm disabled:opacity-50" onClick={() => send(mark.say)}>
                {mark.label}
              </button>
            ))}
          </div>
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              send(text);
            }}
          >
            <label htmlFor="story-feedback" className="sr-only">
              Say it in your own words
            </label>
            <input
              id="story-feedback"
              value={text}
              disabled={busy}
              placeholder="Or say it in your own words"
              className="h-10 min-w-0 flex-1 rounded-full border border-input bg-transparent px-4 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
              onChange={(event) => setText(event.target.value)}
            />
            <button type="submit" disabled={busy || !text.trim()} className="btn btn-pen lip h-10 shrink-0 disabled:opacity-50">
              Send
            </button>
          </form>
          <p className="text-xs text-muted-foreground">{busy ? "Reading your note. This takes about ten seconds." : "The story keeps playing. This shapes the next issue; today's is already written."}</p>
        </>
      )}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

/** Morning or evening, as the page is now. A drawn scene is told when it changes. */
function useEdition(): "light" | "dark" {
  const read = () => (document.documentElement.classList.contains("dark") ? "dark" : "light");
  const [theme, setTheme] = useState<"light" | "dark">(read);
  useEffect(() => {
    const watch = new MutationObserver(() => setTheme(read()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => watch.disconnect();
  }, []);
  return theme;
}

/** What to remember: the story's one line, and the points of the part it closes. */
function RememberCard({ remember, className }: { readonly remember: Remember; readonly className?: string }) {
  return (
    <div className={cn("flex flex-col gap-4 card-line p-5 text-left shadow-[0_1px_10px_rgb(0_0_0/0.06)]", className)}>
      {remember.takeaway ? (
        <div className="flex flex-col gap-2">
          <p className="t-eyebrow flex items-center gap-1.5 text-pen-ink">
            <Lightbulb className="size-4" aria-hidden="true" />
            Takeaway
          </p>
          <p className="font-serif text-[1.375rem] leading-[1.25] text-balance">{remember.takeaway}</p>
        </div>
      ) : null}
      {remember.part ? (
        <div className={cn("flex flex-col gap-2", remember.takeaway && "border-t border-hairline pt-4")}>
          <p className="t-eyebrow text-muted-foreground">That ends “{remember.part.title}”. Remember</p>
          <ul className="flex flex-col gap-2">
            {remember.part.points.map((point, index) => (
              <li key={index} className="flex gap-2.5 text-[0.9375rem] leading-snug">
                <span aria-hidden="true" className="mt-[0.45em] size-1.5 shrink-0 rounded-full bg-pen" />
                {point}
              </li>
            ))}
          </ul>
          {remember.part.test ? (
            <button
              type="button"
              data-ui="test-part"
              className="btn btn-pen lip mt-1 inline-flex h-10 items-center self-start"
              onClick={() => {
                const test = remember.part?.test;
                if (!test) return;
                // The book's page opens the cards for this part when it sees this.
                sessionStorage.setItem("hello.test-part", `${test.work}:${test.part}`);
                closeStage();
                navigate(`/library/${test.work}`);
              }}
            >
              Test yourself on this part
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// A new name, so a choice kept when wide screens showed both does not decide what they open on now.
const MODE_KEY = "hello.stage.mode";

function readMode(): Mode {
  try {
    return localStorage.getItem(MODE_KEY) === "words" ? "words" : "visuals";
  } catch {
    return "visuals";
  }
}

function writeMode(mode: Mode): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // The choice lasts for this visit.
  }
}

/**
 * The two things the canvas can show, as two small drawn icons at the top right: a picture (the visuals) and
 * lines of text (the words, as in a lyrics view). One is pressed at a time.
 */
function ModeSwitch({ mode, onMode }: { readonly mode: Mode; readonly onMode: (mode: Mode) => void }) {
  return (
    <div role="group" aria-label="What the screen shows" data-ui="np-mode" className="flex shrink-0 items-center gap-0.5 rounded-full border-2 border-line bg-muted p-0.5">
      {(["visuals", "words"] as const).map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={mode === option}
          aria-label={option === "visuals" ? "Show visuals" : "Show words"}
          title={option === "visuals" ? "Visuals" : "Words"}
          className={cn("grid size-8 place-items-center rounded-full transition-colors", mode === option ? "bg-card text-pen-ink shadow-[0_1px_0_var(--line)]" : "text-muted-foreground")}
          onClick={() => onMode(option)}
        >
          {option === "visuals" ? <VisualsGlyph /> : <WordsGlyph />}
        </button>
      ))}
    </div>
  );
}

function VisualsGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4.5" width="18" height="15" rx="3" />
      <circle cx="8.5" cy="9.5" r="1.6" fill="currentColor" stroke="none" />
      <path d="M3.5 16.5l5-4.5 4 3.5 3-2.5 5 4" />
    </svg>
  );
}

function WordsGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" aria-hidden="true">
      <path d="M4 7h16" opacity="0.4" />
      <path d="M4 12h12" />
      <path d="M4 17h9" opacity="0.4" />
    </svg>
  );
}
