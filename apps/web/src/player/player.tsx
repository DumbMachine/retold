import { ChevronUp, ListMusic, Maximize2, Pause, Play, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from "lucide-react";

import { navigate } from "@/router";
import { openStage, toggleUpNext } from "@/screen";
import { useReducedMotion } from "motion/react";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { coverClass } from "@/covers";
import { FeedCover, useFeedHome } from "@/feed-cover";
import { useHoverCapable } from "@/lib/hooks/use-hover-capable";
import { aheadMode, onAheadMode } from "@/player/prepare";
import { Scrubber } from "@/player/scrubber";
import { FEED_LIMIT, SPOKEN_LIMIT, SpeechCancelled, audioFor, dropRecording, isLiveSpeech, liveAddress, requestSpeech, speechProblem, spokenText, type SpeechProgress } from "@/player/speech";
import { go } from "@/router";
import { HEARD_SHARE, clearPlaces, hasPassed, heardKey, passPlaylist, placeOf, setHeard, setPlace } from "@/triage";
import { Cover, IconButton, PlayButton, type CoverKind, type PlayState, LikeButton } from "@/ui";
import { cn } from "cn";

export interface PlayableItem {
  readonly index: number;
  readonly title: string;
  readonly body?: string;
  /** A podcast episode's own sound. */
  readonly audio?: string;
}

export interface Track {
  readonly feedId: string;
  readonly index: number;
  readonly title: string;
  readonly spoken: string;
  readonly feedName: string;
  /** Sound of its own, such as a podcast episode: it plays as it is, and the voice is not asked. `spoken` is then its show notes. */
  readonly audio?: string;
  readonly playlistId?: string;
  readonly algorithmId?: string;
  readonly href?: string;
  /** The figure a story of the issue is known by. It is the story's cover in the player. */
  readonly figure?: string;
  /** The day of the issue a story belongs to. */
  readonly day?: string;
  /** Set on a track the listener put in the queue themselves. Without it, a track is part of the run being played. */
  readonly via?: "queue";
  /** The playlist this was started from: its name and its page. A post played from a hand-made playlist is from that playlist. */
  readonly from?: TrackFrom;
}

export interface TrackFrom {
  readonly name: string;
  readonly href?: string;
}

type Phase = "idle" | "playing" | "paused";

export type Sleep = { readonly kind: "off" } | { readonly kind: "end" } | { readonly kind: "time"; readonly until: number };

interface PlayerValue {
  readonly track: Track | null;
  readonly phase: Phase;
  readonly preparing: boolean;
  /** What to say while the voice is slow to start: nothing for the first seconds, then an honest line. */
  readonly waitNote: string | null;
  readonly progress: SpeechProgress | null;
  readonly error: string | null;
  readonly queue: readonly Track[];
  playNow: (track: Track) => void;
  replay: (track: Track) => void;
  /** Starts a run: a playlist, from one of its tracks. It takes the place of the run before it; what the listener queued stays next. */
  playTracks: (tracks: readonly Track[], index: number, from?: TrackFrom) => void;
  /** Add to queue: after what is playing and after everything else the listener queued, ahead of the rest of the run. */
  keep: (track: Track) => void;
  remove: (track: Track) => void;
  /** Where the current item is in the queue. */
  readonly cursor: number;
  move: (track: Track, by: -1 | 1) => void;
  /** Puts a queued track at this place among the queued ones, counting from zero. */
  arrange: (track: Track, slot: number) => void;
  extend: (tracks: readonly Track[], from?: TrackFrom) => void;
  clearUpcoming: () => void;
  offerFront: (track: Track) => void;
  toggle: () => void;
  next: () => void;
  previous: () => void;
  seek: (ratio: number) => void;
  /** Moves by so many seconds within the current item. */
  skip: (seconds: number) => void;
  /** Plays the item at this place in the queue, leaving the queue's order alone. */
  jump: (index: number) => void;
  /** Put another telling of the same thing where the current track is, and carry on from the same share of it. */
  swap: (track: Track, share: number) => void;
  /** Play next: straight after the one playing, ahead of everything else queued. The last one asked for is first. */
  playNext: (track: Track) => void;
  /** False while the current item has only been put in the queue and never played. */
  readonly begun: boolean;
  /** When playback stops by itself: at the end of this item, or at a time. */
  readonly sleep: Sleep;
  setSleep: (sleep: Sleep) => void;
  readonly volume: number;
  readonly muted: boolean;
  readonly rate: PlaybackRate;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  setRate: (rate: PlaybackRate) => void;
  isCurrent: (feedId: string, index: number) => boolean;
  isFeedActive: (feedId: string) => boolean;
}

interface PlaybackClock {
  readonly currentTime: number;
  readonly duration: number;
}

const PlayerContext = createContext<PlayerValue | null>(null);
const PlaybackClockContext = createContext<PlaybackClock>({ currentTime: 0, duration: 0 });

export function PlayerProvider({ children }: { readonly children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const restoredRef = useRef<StoredPlayer | null>(null);
  const holdTime = useRef<number | null>(null);
  const durationRef = useRef(0);
  const savedMark = useRef("");
  const [queue, setQueue] = useState<Track[]>(() => {
    const stored = readStoredPlayer();
    restoredRef.current = stored;
    if (stored && stored.currentTime > 0) holdTime.current = stored.currentTime;
    durationRef.current = stored?.duration ?? 0;
    return stored ? [...stored.queue] : [];
  });
  const [cursor, setCursor] = useState(() => restoredRef.current?.cursor ?? 0);
  const [phase, setPhase] = useState<Phase>(() => restoredRef.current?.phase ?? "idle");
  const [preparing, setPreparing] = useState(false);
  const [waitNote, setWaitNote] = useState<string | null>(null);
  // Sound that stops arriving partway (a seek past what is spoken, a slow voice) is a wait, shown as one.
  const [stalled, setStalled] = useState(false);
  const liveRef = useRef(false);
  const estimateRef = useRef(0);
  const [progress, setProgress] = useState<SpeechProgress | null>(null);
  const [currentTime, setCurrentTime] = useState(() => restoredRef.current?.currentTime ?? 0);
  const [duration, setDuration] = useState(() => restoredRef.current?.duration ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [begun, setBegun] = useState(() => Boolean(restoredRef.current && (restoredRef.current.currentTime > 0 || restoredRef.current.phase === "playing" || restoredRef.current.cursor > 0)));
  const begunRef = useRef(begun);
  begunRef.current = begun;
  const markedRef = useRef("");
  // The track whose sound the audio element holds. Between pressing another and its sound arriving, the clock is still the old one's.
  const airedRef = useRef("");
  const [sleep, setSleepState] = useState<Sleep>({ kind: "off" });
  const sleepRef = useRef<Sleep>(sleep);
  const [volume, setVolumeState] = useState(() => readStoredMix().volume);
  const [muted, setMutedState] = useState(() => readStoredMix().muted);
  const [rate, setRateState] = useState(() => readStoredMix().rate);
  const queueRef = useRef(queue);
  const cursorRef = useRef(cursor);
  const phaseRef = useRef(phase);
  const tokenRef = useRef(0);
  const speechAbort = useRef<AbortController | null>(null);
  const recordingToday = useRef(false);
  const nextUp = useRef<AbortController | null>(null);
  const feed = useRef<{ readonly stop: AbortController; url: string | null } | null>(null);
  const unlockedRef = useRef(false);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const rateRef = useRef(rate);
  volumeRef.current = volume;
  mutedRef.current = muted;
  rateRef.current = rate;

  const track = queue[cursor] ?? null;

  // A wait for the voice is never left as a spinner. After a few seconds it says so, and when the voice is
  // running and still has not answered, the wait ends with a plain failure that play tries again.
  useEffect(() => {
    if (!preparing) {
      setWaitNote(null);
      return;
    }
    let over = false;
    const timers: number[] = [];
    // A podcast episode is not the voice: it is a file on another site, slow or not.
    if (queue[cursor]?.audio) {
      setWaitNote("Loading the episode…");
      timers.push(window.setTimeout(() => !over && setWaitNote("Still loading the episode…"), 8_000));
      timers.push(
        window.setTimeout(() => {
          if (over) return;
          tokenRef.current += 1;
          audioRef.current?.pause();
          phaseRef.current = "paused";
          setPhase("paused");
          setPreparing(false);
          setProgress(null);
          setError("The episode did not load. Press play to try again.");
        }, 30_000),
      );
      return () => {
        over = true;
        for (const timer of timers) window.clearTimeout(timer);
      };
    }
    timers.push(window.setTimeout(() => !over && setWaitNote("Still getting the voice ready…"), 8_000));
    let startingNote: string | null = null;
    const check = () => {
      if (over) return;
      fetch("/api/status")
        .then((response) => response.json() as Promise<{ voice?: { state?: string; detail?: string | null } }>)
        .then((status) => {
          startingNote = typeof status.voice?.detail === "string" ? status.voice.detail : null;
          return status.voice?.state ?? "unknown";
        })
        .catch(() => "unreachable")
        .then((voice) => {
          if (over) return;
          // Audio that is still arriving is not a voice that stopped answering: a long way into something spoken now takes a while to reach.
          if (Date.now() - lastAudioAt < 15_000) {
            setWaitNote("Still getting the voice ready…");
            timers.push(window.setTimeout(check, 10_000));
            return;
          }
          if (voice === "starting") {
            // The program says how far the first start has got ("Downloading the voice: 120 of 330 MB."), so the wait does too.
            setWaitNote(startingNote ?? "The voice is starting. The first start can take a few minutes.");
            timers.push(window.setTimeout(check, 10_000));
            return;
          }
          tokenRef.current += 1;
          stopSpeechWait();
          const open = feed.current;
          feed.current = null;
          if (open) {
            open.stop.abort();
            if (open.url) URL.revokeObjectURL(open.url);
          }
          holdTime.current = null;
          phaseRef.current = "paused";
          setPhase("paused");
          setPreparing(false);
          setProgress(null);
          remember(true);
          setError(voice === "unreachable" ? "The app is not answering. Press play to try again." : voice === "failed" ? "The voice is not running. Press play to try again." : "The voice did not answer. Press play to try again.");
        });
    };
    timers.push(window.setTimeout(check, 25_000));
    return () => {
      over = true;
      for (const timer of timers) window.clearTimeout(timer);
    };
    // The wait is for one press: a new track or a new press starts it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preparing, cursor, queue[cursor]?.spoken, queue[cursor]?.audio]);

  function remember(force = false) {
    const currentPhase = phaseRef.current;
    const currentQueue = queueRef.current;
    try {
      if ((currentPhase !== "playing" && currentPhase !== "paused") || currentQueue.length === 0) {
        if (savedMark.current !== "") {
          savedMark.current = "";
          localStorage.removeItem(PLAYER_KEY);
        }
        return;
      }
      const audio = audioRef.current;
      const time = holdTime.current ?? (audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0);
      const heard = audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : durationRef.current;
      const mark = `${cursorRef.current}|${currentPhase}|${Math.floor(time)}|${currentQueue.length}`;
      if (!force && mark === savedMark.current) return;
      savedMark.current = mark;
      // The queue holds whole articles, so it is written when it changes. The position is small and is written every second.
      localStorage.setItem(POSITION_KEY, JSON.stringify({ cursor: cursorRef.current, currentTime: time, duration: heard }));
      notePlace(time, heard);
      if (!force) return;
      const payload: StoredPlayer = {
        queue: currentQueue,
        cursor: cursorRef.current,
        phase: currentPhase,
        currentTime: time,
        duration: heard,
      };
      localStorage.setItem(PLAYER_KEY, JSON.stringify(payload));
    } catch {
      // Storage can be full or blocked. This visit still plays.
    }
  }

  // How far in the listener is, kept by track so a story left partway is taken up where it was left.
  // Past most of it, it is heard, and there is no place to keep.
  function notePlace(time: number, length: number) {
    const current = queueRef.current[cursorRef.current];
    if (!current || !begunRef.current || length <= 0 || holdTime.current !== null) return;
    const key = heardKey(current);
    if (airedRef.current !== key) return;
    if (time / length >= HEARD_SHARE) {
      if (markedRef.current !== key) {
        markedRef.current = key;
        setHeard([key], true);
        clearPlaces([key]);
      }
      return;
    }
    if (time >= 8) setPlace(key, time, length);
    else if (time < 2) clearPlaces([key]);
  }

  function commit(nextQueue: Track[], nextCursor: number, nextPhase: Phase) {
    queueRef.current = nextQueue;
    cursorRef.current = nextCursor;
    phaseRef.current = nextPhase;
    setQueue(nextQueue);
    setCursor(nextCursor);
    setPhase(nextPhase);
    remember(true);
    void recordToday();
  }

  // When Settings says to record what is kept for Today, each item in the
  // queue is recorded in turn, behind anything that is playing.
  async function recordToday(): Promise<void> {
    if (aheadMode() !== "today" || recordingToday.current) return;
    recordingToday.current = true;
    const tried = new Set<string>();
    try {
      for (;;) {
        if (aheadMode() !== "today") return;
        const playing = phaseRef.current === "playing" ? queueRef.current[cursorRef.current] : undefined;
        const next = queueRef.current.find((item) => item !== playing && !tried.has(item.spoken));
        if (!next) return;
        tried.add(next.spoken);
        await audioFor(next.spoken, false).catch(() => undefined);
      }
    } finally {
      recordingToday.current = false;
    }
  }

  function unlock() {
    const audio = audioRef.current;
    if (!audio || unlockedRef.current) return;
    unlockedRef.current = true;
    if (audio.getAttribute("src")) return;
    const stamp = tokenRef.current;
    audio.src = SILENCE;
    void audio.play().then(
      () => {
        if (tokenRef.current !== stamp) return;
        audio.pause();
      },
      () => undefined,
    );
  }

  function begin(nextQueue: Track[], nextCursor: number) {
    unlock();
    commit(nextQueue, nextCursor, "playing");
    void start(nextCursor, resumeAt(nextQueue[nextCursor]));
  }

  /** Where a track left partway is taken up again. A few seconds earlier, so the sentence is heard whole. */
  function resumeAt(track: Track | undefined): number {
    if (!track) return 0;
    const place = placeOf(heardKey(track));
    if (!place || place.t < 10 || place.t / place.d >= HEARD_SHARE) return 0;
    return Math.max(0, place.t - 3);
  }

  function stopSpeechWait() {
    speechAbort.current?.abort();
    speechAbort.current = null;
  }

  async function start(nextCursor: number, startAt = 0) {
    const token = tokenRef.current + 1;
    tokenRef.current = token;
    if (phaseRef.current === "playing") {
      setBegun(true);
      begunRef.current = true;
    }
    markedRef.current = "";
    airedRef.current = "";
    stopSpeechWait();
    const control = new AbortController();
    speechAbort.current = control;
    const current = queueRef.current[nextCursor];
    const audio = audioRef.current;
    if (!current || !audio) return;
    setError(null);
    setPreparing(true);
    setProgress(null);
    holdTime.current = startAt > 0 ? startAt : 0;
    if (startAt <= 0) {
      setCurrentTime(0);
      setDuration(0);
      durationRef.current = 0;
    }
    remember(true);
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    // The item after the last one was being recorded ahead. It is no longer next.
    nextUp.current?.abort();
    nextUp.current = null;
    const lastFeed = feed.current;
    feed.current = null;
    if (lastFeed) {
      lastFeed.stop.abort();
      if (lastFeed.url) URL.revokeObjectURL(lastFeed.url);
    }
    try {
      // A podcast episode brings its own sound. The voice is not asked for it.
      const url = current.audio ?? (await audioFor(current.spoken, true, control.signal));
      if (token !== tokenRef.current) return;
      const live = !current.audio && isLiveSpeech(url);
      liveRef.current = live;
      if (live && canFeedAudio() && current.spoken.length <= FEED_LIMIT) {
        const opened = { stop: new AbortController(), url: null as string | null };
        feed.current = opened;
        setProgress({ kind: "speak", done: 0, total: 0 });
        opened.url = await feedAudio(audio, current.spoken, opened.stop.signal);
        if (token !== tokenRef.current) return;
      } else if (live && startAt <= 0) {
        // This browser cannot be handed audio piece by piece, or the text is too long for that. It plays the recording from an address as it arrives.
        setProgress({ kind: "speak", done: 0, total: 0 });
        estimateRef.current = current.spoken.length * speechPace();
        const address = await liveAddress(current.spoken, control.signal);
        if (token !== tokenRef.current) return;
        audio.src = address;
      } else if (live) {
        // Going back to a place needs the whole recording. Its bytes arriving show the voice is answering.
        setProgress({ kind: "speak", done: 0, total: 0 });
        const response = await requestSpeech(current.spoken, false, control.signal);
        const reader = response.body?.getReader();
        while (reader && !(await reader.read()).done) lastAudioAt = Date.now();
        const saved = await audioFor(current.spoken, false, control.signal);
        if (token !== tokenRef.current) return;
        audio.src = saved;
      } else {
        audio.src = url;
      }
      applyMix(audio);
      if (startAt > 0) {
        await waitForMetadata(audio);
        if (token !== tokenRef.current) return;
        await waitUntilSeekable(audio, startAt);
        if (token !== tokenRef.current) return;
        const limit = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : startAt;
        audio.currentTime = Math.min(limit, Math.max(0, startAt));
        durationRef.current = Number.isFinite(audio.duration) ? audio.duration : durationRef.current;
        setCurrentTime(audio.currentTime);
        setDuration(durationRef.current);
      }
      holdTime.current = null;
      airedRef.current = heardKey(current);
      // An address the app is still speaking into has no sound yet. Keep saying so until it plays.
      const waitingForSound = live && phaseRef.current === "playing";
      if (waitingForSound) setProgress({ kind: "speak", done: 0, total: 0 });
      else {
        setPreparing(false);
        setProgress(null);
      }
      if (phaseRef.current === "playing") {
        try {
          await audio.play();
        } catch (caught: unknown) {
          if (token !== tokenRef.current) return;
          if (isAutoplayBlock(caught)) {
            phaseRef.current = "paused";
            setPhase("paused");
          } else {
            const reason = live ? await speechProblem(current.spoken) : null;
            if (token !== tokenRef.current) return;
            throw reason ? new Error(reason) : caught;
          }
        }
      }
      if (token !== tokenRef.current) return;
      setPreparing(false);
      setProgress(null);
      remember(true);
      const following = queueRef.current[nextCursor + 1];
      if (following && !following.audio) {
        const ahead = new AbortController();
        nextUp.current = ahead;
        void audioFor(following.spoken, false, ahead.signal).catch(() => undefined);
      }
    } catch (caught: unknown) {
      if (token !== tokenRef.current || caught instanceof SpeechCancelled) return;
      holdTime.current = null;
      setPreparing(false);
      setProgress(null);
      phaseRef.current = "paused";
      setPhase("paused");
      remember(true);
      setError(caught instanceof Error ? caught.message : "Could not play that item.");
    }
  }

  function replay(track: Track) {
    if (!track.spoken) return;
    void dropRecording(track.spoken)
      .then(() => {
        const current = queueRef.current[cursorRef.current];
        if (!sameTrack(current, track)) {
          playNow(track);
          return;
        }
        phaseRef.current = "playing";
        setPhase("playing");
        void start(cursorRef.current, 0);
      })
      .catch((caught: unknown) => {
        setError(caught instanceof Error ? caught.message : "Could not regenerate that recording.");
      });
  }

  function playNow(track: Track) {
    if (!track.spoken) return;
    const current = queueRef.current[cursorRef.current];
    if (sameTrack(current, track)) {
      toggle();
      return;
    }
    const without = queueRef.current.filter((item) => !sameTrack(item, track));
    const at = Math.min(cursorRef.current, without.length);
    begin([...without.slice(0, at), track, ...without.slice(at)].slice(0, 40), Math.min(at, 39));
  }

  // The queue is three runs: what is playing, what the listener queued (marked via "queue"), and the rest of the
  // playlist being played. A new playlist takes the place of the old one's remainder; what was queued stays next in line.
  function playTracks(tracks: readonly Track[], index: number, from?: TrackFrom) {
    const queue = queueRef.current;
    const cursor = cursorRef.current;
    const first = Math.min(Math.max(0, index), Math.max(0, tracks.length - 1));
    const target = tracks[first];
    if (!target) return;
    if (begunRef.current && sameTrack(queue[cursor], target)) {
      toggle();
      return;
    }
    const run = tracks.map((track) => inRun(track, from ?? track.from));
    const inNew = (item: Track) => run.some((track) => sameTrack(item, track));
    // Something queued while nothing played has not been heard: it is still waiting, not behind.
    const behind = begunRef.current ? cursor + 1 : cursor;
    const kept = queue.slice(behind).filter((item) => item.via === "queue" && !inNew(item));
    const history = queue.slice(Math.max(0, behind - 8), behind).filter((item) => !inNew(item));
    const room = Math.max(1, 40 - history.length - kept.length);
    const next = [...history, ...run.slice(0, first + 1), ...kept, ...run.slice(first + 1, first + room)];
    begin(next, history.length + first);
  }

  function keep(track: Track) {
    if (!track.spoken) return;
    const queue = queueRef.current;
    let cursor = cursorRef.current;
    if (sameTrack(queue[cursor], track)) return;
    const at = queue.findIndex((item) => sameTrack(item, track));
    if (at > cursor && queue[at]?.via === "queue") return;
    const rest = at < 0 ? queue : queue.filter((_, index) => index !== at);
    if (at >= 0 && at < cursor) cursor -= 1;
    let slot = Math.min(cursor + 1, rest.length);
    while (slot < rest.length && rest[slot]?.via === "queue") slot += 1;
    const next = [...rest.slice(0, slot), queued(track), ...rest.slice(slot)].slice(0, 40);
    if (queue.length === 0) {
      setBegun(false);
      begunRef.current = false;
    }
    commit(next, Math.min(cursor, next.length - 1), phaseRef.current === "idle" ? "paused" : phaseRef.current);
  }

  function jump(index: number) {
    if (index < 0 || index >= queueRef.current.length) return;
    if (index === cursorRef.current) {
      if (phaseRef.current !== "playing") toggle();
      return;
    }
    begin(queueRef.current, index);
  }

  function swap(track: Track, share: number) {
    const queue = queueRef.current;
    const held = queue[cursorRef.current];
    if (!held) return;
    const next = [...queue];
    next[cursorRef.current] = { ...track, ...(held.via ? { via: held.via } : {}), ...(held.from ? { from: held.from } : {}) };
    // Its length is not known until it is heard, so the place is worked out from the length of its text.
    const at = Math.max(0, Math.min(0.98, share)) * track.spoken.length * speechPace();
    commit(next, cursorRef.current, phaseRef.current);
    void start(cursorRef.current, at > 5 ? at : 0);
  }

  function playNext(track: Track) {
    if (!track.spoken) return;
    const queue = queueRef.current;
    if (queue.length === 0) {
      keep(track);
      return;
    }
    const current = queue[cursorRef.current];
    if (sameTrack(current, track)) return;
    const from = queue.findIndex((item) => sameTrack(item, track));
    const without = from < 0 ? queue : queue.filter((_, at) => at !== from);
    const cursor = from >= 0 && from < cursorRef.current ? cursorRef.current - 1 : cursorRef.current;
    // Something queued first while nothing played is still waiting, so "next" is ahead of it.
    const slot = begunRef.current ? cursor + 1 : cursor;
    const next = [...without.slice(0, slot), queued(track), ...without.slice(slot)].slice(0, 40);
    commit(next, cursor, phaseRef.current === "idle" ? "paused" : phaseRef.current);
  }

  function setSleep(next: Sleep) {
    sleepRef.current = next;
    setSleepState(next);
  }

  // More of the playlist being played joins the end of the queue: stories written after play was pressed, the next of a long book.
  function extend(tracks: readonly Track[], from?: TrackFrom) {
    const fresh = tracks.filter((track) => track.spoken && !queueRef.current.some((item) => sameTrack(item, track) && item.title === track.title));
    if (fresh.length === 0 || queueRef.current.length === 0) return;
    const origin = from ?? [...queueRef.current].reverse().find((item) => item.via !== "queue")?.from;
    const next = [...queueRef.current, ...fresh.map((track) => inRun(track, origin ?? track.from))].slice(0, 40);
    if (next.length === queueRef.current.length) return;
    commit(next, cursorRef.current, phaseRef.current);
  }

  /** Where what the listener queued begins and ends, after the one playing. */
  function queuedSpan(queue: readonly Track[]): { readonly from: number; readonly to: number } {
    const from = begunRef.current ? cursorRef.current + 1 : cursorRef.current;
    let to = from;
    while (to < queue.length && queue[to]?.via === "queue") to += 1;
    return { from, to };
  }

  // Order is the listener's to change only among what they queued.
  function move(track: Track, by: -1 | 1) {
    const queue = queueRef.current;
    const span = queuedSpan(queue);
    const at = queue.findIndex((item) => sameTrack(item, track));
    if (at < span.from || at >= span.to) return;
    arrange(track, at - span.from + by);
  }

  function arrange(track: Track, slot: number) {
    const queue = queueRef.current;
    const span = queuedSpan(queue);
    const at = queue.findIndex((item) => sameTrack(item, track));
    if (at < span.from) return;
    // What the listener queued is arranged among itself, and so is the rest of the playlist: neither crosses into the other.
    const within = at < span.to ? span : { from: span.to, to: queue.length };
    const to = within.from + Math.min(Math.max(0, slot), within.to - within.from - 1);
    if (to === at) return;
    const next = [...queue];
    const [moved] = next.splice(at, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    // The one waiting to be played first, with nothing begun, is whichever is first now.
    commit(next, cursorRef.current, phaseRef.current);
  }

  function clearUpcoming() {
    const next = queueRef.current.slice(0, cursorRef.current + 1);
    if (next.length === queueRef.current.length) return;
    commit(next, cursorRef.current, phaseRef.current);
  }

  function remove(track: Track) {
    const index = queueRef.current.findIndex((item) => sameTrack(item, track));
    if (index < 0) return;
    if (track.playlistId && track.index === 0) passPlaylist(track.playlistId);
    const next = queueRef.current.filter((_, at) => at !== index);
    if (next.length === 0) {
      commit([], 0, "idle");
      audioRef.current?.pause();
      return;
    }
    const nextCursor = index < cursorRef.current ? cursorRef.current - 1 : Math.min(cursorRef.current, next.length - 1);
    const removedCurrent = index === cursorRef.current;
    if (removedCurrent && phaseRef.current === "playing") {
      commit(next, nextCursor, "playing");
      void start(nextCursor);
      return;
    }
    commit(next, nextCursor, phaseRef.current === "idle" ? "paused" : phaseRef.current);
  }

  function offerFront(track: Track) {
    if (!track.playlistId || !track.spoken || hasPassed(track.playlistId)) return;
    if (queueRef.current.some((item) => item.playlistId === track.playlistId)) return;
    const removedBefore = track.algorithmId
      ? queueRef.current.slice(0, cursorRef.current).filter((item) => item.algorithmId === track.algorithmId).length
      : 0;
    const withoutOld = track.algorithmId ? queueRef.current.filter((item) => item.algorithmId !== track.algorithmId) : queueRef.current;
    const next = [track, ...withoutOld].slice(0, 40);
    const nextCursor = queueRef.current.length === 0 ? 0 : cursorRef.current - removedBefore + 1;
    commit(next, Math.min(nextCursor, next.length - 1), phaseRef.current === "idle" ? "paused" : phaseRef.current);
  }

  // What has been heard stays in the queue behind the cursor, so Previous goes back to it.
  function advance() {
    const queue = queueRef.current;
    const cursor = cursorRef.current;
    const current = queue[cursor];
    if (current?.playlistId && current.index === 0) passPlaylist(current.playlistId);
    // Going on to the next does not make this one heard. It is heard when it ran to its end or nearly: see notePlace.
    if (queue.length === 0) return;
    if (cursor >= queue.length - 1) {
      commit(queue, cursor, "paused");
      audioRef.current?.pause();
      return;
    }
    // The queue holds forty. What was heard longest ago makes room.
    const drop = queue.length >= 40 && cursor > 8 ? cursor - 8 : 0;
    const next = drop > 0 ? queue.slice(drop) : queue;
    commit(next, cursor + 1 - drop, "playing");
    void start(cursor + 1 - drop, resumeAt(next[cursor + 1 - drop]));
  }

  function toggle() {
    const audio = audioRef.current;
    if (!audio || queueRef.current.length === 0) return;
    if (phaseRef.current === "playing") {
      phaseRef.current = "paused";
      setPhase("paused");
      audio.pause();
      tokenRef.current += 1;
      setPreparing(false);
      setProgress(null);
      stopSpeechWait();
      remember(true);
      return;
    }
    phaseRef.current = "playing";
    setPhase("playing");
    setBegun(true);
    begunRef.current = true;
    remember(true);
    if (audio.src && audio.readyState >= 2 && !audio.ended) {
      unlockedRef.current = true;
      void audio.play().catch((caught: unknown) => {
        if (!isAutoplayBlock(caught) || phaseRef.current !== "playing") return;
        phaseRef.current = "paused";
        setPhase("paused");
        remember(true);
      });
      return;
    }
    unlock();
    const point = holdTime.current ?? (Number.isFinite(audio.currentTime) ? audio.currentTime : 0);
    void start(cursorRef.current, point);
  }

  function next() {
    if (queueRef.current.length === 0) return;
    unlock();
    advance();
  }

  function previous() {
    const audio = audioRef.current;
    if (!audio) return;
    unlock();
    if (audio.currentTime > 3 || cursorRef.current === 0) {
      holdTime.current = null;
      audio.currentTime = 0;
      phaseRef.current = "playing";
      setPhase("playing");
      setCurrentTime(0);
      setBegun(true);
      void audio.play();
      remember(true);
      return;
    }
    const previousCursor = cursorRef.current - 1;
    cursorRef.current = previousCursor;
    phaseRef.current = "playing";
    setCursor(previousCursor);
    setPhase("playing");
    void start(previousCursor, resumeAt(queueRef.current[previousCursor]));
  }

  function setVolume(next: number) {
    const value = Math.min(1, Math.max(0, next));
    volumeRef.current = value;
    mutedRef.current = false;
    setVolumeState(value);
    setMutedState(false);
    const audio = audioRef.current;
    if (audio) applyMix(audio);
    writeMix();
  }

  function toggleMute() {
    if (mutedRef.current || volumeRef.current === 0) {
      const restored = volumeRef.current > 0 ? volumeRef.current : 1;
      volumeRef.current = restored;
      mutedRef.current = false;
      setVolumeState(restored);
      setMutedState(false);
    } else {
      mutedRef.current = true;
      setMutedState(true);
    }
    const audio = audioRef.current;
    if (audio) applyMix(audio);
    writeMix();
  }

  function setRate(next: PlaybackRate) {
    rateRef.current = next;
    setRateState(next);
    const audio = audioRef.current;
    if (audio) applyMix(audio);
    writeMix();
  }

  function applyMix(audio: HTMLAudioElement) {
    audio.volume = mutedRef.current ? 0 : volumeRef.current;
    audio.playbackRate = rateRef.current;
  }

  function writeMix() {
    try {
      const payload: StoredMix = { volume: volumeRef.current, muted: mutedRef.current, rate: rateRef.current };
      localStorage.setItem(MIX_KEY, JSON.stringify(payload));
    } catch {
      // Storage can be full or blocked. This visit still plays.
    }
  }

  function seek(ratio: number) {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    holdTime.current = null;
    let target = Math.min(audio.duration, Math.max(0, ratio) * audio.duration);
    // A recording still being spoken only reaches as far as the voice has got. A press past that lands at its edge.
    if (liveRef.current && audio.buffered.length > 0) {
      const spokenTo = audio.buffered.end(audio.buffered.length - 1);
      if (target > spokenTo - 0.4) {
        target = Math.max(0, spokenTo - 0.4);
        setWaitNote("The voice has not got that far yet");
        window.setTimeout(() => setWaitNote((note) => (note === "The voice has not got that far yet" ? null : note)), 2500);
      }
    }
    audio.currentTime = target;
    setCurrentTime(audio.currentTime);
    remember(true);
  }

  function skip(seconds: number) {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    holdTime.current = null;
    let target = Math.min(Math.max(0, audio.duration - 0.25), Math.max(0, audio.currentTime + seconds));
    if (liveRef.current && audio.buffered.length > 0) target = Math.min(target, Math.max(0, audio.buffered.end(audio.buffered.length - 1) - 0.4));
    audio.currentTime = target;
    setCurrentTime(audio.currentTime);
    remember(true);
  }

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let lastTime = audio.currentTime;
    const onTime = () => {
      // Time moving forward is sound playing, whatever an earlier event said: the wait is over.
      const moved = audio.currentTime - lastTime;
      lastTime = audio.currentTime;
      if (moved > 0 && moved < 2 && !audio.paused) setStalled(false);
      if (holdTime.current !== null) return;
      // A recording still arriving from an address has no length yet, so the bar shows the estimate.
      const heard = Number.isFinite(audio.duration)
        ? audio.duration
        : audio.duration === Infinity
          ? Math.max(estimateRef.current, audio.currentTime + 5)
          : 0;
      durationRef.current = heard;
      setCurrentTime(audio.currentTime);
      setDuration(heard);
      remember();
    };
    const onEnded = () => {
      if (phaseRef.current !== "playing") return;
      // Asked to stop at the end of this one. Play, pressed again, goes on to the next.
      const ended = queueRef.current[cursorRef.current];
      if (ended) {
        setHeard([heardKey(ended)], true);
        clearPlaces([heardKey(ended)]);
      }
      if (sleepRef.current.kind === "end") {
        setSleep({ kind: "off" });
        phaseRef.current = "paused";
        setPhase("paused");
        remember(true);
        return;
      }
      advance();
    };
    // The app stopped sending audio partway through. Say why instead of going silent.
    const onError = () => {
      if (phaseRef.current !== "playing" || !audio.getAttribute("src")) return;
      const current = queueRef.current[cursorRef.current];
      if (!current) return;
      const token = tokenRef.current;
      void speechProblem(current.spoken).then((reason) => {
        if (token !== tokenRef.current || phaseRef.current !== "playing") return;
        phaseRef.current = "paused";
        setPhase("paused");
        setPreparing(false);
        setProgress(null);
        setError(reason ?? "Could not play that item.");
        remember(true);
      });
    };
    const onWaiting = () => {
      if (phaseRef.current === "playing" && !audio.paused) setStalled(true);
    };
    const onFlowing = () => setStalled(false);
    // The system paused the sound (a headphone button, another app taking the speaker): the page must not go on showing it as playing.
    const onPaused = () => {
      setStalled(false);
      if (phaseRef.current !== "playing" || audio.ended) return;
      const token = tokenRef.current;
      window.setTimeout(() => {
        if (token !== tokenRef.current || phaseRef.current !== "playing" || !audio.paused || audio.ended || audio.readyState < 3 || !audio.getAttribute("src")) return;
        phaseRef.current = "paused";
        setPhase("paused");
        setPreparing(false);
        setProgress(null);
        remember(true);
      }, 600);
    };
    // Only "waiting" means the sound stopped for want of data. "stalled" means the download went quiet, which happens
    // while buffered sound plays on (WebKit fires it on audio fed piece by piece), and it left the player saying
    // "Getting the voice ready" over a story that was playing.
    audio.addEventListener("waiting", onWaiting);
    audio.addEventListener("playing", onFlowing);
    audio.addEventListener("canplay", onFlowing);
    audio.addEventListener("seeked", onFlowing);
    audio.addEventListener("pause", onPaused);
    audio.addEventListener("error", onError);
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("durationchange", onTime);
    audio.addEventListener("ended", onEnded);
    return () => {
      audio.removeEventListener("waiting", onWaiting);
      audio.removeEventListener("playing", onFlowing);
      audio.removeEventListener("canplay", onFlowing);
      audio.removeEventListener("seeked", onFlowing);
      audio.removeEventListener("pause", onPaused);
      audio.removeEventListener("error", onError);
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("durationchange", onTime);
      audio.removeEventListener("ended", onEnded);
    };
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.repeat || queueRef.current.length === 0) return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const tag = target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) return;
      const audio = audioRef.current;
      if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && audio) {
        if (target.closest("[data-player-mix]")) return;
        event.preventDefault();
        const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
        holdTime.current = null;
        audio.currentTime = Math.min(duration, Math.max(0, audio.currentTime + (event.key === "ArrowRight" ? 5 : -5)));
        setCurrentTime(audio.currentTime);
        remember(true);
        return;
      }
      if (event.key !== " ") return;
      event.preventDefault();
      toggle();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const session = restoredRef.current;
    restoredRef.current = null;
    if (!session) return;
    void start(session.cursor, session.currentTime);
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = muted ? 0 : volume;
    audio.playbackRate = rate;
  }, [muted, volume, rate]);

  useEffect(() => {
    void recordToday();
    return onAheadMode(() => void recordToday());
  }, []);

  useEffect(() => {
    const onHide = () => remember(true);
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  }, []);

  useEffect(() => {
    if (!track || !("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    const album = track.from?.name ?? (track.feedId.startsWith("band:") ? "Today's issue" : track.feedName);
    session.metadata = new MediaMetadata({ title: track.title, artist: track.feedName, album });
    const handlers: readonly [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", () => { if (phaseRef.current !== "playing") toggle(); }],
      ["pause", () => { if (phaseRef.current === "playing") toggle(); }],
      ["nexttrack", () => next()],
      ["previoustrack", () => previous()],
      ["seekbackward", (details) => skip(-(details.seekOffset ?? 15))],
      ["seekforward", (details) => skip(details.seekOffset ?? 30)],
      ["seekto", (details) => {
        const audio = audioRef.current;
        if (audio && details.seekTime !== undefined && Number.isFinite(audio.duration) && audio.duration > 0) seek(details.seekTime / audio.duration);
      }],
    ];
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // This browser does not offer that key.
      }
    }
    return () => {
      for (const [action] of handlers) {
        try {
          session.setActionHandler(action, null);
        } catch {
          // Nothing was set.
        }
      }
    };
  }, [track]);

  // The lock screen and a headset show whether it is playing and how far in.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.playbackState = !track ? "none" : phase === "playing" ? "playing" : "paused";
  }, [track, phase]);

  useEffect(() => {
    if (sleep.kind !== "time") return;
    const timer = window.setTimeout(
      () => {
        setSleep({ kind: "off" });
        if (phaseRef.current === "playing") toggle();
      },
      Math.max(0, sleep.until - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [sleep]);

  // A story of a book that is about to be heard is written before the ones far ahead.
  useEffect(() => {
    if (!track || phase !== "playing") return;
    const match = /^lib(text)?:(.+)$/.exec(track.feedId);
    // A passage not yet arranged into stories has no story number to ask for.
    if (!match?.[2] || track.index >= 100_000) return;
    const story = track.index + (match[1] ? 0 : 1);
    void fetch(`/api/library/${match[2]}/stories/${story}/want`, { method: "POST" }).catch(() => undefined);
  }, [track?.feedId, track?.index, phase === "playing"]);

  const value = useMemo<PlayerValue>(
    () => ({
      track,
      phase,
      preparing: preparing || (stalled && phase === "playing"),
      waitNote: waitNote ?? (stalled && phase === "playing" ? (track?.audio ? "Loading the episode" : "Getting the voice ready") : null),
      progress,
      currentTime,
      duration,
      error,
      queue,
      playNow,
      replay,
      playTracks,
      keep,
      remove,
      cursor,
      move,
      arrange,
      extend,
      clearUpcoming,
      offerFront,
      toggle,
      next,
      previous,
      seek,
      skip,
      jump,
      swap,
      playNext,
      begun,
      sleep,
      setSleep,
      volume,
      muted,
      rate,
      setVolume,
      toggleMute,
      setRate,
      isCurrent: (feedId, index) => track?.feedId === feedId && track.index === index,
      isFeedActive: (feedId) => track?.feedId === feedId,
    }),
    [track, phase, preparing, stalled, waitNote, progress, error, queue, cursor, volume, muted, rate, begun, sleep],
  );
  const playback = useMemo<PlaybackClock>(() => ({ currentTime, duration }), [currentTime, duration]);

  return (
    <PlayerContext.Provider value={value}>
      <PlaybackClockContext.Provider value={playback}>
        <audio ref={audioRef} preload="auto" />
        {children}
      </PlaybackClockContext.Provider>
    </PlayerContext.Provider>
  );
}

export function usePlayer(): PlayerValue {
  const value = useContext(PlayerContext);
  if (!value) throw new Error("Player is not available.");
  return value;
}

export function usePlaybackClock(): PlaybackClock {
  return useContext(PlaybackClockContext);
}

/** The cover of whatever a track belongs to. One rule, so the mini player, the bar and the queue agree. */
export function trackCover(track: Track, home: string | undefined): { readonly title: string; readonly kind: CoverKind; readonly figure?: string; readonly home?: string } {
  // An issue story wears its issue's day, as the issue does everywhere: a figure lifted from the story meant nothing as a cover.
  if (track.feedId.startsWith("band:")) return { title: track.feedName, kind: "issue", ...(track.day ? { figure: String(Number(track.day.slice(8, 10))) } : {}) };
  // A book's story is the book's, in its own words as much as retold.
  if (/^lib(?:text)?:/.test(track.feedId)) return { title: track.feedName, kind: "book", ...(home ? { home } : {}) };
  if (track.feedId.startsWith("list:")) return { title: track.feedName, kind: "playlist" };
  if (track.playlistId || track.algorithmId) return { title: track.feedName, kind: "agent" };
  return { title: track.feedName, kind: "feed", ...(home ? { home } : {}) };
}

/**
 * The player's chrome. On a phone it is the mini player: a cover, two lines, the queue and the play control,
 * with a hairline for progress. Pressing it opens the screen for what is playing. With nothing to play it is not there.
 * On a wide screen it is a bar: what is playing at the left, the transport and the scrubber in the middle,
 * speed, volume and the queue at the right.
 */
export function PlayerBar() {
  const player = usePlayer();
  const playback = usePlaybackClock();
  const track = player.track;
  const home = useFeedHome(track?.feedId ?? "");
  const ratio = playback.duration > 0 ? Math.min(1, playback.currentTime / playback.duration) : 0;
  const state: PlayState = !track ? "idle" : player.preparing ? "preparing" : player.phase === "playing" ? "playing" : "idle";
  const pauses = state !== "idle";
  const waiting = Math.max(0, player.queue.length - player.cursor - 1);
  const cover = track ? trackCover(track, home) : null;
  const line = track ? statusLine(player.error, player.preparing ? (player.waitNote ?? (player.progress ? (track.audio ? "Loading the episode" : "Getting the voice ready") : null)) : player.waitNote, track.feedName) : "";
  function open(): void {
    if (track) openStage();
  }
  return (
    <>
      {track && cover ? (
        <footer aria-label="Player" className="relative z-50 flex h-(--player-height) shrink-0 items-start px-3 pt-1 md:hidden">
          <div className="card-line relative flex h-[3.5rem] w-full items-center gap-1.5 overflow-hidden pr-1.5 pl-1.5">
            <button
              type="button"
              aria-label={`Open what is playing: ${track.title}`}
              className="flex min-w-0 flex-1 touch-none items-center gap-2.5 self-stretch text-left"
              onClick={open}
              // Swiping the mini player up opens the screen too.
              onPointerDown={(event) => {
                const from = event.clientY;
                const id = event.pointerId;
                const move = (next: PointerEvent) => {
                  if (next.pointerId !== id || from - next.clientY < 28) return;
                  done();
                  open();
                };
                const done = () => {
                  window.removeEventListener("pointermove", move);
                  window.removeEventListener("pointerup", done);
                  window.removeEventListener("pointercancel", done);
                };
                window.addEventListener("pointermove", move);
                window.addEventListener("pointerup", done);
                window.addEventListener("pointercancel", done);
              }}
            >
              <Cover {...cover} size={40} />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-[0.9375rem] leading-tight font-extrabold">{track.title}</span>
                <span className={cn("truncate text-xs leading-tight", player.error ? "text-destructive" : "text-muted-foreground")}>{line}</span>
              </span>
              <ChevronUp aria-hidden="true" className="ml-auto size-4 shrink-0 text-muted-foreground/70" />
            </button>
            <LikeButton track={track} size="sm" />
            <PlayButton size="sm" state={state} label={pauses ? `Pause ${track.title}` : `Play ${track.title}`} onPress={player.toggle} />
            <button type="button" data-ui="mini-next" aria-label="Next" title="Next" disabled={waiting === 0} className="grid size-9 shrink-0 place-items-center rounded-full text-foreground active:bg-muted disabled:opacity-35" onClick={player.next}>
              <SkipForward className="size-[1.125rem] fill-current" />
            </button>
            <span className="pointer-events-none absolute inset-x-0 bottom-0 h-1 overflow-hidden bg-line" aria-hidden="true">
              <span className="block h-full bg-pen" style={{ width: `${ratio * 100}%` }} />
            </span>
          </div>
        </footer>
      ) : null}
      <footer aria-label="Player" className="relative z-50 hidden h-(--player-height) shrink-0 grid-cols-[minmax(0,1fr)_minmax(0,34rem)_minmax(0,1fr)] items-center gap-6 rounded-2xl bg-card px-5 md:mx-2 md:mb-2 md:grid">
        {track && cover ? (
          <div className="flex min-w-0 items-center gap-1">
            <button type="button" aria-label={`Open what is playing: ${track.title}`} className="flex min-w-0 items-center gap-3 text-left" onClick={open}>
              <Cover {...cover} size={56} className="size-12!" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[0.9375rem] font-extrabold">{track.title}</span>
                <span className={cn("truncate text-xs", player.error ? "text-destructive" : "text-muted-foreground")}>{line}</span>
              </span>
            </button>
            <LikeButton track={track} size="sm" />
          </div>
        ) : (
          <p className="truncate text-sm font-bold text-muted-foreground">Nothing is playing. Press play on anything to start.</p>
        )}
        <div className={cn("flex min-w-0 flex-col items-center", !track && "invisible")}>
          <div className="flex items-center gap-2">
            <TransportButton label="Previous" onClick={player.previous}>
              <SkipBack className="size-[1.125rem] fill-current" />
            </TransportButton>
            <PlayButton size="md" state={state} label={pauses ? "Pause" : "Play"} onPress={player.toggle} disabled={!track} />
            <TransportButton label="Next" onClick={player.next}>
              <SkipForward className="size-[1.125rem] fill-current" />
            </TransportButton>
          </div>
          <div className="flex w-full items-center gap-2.5 text-[0.6875rem] text-muted-foreground tabular-nums">
            <span className="w-9 text-right">{clock(playback.currentTime)}</span>
            <Scrubber ratio={ratio} duration={playback.duration} onSeek={player.seek} className="h-4 min-w-0 flex-1" />
            <span className="w-9">{clock(playback.duration)}</span>
          </div>
        </div>
        <div className={cn("flex items-center justify-end gap-1", !track && "invisible")}>
          <PlaybackMix />
          <IconButton label="Open the words and visuals" onPress={open} disabled={!track} className="size-10">
            <Maximize2 className="size-[1.125rem]" strokeWidth={1.75} />
          </IconButton>
          <IconButton label={waiting > 0 ? `Queue, ${waiting} next` : "Queue"} onPress={toggleUpNext} className="size-10">
            <ListMusic className="size-[1.125rem]" strokeWidth={1.75} />
          </IconButton>
        </div>
      </footer>
    </>
  );
}

export function FeedPlayButton({
  feedId,
  feedName,
  items,
  className,
}: {
  readonly feedId: string;
  readonly feedName: string;
  readonly items: readonly PlayableItem[];
  readonly className?: string;
}) {
  const player = usePlayer();
  const canHover = useHoverCapable();
  const reduceMotion = useReducedMotion();
  const active = player.isFeedActive(feedId);
  const playing = active && player.phase === "playing";
  return (
    <button
      type="button"
      aria-label={playing ? `Pause ${feedName}` : `Play ${feedName}`}
      className={cn(
        "grid size-12 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg transition",
        canHover && !reduceMotion && "hover:scale-105",
        className,
      )}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const first = items[0];
        if (first) player.playNow(itemTrack(feedId, feedName, first));
      }}
    >
      {playing ? <Pause className="size-5 fill-current" /> : <Play className="size-5 translate-x-px fill-current" />}
    </button>
  );
}

