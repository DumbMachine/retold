import { useEffect, useRef } from "react";

import { issueTracks, loadIssue } from "@/issue";
import { loadList } from "@/lists";
import { loadPassage, loadRoughPassage, loadWork, passageTrack, roughTrack, workTrack } from "@/library";
import { PLAYBACK_RATES, itemTrack, usePlaybackClock, usePlayer, type Track, type TrackFrom } from "@/player/player";
import { loadFeed } from "@/reader";
import { heardKey, readHeard, setHeard } from "@/triage";

/**
 * Lets an agent run the player. The program sends a command over a stream, this does it
 * with the same calls the buttons make, and answers with what is now playing.
 */

interface Source {
  readonly kind: "issue" | "work" | "playlist" | "feed";
  readonly id?: string;
  readonly day?: string;
}

interface Command {
  readonly id: string;
  readonly action: string;
  readonly source?: Source;
  /** Counts from 1, in the order the source's page lists. */
  readonly number?: number;
  readonly value?: number;
}

/** One thing that can be played from a source: its name for what was heard, and its track, fetched if need be. */
interface Entry {
  readonly key: string;
  readonly load: () => Promise<Track | undefined>;
}

const WINDOW = 30;
const EAGER = 4;
const PAGE = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

async function entriesOf(source: Source): Promise<{ readonly entries: readonly Entry[]; readonly from: TrackFrom }> {
  const ready = (track: Track): Entry => ({ key: heardKey(track), load: async () => track });
  if (source.kind === "issue") {
    const issue = await loadIssue(source.day);
    return { entries: issueTracks(issue).map(ready), from: { name: issue.today ? "Today" : issue.day, href: issue.today ? "/issue" : `/issue/${issue.day}` } };
  }
  const id = source.id ?? "";
  if (source.kind === "playlist") {
    const list = await loadList(id);
    return { entries: list.tracks.map(ready), from: { name: list.name, href: `/list/${id}` } };
  }
  if (source.kind === "feed") {
    const feed = await loadFeed(id);
    return { entries: feed.items.map((item, index) => ready(itemTrack(feed.id, feed.name, { ...item, index }))), from: { name: feed.name, href: `/feed/${id}` } };
  }
  const work = await loadWork(id);
  const entries = work.stories.map((story, index): Entry => {
    const retold = workTrack(work, index);
    return {
      key: heardKey({ feedId: `lib:${work.id}`, title: story.title }),
      load: async () => retold ?? passageTrack(work, index, await loadPassage(work.id, index)),
    };
  });
  // Text not yet cut into stories plays as it is written, as it does on the work's page.
  const rough = (work.rough ?? []).map((passage): Entry => ({
    key: heardKey({ feedId: `lib:${work.id}`, title: passage.title }),
    load: async () => roughTrack(work, passage, await loadRoughPassage(work.id, passage.from, passage.to)),
  }));
  return { entries: [...entries, ...rough], from: { name: work.title, href: `/library/${id}` } };
}

async function oneTrack(command: Command): Promise<{ readonly track: Track; readonly from: TrackFrom }> {
  if (!command.source) throw new Error("Say what to play");
  const { entries, from } = await entriesOf(command.source);
  const track = await entries[(command.number ?? 1) - 1]?.load();
  if (!track) throw new Error("That is not there");
  return { track, from };
}

