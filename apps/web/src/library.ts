import { useEffect, useState } from "react";

import type { Scene, Story } from "@/bands";
import type { Track } from "@/player/player";
import { spokenText } from "@/player/speech";
import { placeOf } from "@/triage";

export type WorkKind = "book" | "article" | "video" | "file";

export interface WorkSummary {
  readonly id: string;
  readonly title: string;
  readonly author?: string;
  readonly kind: WorkKind;
  readonly origin: string;
  readonly addedAt: number;
  /** original: it plays in its own words, and is not retold until that is asked for. */
  readonly status: "reading" | "original" | "cutting" | "writing" | "ready" | "paused" | "error";
  readonly error?: string;
  /** When a paused work will try the model again, in milliseconds. */
  readonly retryAt?: number;
  readonly partCount?: number;
  readonly progress?: WorkProgress;
  /** What retelling the rest would ask of the model, while it rests in its original words. */
  readonly retell?: { readonly calls: number; readonly tokens: number };
  /** How many runs of text are not in stories yet. They play as they are. */
  readonly passages?: number;
  /** How much of the text has been cut into stories, from 0 to 1. */
  readonly cut: number;
  readonly stories: number;
  readonly written: number;
  readonly seconds: number;
  /** The whole work retold: real seconds of the written stories and an estimate for the rest. */
  readonly retoldSeconds?: number;
  readonly retoldEstimated?: boolean;
  /** The whole text in its own words. */
  readonly originalSeconds?: number;
}

/** The site a work came from, for its cover's icon: a link, a clipped page or a video. An uploaded file has none. */
export function workHome(work: Pick<WorkSummary, "origin">): string | undefined {
  return /^https?:\/\//i.test(work.origin) ? work.origin : undefined;
}

export interface WorkProgress {
  readonly stage: "reading" | "original" | "cutting" | "writing" | "done" | "paused" | "error";
  readonly done: number;
  readonly total: number;
  /** How far along the whole job is, from 0 to 1. */
  readonly fraction: number;
  readonly secondsLeft?: number;
  /** True when preparing is waiting on the model. */
  readonly waiting?: boolean;
  /** Too few calls have been timed to say how long is left. */
  readonly estimating?: boolean;
  /** Getting the text has taken longer than it usually does. */
  readonly slow?: boolean;
  readonly detail: string;
  /** Every stage in order, and which one it is on. */
  readonly stages?: readonly { readonly name: string; readonly state: "done" | "doing" | "todo" }[];
}

/** A question on what was heard, its answer, and the story the answer comes from. */
export interface Question {
  readonly q: string;
  readonly a: string;
  readonly story: number;
}

/** A run of stories that belong together. first and last count stories from zero. */
export interface WorkPart {
  readonly title: string;
  readonly about: string;
  readonly first: number;
  readonly last: number;
  /** Two to four things to remember from this part. */
  readonly remember?: readonly string[];
  /** Questions on the part, there once all its stories are told. */
  readonly questions?: readonly Question[];
}

export interface WorkOverview {
  readonly summary: string;
  readonly people: readonly { readonly name: string; readonly who: string }[];
  readonly ideas: readonly { readonly name: string; readonly what: string }[];
}

export interface WorkStory {
  readonly id: string;
  readonly title: string;
  readonly about: string;
  readonly chars: number;
  readonly spoken?: string;
  readonly seconds?: number;
  readonly scenes?: readonly Scene[];
  /** The model could not tell this one, so the passage itself plays. */
  readonly plain?: boolean;
  readonly originalSeconds?: number;
  /** The one thing to remember from this story. Shown, never spoken. */
  readonly takeaway?: string;
  /** Whether its visuals are drawn already, or in the line to be drawn. */
  readonly visuals?: "ready" | "making";
}

/** A run of the text not yet arranged into stories. It can be heard in its own words meanwhile. */
export interface RoughPassage {
  readonly n: number;
  readonly from: number;
  readonly to: number;
  readonly title: string;
  /** What it is called in a list: "Passage 3". */
  readonly label?: string;
  readonly chars: number;
  readonly seconds: number;
}

export interface Work extends Omit<WorkSummary, "stories"> {
  readonly stories: readonly WorkStory[];
  readonly parts?: readonly WorkPart[];
  readonly overview?: WorkOverview;
  readonly rough?: readonly RoughPassage[];
  /** What Settings says is retold. */
  readonly retelling?: Retelling;
  /** Questions on a short work that has no parts. */
  readonly questions?: readonly Question[];
}

export type Retelling = "all" | "chosen" | "none";

export const KIND_WORD: Record<WorkKind, string> = { book: "Book", article: "Article", video: "Video", file: "Document" };