export function ItemPlayButton({
  feedId,
  feedName,
  items,
  index,
  title,
  className,
}: {
  readonly feedId: string;
  readonly feedName: string;
  readonly items: readonly PlayableItem[];
  readonly index: number;
  readonly title: string;
  readonly className?: string;
}) {
  const player = usePlayer();
  const current = player.isCurrent(feedId, index);
  const playing = current && player.phase === "playing";
  return (
    <button
      type="button"
      aria-label={playing ? `Pause ${title}` : `Play ${title}`}
      className={cn("grid size-6 place-items-center text-foreground", className)}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        const item = items.find((entry) => entry.index === index);
        if (item) player.playNow(itemTrack(feedId, feedName, item));
      }}
    >
      {playing ? <Pause className="size-3.5 fill-current" /> : <Play className="size-3.5 translate-x-px fill-current" />}
    </button>
  );
}

function PlaybackMix() {
  const player = usePlayer();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const heard = player.muted ? 0 : player.volume;
  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      const root = rootRef.current;
      if (!root || !(event.target instanceof Node) || root.contains(event.target)) return;
      setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div data-player-mix className="flex items-center justify-end gap-1 sm:gap-2">
      <div ref={rootRef} className="relative">
        <button
          type="button"
          aria-label={`Playback speed ${formatRate(player.rate)}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          className="grid h-8 min-w-10 place-items-center rounded-full px-1.5 text-xs font-semibold text-foreground tabular-nums hover:bg-foreground/10"
          onClick={() => setOpen((current) => !current)}
        >
          {formatRate(player.rate)}
        </button>
        {open ? (
          <div
            role="listbox"
            aria-label="Playback speed"
            className="absolute right-0 bottom-full z-20 mb-3 w-32 rounded-md bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-foreground/10"
          >
            {PLAYBACK_RATES.map((rate) => {
              const selected = rate === player.rate;
              return (
                <button
                  key={rate}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={cn(
                    "flex w-full items-center rounded px-2 py-1.5 text-left text-sm tabular-nums hover:bg-foreground/10",
                    selected ? "text-primary" : "text-foreground",
                  )}
                  onClick={() => {
                    player.setRate(rate);
                    setOpen(false);
                  }}
                >
                  {formatRate(rate)}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        aria-label={player.muted || player.volume === 0 ? "Unmute" : "Mute"}
        className="grid size-8 place-items-center text-foreground"
        onClick={player.toggleMute}
      >
        <VolumeIcon volume={heard} />
      </button>
      <VolumeSlider value={heard} onChange={player.setVolume} />
    </div>
  );
}

function VolumeSlider({ value, onChange }: { readonly value: number; readonly onChange: (volume: number) => void }) {
  const percent = Math.round(value * 100);
  function fromPointer(event: { readonly currentTarget: HTMLDivElement; readonly clientX: number }) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    onChange(Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)));
  }
  return (
    <div
      role="slider"
      aria-label="Volume"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-orientation="horizontal"
      tabIndex={0}
      className="group flex h-8 w-16 cursor-pointer items-center sm:w-24"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        fromPointer(event);
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        fromPointer(event);
      }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 0.1 : 0.05;
        if (event.key === "ArrowRight" || event.key === "ArrowUp") {
          event.preventDefault();
          event.stopPropagation();
          onChange(Math.min(1, value + step));
          return;
        }
        if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
          event.preventDefault();
          event.stopPropagation();
          onChange(Math.max(0, value - step));
          return;
        }
        if (event.key === "Home") {
          event.preventDefault();
          onChange(0);
          return;
        }
        if (event.key === "End") {
          event.preventDefault();
          onChange(1);
        }
      }}
    >
      <span className="relative block h-1 w-full rounded-full bg-foreground/30">
        <span className="block h-full rounded-full bg-foreground group-hover:bg-primary" style={{ width: `${percent}%` }} />
      </span>
    </div>
  );
}

function VolumeIcon({ volume }: { readonly volume: number }) {
  if (volume === 0) return <VolumeX className="size-4" />;
  if (volume < 0.5) return <Volume1 className="size-4" />;
  return <Volume2 className="size-4" />;
}

function TransportButton({ label, onClick, children }: { readonly label: string; readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} className="grid size-10 place-items-center rounded-full text-foreground hover:bg-muted sm:size-11" onClick={onClick}>
      {children}
    </button>
  );
}

export function itemTrack(feedId: string, feedName: string, item: PlayableItem): Track {
  const spoken = spokenText(item.body?.trim() ? item.body : item.title);
  return {
    feedId,
    index: item.index,
    title: item.title,
    spoken,
    feedName,
    ...(item.audio ? { audio: item.audio } : {}),
    href: `/feed/${feedId}/${item.index}`,
  };
}

function statusLine(error: string | null, waiting: string | null, feedName: string): string {
  if (error) return error;
  return waiting ? (waiting.length > 30 ? waiting : `${waiting} · ${feedName}`) : feedName;
}

function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${minutes}:${rest.toString().padStart(2, "0")}`;
}

const PLAYER_KEY = "hello-player";
const POSITION_KEY = "hello-player-position";
const MIX_KEY = "hello-player-mix";
export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;

export type PlaybackRate = (typeof PLAYBACK_RATES)[number];

interface StoredMix {
  readonly volume: number;
  readonly muted: boolean;
  readonly rate: PlaybackRate;
}
const SILENCE =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAABErAAABAAgAZGF0YQAAAAA=";

interface StoredPlayer {
  readonly queue: readonly Track[];
  readonly cursor: number;
  readonly phase: "playing" | "paused";
  readonly currentTime: number;
  readonly duration: number;
}

function readStoredMix(): StoredMix {
  const fallback: StoredMix = { volume: 1, muted: false, rate: 1 };
  try {
    const raw = localStorage.getItem(MIX_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed)) return fallback;
    const volume = typeof parsed.volume === "number" && parsed.volume >= 0 && parsed.volume <= 1 ? parsed.volume : 1;
    const rate = typeof parsed.rate === "number" && isPlaybackRate(parsed.rate) ? parsed.rate : 1;
    return { volume, muted: parsed.muted === true, rate };
  } catch {
    return fallback;
  }
}