export function RemoteControl() {
  const player = usePlayer();
  const clock = usePlaybackClock();
  const latest = useRef({ player, clock });
  latest.current = { player, clock };

  const playing = player.phase === "playing";
  useEffect(() => {
    tell(playing, false);
  }, [playing]);

  useEffect(() => {
    const stream = new EventSource(`/api/remote?page=${PAGE}`);
    stream.onopen = () => tell(latest.current.player.phase === "playing", document.hasFocus());
    stream.onmessage = (event) => {
      const command = JSON.parse(event.data as string) as Command;
      run(command)
        .then((data) => answer({ id: command.id, ok: true, data }))
        .catch((error: unknown) => answer({ id: command.id, ok: false, error: error instanceof Error ? error.message : "Could not do that" }));
    };
    const looked = () => tell(latest.current.player.phase === "playing", true);
    window.addEventListener("focus", looked);
    return () => {
      window.removeEventListener("focus", looked);
      stream.close();
    };
    // The stream is opened once. What it needs from the player is read from the ref when a command arrives.
  }, []);

  async function run(command: Command): Promise<Record<string, unknown>> {
    const now = () => latest.current.player;
    switch (command.action) {
      case "state":
        break;
      case "play": {
        if (!command.source) throw new Error("Say what to play");
        const { entries, from } = await entriesOf(command.source);
        const heard = new Set(readHeard());
        const start = command.number === undefined ? Math.max(0, entries.findIndex((entry) => !heard.has(entry.key))) : command.number - 1;
        if (!entries[start]) throw new Error("That is not there");
        const order = [start, ...entries.flatMap((entry, at) => (at > start && !heard.has(entry.key) ? [at] : []))].slice(0, WINDOW);
        // Only the first few have their text fetched. The rest join if they need no fetching.
        const loaded = await Promise.all(order.map((at, place) => (place < EAGER || command.source?.kind !== "work" ? entries[at]?.load() : Promise.resolve(undefined))));
        const tracks = loaded.filter((track): track is Track => Boolean(track?.spoken));
        const first = tracks[0];
        if (!first) throw new Error("There is nothing there to play yet");
        // Asking for the one already on would pause it, as pressing its row does.
        const on = now().track;
        if (on && heardKey(on) === heardKey(first) && now().begun) {
          if (now().phase !== "playing") now().toggle();
        } else now().playTracks(tracks, 0, from);
        break;
      }
      case "add":
      case "next_up": {
        const { track, from } = await oneTrack(command);
        const queued = { ...track, from };
        if (command.action === "add") now().keep(queued);
        else now().playNext(queued);
        break;
      }
      case "remove":
      case "jump": {
        const at = (command.number ?? 0) - 1;
        const track = now().queue[at];
        if (!track) throw new Error("There is no track with that number in the queue");
        if (command.action === "remove") now().remove(track);
        else now().jump(at);
        break;
      }
      case "clear":
        now().clearUpcoming();
        break;
      case "pause":
        if (now().phase === "playing") now().toggle();
        break;
      case "resume":
        if (!now().track) throw new Error("There is nothing to carry on with");
        if (now().phase !== "playing") now().toggle();
        break;
      case "next":
        now().next();
        break;
      case "previous":
        now().previous();
        break;
      case "skip":
        now().skip(command.value ?? 15);
        break;
      case "speed": {
        const rate = PLAYBACK_RATES.find((item) => item === command.value);
        if (!rate) throw new Error(`Speed is one of ${PLAYBACK_RATES.join(", ")}`);
        now().setRate(rate);
        break;
      }
      case "sleep":
        // Minutes from now; 0 stops at the end of this item; below zero turns the timer off.
        now().setSleep(command.value === undefined || command.value < 0 ? { kind: "off" } : command.value === 0 ? { kind: "end" } : { kind: "time", until: Date.now() + command.value * 60_000 });
        break;
      case "heard":
      case "unheard": {
        if (!command.source) throw new Error("Say what to mark");
        const { entries } = await entriesOf(command.source);
        const chosen = command.number === undefined ? entries : entries.slice(command.number - 1, command.number);
        if (chosen.length === 0) throw new Error("That is not there");
        setHeard(chosen.map((entry) => entry.key), command.action === "heard");
        return { marked: chosen.length };
      }
      default:
        throw new Error("This page does not know that command. Reload it.");
    }
    // Long enough for the player to have taken it in, and for a browser to have refused to start the sound.
    await new Promise((resolve) => window.setTimeout(resolve, 700));
    return state();
  }

  function state(): Record<string, unknown> {
    const { player: now, clock: time } = latest.current;
    const heard = new Set(readHeard());
    return {
      phase: now.phase,
      preparing: now.preparing,
      ...(now.error ? { error: now.error } : {}),
      track: now.track ? { title: now.track.title, from: now.track.from?.name ?? now.track.feedName } : null,
      seconds: Math.round(time.currentTime),
      duration: Math.round(time.duration),
      speed: now.rate,
      sleep: now.sleep.kind,
      queue: now.queue.map((track, index) => ({ number: index + 1, title: track.title, from: track.feedName, ...(index === now.cursor ? { now: true } : {}), ...(heard.has(heardKey(track)) ? { heard: true } : {}) })),
    };
  }

  return null;
}

function tell(playing: boolean, looked: boolean): void {
  void post("/api/remote/here", { page: PAGE, playing, looked });
}

function answer(body: Record<string, unknown>): void {
  void post("/api/remote/result", body);
}

function post(address: string, body: Record<string, unknown>): Promise<unknown> {
  return fetch(address, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
}