export async function loadLibrary(): Promise<readonly WorkSummary[]> {
  const body = await json(await fetch("/api/library"), "Could not load your library");
  return Array.isArray(body.works) ? (body.works as WorkSummary[]) : [];
}

export async function loadWork(id: string): Promise<Work> {
  return (await json(await fetch(`/api/library/${id}`), "Could not load that")) as unknown as Work;
}

export async function addAddress(url: string): Promise<WorkSummary> {
  const body = await json(await fetch("/api/library", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) }), "Could not read that");
  return body.work as WorkSummary;
}

export async function addUpload(file: File): Promise<WorkSummary> {
  const body = await json(await fetch("/api/library", { method: "POST", headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(file.name) }, body: file }), "Could not read that file");
  return body.work as WorkSummary;
}

export async function removeWork(id: string): Promise<void> {
  await json(await fetch(`/api/library/${id}`, { method: "DELETE" }), "Could not remove that");
}

/** The original words of one story. */
export async function loadPassage(id: string, index: number): Promise<string> {
  const body = await json(await fetch(`/api/library/${id}/stories/${index}/passage`), "Could not load the text");
  return typeof body.text === "string" ? body.text : "";
}

async function json(response: Response, fallback: string): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => null);
  const record = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  if (!response.ok) throw new Error(typeof record.error === "string" ? record.error : fallback);
  return record;
}

/** Asks for a paused work to be taken up again now. */
export async function resumeWork(id: string): Promise<void> {
  await json(await fetch(`/api/library/${id}/resume`, { method: "POST" }), "Could not start that again");
}

/** Asks for a work to be retold, from the start or from where it was left. */
export async function retellWork(id: string): Promise<void> {
  await json(await fetch(`/api/library/${id}/retell`, { method: "POST" }), "Could not start retelling that");
}

export async function loadRetelling(): Promise<Retelling> {
  return (await json(await fetch("/api/retelling"), "Could not read what is retold")).mode as Retelling;
}

/** Saves what is retold, and says how many works under way that stopped. */
export async function saveRetelling(mode: Retelling): Promise<number> {
  const body = await json(await fetch("/api/retelling", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode }) }), "Could not save that");
  return typeof body.stopped === "number" ? body.stopped : 0;
}

/** "About 180 calls to the model and 640,000 tokens", as a guess is said. Short, for a menu: "About 180 calls, 640,000 tokens". */
export function retellCost(cost: { readonly calls: number; readonly tokens: number }, short = false): string {
  const calls = cost.calls >= 20 ? Math.round(cost.calls / 10) * 10 : cost.calls;
  return `About ${calls} ${calls === 1 ? "call" : "calls"}${short ? "," : " to the model and"} ${cost.tokens.toLocaleString("en-US")} tokens`;
}

/** Says a story is about to be heard, so it and the next few are written before the rest. */
export function wantStory(id: string, index: number): void {
  void fetch(`/api/library/${id}/stories/${index}/want`, { method: "POST" }).catch(() => undefined);
}

/** One work, read again every few seconds while it is still being read, cut or written. */
export function useWork(id: string | undefined, wanted = true): { readonly work: Work | null; readonly error: string | null; readonly reload: () => void } {
  const [work, setWork] = useState<Work | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    setWork(null);
    setError(null);
  }, [id]);
  useEffect(() => {
    if (!id || !wanted) return;
    let cancelled = false;
    let timer = 0;
    const pull = () => {
      loadWork(id)
        .then((next) => {
          if (cancelled) return;
          setWork(next);
          setError(null);
          if (next.status === "reading" || next.status === "cutting" || next.status === "writing") timer = window.setTimeout(pull, 3_000);
          else if (next.status === "paused") timer = window.setTimeout(pull, 15_000);
        })
        .catch((caught: unknown) => {
          if (!cancelled) setError(caught instanceof Error ? caught.message : "Could not load that");
        });
    };
    pull();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [id, wanted, tick]);
  return { work, error, reload: () => setTick((current) => current + 1) };
}

/** About how long a passage takes to hear in its own words. The voice speaks some sixteen characters a second. */
export function passageSeconds(chars: number): number {
  return chars / 16;
}

/** The track for one story of a work, retold. A story not written yet has none. */
export function workTrack(work: Work, index: number): Track | undefined {
  const story = work.stories[index];
  if (!story?.spoken) return undefined;
  return { feedId: `lib:${work.id}`, index, title: story.title, spoken: spokenText(story.spoken), feedName: work.title, href: `/library/${work.id}` };
}