function isPlaybackRate(value: number): value is PlaybackRate {
  for (const rate of PLAYBACK_RATES) {
    if (rate === value) return true;
  }
  return false;
}

function formatRate(rate: number): string {
  return `${rate}×`;
}

function readStoredPlayer(): StoredPlayer | null {
  try {
    const raw = localStorage.getItem(PLAYER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed) || (parsed.phase !== "playing" && parsed.phase !== "paused")) return null;
    if (!Array.isArray(parsed.queue) || parsed.queue.length === 0 || parsed.queue.length > 40) return null;
    const queue: Track[] = [];
    for (const item of parsed.queue) {
      const track = trackFrom(item);
      if (!track) return null;
      queue.push(track);
    }
    if (typeof parsed.cursor !== "number" || !Number.isInteger(parsed.cursor) || parsed.cursor < 0 || parsed.cursor >= queue.length) {
      return null;
    }
    const position = readStoredPosition(parsed.cursor);
    return {
      queue,
      cursor: parsed.cursor,
      phase: parsed.phase,
      currentTime: position ? position.currentTime : finiteTime(parsed.currentTime),
      duration: position ? position.duration : finiteTime(parsed.duration),
    };
  } catch {
    return null;
  }
}

function readStoredPosition(cursor: number): { readonly currentTime: number; readonly duration: number } | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(POSITION_KEY) ?? "") as unknown;
    if (!isRecord(parsed) || parsed.cursor !== cursor) return null;
    return { currentTime: finiteTime(parsed.currentTime), duration: finiteTime(parsed.duration) };
  } catch {
    return null;
  }
}

function trackFrom(value: unknown): Track | null {
  if (!isRecord(value)) return null;
  if (!shortText(value.feedId, 80) || !shortText(value.title, 500) || !shortText(value.spoken, SPOKEN_LIMIT) || !shortText(value.feedName, 120)) {
    return null;
  }
  if (typeof value.index !== "number" || !Number.isInteger(value.index) || value.index < 0) return null;
  const playlistId = optionalShort(value.playlistId, 80);
  const algorithmId = optionalShort(value.algorithmId, 80);
  const href = optionalShort(value.href, 2_000);
  const figure = optionalShort(value.figure, 16);
  const day = optionalShort(value.day, 10);
  const sound = optionalShort(value.audio, 2_000);
  if (value.playlistId !== undefined && !playlistId) return null;
  if (value.algorithmId !== undefined && !algorithmId) return null;
  if (value.href !== undefined && !href) return null;
  return {
    feedId: value.feedId,
    index: value.index,
    title: value.title,
    spoken: value.spoken,
    feedName: value.feedName,
    ...(sound && /^https?:\/\//.test(sound) ? { audio: sound } : {}),
    ...(playlistId ? { playlistId } : {}),
    ...(algorithmId ? { algorithmId } : {}),
    ...(href ? { href } : {}),
    ...(figure ? { figure } : {}),
    ...(day ? { day } : {}),
    ...(value.via === "queue" ? { via: "queue" as const } : {}),
    ...(isRecord(value.from) && shortText(value.from.name, 200) ? { from: { name: value.from.name, ...(optionalShort(value.from.href, 2_000) ? { href: optionalShort(value.from.href, 2_000) as string } : {}) } } : {}),
  };
}

/** A track as part of the playlist being played. */
function inRun(track: Track, from: TrackFrom | undefined): Track {
  const { via: _via, from: _from, ...rest } = track;
  return from ? { ...rest, from } : rest;
}

/** A track as something the listener put in the queue. Where it came from is still where it is from. */
function queued(track: Track): Track {
  return { ...track, via: "queue" };
}

function optionalShort(value: unknown, limit: number): string | undefined {
  if (value === undefined) return undefined;
  return shortText(value, limit) ? value : undefined;
}

function sameTrack(left: Track | undefined, right: Track): boolean {
  if (!left) return false;
  if (left.playlistId || right.playlistId) return left.playlistId === right.playlistId && left.index === right.index;
  return left.feedId === right.feedId && left.index === right.index;
}

function shortText(value: unknown, limit: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= limit;
}

function finiteTime(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isAutoplayBlock(error: unknown): boolean {
  return error instanceof DOMException && error.name === "NotAllowedError";
}

// Audio that is still being spoken is handed to the player piece by piece, so
// it starts on the first piece. Given the address alone, the browser waits for
// several pieces before it makes a sound.
function canFeedAudio(): boolean {
  return typeof MediaSource !== "undefined" && MediaSource.isTypeSupported("audio/mpeg");
}

// The real length is known only when the last piece has been spoken. Until
// then the bar uses an estimate: the number of characters times how long this
// voice took per character on the recordings heard so far.
const PACE_KEY = "hello-speech-pace";
const DEFAULT_PACE = 0.06;

function speechPace(): number {
  try {
    const stored = Number(localStorage.getItem(PACE_KEY));
    return Number.isFinite(stored) && stored > 0.02 && stored < 0.2 ? stored : DEFAULT_PACE;
  } catch {
    return DEFAULT_PACE;
  }
}

function learnPace(seconds: number, characters: number): void {
  if (characters < 200 || seconds <= 0) return;
  const heard = seconds / characters;
  if (heard <= 0.02 || heard >= 0.2) return;
  try {
    localStorage.setItem(PACE_KEY, String((speechPace() + heard) / 2));
  } catch {
    // Storage can be full or blocked. The next estimate uses the default.
  }
}

/** When audio last arrived from the app while it was being spoken. */
let lastAudioAt = 0;

async function feedAudio(audio: HTMLAudioElement, spoken: string, signal: AbortSignal): Promise<string> {
  const characters = spoken.length;
  const response = await requestSpeech(spoken, false, signal);
  if (!response.body) throw new Error("Could not play that item.");
  const source = new MediaSource();
  const address = URL.createObjectURL(source);
  audio.src = address;
  await new Promise<void>((resolve) => {
    source.addEventListener("sourceopen", () => resolve(), { once: true });
  });
  const buffer = source.addSourceBuffer("audio/mpeg");
  source.duration = Math.max(1, characters * speechPace());
  void pumpAudio(response.body.getReader(), source, buffer, signal, characters);
  return address;
}

async function pumpAudio(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  source: MediaSource,
  buffer: SourceBuffer,
  signal: AbortSignal,
  characters: number,
): Promise<void> {
  const received = () => (buffer.buffered.length > 0 ? buffer.buffered.end(buffer.buffered.length - 1) : 0);
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      lastAudioAt = Date.now();
      if (source.readyState !== "open") return;
      buffer.appendBuffer(next.value as BufferSource);
      await new Promise<void>((resolve, reject) => {
        const done = () => {
          buffer.removeEventListener("updateend", done);
          buffer.removeEventListener("error", failed);
          resolve();
        };
        const failed = () => {
          buffer.removeEventListener("updateend", done);
          buffer.removeEventListener("error", failed);
          reject(new Error("Could not play that item."));
        };
        buffer.addEventListener("updateend", done);
        buffer.addEventListener("error", failed);
      });
      // The estimate was short. Keep the end ahead of what has arrived.
      if (source.readyState === "open" && received() > source.duration - 1) source.duration = received() + 5;
    }
    if (source.readyState !== "open") return;
    const total = received();
    source.endOfStream();
    learnPace(total, characters);
  } catch {
    if (signal.aborted || source.readyState !== "open") return;
    try {
      source.endOfStream("network");
    } catch {
      // The player already gave up on this audio.
    }
  }
}