/** The same story in the text's own words. It has no story screen, since the visuals follow the retelling. */
export function passageTrack(work: Work, index: number, passage: string): Track | undefined {
  const story = work.stories[index];
  if (!story) return undefined;
  return { feedId: `libtext:${work.id}`, index, title: story.title, spoken: spokenText(passage), feedName: work.title, href: `/library/${work.id}` };
}

/** A story of a work in the shape the story screen shows. */
export function stageStory(work: Work, track: Track): Story | undefined {
  const story = work.stories.find((item, index) => index === track.index && item.title === track.title) ?? work.stories.find((item) => item.title === track.title);
  if (!story?.spoken) return undefined;
  return {
    id: story.id,
    title: story.title,
    spoken: story.spoken,
    why: story.about,
    seconds: story.seconds ?? 0,
    sources: [{ title: work.title, ...(/^https?:\/\//.test(work.origin) ? { url: work.origin } : {}), feed: "", feedName: work.author ?? KIND_WORD[work.kind] }],
    ...(story.scenes ? { scenes: story.scenes } : {}),
  };
}

export function lengthOf(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.floor(minutes / 60);
  const rest = Math.round((minutes % 60) / 5) * 5;
  return `about ${hours} hr${rest ? ` ${rest} min` : ""}`;
}

/** Changes what a work is called and who wrote it. */
export async function renameWork(id: string, change: { readonly title?: string; readonly author?: string }): Promise<void> {
  await json(await fetch(`/api/library/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(change) }), "Could not rename that");
}

/** The original words of a run of the text that has not been arranged into stories yet. */
export async function loadRoughPassage(id: string, from: number, to: number): Promise<string> {
  const body = await json(await fetch(`/api/library/${id}/passage?from=${from}&to=${to}`), "Could not load that passage");
  return typeof body.text === "string" ? body.text : "";
}

/** Rough passages are numbered far above any story, so one is never taken for a story. */
export const ROUGH_BASE = 100_000;

/** The track for a rough passage: the text's own words, under the work's name. */
export function roughTrack(work: Pick<Work, "id" | "title">, rough: RoughPassage, text: string): Track | undefined {
  if (!text.trim()) return undefined;
  return { feedId: `libtext:${work.id}`, index: ROUGH_BASE + rough.from, title: rough.title, spoken: spokenText(text), feedName: work.title, href: `/library/${work.id}` };
}

/** How long one story takes to hear, retold or in its own words. An unwritten story's retelling is guessed from the written ones. */
export function storySeconds(work: Work, index: number, original: boolean): number {
  const story = work.stories[index];
  if (!story) return 0;
  const own = story.originalSeconds ?? passageSeconds(story.chars);
  if (original) return own;
  if (story.seconds !== undefined && story.spoken !== undefined && !story.plain) return story.seconds;
  if (story.plain) return own;
  const written = work.stories.filter((item) => item.seconds !== undefined && !item.plain);
  const typical = written.length > 0 ? written.reduce((sum, item) => sum + (item.seconds ?? 0), 0) / written.length : 150;
  return Math.min(typical, own);
}

/**
 * Where a listener is in a book, for the book page, Home, the Library and Now Playing.
 * `heard` is readHeard() (or a Set of it). `current` is the story playing or partly heard, when there is one.
 * The place is that story, or the one after the furthest story heard. What is left is counted from the place on:
 * a story before it that was passed over is `skipped`, and is not counted as left.
 * The third argument may still be `true` for the original words. Null when the work has no stories yet.
 */
export interface BookProgress {
  readonly heard: number;
  readonly total: number;
  /** The first story not heard, or -1. */
  readonly next: number;
  /** The story the listener is at, counted from zero. It equals `total` when the book is finished. */
  readonly at: number;
  /** Stories before the place that were not heard. */
  readonly skipped: number;
  /** Whether anything has been heard or is being heard. */
  readonly started: boolean;
  readonly finished: boolean;
  /** How far through, from 0 to 1, by place. */
  readonly share: number;
  readonly secondsLeft: number;
  /** "Story 54 of 142 · 38% · 3 h 30 min left" */
  readonly line: string;
}

export function bookProgress(work: Work, heard: Iterable<string>, options: boolean | { readonly original?: boolean; readonly current?: number; readonly fraction?: number } = false): BookProgress | null {
  const total = work.stories.length;
  if (total === 0) return null;
  const original = typeof options === "boolean" ? options : options.original === true;
  const current = typeof options === "boolean" ? undefined : options.current;
  const part = typeof options === "boolean" ? 0 : Math.min(1, Math.max(0, options.fraction ?? 0));
  const set = heard instanceof Set ? (heard as Set<string>) : new Set(heard);
  const done = work.stories.map((story) => set.has(`|lib:${work.id}|${story.title}`));
  const count = done.filter(Boolean).length;
  const next = done.indexOf(false);
  const playing = current !== undefined && current >= 0 && current < total;
  const at = playing ? current : count === total ? total : done.lastIndexOf(true) + 1;
  let secondsLeft = 0;
  let skipped = 0;
  done.forEach((is, index) => {
    if (is) return;
    if (index < at) skipped += 1;
    else secondsLeft += storySeconds(work, index, original) * (playing && index === at ? 1 - part : 1);
  });
  const started = count > 0 || playing;
  const finished = at >= total;
  const share = finished ? 1 : Math.min(1, (at + (playing ? part : 0)) / total);
  const left = spanText(secondsLeft);
  const line = !started
    ? `${total} ${total === 1 ? "story" : "stories"} · ${left}`
    : finished
      ? skipped > 0
        ? `Finished · ${skipped} passed over`
        : "All heard"
      : `Story ${at + 1} of ${total} · ${Math.round(share * 100)}% · ${left} left`;
  return { heard: count, total, next, at, skipped, started, finished, share, secondsLeft, line };
}

function spanText(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${Math.floor(minutes / 60)} h`;
}

/**
 * Where the listener is in a book, worked out one way for every screen: Home, the Library row, the book's own
 * page and Now Playing all show `text`. The place is the story playing when it is one of this book's, else the
 * story left partway, else the one after the furthest heard.
 */
export interface BookPlace extends BookProgress {
  /** The part the place is in, numbered from one. */
  readonly part?: { readonly n: number; readonly title: string };
  /** "Story 54 of 142 · Part 8 · 38% · 3 h 30 min left" */
  readonly text: string;
}

export function bookPlace(work: Work, heard: Iterable<string>, options: { readonly original?: boolean; readonly playing?: { readonly feedId: string; readonly index: number } | null; readonly current?: number; readonly fraction?: number } = {}): BookPlace | null {
  const total = work.stories.length;
  if (total === 0) return null;
  let current = options.current;
  if (current === undefined && options.playing && options.playing.feedId === `lib:${work.id}` && options.playing.index < total) current = options.playing.index;
  if (current === undefined) {
    const partway = work.stories.findIndex((story) => (placeOf(`|lib:${work.id}|${story.title}`)?.t ?? 0) > 0);
    if (partway >= 0) current = partway;
  }
  // How far into that story: the live share when the page knows it, else the place kept for it.
  let fraction = options.fraction;
  if (fraction === undefined && current !== undefined && current >= 0 && current < total) {
    const kept = placeOf(`|lib:${work.id}|${work.stories[current]?.title}`);
    if (kept && kept.d > 0) fraction = kept.t / kept.d;
  }
  const base = bookProgress(work, heard, { ...(options.original ? { original: true } : {}), ...(current !== undefined ? { current } : {}), ...(fraction !== undefined ? { fraction } : {}) });
  if (!base) return null;
  const index = work.parts?.findIndex((item) => item.first <= base.at && base.at <= item.last) ?? -1;
  const found = index >= 0 ? work.parts?.[index] : undefined;
  const part = found ? { n: index + 1, title: found.title } : undefined;
  const text =
    !base.started || base.finished
      ? base.line
      : [`Story ${base.at + 1} of ${base.total}`, part ? `Part ${part.n}` : null, `${Math.round(base.share * 100)}%`, `${spanText(base.secondsLeft)} left`].filter(Boolean).join(" · ");
  return { ...base, ...(part ? { part } : {}), text };
}

const workCache = new Map<string, { readonly at: number; readonly work: Work }>();

/** The works named, read once and kept a minute: what a list page needs to say where each book is. */
export function useWorks(ids: readonly string[]): ReadonlyMap<string, Work> {
  const [found, setFound] = useState<ReadonlyMap<string, Work>>(() => new Map());
  const wanted = [...ids].sort().join(",");
  useEffect(() => {
    let cancelled = false;
    const list = wanted ? wanted.split(",") : [];
    const now = Date.now();
    const next = new Map<string, Work>();
    for (const id of list) {
      const kept = workCache.get(id);
      if (kept) next.set(id, kept.work);
    }
    setFound(next);
    for (const id of list) {
      const kept = workCache.get(id);
      if (kept && now - kept.at < 60_000) continue;
      loadWork(id)
        .then((work) => {
          workCache.set(id, { at: Date.now(), work });
          if (!cancelled) setFound((current) => new Map(current).set(id, work));
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [wanted]);
  return found;
}