function waitForMetadata(audio: HTMLAudioElement): Promise<void> {
  if (audio.readyState >= 1) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const ready = () => {
      audio.removeEventListener("loadedmetadata", ready);
      audio.removeEventListener("error", failed);
      resolve();
    };
    const failed = () => {
      audio.removeEventListener("loadedmetadata", ready);
      audio.removeEventListener("error", failed);
      reject(new Error("Could not play that item."));
    };
    audio.addEventListener("loadedmetadata", ready);
    audio.addEventListener("error", failed);
  });
}

function waitUntilSeekable(audio: HTMLAudioElement, startAt: number): Promise<void> {
  if (canSeek(audio, startAt)) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      if (!canSeek(audio, startAt)) return;
      cleanup();
      resolve();
    };
    const giveUp = window.setTimeout(() => {
      cleanup();
      resolve();
    }, 4000);
    const cleanup = () => {
      window.clearTimeout(giveUp);
      audio.removeEventListener("progress", done);
      audio.removeEventListener("canplay", done);
      audio.removeEventListener("loadeddata", done);
    };
    audio.addEventListener("progress", done);
    audio.addEventListener("canplay", done);
    audio.addEventListener("loadeddata", done);
  });
}

function canSeek(audio: HTMLAudioElement, startAt: number): boolean {
  if (audio.seekable.length === 0) return false;
  return audio.seekable.end(audio.seekable.length - 1) >= Math.min(startAt, audio.duration || startAt);
}
