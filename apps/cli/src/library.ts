import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { askOnce, lastModel, modelStatus, modelTrouble } from "./agent.ts";
import { readRetelling, saveRetelling, type Retelling } from "./retelling.ts";
import { visualsKey, warmVisuals } from "./visuals.ts";
import { extractArticle, plainArticle } from "./article.ts";
import { afterBands, readBook } from "./bands.ts";
import { agentDirectory } from "./feeds.ts";
import type { Scene } from "./scenes.ts";

/**
 * The library: things the reader brought in (a link, a video, a file, a whole book)
 * and the stories each was cut into. A story is a run of the text that stands on its own.
 * It is not a chapter: the cut follows what the text is saying.
 */

export class LibraryRequestError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "LibraryRequestError";
    this.status = status;
  }
}

export type WorkKind = "book" | "article" | "video" | "file";

export interface WorkStory {
  readonly id: string;
  readonly title: string;
  /** One line on what this story covers. */
  readonly about: string;
  /** The first and last unit of the text it is made from. */
  readonly from: number;
  readonly to: number;
  readonly chars: number;
  /** The retelling for the ear. Absent until it has been written; the passage itself plays until then. */
  readonly spoken?: string;
  readonly seconds?: number;
  /** The one thing to remember from it, as the work's own claim. It is shown, never spoken. */
  readonly takeaway?: string;
  /** The model that told it, as provider/model. */
  readonly model?: string;
  /** Screens saved by an older version. New visuals are made when asked for, and kept elsewhere. */
  readonly scenes?: readonly Scene[];
  /** How many times the model failed on this story. */
  readonly fails?: number;
  /** The model could not tell this one, so what plays is the passage itself. */
  readonly plain?: boolean;
  /** Which rule its line to remember was written under. Older lines are written again with the part's questions. */
  readonly tv?: number;
}

/** A question to test what was understood, its answer, and the story the answer comes from. */
export interface Question {
  readonly q: string;
  readonly a: string;
  readonly story: number;
}

/** A run of stories that belong together, in the order of the work. */
export interface WorkPart {
  readonly title: string;
  readonly about: string;
  /** The first and last story of the part, counted from zero. */
  readonly first: number;
  readonly last: number;
  /** Two to four things to remember from the part. */
  readonly remember?: readonly string[];
  /** Three to five questions on the part, written from its tellings once they all exist. */
  readonly questions?: readonly Question[];
  /** The questions and the lines to remember have been written for this part, under this rule. */
  readonly studied?: number;
}

/** A run of the text not yet cut into stories. It can be heard in its original words meanwhile. */
export interface RoughPassage {
  readonly n: number;
  readonly from: number;
  readonly to: number;
  /** How it begins, cut at a word. */
  readonly title: string;
  /** What it is called in a list: "Passage 3". */
  readonly label?: string;
  readonly chars: number;
  readonly seconds: number;
}

export interface WorkOverview {
  readonly summary: string;
  readonly people: readonly { readonly name: string; readonly who: string }[];
  readonly ideas: readonly { readonly name: string; readonly what: string }[];
}

/** original: its text is here and plays in its own words, and the model is not asked for anything until the reader says so. */
export type WorkStatus = "reading" | "original" | "cutting" | "writing" | "ready" | "paused" | "error";

export interface WorkProgress {
  readonly stage: "reading" | "original" | "cutting" | "writing" | "done" | "paused" | "error";
  readonly done: number;
  readonly total: number;
  /** How far along the whole job is, from 0 to 1. It never goes back. */
  readonly fraction: number;
  /** How long until it is all prepared. Not how long it takes to hear. Absent while it waits on the model. */
  readonly secondsLeft?: number;
  /** Preparation is waiting for the model to answer. */
  readonly waiting?: boolean;
  /** Too few calls have been timed in this run to say how long is left. */
  readonly estimating?: boolean;
  /** Getting the text has taken longer than it usually does. */
  readonly slow?: boolean;
  /** One plain sentence on where things stand. */
  readonly detail: string;
  /** Every stage in order, and which one it is on. */
  readonly stages?: readonly { readonly name: string; readonly state: "done" | "doing" | "todo" }[];
}

export interface Work {
  readonly id: string;
  readonly title: string;
  readonly author?: string;
  readonly kind: WorkKind;
  /** The address or the file name it came from. */
  readonly origin: string;
  readonly addedAt: number;
  readonly status: WorkStatus;
  readonly error?: string;
  /** When a paused work will try the model again. */
  readonly retryAt?: number;
  /** How many times in a row it has had to pause. */
  readonly pauses?: number;
  readonly units: number;
  readonly chars: number;
  /** The next unit still to be cut into stories, or null when the whole text has been cut. */
  readonly cutTo: number | null;
  /** The reader asked for this one to be retold. */
  readonly chosen?: boolean;
  /** An agent outside the program is cutting and telling this one, so the program asks no model for it. */
  readonly byAgent?: boolean;
  readonly stories: readonly WorkStory[];
  readonly parts?: readonly WorkPart[];
  readonly overview?: WorkOverview;
  /** The grouping into parts has been tried, so it is not asked for again. */
  readonly outlined?: boolean;
  /** The reader gave it its title, so nothing read from the file replaces it. */
  readonly named?: boolean;
  /** The model that grouped it into parts. */
  readonly outlineModel?: string;
  /** The questions on a short work that has no parts. */
  readonly questions?: readonly Question[];
  readonly studied?: number;
  /** What the model has been taking: milliseconds for each unit cut and for each story written. */
  readonly pace?: { readonly cut?: number; readonly write?: number };
}

export interface Cut {
  readonly from: number;
  readonly to: number;
  readonly title: string;
  readonly about: string;
}

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UNIT_MIN = 400;
const UNIT_MAX = 850;
const WINDOW_CHARS = 48_000;
/** A story's passage must fit one recording, which holds 20,000 characters. */
const STORY_UNITS_MAX = 22;
const FILE_LIMIT = 80_000_000;
const EXTRACT_TIMEOUT_MS = 240_000;
/** A work this long is grouped into parts once it has been cut. */
const PARTS_MIN = 12;
const OVERVIEW_MIN = 4;
const OUTLINE_WINDOW = 240;
/** The first stories are written as soon as they are cut, so listening can start while the rest is cut. */
const EARLY = 3;
const WANT_AHEAD = 4;
const PACE = { cut: 900, write: 40_000 };
/** What the voice was measured at: characters a second, and words a second. */
const CHARS_PER_SECOND = 15.2;
const WORDS_PER_SECOND = 2.6;
const ROUGH_UNITS = 6;
/** How much text a story has come to hold, for the estimate of a work not cut yet. */
const STORY_CHARS = 4_300;
/** The rule the lines to remember and the questions are written under. */
const STUDY_V = 2;
const STUDY_TELLING = 1_700;
/** A work with no parts is asked about whole when it is this short. */
const STUDY_WHOLE = 16;
/** Visuals are drawn this many stories ahead of the listener, and no further: the model is shared. */
const DRAW_AHEAD = 3;
const PAUSES_MS = [2, 5, 15, 30, 60].map((minutes) => minutes * 60_000);

/**
 * Text as units of a few sentences each. The model is shown the units by number and
 * answers with runs of numbers, so a cut can never land in the middle of a sentence.
 */
export function unitsFrom(text: string): string[] {
  const clean = text
    .replace(/\r/g, "")
    .replace(/­/g, "")
    .replace(/([a-z])-\n(?=[a-z])/g, "$1")
    .replace(/[ \t]+\n/g, "\n");
  const units: string[] = [];
  let held = "";
  const push = (piece: string) => {
    const next = held ? `${held} ${piece}` : piece;
    if (next.length < UNIT_MIN) {
      held = next;
      return;
    }
    units.push(next);
    held = "";
  };
  for (const block of clean.split(/\n\s*\n/)) {
    const paragraph = block.replace(/\s+/g, " ").trim();
    if (!paragraph) continue;
    if (paragraph.length <= UNIT_MAX) {
      push(paragraph);
      continue;
    }
    let piece = "";
    for (const sentence of paragraph.match(/[^.!?]+(?:[.!?]+["'”’)\]]*|$)\s*/g) ?? [paragraph]) {
      if (piece && piece.length + sentence.length > UNIT_MAX) {
        push(piece.trim());
        piece = "";
      }
      piece += sentence;
      // A run with no full stop for a long way is cut between words instead.
      while (piece.length > UNIT_MAX * 2) {
        const at = piece.lastIndexOf(" ", UNIT_MAX);
        const cut = at > UNIT_MIN ? at : UNIT_MAX;
        push(piece.slice(0, cut).trim());
        piece = piece.slice(cut);
      }
    }
    if (piece.trim()) push(piece.trim());
  }
  if (held) {
    if (units.length > 0 && held.length < UNIT_MIN / 2) units[units.length - 1] = `${units[units.length - 1]} ${held}`;
    else units.push(held);
  }
  return units;
}

/** How many units, starting at one, fit in a single reading by the model. */
export function windowEnd(units: readonly string[], start: number): number {
  let size = 0;
  let end = start;
  while (end < units.length && (size === 0 || size + (units[end]?.length ?? 0) <= WINDOW_CHARS)) {
    size += units[end]?.length ?? 0;
    end += 1;
  }
  return end;
}

export function cutPrompt(work: { readonly title: string; readonly author?: string; readonly kind: WorkKind }, units: readonly string[], start: number, end: number, last: boolean): string {
  return [
    `Below is part of ${work.kind === "video" ? "the transcript of a video" : work.kind === "book" ? "a book" : "a text"}${work.title ? ` called "${work.title}"` : ""}${work.author ? ` by ${work.author}` : ""}, in numbered units ${start} to ${end - 1}.`,
    "Cut it into stories for someone who will listen to them one at a time, each on a different day perhaps.",
    "A story is a run of consecutive units that makes one complete piece on its own: one idea, one argument, one case, one scene, with its setup and its payoff together.",
    "Ignore chapter and section breaks. Where a chapter holds three separate ideas, that is three stories. Where one idea runs across a chapter break, that is one story.",
    "Most stories are 5 to 14 units. Never more than 20. Do not make a story of one or two units unless it truly stands alone.",
    "Leave out what nobody listens to: title pages, copyright, tables of contents, dedications, acknowledgements, footnote lists, references, indexes, adverts, a video's sponsor read and sign-off. Simply do not include those units in any story.",
    "Every other unit belongs to exactly one story, and stories do not overlap.",
    last
      ? "This is the end of the text, so the last story ends where the text does."
      : `The text goes on after unit ${end - 1}. If the last story is still unfinished there, do not include it: say where it begins as "open", and it will be cut with what follows.`,
    "Give each story a title of three to eight words that says what it is about, the way a headline would, not a chapter name. Give one plain sentence saying what it is about, written as a statement of the thing itself. Do not write \"the listener\", \"the author\", \"this story\" or \"we learn\".",
    `Answer with JSON only: {"stories":[{"from":<unit>,"to":<unit>,"title":"...","about":"..."}]${last ? "" : ',"open":<unit or null>'}}`,
    "",
    ...units.slice(start, end).map((unit, index) => `[${start + index}] ${unit}`),
  ].join("\n");
}

/**
 * The model's cuts, kept only where they are runs inside the window, in order, without overlap.
 * A run too long for one recording is divided. Returns where the next window should start.
 */
export function parseCut(answer: string, start: number, end: number, last: boolean): { readonly cuts: Cut[]; readonly next: number } | undefined {
  const match = /\{[\s\S]*\}/.exec(answer);
  if (!match) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(match[0]);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || !Array.isArray(value.stories)) return undefined;
  const cuts: Cut[] = [];
  let floor = start;
  const listed = value.stories
    .filter(isRecord)
    .map((item) => ({ from: Number(item.from), to: Number(item.to), title: typeof item.title === "string" ? item.title.trim() : "", about: typeof item.about === "string" ? item.about.trim() : "" }))
    .filter((item) => Number.isInteger(item.from) && Number.isInteger(item.to))
    .sort((left, right) => left.from - right.from);
  for (const item of listed) {
    const from = Math.max(item.from, floor);
    const to = Math.min(item.to, end - 1);
    if (to < from || !item.title) continue;
    for (let at = from, part = 1; at <= to; at += STORY_UNITS_MAX, part += 1) {
      const stop = Math.min(to, at + STORY_UNITS_MAX - 1);
      cuts.push({ from: at, to: stop, title: (to - from >= STORY_UNITS_MAX ? `${item.title}, part ${part}` : item.title).slice(0, 140), about: item.about.slice(0, 300) });
    }
    floor = to + 1;
  }
  if (last) return { cuts, next: end };
  // A story still unfinished where the window ends is cut again with what follows it. The model may say so,
  // and a story that runs right up to the last unit is taken to be one whether it says so or not.
  // Either way the next window must start further on than this one did.
  const said = Number(value.open);
  const tail = cuts[cuts.length - 1];
  const marks = [Number.isInteger(said) && said > start && said < end ? said : end, tail && tail.to >= end - 1 && tail.from > start ? tail.from : end];
  const next = Math.min(...marks);
  return { cuts: cuts.filter((cut) => cut.to < next), next };
}

/** With no model, the text is cut into even runs and each is named by how it begins. */
export function plainCut(units: readonly string[], start: number, end: number): Cut[] {
  const cuts: Cut[] = [];
  for (let at = start; at < end; at += 10) {
    const to = Math.min(end - 1, at + 9);
    const opening = (units[at] ?? "").split(/(?<=[.!?])\s/)[0] ?? "";
    cuts.push({ from: at, to, title: opening.length > 70 ? `${opening.slice(0, 68).replace(/\s+\S*$/, "")}…` : opening || `Part ${cuts.length + 1}`, about: "" });
  }
  return cuts;
}

export function passageOf(units: readonly string[], story: { readonly from: number; readonly to: number }): string {
  return units.slice(story.from, story.to + 1).join("\n\n");
}

/** The most words a telling may run to. A longer passage is told at more length, but never in full. */
export function tellingLimit(passage: string): number {
  return passage.length < 2_500 ? 240 : passage.length < 6_000 ? 380 : 480;
}

export function retellPrompt(
  work: { readonly title: string; readonly author?: string; readonly kind: WorkKind },
  story: { readonly title: string; readonly about: string },
  passage: string,
  reader: { readonly style?: string },
): string {
  const most = tellingLimit(passage);
  const words = `${Math.round(most * 0.6)} to ${most}`;
  return [
    `Below is a passage from ${work.title ? `"${work.title}"` : "a text"}${work.author ? ` by ${work.author}` : ""}. Tell it aloud, as one continuous piece, to someone who has not read it and wants to know what is in it.`,
    `This part is "${story.title}".${story.about ? ` ${story.about}` : ""}`,
    "This is not a summary. A summary walks through the passage and shortens each sentence, and what comes out is a list of facts that do not lead anywhere. Do not do that.",
    "First see what kind of passage it is.",
    "If it tells of events, find its thread (who wants what, what stands in the way, what turns, what it shows) and tell that thread in order, the way a good narrator on a history podcast would. Keep the three or four details, names, numbers or lines that carry it and let the rest go.",
    "If it teaches something (a method, a framework, a rule, a set of steps, a script, an argument), then teaching it is the job. Name the idea in the writer's own term. Say what problem it answers. Give every step or part in the writer's order, each with the writer's own example, wording or number, and say when it applies and when it does not. Someone who heard only this should be able to explain the idea and use it. Do not swap the method for the anecdotes around it, and do not thin it into general advice. When it is a method with steps, say each step by the name the writer gives it, in order, as you reach it (first, second, then), and let the closing sentence list the steps in order by name, so a listener can repeat them.",
    "Join things up. Say why something happened or why a step follows, using words like because, so, but, which meant, and by then. A listener should never wonder how one sentence got to the next.",
    "Choose. Leaving out side matters is the job. Never pack several facts into a sentence to save them.",
    "Open with a sentence that puts the listener in the scene or poses the question the passage answers. Close on where it lands: what changed, or what the idea comes to. Do not close by announcing what comes next.",
    `Write ${words} words and no more, however much the passage holds: a long passage means leaving more out, not saying more. Use sentences of varied length that are easy to say aloud. Several short sentences in a row is a fault.`,
    reader.style ? `The listener has said how they like to be told things: ${reader.style}` : "",
    "You know nothing about the listener. Do not address their life or their work, do not say what this means for them, and add no lesson or advice of your own. Advice in the passage is told as the writer's advice, in full.",
    'Stay true to the passage: nothing that is not in it, and none of your own opinions. Tell it directly, as what happened or what the argument is, never as a report on a text: no "the book says", "this passage" or "this chapter". Never speak as I or we. Where the writer takes part in the events, they are a person in the story: use their name, or call them the author.',
    "No headings, no lists, no markdown. Write numbers and years as they are said aloud.",
    `Answer with the telling. Then, on a new last line, write "${TAKEAWAY_MARK}" followed by one sentence of at most 22 words. ${TAKEAWAY_RULE} It is not read aloud.`,
    "",
    passage,
  ]
    .filter((line, index, all) => line !== "" || index === all.length - 2)
    .join("\n");
}

const TAKEAWAY_MARK = "TAKEAWAY:";
const TAKEAWAY_RULE =
  'It is the claim or principle someone should still hold a week later, in the work\'s own terms: what is true, or how something works, not what happened. For a passage that teaches, it is the rule itself ("Price is argued from the cost of the problem, never from the product."). For a passage that tells of events, it is the point the episode makes about its subject ("Ambani treated licences, not factories, as the scarce asset."), never a recap of the events. It names no more than one or two people. It is not advice, and it never says "you".';

/** The telling and the line to remember, taken apart. An answer with no such line is all telling. */
export function splitTelling(answer: string): { readonly spoken: string; readonly takeaway?: string } {
  const at = answer.search(/(?:^|\n)[ \t>*_#-]*take-?away[*_ ]*[:：]/i);
  if (at < 0) return { spoken: cleanSpoken(answer) };
  const line = answer
    .slice(at)
    .replace(/^[\s>*_#-]*take-?away[*_ ]*[:：]/i, "")
    .replace(/\*\*|[_`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["“]|["”]$/g, "");
  const spoken = cleanSpoken(answer.slice(0, at));
  // A line that came with no telling above it is the telling.
  if (!spoken) return { spoken: cleanSpoken(line) };
  return { spoken, ...(line.length >= 12 ? { takeaway: line.slice(0, 260) } : {}) };
}

/** The stories of a work in order, for the model to group into parts and say what the whole is. */
export function outlinePrompt(
  work: { readonly title: string; readonly author?: string; readonly kind: WorkKind },
  stories: readonly { readonly title: string; readonly about: string }[],
  start: number,
  end: number,
  ask: { readonly parts: boolean; readonly overview: boolean },
): string {
  const thing = work.kind === "video" ? "a video" : work.kind === "book" ? "a book" : "a text";
  return [
    `${thing[0]?.toUpperCase()}${thing.slice(1)}${work.title ? ` called "${work.title}"` : ""}${work.author ? ` by ${work.author}` : ""} has been cut into short stories to listen to. Below are stories ${start} to ${end - 1} in order, each with its title and what it is about.`,
    ask.parts
      ? [
          "Group them into parts for someone working through the whole thing to learn it. A part is a run of consecutive stories that belong together: one stage of the argument, one period, one theme, one skill.",
          "Follow the arc of the work itself. Do not copy its printed chapter headings unless they really are the best division.",
          `Most parts hold 4 to 14 stories. Every story from ${start} to ${end - 1} belongs to exactly one part, parts are in order, and they do not overlap.`,
          "Give each part a title of two to six words that says what it covers, and one plain sentence on what someone will know after hearing it.",
          'For each part also give "remember": two to four short sentences, each one thing worth remembering from its stories, stated as the work\'s own claims. Use only what the titles and descriptions below support. Never address the reader or give advice of your own.',
        ].join(" ")
      : "",
    ask.overview
      ? [
          "Also say what the whole work is: two to four plain sentences on what it is about and what it argues or shows.",
          "List the people, companies or characters that matter most in it, ten at most, each with a few words on who they are. Leave the list empty when the work has none.",
          "List the ideas, terms or methods someone needs in order to follow it, ten at most, each with one sentence saying what it is. Use only what the titles and descriptions below support.",
        ].join(" ")
      : "",
    `Answer with JSON only: {${[ask.overview ? '"summary":"...","people":[{"name":"...","who":"..."}],"ideas":[{"name":"...","what":"..."}]' : "", ask.parts ? '"parts":[{"first":<story>,"last":<story>,"title":"...","about":"...","remember":["...","..."]}]' : ""].filter(Boolean).join(",")}}`,
    "",
    ...stories.slice(start, end).map((story, index) => `[${start + index}] ${story.title}${story.about ? ` — ${story.about}` : ""}`),
  ]
    .filter((line, index, all) => line !== "" || index === all.length - (end - start) - 1)
    .join("\n");
}

/**
 * The parts the model named for stories start to end - 1. Each part begins where the model said it does
 * and runs to the story before the next part, so whatever the answer, the parts are in order,
 * do not overlap, and cover every story. An answer with fewer than two usable parts is refused.
 */
export function parseParts(answer: string, start: number, end: number): WorkPart[] | undefined {
  const value = jsonIn(answer);
  if (!isRecord(value) || !Array.isArray(value.parts)) return undefined;
  const firsts = new Set<number>();
  const named = value.parts
    .filter(isRecord)
    .map((item) => ({
      first: Number(item.first),
      title: typeof item.title === "string" ? item.title.replace(/\s+/g, " ").trim() : "",
      about: typeof item.about === "string" ? item.about.replace(/\s+/g, " ").trim() : "",
      remember: (Array.isArray(item.remember) ? item.remember : [])
        .filter((line): line is string => typeof line === "string")
        .map((line) => line.replace(/\s+/g, " ").trim().slice(0, 220))
        .filter((line) => line.length >= 8)
        .slice(0, 4),
    }))
    .filter((item) => Number.isInteger(item.first) && item.first >= start && item.first < end && item.title)
    .sort((left, right) => left.first - right.first)
    .filter((item) => (firsts.has(item.first) ? false : (firsts.add(item.first), true)));
  if (named.length < 2) return undefined;
  return named.map((item, index) => ({
    title: item.title.slice(0, 90),
    about: item.about.slice(0, 300),
    first: index === 0 ? start : item.first,
    last: (named[index + 1]?.first ?? end) - 1,
    ...(item.remember.length > 0 ? { remember: item.remember } : {}),
  }));
}

export function parseOverview(answer: string): WorkOverview | undefined {
  const value = jsonIn(answer);
  if (!isRecord(value) || typeof value.summary !== "string" || !value.summary.trim()) return undefined;
  const pairs = <K extends string>(list: unknown, key: K) =>
    (Array.isArray(list) ? list : [])
      .filter(isRecord)
      .map((item) => ({ name: typeof item.name === "string" ? item.name.replace(/\s+/g, " ").trim().slice(0, 80) : "", text: typeof item[key] === "string" ? (item[key] as string).replace(/\s+/g, " ").trim().slice(0, 240) : "" }))
      .filter((item) => item.name && item.text)
      .slice(0, 10);
  return {
    summary: value.summary.replace(/\s+/g, " ").trim().slice(0, 900),
    people: pairs(value.people, "who").map((item) => ({ name: item.name, who: item.text })),
    ideas: pairs(value.ideas, "what").map((item) => ({ name: item.name, what: item.text })),
  };
}

/** A run of stories that is asked about together: a part, or a short work with no parts. */
export interface StudyGroup {
  /** The part it is, or -1 for the whole of a work with no parts. */
  readonly part: number;
  readonly first: number;
  readonly last: number;
}

export function studyGroups(work: Pick<Work, "stories" | "parts">): StudyGroup[] {
  if (work.parts && work.parts.length > 0) return work.parts.map((part, index) => ({ part: index, first: part.first, last: part.last }));
  return work.stories.length > 0 && work.stories.length <= STUDY_WHOLE ? [{ part: -1, first: 0, last: work.stories.length - 1 }] : [];
}

/** The first group whose stories are all told and which has not been asked about yet. Groups past `upTo` wait. */
export function nextStudy(work: Pick<Work, "stories" | "parts" | "studied" | "cutTo">, upTo = Number.POSITIVE_INFINITY): StudyGroup | undefined {
  if (work.cutTo !== null) return undefined;
  return studyGroups(work).find((group) => {
    if (group.first > upTo) return false;
    const done = group.part < 0 ? work.studied : work.parts?.[group.part]?.studied;
    if ((done ?? 0) >= STUDY_V) return false;
    const stories = work.stories.slice(group.first, group.last + 1);
    // A story the model could not tell is its own passage, and nothing is asked of that.
    return stories.every((story) => story.spoken !== undefined) && stories.some((story) => !story.plain);
  });
}

/** One call for a group: a line to remember for each story that needs one, and questions on the whole run. */
export function studyPrompt(work: { readonly title: string; readonly author?: string }, stories: readonly WorkStory[], group: StudyGroup): string {
  const told = stories.slice(group.first, group.last + 1).map((story, offset) => ({ story, index: group.first + offset })).filter((item) => item.story.spoken !== undefined && !item.story.plain);
  const lines = told.filter((item) => item.story.tv !== STUDY_V || !item.story.takeaway);
  const count = told.length <= 2 ? "2 or 3" : told.length <= 4 ? "3 or 4" : "4 or 5";
  return [
    `Below are stories ${group.first} to ${group.last} of ${work.title ? `"${work.title}"` : "a text"}${work.author ? ` by ${work.author}` : ""}, as they are told aloud to someone learning what is in it. Each begins with its number in brackets.`,
    lines.length > 0 ? `First, for each story marked with a star, write its line to remember: one sentence of at most 22 words. ${TAKEAWAY_RULE}` : "",
    [
      `${lines.length > 0 ? "Then write" : "Write"} ${count} questions that show whether someone understood these stories.`,
      "A good question asks for the idea, the mechanism, the reason, or the one number that matters: why something worked, what a term means, what follows from what, which step comes before which and why.",
      "Never ask about wording, and never ask trivia: a date, a name or a figure nobody needs in order to understand. Never ask about the listener or what they would do.",
      "A question stands on its own: it names its subject, so it makes sense a week later without the story in front of the reader.",
      "Each answer is one or two sentences, taken only from the stories below, and gives the reason and not just the fact. Give the number of the story it comes from. Draw the questions from different stories.",
    ].join(" "),
    `Answer with JSON only: {${lines.length > 0 ? '"takeaways":[{"story":<number>,"line":"..."}],' : ""}"questions":[{"q":"...","a":"...","story":<number>}]}`,
    "",
    ...told.map((item) => `[${item.index}]${lines.includes(item) ? "*" : ""} ${item.story.title}\n${(item.story.spoken ?? "").slice(0, STUDY_TELLING)}\n`),
  ]
    .filter((line, index) => line !== "" || index >= 4)
    .join("\n");
}

/** What the model wrote for a group. Anything that names a story outside the group, or is too thin to use, is left out. */
export function parseStudy(answer: string, group: StudyGroup): { readonly takeaways: ReadonlyMap<number, string>; readonly questions: Question[] } | undefined {
  const value = jsonIn(answer);
  if (!isRecord(value)) return undefined;
  const inside = (index: number) => Number.isInteger(index) && index >= group.first && index <= group.last;
  const tidy = (text: unknown) => (typeof text === "string" ? text.replace(/\*\*|[_`]/g, "").replace(/\s+/g, " ").trim() : "");
  const takeaways = new Map<number, string>();
  for (const item of Array.isArray(value.takeaways) ? value.takeaways.filter(isRecord) : []) {
    const index = Number(item.story);
    const line = tidy(item.line).replace(/^["“]|["”]$/g, "");
    if (inside(index) && line.length >= 12 && !takeaways.has(index)) takeaways.set(index, line.slice(0, 260));
  }
  const seen = new Set<string>();
  const questions: Question[] = [];
  for (const item of Array.isArray(value.questions) ? value.questions.filter(isRecord) : []) {
    const q = tidy(item.q ?? item.question);
    const a = tidy(item.a ?? item.answer);
    const index = Number(item.story);
    if (q.length < 12 || a.length < 8 || seen.has(q.toLowerCase())) continue;
    seen.add(q.toLowerCase());
    questions.push({ q: q.slice(0, 240), a: a.slice(0, 420), story: inside(index) ? index : group.first });
    if (questions.length >= 5) break;
  }
  if (takeaways.size === 0 && questions.length === 0) return undefined;
  return { takeaways, questions };
}

/** How long is left, said so that it counts down. It goes up only when what is left really grew. */
export function steadyLeft(before: { readonly at: number; readonly seconds: number } | undefined, computed: number, now: number): number {
  if (!before) return computed;
  const due = Math.max(0, before.seconds - Math.round((now - before.at) / 1000));
  if (computed <= due) return computed;
  // A small rise is noise in the timing. Hold the count that was given, but never at nothing while work remains.
  return computed > Math.max(due * 1.35, due + 45) ? computed : Math.max(due, Math.min(computed, 20));
}

export function median(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

/** The calls timed in this run of a work, in milliseconds: one for each window cut and each story told. */
export interface Timing {
  readonly cut: readonly number[];
  readonly write: readonly number[];
}

function jsonIn(answer: string): unknown {
  const match = /\{[\s\S]*\}/.exec(answer);
  if (!match) return undefined;
  try {
    return JSON.parse(match[0]) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * Which story to write next: one the listener asked for, then the first few of a work still being cut,
 * then the rest in order. A story the model has failed on waits behind those it has not.
 */
export function nextStory(work: Pick<Work, "stories" | "cutTo">, wanted: readonly number[] = []): number {
  const open = (index: number) => work.stories[index] !== undefined && work.stories[index]?.spoken === undefined;
  const asked = wanted.find(open);
  if (asked !== undefined) return asked;
  let best = -1;
  const limit = work.cutTo === null ? work.stories.length : Math.min(EARLY, work.stories.length);
  for (let index = 0; index < limit; index += 1) {
    if (!open(index)) continue;
    if (best < 0 || (work.stories[index]?.fails ?? 0) < (work.stories[best]?.fails ?? 0)) best = index;
  }
  return best;
}

/** Where a work stands, in numbers and in one sentence. */
export function progressOf(work: Work, now = Date.now(), model: { readonly state: string } = work.byAgent ? { state: "ok" } : modelStatus(now), timing?: Timing): WorkProgress {
  return { ...progressBare(work, now, model, timing), stages: stagesOf(work) };
}

/** Getting a text takes a few seconds. After this long the reader is told that it is slow. */
const SLOW_MS = 15_000;
/** When each work's text began to be fetched in this run. A second try counts from its own start. */
const readingSince = new Map<string, number>();

/** What getting the text of a work is called, while it is being done and once it is. */
export function readingStep(work: Pick<Work, "kind" | "origin">): { readonly doing: string; readonly done: string } {
  if (work.kind === "video") return { doing: "Getting the transcript", done: "Transcript ready" };
  if (!/^https?:\/\//i.test(work.origin)) return { doing: "Reading the file", done: "File read" };
  if (work.kind === "article") return { doing: "Getting the page", done: "Page ready" };
  // A passage selected on a page keeps the page's address, and is neither a page nor a file.
  if (work.kind === "file") return { doing: "Reading the text", done: "Text ready" };
  return { doing: "Getting the file", done: "File read" };
}

/** The stages a work goes through, for a line that shows them all. */
export function stagesOf(work: Work): NonNullable<WorkProgress["stages"]> {
  const stories = work.stories.length;
  const written = work.stories.filter((story) => story.spoken !== undefined).length;
  const read = work.status !== "reading" && work.units > 0;
  const cut = read && work.cutTo === null;
  const told = cut && stories > 0 && written === stories;
  const groups = studyGroups(work);
  const asked = groups.filter((group) => ((group.part < 0 ? work.studied : work.parts?.[group.part]?.studied) ?? 0) >= STUDY_V).length;
  const resting = work.status === "original";
  const state = (done: boolean, doing: boolean) => (done ? ("done" as const) : doing ? ("doing" as const) : ("todo" as const));
  const share = work.units > 0 && work.cutTo !== null ? Math.round((work.cutTo / work.units) * 100) : 0;
  return [
    { name: read ? readingStep(work).done : readingStep(work).doing, state: state(read, !read && work.status !== "error") },
    { name: cut || !read ? "Finding the stories" : `Finding the stories ${share}%`, state: state(cut, read && !resting) },
    { name: !read || stories === 0 || told ? "Retelling" : `Retelling ${written} of ${stories}`, state: state(told, read && stories > 0 && !resting) },
    ...(groups.length > 0 || !cut ? [{ name: groups.length > 1 && told && asked < groups.length ? `Questions ${asked} of ${groups.length}` : "Questions", state: state(cut && groups.length > 0 && asked === groups.length, told) }] : []),
  ];
}

const shown = new Map<string, { at: number; seconds: number }>();

function progressBare(work: Work, now: number, model: { readonly state: string }, timing: Timing | undefined): WorkProgress {
  const stories = work.stories.length;
  const written = work.stories.filter((story) => story.spoken !== undefined).length;
  const cutPace = work.pace?.cut ?? PACE.cut;
  const writePace = work.pace?.write ?? PACE.write;
  const cutTo = work.cutTo ?? work.units;
  const cutting = work.cutTo !== null;
  const share = work.units > 0 ? cutTo / work.units : 0;
  const fraction = work.units === 0 ? 0.01 : cutting ? 0.03 + 0.22 * share : stories > 0 ? 0.25 + 0.75 * (written / stories) : 0.25;
  // While the text is still being cut, the stories to come are guessed from those already made.
  const perStory = stories > 0 && cutTo > 0 ? cutTo / stories : 9;
  const toWrite = Math.max(0, (cutting ? Math.round(work.units / perStory) : stories) - written);
  const secondsLeft = Math.round(((work.units - cutTo) * cutPace + toWrite * writePace) / 1000);
  const where = cutting ? { done: cutTo, total: work.units } : { done: written, total: stories };
  const round = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;
  const found = `${stories} ${stories === 1 ? "story" : "stories"} found`;
  const have = cutting && cutTo === 0 && stories === 0 ? `${readingStep(work).done}. Finding the stories in it` : cutting ? `Finding the stories: ${Math.round(share * 100)}% of the text read, ${found}` : `Retelling the stories: ${written} of ${stories}`;
  // What can be heard while it waits: the stories already told, and the rest in the original words.
  const meanwhile = written > 0 ? "What is ready can be heard now, and the rest in its original words." : "It can be heard now in its original words.";
  switch (work.status) {
    case "reading": {
      const { doing } = readingStep(work);
      const slow = now - (readingSince.get(work.id) ?? work.addedAt) >= SLOW_MS;
      return { stage: "reading", done: 0, total: 0, fraction: 0.01, ...(slow ? { slow } : {}), detail: slow ? `${doing}. This is taking longer than usual.` : doing };
    }
    case "original":
      return { stage: "original", done: written, total: stories, fraction: 1, detail: stories === 0 ? `${readingStep(work).done}. It plays in its original words` : `${written} of ${stories} stories retold. The rest plays in its original words` };
    case "ready":
      return { stage: "done", done: stories, total: stories, fraction: 1, detail: `${stories} ${stories === 1 ? "story" : "stories"}` };
    case "error":
      return { stage: "error", ...where, fraction: round(fraction), detail: work.error ?? "Could not finish this" };
    case "paused": {
      const minutes = work.retryAt ? Math.max(1, Math.round((work.retryAt - now) / 60_000)) : 0;
      const again = minutes ? ` It tries again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.` : "";
      return { stage: "paused", ...where, fraction: round(fraction), waiting: true, detail: `${work.error ?? "The model did not answer."}${again} ${have}. ${meanwhile}` };
    }
    default: {
      // A work in its turn while the model is known to be away says so, and gives no time it cannot keep.
      const away = model.state === "limited" || model.state === "signed-out";
      const stage = cutting ? "cutting" : "writing";
      if (away) return { stage, ...where, fraction: round(fraction), waiting: true, detail: `Waiting for the model. ${have}. ${meanwhile}` };
      if (!timing) return { stage, ...where, fraction: round(fraction), secondsLeft, detail: have };
      // In a run, the time left comes from the calls timed in this run, and is not given before three of them.
      const perWrite = median(timing.write) ?? median(timing.cut);
      if (timing.cut.length + timing.write.length < 3 || perWrite === undefined) return { stage, ...where, fraction: round(fraction), estimating: true, detail: have };
      const perCut = median(timing.cut) ?? perWrite;
      const windows = cutting ? Math.max(1, Math.ceil(((1 - share) * work.chars) / WINDOW_CHARS)) : 0;
      const groups = studyGroups(work);
      const extras = (cutting || !work.outlined ? 1 : 0) + (cutting ? Math.ceil(toWrite / 9) : groups.filter((group) => ((group.part < 0 ? work.studied : work.parts?.[group.part]?.studied) ?? 0) < STUDY_V).length);
      const computed = Math.round((windows * perCut + (toWrite + extras) * perWrite) / 1000);
      const steady = steadyLeft(shown.get(work.id), computed, now);
      if (steady !== (shown.get(work.id)?.seconds ?? -1) || !shown.has(work.id)) shown.set(work.id, { at: now, seconds: steady });
      return { stage, ...where, fraction: round(fraction), secondsLeft: steady, detail: have };
    }
  }
}

/** How long a run of text takes to hear in its original words. */
export function originalSeconds(chars: number): number {
  return Math.max(5, Math.round(chars / CHARS_PER_SECOND));
}

function spokenSeconds(spoken: string): number {
  return Math.max(10, Math.round(spoken.split(/\s+/).length / WORDS_PER_SECOND));
}

/**
 * One length for a work, whoever asks: the stories already told at their real length, and the rest
 * guessed from how much shorter the told ones came out than their passages.
 */
export function lengthsOf(work: Pick<Work, "stories" | "chars" | "cutTo" | "units">): { readonly retoldSeconds: number; readonly retoldEstimated: boolean; readonly originalSeconds: number } {
  const told = work.stories.filter((story) => story.spoken !== undefined);
  const toldSeconds = told.reduce((sum, story) => sum + (story.seconds ?? 0), 0);
  const toldChars = told.reduce((sum, story) => sum + story.chars, 0);
  // Seconds of telling for each character of passage. Before anything is told, a telling runs to about a third.
  const rate = toldChars > 0 && toldSeconds > 0 ? toldSeconds / toldChars : 0.36 / CHARS_PER_SECOND;
  const untoldChars = work.stories.filter((story) => story.spoken === undefined).reduce((sum, story) => sum + story.chars, 0);
  const cutChars = work.stories.reduce((sum, story) => sum + story.chars, 0);
  // Text not yet cut is counted whole. Some of it will turn out to be front matter and be left out.
  const uncutChars = work.cutTo === null || work.units === 0 ? 0 : Math.max(0, Math.round(work.chars * (1 - work.cutTo / work.units)));
  const estimated = untoldChars + uncutChars > 0;
  return {
    retoldSeconds: Math.round(toldSeconds + (untoldChars + uncutChars) * rate),
    retoldEstimated: estimated,
    originalSeconds: originalSeconds(cutChars + uncutChars),
  };
}

/** The text not yet cut into stories, in even runs that can be heard as they are. */
export function roughOf(work: Pick<Work, "cutTo" | "units">, units: readonly string[]): RoughPassage[] {
  if (work.cutTo === null || units.length === 0) return [];
  const rough: RoughPassage[] = [];
  for (let from = work.cutTo; from < units.length; from += ROUGH_UNITS) {
    const to = Math.min(units.length - 1, from + ROUGH_UNITS - 1);
    const chars = passageOf(units, { from, to }).length;
    const opening = (units[from] ?? "").split(/(?<=[.!?])\s/)[0] ?? "";
    const title = opening.length > 70 ? `${opening.slice(0, 68).replace(/\s+\S*$/, "")}…` : opening || `Passage ${rough.length + 1}`;
    rough.push({ n: rough.length, from, to, title, label: `Passage ${rough.length + 1}`, chars, seconds: originalSeconds(chars) });
  }
  return rough;
}

/**
 * What retelling the rest of a work would ask of the model: how many calls, and how many tokens in and out. Worked out
 * from the length of the text and how works of every size have really been cut, so it is a guess and is shown as one.
 * Visuals, thinking and second tries come on top.
 */
export function retellEstimate(work: Pick<Work, "stories" | "chars" | "cutTo" | "units" | "outlined">): { readonly calls: number; readonly tokens: number } {
  const left = work.cutTo === null || work.units === 0 ? 0 : work.chars * (1 - work.cutTo / work.units);
  const untold = work.stories.filter((story) => story.spoken === undefined);
  const fresh = left > 0 ? Math.max(1, Math.round(left / STORY_CHARS)) : 0;
  const tell = untold.length + fresh;
  const all = work.stories.length + fresh;
  const windows = Math.ceil(left / WINDOW_CHARS);
  const outline = all >= OVERVIEW_MIN && !work.outlined ? 1 : 0;
  const study = Math.ceil(tell / 7);
  const passages = left + untold.reduce((sum, story) => sum + story.chars, 0);
  // Every text is read to be cut and again to be told. The rest is the instructions, the tellings and the questions.
  const tokens = (left + passages) / 4 + windows * 600 + fresh * 70 + tell * (900 + 570) + outline * all * 155 + study * (350 + 450) + tell * 430;
  const digits = tokens >= 100_000 ? 10_000 : 1_000;
  return { calls: windows + tell + outline + study, tokens: Math.max(digits, Math.round(tokens / digits) * digits) };
}

/** A work without the text of its stories, for the list. */
export function summaryOf(work: Work, now = Date.now()): Record<string, unknown> {
  const written = work.stories.filter((story) => story.spoken !== undefined);
  return {
    id: work.id,
    title: work.title,
    ...(work.author ? { author: work.author } : {}),
    kind: work.kind,
    origin: work.origin,
    addedAt: work.addedAt,
    status: work.status,
    ...(work.error ? { error: work.error } : {}),
    ...(work.status === "paused" && work.retryAt ? { retryAt: work.retryAt } : {}),
    ...(work.status === "original" ? { retell: retellEstimate(work) } : {}),
    // The text not in stories yet, in runs that play as they are (roughOf).
    passages: work.cutTo === null ? 0 : Math.ceil((work.units - work.cutTo) / ROUGH_UNITS),
    cut: work.units > 0 ? (work.cutTo === null ? 1 : work.cutTo / work.units) : 0,
    stories: work.stories.length,
    written: written.length,
    seconds: written.reduce((sum, story) => sum + (story.seconds ?? 0), 0),
    ...lengthsOf(work),
    partCount: work.parts?.length ?? 0,
    progress: progressOf(work, now, modelStatus(now), working.has(work.id) ? timings.get(work.id) : undefined),
  };
}

/** A work as its page needs it: the summary, every story, how they are grouped, and the text still uncut. */
export function detailOf(work: Work, now = Date.now(), units: readonly string[] = [], drawn?: ReadonlySet<string>): Record<string, unknown> {
  const mark = (story: WorkStory): { visuals?: "ready" | "making" } => {
    if (!drawn || story.spoken === undefined || story.plain) return {};
    const key = visualsKey(story.spoken);
    return drawn.has(key) ? { visuals: "ready" } : warming.has(key) ? { visuals: "making" } : {};
  };
  return {
    ...summaryOf(work, now),
    stories: work.stories.map((story) => ({ ...story, originalSeconds: originalSeconds(story.chars), ...mark(story) })),
    ...(work.questions ? { questions: work.questions } : {}),
    parts: work.parts ?? [],
    ...(work.overview ? { overview: work.overview } : {}),
    rough: roughOf(work, units),
  };
}

/** A title made from a file name or the tail of an address: no extension, no dashes, words capitalised. */
export function titleFromName(name: string): string {
  const base = name
    .replace(/\.[a-z][a-z0-9]{1,4}$/i, "")
    .replace(/[_+]+|-+|%20/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!base) return "";
  // A name already written with capitals and spaces is left as its owner wrote it.
  if (/[A-Z]/.test(base) && /\s/.test(name.replace(/\.[a-z][a-z0-9]{1,4}$/i, "")) && !/[_-]/.test(name)) return base;
  const small = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "in", "of", "on", "or", "the", "to", "with"]);
  return base
    .split(" ")
    .map((word, index) => (index > 0 && small.has(word.toLowerCase()) ? word.toLowerCase() : /^[a-z]/.test(word) ? `${word[0]?.toUpperCase()}${word.slice(1)}` : word))
    .join(" ");
}

/** Whether a title read out of a file's own data is one a person would have given it. */
export function saneTitle(title: string): boolean {
  const clean = title.replace(/\s+/g, " ").trim();
  if (clean.length < 3 || clean.length > 160) return false;
  if (/\.(pdf|docx?|indd|qxd|pages|tex|epub)$|^untitled|^microsoft word|^document\d*$|^\d+$|^[\w-]+\.(?:indd|qxd)/i.test(clean)) return false;
  // A run with no spaces and digits or underscores in it is a file's name, not a title.
  if (!/\s/.test(clean) && /[_\d]/.test(clean)) return false;
  return /[a-z]/i.test(clean);
}

/** A line near the top that reads like a title: short, no full stop, set apart from the prose. */
export function headingIn(text: string): string {
  for (const block of text.slice(0, 3_000).split(/\n\s*\n/).slice(0, 6)) {
    const line = block.replace(/^#+\s*/, "").replace(/\s+/g, " ").trim();
    if (line.length >= 4 && line.length <= 90 && line.split(" ").length <= 14 && !/[.!?:;,]$/.test(line) && /[a-z]/i.test(line) && !/^(chapter|contents|table of contents|copyright|page)\b/i.test(line)) return line;
    if (line.length > 0) break;
  }
  return "";
}

/** What kind of thing an address or a file name is. */
export function kindOf(origin: string): { readonly kind: WorkKind; readonly reader: "youtube" | "pdf" | "epub" | "docx" | "text" | "html" | "page" } {
  if (/^https?:\/\//i.test(origin)) {
    if (/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch|shorts|live|embed)|youtu\.be\/)/i.test(origin)) return { kind: "video", reader: "youtube" };
    if (/\.pdf(?:[?#]|$)/i.test(origin)) return { kind: "book", reader: "pdf" };
    if (/\.epub(?:[?#]|$)/i.test(origin)) return { kind: "book", reader: "epub" };
    return { kind: "article", reader: "page" };
  }
  const ext = path.extname(origin).toLowerCase();
  if (ext === ".pdf") return { kind: "book", reader: "pdf" };
  if (ext === ".epub") return { kind: "book", reader: "epub" };
  if (ext === ".docx") return { kind: "file", reader: "docx" };
  if (ext === ".html" || ext === ".htm") return { kind: "file", reader: "html" };
  return { kind: "file", reader: "text" };
}

/** A video's transcript as plain text, or nothing when it has none. A followed channel's uploads are spoken from it. */
export async function videoTranscript(url: string): Promise<string | undefined> {
  const id = youtubeId(url);
  if (!id) return undefined;
  try {
    const found = await extract("youtube", id);
    return found.text.trim() || undefined;
  } catch {
    return undefined;
  }
}

export function youtubeId(url: string): string | undefined {
  return /(?:youtu\.be\/|[?&]v=|\/(?:shorts|live|embed)\/)([A-Za-z0-9_-]{11})/.exec(url)?.[1];
}

function libraryRoot(root: string): string {
  return path.join(root, "library");
}

function workPath(root: string, id: string): string {
  return path.join(libraryRoot(root), id, "work.json");
}

function unitsPath(root: string, id: string): string {
  return path.join(libraryRoot(root), id, "units.json");
}

export async function listWorks(root = agentDirectory()): Promise<readonly Work[]> {
  let names: string[];
  try {
    names = await readdir(libraryRoot(root));
  } catch {
    return [];
  }
  const works = await Promise.all(names.filter((name) => ID.test(name)).map((name) => readWork(name, root)));
  return works.filter((work): work is Work => work !== undefined).sort((left, right) => right.addedAt - left.addedAt);
}

export async function readWork(id: string, root = agentDirectory()): Promise<Work | undefined> {
  if (!ID.test(id)) return undefined;
  try {
    const value = JSON.parse(await readFile(workPath(root, id), "utf8")) as unknown;
    return isRecord(value) && typeof value.id === "string" && Array.isArray(value.stories) ? (value as unknown as Work) : undefined;
  } catch {
    return undefined;
  }
}

export async function readUnits(id: string, root = agentDirectory()): Promise<readonly string[]> {
  try {
    const value = JSON.parse(await readFile(unitsPath(root, id), "utf8")) as unknown;
    return Array.isArray(value) ? value.filter((unit): unit is string => typeof unit === "string") : [];
  } catch {
    return [];
  }
}

/** The original words of one story, for whoever would rather hear the text itself. */
export async function readPassage(id: string, index: number, root = agentDirectory()): Promise<string | undefined> {
  const work = await readWork(id, root);
  const story = work?.stories[index];
  if (!story) return undefined;
  return passageOf(await readUnits(id, root), story);
}

/** The original words of a run of units, for text that has not been cut into stories yet. */
export async function readPassageRange(id: string, from: number, to: number, root = agentDirectory()): Promise<string | undefined> {
  const work = await readWork(id, root);
  if (!work) return undefined;
  const units = await readUnits(id, root);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || from >= units.length) return undefined;
  return passageOf(units, { from, to: Math.min(to, from + 39, units.length - 1) });
}

/** Give a work the title or the author its reader knows it by. */
export async function renameWork(id: string, input: { readonly title?: string; readonly author?: string }, root = agentDirectory()): Promise<Work> {
  const title = input.title?.replace(/\s+/g, " ").trim();
  const author = input.author?.replace(/\s+/g, " ").trim();
  if (input.title !== undefined && !title) throw new LibraryRequestError("A title cannot be empty");
  const next = await change(id, root, (now) => {
    const { author: _author, ...rest } = now;
    const kept = input.author === undefined ? now.author : author;
    return { ...rest, title: (title ?? now.title).slice(0, 200), ...(kept ? { author: kept.slice(0, 120) } : {}), named: true };
  });
  if (!next) throw new LibraryRequestError("That is not in your library", 404);
  return next;
}

/** Change what one story of a work says or is called. Stories are counted from zero. */
export async function editStory(
  id: string,
  index: number,
  input: { readonly title?: string; readonly about?: string; readonly spoken?: string; readonly takeaway?: string },
  root = agentDirectory(),
): Promise<WorkStory> {
  const clean = (value: string | undefined): string | undefined => value?.replace(/\s+/g, " ").trim() || undefined;
  let edited: WorkStory | undefined;
  const next = await change(id, root, (now) => {
    const story = now.stories[index];
    if (!story) throw new LibraryRequestError("That story is not there", 404);
    const title = clean(input.title);
    const about = clean(input.about);
    const spoken = clean(input.spoken);
    const takeaway = clean(input.takeaway);
    if (spoken && story.spoken === undefined) throw new LibraryRequestError("That story has not been written yet, so there is nothing to replace", 409);
    const { plain, ...rest } = story;
    edited = {
      ...rest,
      ...(plain && !spoken ? { plain } : {}),
      ...(title ? { title: title.slice(0, 200) } : {}),
      ...(about ? { about } : {}),
      ...(spoken ? { spoken, seconds: spokenSeconds(spoken) } : {}),
      ...(takeaway ? { takeaway, tv: STUDY_V } : {}),
    };
    const kept = edited;
    return { ...now, stories: now.stories.map((item, at) => (at === index ? kept : item)) };
  });
  if (!next || !edited) throw new LibraryRequestError("That is not in your library", 404);
  return edited;
}

export interface WrittenStory {
  /** The first and last unit of the text it is told from. */
  readonly from: number;
  readonly to: number;
  readonly title: string;
  readonly about?: string;
  readonly spoken: string;
  readonly takeaway?: string;
}

/**
 * Stories cut and told by an agent outside the program, added after the ones already there.
 * Text between two stories is left out, as front matter and indexes are. `done` says nothing
 * after the last one is worth telling.
 */
export async function writeStories(
  id: string,
  input: {
    readonly stories: readonly WrittenStory[];
    readonly done?: boolean;
    /** Parts name their first story, counted from zero. */
    readonly parts?: readonly { readonly first: number; readonly title: string; readonly about?: string; readonly remember?: readonly string[] }[];
    readonly overview?: unknown;
    readonly by?: string;
  },
  root = agentDirectory(),
): Promise<Work> {
  const units = await readUnits(id, root);
  const flat = (value: string): string => value.replace(/\s+/g, " ").trim();
  const next = await change(id, root, (now) => {
    if (now.status === "reading") throw new LibraryRequestError("The text is still being read. Try again in a moment.", 409);
    let at = now.cutTo;
    const added = input.stories.map((item): WorkStory => {
      if (at === null) throw new LibraryRequestError("The whole of this text is already in stories. Change one with edit_work_story.", 409);
      if (item.from < at || item.to < item.from || item.to >= units.length) throw new LibraryRequestError(`A story must run from unit ${at} or later to at most ${units.length - 1}, in the order of the text`);
      at = item.to + 1 >= units.length ? null : item.to + 1;
      const spoken = item.spoken.replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim();
      if (!spoken || !flat(item.title)) throw new LibraryRequestError("A story needs a title and its words");
      return {
        id: createHash("sha256").update(`${id}:${item.from}:${item.to}`).digest("hex").slice(0, 10),
        title: flat(item.title).slice(0, 200),
        about: flat(item.about ?? ""),
        from: item.from,
        to: item.to,
        chars: passageOf(units, item).length,
        spoken,
        seconds: spokenSeconds(spoken),
        ...(item.takeaway ? { takeaway: flat(item.takeaway).slice(0, 220), tv: STUDY_V } : {}),
        ...(input.by ? { model: input.by } : {}),
      };
    });
    const stories = [...now.stories, ...added];
    const cutTo = input.done ? null : at;
    const parts = input.parts ? parseParts(JSON.stringify({ parts: input.parts }), 0, stories.length) : undefined;
    const overview = input.overview ? parseOverview(JSON.stringify(input.overview)) : undefined;
    const whole = cutTo === null && stories.every((story) => story.spoken !== undefined);
    return {
      ...withoutPause(now),
      byAgent: true,
      stories,
      cutTo,
      status: whole ? "ready" : cutTo === null ? "writing" : "cutting",
      pauses: 0,
      ...(parts ? { parts } : {}),
      ...(overview ? { overview } : {}),
      ...(parts || overview ? { outlined: true } : {}),
    };
  });
  if (!next) throw new LibraryRequestError("That is not in your library", 404);
  clearTimeout(timers.get(id));
  timers.delete(id);
  return next;
}

export async function removeWork(id: string, root = agentDirectory()): Promise<Work> {
  const work = await readWork(id, root);
  if (!work) throw new LibraryRequestError("That is not in your library", 404);
  removed.add(id);
  claimed.delete(`${root}:${id}`);
  wanted.delete(id);
  clearTimeout(timers.get(id));
  timers.delete(id);
  await rm(path.join(libraryRoot(root), id), { recursive: true, force: true });
  return work;
}

const working = new Set<string>();
/** Works asked for again while their last run was ending. */
const rerun = new Set<string>();
/** The calls timed for each work in this run of the program. */
const timings = new Map<string, { cut: number[]; write: number[] }>();
/** Where each work's listener last was. */
const listening = new Map<string, number>();
/** Texts whose visuals are in the line to be drawn. */
const warming = new Set<string>();

function timed(id: string, kind: "cut" | "write", ms: number): void {
  const timing = timings.get(id) ?? { cut: [], write: [] };
  timing[kind].push(ms);
  if (timing[kind].length > 24) timing[kind].shift();
  timings.set(id, timing);
}

/** The keys of every text that has its visuals drawn. One listing serves a whole work. */
export async function drawnKeys(root = agentDirectory()): Promise<ReadonlySet<string>> {
  const names = await readdir(path.join(root, "visuals")).catch(() => [] as string[]);
  return new Set(names.filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5)));
}

/** Draw the visuals for a few stories from here on, behind everything else the model is doing. */
function warmFrom(work: Work, from: number, units: readonly string[], root: string): void {
  if (root !== agentDirectory()) return;
  for (let index = from; index < Math.min(work.stories.length, from + DRAW_AHEAD + 1); index += 1) {
    const story = work.stories[index];
    if (!story || story.spoken === undefined || story.plain) continue;
    const key = visualsKey(story.spoken);
    if (warming.has(key)) continue;
    warming.add(key);
    const context = units.length > 0 ? [passageOf(units, story).slice(0, 6_000)] : [];
    void warmVisuals(story.spoken, context, story.title, root)
      .catch(() => undefined)
      .finally(() => warming.delete(key));
  }
}
const reading = new Set<string>();
/** Ids given out in this run, so two things added at the same moment under one name never share a folder. */
const claimed = new Set<string>();
const removed = new Set<string>();
/** Stories the listener is about to hear, by work. They are written before anything else. */
const wanted = new Map<string, number[]>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const locks = new Map<string, Promise<unknown>>();

/**
 * One change to a work's file at a time. The file is read again inside the change, because
 * the model takes a while and the reader may have removed the work or asked for a story meanwhile.
 */
function change(id: string, root: string, make: (work: Work) => Work | undefined): Promise<Work | undefined> {
  const run = (locks.get(`${root}:${id}`) ?? Promise.resolve()).then(async () => {
    const work = await readWork(id, root);
    if (!work || removed.has(id)) return undefined;
    const next = make(work);
    if (!next) return work;
    await writeJson(workPath(root, id), next);
    return next;
  });
  locks.set(
    `${root}:${id}`,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

/**
 * Bring in what is at an address: a page, a video, or a file. The answer comes at once,
 * with the work still being read; fetching it and reading its text happen afterwards.
 * A title the browser already had names it until its own is read.
 */
export async function addFromAddress(input: string, root = agentDirectory(), pageTitle = ""): Promise<Work> {
  const address = /^https?:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new LibraryRequestError("That is not an address");
  }
  if (!url.hostname.includes(".")) throw new LibraryRequestError("That is not an address");
  const { kind, reader } = kindOf(url.toString());
  if (reader === "youtube" && !youtubeId(url.toString())) throw new LibraryRequestError("That video address could not be read");
  // The same address saved again is the work already here, not a second copy cut and told again.
  // One that could not be read is tried afresh.
  const key = sameAddressKey(url.toString());
  const already = (await listWorks(root)).find((work) => isSavedPage(work) && sameAddressKey(work.origin) === key);
  if (already && already.status !== "error") return already;
  if (already) await removeWork(already.id, root);
  let last = url.pathname.split("/").filter(Boolean).pop() ?? "";
  try {
    last = decodeURIComponent(last);
  } catch {
    // An address that is not well formed keeps its tail as it is.
  }
  const tail = titleFromName(last);
  const host = url.hostname.replace(/^www\./, "");
  const seen = reader === "youtube" ? videoPageTitle(pageTitle) : pageTitle.replace(/\s+/g, " ").trim();
  const title = seen || (reader === "youtube" ? "A video" : tail.length > 3 ? tail : host);
  const work = await saveStub({ title, kind, origin: url.toString() }, root);
  startReading(work.id, root);
  return work;
}

/** A video's title from its page's: without the count of notifications before it and the site's name after it. */
export function videoPageTitle(title: string): string {
  const clean = title.replace(/\s+/g, " ").trim().replace(/^\(\d+\+?\)\s*/, "").replace(/\s+[-–—]\s+YouTube$/i, "").trim();
  return /^youtube$/i.test(clean) ? "" : clean;
}

/**
 * An X post's page read as text carries the site around it: the sidebar, the footer, the counts under each post and
 * the name, handle and date over each one. Only what was written is kept, so the post's own words read cleanly.
 */
export function postText(text: string): string {
  return text
    .replace(/Relevant people[\s\S]*?© \d{4} X Corp\.?/g, " ")
    .replace(/Log in or sign up for X[\s\S]*?Log in with username or email/g, " ")
    .replace(/(?:Post )?Log in Sign up/g, " ")
    .replace(/[^\n"]{1,60} on X: "[^"]{0,300}"/g, " ")
    .replace(/\b(?:Conversation|New to X\?|Sign up now to get your own personalized timeline!|Trending now)\b/g, " ")
    .replace(/ · [\d.,]+[KM]? Views\b/g, " ")
    .replace(/\b(?:What[’']s happening|Show more|View media|Show replies|Show this thread|Translate post|Quote|Read \d+ replies)\b/g, " ")
    .replace(/(?:Terms of Service|Privacy Policy|Cookie Policy|Accessibility|Ads info)(?: · [A-Za-z ]+)*/g, " ")
    .replace(/\d{1,2}:\d{2} [AP]M · [A-Z][a-z]{2} \d{1,2}, \d{4}(?: · [\d.,]+[KM]? Views)?/g, " ")
    .replace(/(?:^|\s)(?:[A-Z][\w.'’-]*\s){0,3}@\w{1,15}(?: · )? ?(?:[A-Z][a-z]{2} \d{1,2}(?:, \d{4})?|\d{1,2}[hm])\b/g, " ")
    .replace(/(?:^|\s)(?:[\d.,]+[KM]?\s+){2,}[\d.,]+[KM]?(?=\s|$)/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .trim();
}

/** How many links one import brings in. Each is cut and retold by the model, so a whole Pocket export is not. */
export const IMPORT_LIMIT = 25;

/**
 * The links in an export from another reading app (Pocket, Instapaper, Readwise, Matter, Omnivore): a CSV, or any
 * text, with one saved page per line. The first address on each line is taken, in the file's order, once each.
 */
export function linksIn(text: string): string[] {
  const seen = new Set<string>();
  const links: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const found = /https?:\/\/[^\s",<>]+/.exec(line)?.[0]?.replace(/[).;]+$/, "");
    if (!found) continue;
    const key = sameAddressKey(found);
    if (seen.has(key)) continue;
    seen.add(key);
    links.push(found);
  }
  return links;
}

/** Brings in the links of an export: what is already here is skipped, and only the first IMPORT_LIMIT new ones are added. */
export async function importLinks(text: string, root = agentDirectory()): Promise<{ readonly added: number; readonly already: number; readonly left: number }> {
  const links = linksIn(text);
  if (links.length === 0) throw new LibraryRequestError("No links were found in that file. Export your saved items as a CSV and add that.");
  const have = new Set((await listWorks(root)).filter((work) => work.status !== "error" && isSavedPage(work)).map((work) => sameAddressKey(work.origin)));
  const fresh = links.filter((link) => !have.has(sameAddressKey(link)));
  let added = 0;
  for (const link of fresh.slice(0, IMPORT_LIMIT)) {
    try {
      await addFromAddress(link, root);
      added += 1;
    } catch {
      // An address this app cannot take is passed over; the rest still come in.
    }
  }
  return { added, already: links.length - fresh.length, left: Math.max(0, fresh.length - IMPORT_LIMIT) };
}

/** A work that is the page at its address. A selection saved from a page keeps the page's address, but is a note, not the page. */
function isSavedPage(work: Work): boolean {
  return /^https?:\/\//i.test(work.origin) && work.kind !== "file";
}

/** An address as it identifies what it points at: no fragment, no tracking parameters, no trailing slash, and the same video however its address is written. */
export function sameAddressKey(address: string): string {
  const video = youtubeId(address);
  if (video) return `youtube:${video}`;
  try {
    const url = new URL(address);
    url.hash = "";
    for (const name of [...url.searchParams.keys()]) if (/^(?:utm_|fbclid$|gclid$|ref$|ref_src$|s$|t$|si$)/i.test(name)) url.searchParams.delete(name);
    url.hostname = url.hostname.replace(/^(?:www|m|mobile)\./, "").replace(/^twitter\.com$/, "x.com");
    return `${url.hostname}${url.pathname.replace(/\/+$/, "")}${url.search}`.toLowerCase();
  } catch {
    return address.trim().toLowerCase();
  }
}

/**
 * Bring in a page as the reader's browser shows it, from the clipper: its address and its HTML. Reading what the
 * browser already has gets past a paywall or a login the program's own fetch would meet. The same address saved
 * again is the work already here.
 */
export async function addPage(input: { readonly url: string; readonly title?: string; readonly html: string }, root = agentDirectory()): Promise<{ readonly work: Work; readonly existing: boolean }> {
  let url: URL;
  try {
    url = new URL(input.url);
  } catch {
    throw new LibraryRequestError("That is not an address");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new LibraryRequestError("Only a web page can be saved.");
  const key = sameAddressKey(url.toString());
  const already = (await listWorks(root)).find((work) => isSavedPage(work) && sameAddressKey(work.origin) === key);
  if (already && already.status !== "error") return { work: already, existing: true };
  if (already) await removeWork(already.id, root);
  // A video is read from its transcript, not from its page.
  if (kindOf(url.toString()).reader === "youtube" || !input.html.trim()) return { work: await addFromAddress(url.toString(), root, input.title ?? ""), existing: false };
  const bytes = Buffer.from(input.html, "utf8");
  if (bytes.length > FILE_LIMIT) throw new LibraryRequestError("That page is too large to save.");
  const title = (input.title ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || url.hostname.replace(/^www\./, "");
  const work = await saveStub({ title, kind: "article", origin: url.toString() }, root);
  await writeFile(path.join(libraryRoot(root), work.id, "source.html"), bytes);
  startReading(work.id, root);
  return { work, existing: false };
}

/** Bring in a passage the reader selected on a page, as a note of its own that names where it came from. */
export async function addSelection(input: { readonly url: string; readonly title?: string; readonly text: string }, root = agentDirectory()): Promise<Work> {
  const text = input.text.trim();
  if (text.length < 20) throw new LibraryRequestError("Select a little more than that.");
  const from = (input.title ?? "").trim() || (() => {
    try {
      return new URL(input.url).hostname.replace(/^www\./, "");
    } catch {
      return "a page";
    }
  })();
  return addFile(`From ${from.slice(0, 80)}.txt`, Buffer.from(`${text}\n`, "utf8"), root, input.url);
}

/** Bring in a file the reader chose: a PDF, an EPUB, a Word document, or plain text. */
export async function addFile(name: string, bytes: Buffer, root = agentDirectory(), origin = name): Promise<Work> {
  if (bytes.length === 0) throw new LibraryRequestError("That file is empty");
  if (bytes.length > FILE_LIMIT) throw new LibraryRequestError("That file is too large. The limit is 80 MB.");
  const { reader } = kindOf(name);
  const parsed = reader === "pdf" || reader === "epub" || reader === "docx";
  if (!parsed && bytes.includes(0)) throw new LibraryRequestError("That kind of file cannot be read. Try a PDF, an EPUB, a Word document, or plain text.");
  const base = titleFromName(path.basename(name)) || "A file";
  const work = await saveStub({ title: base, kind: reader === "pdf" || reader === "epub" ? "book" : "file", origin }, root);
  // The file is kept beside the work until its text has been read, so a restart can read it again.
  await writeFile(path.join(libraryRoot(root), work.id, `source${parsed ? `.${reader}` : reader === "html" ? ".html" : ".txt"}`), bytes);
  startReading(work.id, root);
  return work;
}

async function saveStub(input: { readonly title: string; readonly kind: WorkKind; readonly origin: string }, root: string): Promise<Work> {
  const taken = new Set((await listWorks(root)).map((work) => work.id));
  const stem =
    input.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)
      .replace(/-+$/, "") || "work";
  let id = stem;
  for (let n = 2; taken.has(id) || reading.has(id) || claimed.has(`${root}:${id}`); n += 1) id = `${stem}-${n}`;
  claimed.add(`${root}:${id}`);
  const work: Work = { id, title: input.title.slice(0, 200), kind: input.kind, origin: input.origin, addedAt: Date.now(), status: "reading", units: 0, chars: 0, cutTo: 0, stories: [] };
  removed.delete(id);
  await writeJson(workPath(root, id), work);
  return work;
}

/** Read the text of a work that has just been brought in, then hand it on to be cut. */
function startReading(id: string, root: string): void {
  if (reading.has(id)) return;
  reading.add(id);
  readingSince.set(id, Date.now());
  void (async () => {
    try {
      const work = await readWork(id, root);
      if (!work || work.status !== "reading") return;
      const found = await readSource(work, root);
      const units = unitsFrom(found.text);
      const chars = units.reduce((sum, unit) => sum + unit.length, 0);
      const kind = found.kind ?? work.kind;
      // A note of a few lines is worth hearing. A page that gives almost nothing is a login wall or a page of links.
      const page = /^https?:\/\//i.test(work.origin) && kind !== "file" && kind !== "book";
      if (chars < (page ? 400 : 20)) {
        throw new LibraryRequestError(
          kind === "video"
            ? chars > 0
              ? "That video's transcript is only a few words long, too little to retell."
              : "That video has no transcript to read."
            : /\.pdf$/i.test(work.origin) || /pdf/i.test(work.origin)
              ? "No text could be read from that PDF. A scanned PDF is pictures of pages and has no text in it."
              : page
                ? "That page gave almost no text. It may be behind a login, or be a page of links."
                : "That file has no text in it.",
        );
      }
      if (removed.has(id)) return;
      await writeJson(unitsPath(root, id), units);
      const mode = await readRetelling(root);
      const next = await change(id, root, (now) => ({
        ...now,
        // The file's own title when it has a real one, else a heading at the top of a plain text, else its name.
        title: now.named ? now.title : ((found.title && saneTitle(found.title) ? found.title.replace(/\s+/g, " ").trim() : "") || (found.heading ?? "") || now.title).slice(0, 200),
        ...(found.author ? { author: found.author.slice(0, 120) } : {}),
        // A long document is a book whatever it was saved as.
        kind: kind === "file" || kind === "book" ? (chars >= 60_000 ? "book" : "file") : kind,
        status: mode === "all" || (mode === "chosen" && now.chosen) ? "cutting" : "original",
        units: units.length,
        chars,
        cutTo: 0,
      }));
      await dropSource(id, root);
      if (next?.status === "cutting") startWork(id, root);
    } catch (error: unknown) {
      const message = error instanceof LibraryRequestError ? error.message : "This could not be read.";
      // A page is fetched afresh by the next try. A file exists nowhere else, so it stays for it.
      const failed = await readWork(id, root).catch(() => undefined);
      if (failed && isSavedPage(failed)) await dropSource(id, root).catch(() => undefined);
      // Free before the failure is seen, so a press on Try again finds nothing in its way.
      reading.delete(id);
      await change(id, root, (now) => ({ ...now, status: "error", error: message })).catch(() => undefined);
    } finally {
      reading.delete(id);
      readingSince.delete(id);
    }
  })();
}

async function sourceFile(id: string, root: string): Promise<string | undefined> {
  const names = await readdir(path.join(libraryRoot(root), id)).catch(() => [] as string[]);
  const name = names.find((item) => /^source\.[a-z]+$/.test(item));
  return name ? path.join(libraryRoot(root), id, name) : undefined;
}

async function dropSource(id: string, root: string): Promise<void> {
  const file = await sourceFile(id, root);
  if (file) await rm(file, { force: true });
}

async function readSource(work: Work, root: string): Promise<{ readonly title?: string; readonly heading?: string; readonly author?: string; readonly kind?: WorkKind; readonly text: string }> {
  let file = await sourceFile(work.id, root);
  if (!file) {
    if (!/^https?:\/\//i.test(work.origin)) throw new LibraryRequestError("The program stopped before this file was read. Add it again.");
    const { kind, reader } = kindOf(work.origin);
    if (reader === "youtube") {
      // The title comes well before the transcript, so the video has its name while it waits, and keeps it if it fails.
      const titled = videoTitle(work.origin).then(async (title) => {
        if (title.title) await change(work.id, root, (now) => (now.named || now.origin !== work.origin ? undefined : { ...now, title: title.title.slice(0, 200), ...(title.author ? { author: title.author.slice(0, 120) } : {}) })).catch(() => undefined);
        return title;
      });
      const [found, title] = await Promise.all([extract("youtube", youtubeId(work.origin) ?? ""), titled]);
      return { ...(title.title ? { title: title.title } : {}), ...(title.author ? { author: title.author } : {}), kind, text: found.text };
    }
    const response = await fetch(work.origin, { signal: AbortSignal.timeout(60_000), headers: { accept: "text/html,application/xhtml+xml,application/pdf,*/*;q=0.8" } }).catch(() => undefined);
    if (!response?.ok) throw new LibraryRequestError("That address did not answer.");
    const type = response.headers.get("content-type") ?? "";
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > FILE_LIMIT) throw new LibraryRequestError("That file is too large. The limit is 80 MB.");
    const ext = type.includes("pdf") || reader === "pdf" ? "pdf" : type.includes("epub") || reader === "epub" ? "epub" : undefined;
    if (!ext) {
      const html = bytes.toString("utf8");
      const title = decodeEntities(/<title[^>]*>([^<]{1,300})<\/title>/i.exec(html)?.[1] ?? "")
        .replace(/\s+/g, " ")
        .trim();
      const host = new URL(work.origin).hostname.replace(/^(?:www|mobile)\./, "");
      const text = host === "x.com" || host === "twitter.com" ? postText(pageText(html)) : pageText(html);
      return { ...(title ? { title } : {}), kind: "article", text };
    }
    file = path.join(libraryRoot(root), work.id, `source.${ext}`);
    await writeFile(file, bytes);
  }
  const ext = path.extname(file).slice(1);
  if (ext === "pdf" || ext === "epub" || ext === "docx") {
    const found = await extract(ext, file);
    return { ...(found.title ? { title: found.title } : {}), ...(found.author ? { author: found.author } : {}), kind: ext === "docx" ? "file" : "book", text: found.text };
  }
  const raw = await readFile(file, "utf8");
  if (ext === "html") {
    const title = decodeEntities(/<title[^>]*>([^<]{1,300})<\/title>/i.exec(raw)?.[1] ?? "")
      .replace(/\s+/g, " ")
      .trim();
    // A page the clipper saved keeps its address, and is an article like one fetched from there.
    if (/^https?:\/\//i.test(work.origin)) {
      const host = new URL(work.origin).hostname.replace(/^(?:www|mobile)\./, "");
      return { ...(title ? { title } : {}), kind: "article", text: host === "x.com" || host === "twitter.com" ? postText(pageText(raw)) : pageText(raw) };
    }
    return { ...(title ? { title } : {}), kind: "file", text: pageText(raw) };
  }
  const heading = headingIn(raw);
  return { ...(heading ? { heading } : {}), kind: "file", text: raw };
}

/**
 * The text of a page. The article finder looks for paragraphs, and an old page set with line breaks has none,
 * so when it finds far less than the page holds, the whole page's text is used.
 */
function pageText(html: string): string {
  const article = extractArticle(html) ?? "";
  const whole = plainArticle(html.replace(/<head\b[\s\S]*?<\/head>/i, " ")) ?? "";
  return article.length >= whole.length * 0.4 ? article : whole;
}

/** Carry on with every work that was not finished when the program last stopped. */
export async function resumeLibrary(root = agentDirectory()): Promise<void> {
  for (const work of await listWorks(root)) {
    // A fresh start is a fresh try: the waits between tries begin short again.
    if (work.pauses) await change(work.id, root, (now) => ({ ...now, pauses: 0 }));
    if (work.status === "reading") startReading(work.id, root);
    // An error on a work whose text was read came from the model, and the model may be back.
    else if (work.status !== "ready" && work.status !== "original" && work.units > 0 && (work.cutTo !== null || work.stories.length > 0)) startWork(work.id, root);
    // A finished work may still be owed its questions.
    else if (work.status === "ready" && nextStudy(work)) startWork(work.id, root);
  }
}

/** Try a paused or failed work again now. */
export async function resumeWork(id: string, root = agentDirectory()): Promise<Work> {
  const work = await readWork(id, root);
  if (!work) throw new LibraryRequestError("That is not in your library", 404);
  if (work.status === "reading") startReading(id, root);
  // Its text was never read, so that is what is tried again.
  else if (work.units === 0) {
    const next = await change(id, root, (now) => ({ ...withoutPause(now), status: "reading" }));
    startReading(id, root);
    return next ?? work;
  }
  // Nothing is being waited for: it plays in its original words until Retell is pressed.
  else if (work.status !== "ready" && !(await mayRetell(work, root))) return (await rest(id, root)) ?? work;
  else if (work.status !== "ready") {
    const next = await change(id, root, (now) => ({ ...withoutPause(now), status: now.cutTo === null ? "writing" : "cutting", pauses: 0 }));
    startWork(id, root);
    return next ?? work;
  }
  return work;
}

/** Whether the model may be asked anything about a work. Read before every call, so a change in Settings holds at once. */
async function mayRetell(work: Work, root: string): Promise<boolean> {
  if (work.status === "original") return false;
  const mode = await readRetelling(root);
  return mode === "all" || (mode === "chosen" && work.chosen === true);
}

/** Leave a work as it is: what was retold stays, and the rest plays in its original words. */
async function rest(id: string, root: string): Promise<Work | undefined> {
  const mode = await readRetelling(root);
  return change(id, root, (now) => {
    // Retell was pressed while this was on its way.
    if (mode === "all" || (mode === "chosen" && now.chosen)) return undefined;
    clearTimeout(timers.get(id));
    timers.delete(id);
    if (now.byAgent || now.units === 0 || now.status === "ready" || now.status === "reading" || now.status === "original") return undefined;
    const whole = now.cutTo === null && now.stories.every((story) => story.spoken !== undefined);
    return { ...withoutPause(now), status: whole ? "ready" : "original", pauses: 0 };
  });
}

/** Settings' choice, and what it stops: every work under way that it no longer covers rests where it is. */
export async function setRetelling(mode: Retelling, root = agentDirectory()): Promise<{ readonly mode: Retelling; readonly stopped: number }> {
  await saveRetelling(mode, root);
  let stopped = 0;
  for (const work of await listWorks(root)) {
    if (work.byAgent || (work.status !== "cutting" && work.status !== "writing" && work.status !== "paused") || (await mayRetell(work, root))) continue;
    await rest(work.id, root);
    stopped += 1;
  }
  return { mode, stopped };
}

/** The reader asked for this one to be retold: from the start, or from where it was left. */
export async function retellWork(id: string, root = agentDirectory()): Promise<Work> {
  const work = await readWork(id, root);
  if (!work) throw new LibraryRequestError("That is not in your library", 404);
  if ((await readRetelling(root)) === "none") throw new LibraryRequestError("Retelling is off in Settings. Turn it on there first.", 409);
  if (work.status === "ready" || work.byAgent) return work;
  if (work.status === "error" && work.units === 0) throw new LibraryRequestError("Its text could not be read, so there is nothing to retell yet.", 409);
  // One still being read is retold as soon as its text is here.
  const next = await change(id, root, (now) => (now.units === 0 ? { ...now, chosen: true } : { ...withoutPause(now), chosen: true, status: now.cutTo === null ? "writing" : "cutting", pauses: 0 }));
  if (next && next.units > 0) {
    // A run that is just ending has already decided to stop, so it is told to look again.
    if (working.has(id)) rerun.add(id);
    startWork(id, root);
  }
  return next ?? work;
}

/** The whole of an article, a video or a short document as one post for the daily issue. */
export async function issuePost(id: string, root = agentDirectory()): Promise<{ readonly title: string; readonly feed: string; readonly feedName: string; readonly url?: string; readonly text: string; readonly whole: true }> {
  const work = await readWork(id, root);
  if (!work) throw new LibraryRequestError("That is not in your library", 404);
  if (work.kind === "book") throw new LibraryRequestError("A book is too long for one story of the issue. Retell it instead.");
  if (work.units === 0) throw new LibraryRequestError(work.status === "error" ? "Its text could not be read, so it cannot join the issue." : "Its text is still being read. Try again in a moment.", 409);
  const url = /^https?:\/\//i.test(work.origin) ? work.origin : undefined;
  const site = url ? new URL(url).hostname.replace(/^(?:www|m)\./, "") : "Your library";
  return { title: work.title, feed: "", feedName: work.author || site, ...(url ? { url } : {}), text: (await readUnits(id, root)).join("\n\n"), whole: true };
}

/** The listener is about to hear this story, so it and the few after it are written next. */
export async function wantStory(id: string, index: number, root = agentDirectory()): Promise<Work> {
  const work = await readWork(id, root);
  if (!work?.stories[index]) throw new LibraryRequestError("That story is not there", 404);
  // Playing something is not asking for it to be retold.
  if (!(await mayRetell(work, root))) return work;
  const ahead = Array.from({ length: WANT_AHEAD }, (_, step) => index + step).filter((at) => at < work.stories.length);
  wanted.set(id, [...ahead, ...(wanted.get(id) ?? []).filter((at) => !ahead.includes(at))].slice(0, 12));
  listening.set(id, index);
  // The screens for this story and the few after it are drawn ahead, and no further.
  if (root === agentDirectory()) warmFrom(work, index, await readUnits(id, root), root);
  if (work.status === "paused" || work.status === "error") return resumeWork(id, root);
  if (work.status !== "reading" && (work.status !== "ready" || nextStudy(work))) startWork(id, root);
  return work;
}

function withoutPause(work: Work): Work {
  const { error: _error, retryAt: _retryAt, ...rest } = work;
  return rest;
}

/** The model could not be reached, as opposed to an answer that could not be used. */
class ModelDown extends Error {}

/** What the work reaches the model through. The tests put their own in its place. */
export const seams: { ask: typeof askOnce; wait: number } = { ask: askOnce, wait: 2_000 };

const fails = new Map<string, number>();
/** Works whose last run had at least one story written by the model. */
const going = new Set<string>();

/**
 * Cut a work into stories, then write each one for the ear. Every step is one turn
 * in the line the daily issue also waits in, so a long book never holds the issue up.
 * When the model stops answering, the work pauses and tries again later by itself.
 */
export function startWork(id: string, root = agentDirectory()): void {
  // The model is the program's own. A library kept somewhere else is read, and not cut.
  if (root !== agentDirectory()) return;
  if (working.has(id)) return;
  working.add(id);
  clearTimeout(timers.get(id));
  timers.delete(id);
  void (async () => {
    let again: number | undefined;
    try {
      // It says so at once, before its turn in the line comes.
      await change(id, root, (now) => (now.status === "paused" || now.status === "error" ? { ...withoutPause(now), status: now.cutTo === null ? "writing" : "cutting" } : undefined));
      for (;;) {
        let more = false;
        await afterBands(async () => {
          more = await stepWork(id, root);
        });
        if (!more) break;
      }
      // What is left once everything can be heard: the questions on each part.
      for (;;) {
        let more = false;
        await afterBands(async () => {
          more = await stepStudy(id, root);
        });
        if (!more) break;
      }
    } catch (error: unknown) {
      if (error instanceof ModelDown && studying.has(id)) {
        // The questions wait for the model without the work itself going back to paused.
        again = 10 * 60_000;
      } else if (error instanceof ModelDown) {
        const paused = await change(id, root, (now) => {
          const pauses = now.pauses ?? 0;
          const wait = PAUSES_MS[Math.min(pauses, PAUSES_MS.length - 1)] ?? 60 * 60_000;
          return { ...now, status: "paused", error: modelTrouble(error.message), retryAt: Date.now() + wait, pauses: pauses + 1 };
        }).catch(() => undefined);
        if (paused?.retryAt) again = paused.retryAt - Date.now();
      } else {
        const message = error instanceof LibraryRequestError ? error.message : "Could not finish this";
        await change(id, root, (now) => ({ ...now, status: "error", error: message })).catch(() => undefined);
      }
    } finally {
      working.delete(id);
      fails.delete(id);
      going.delete(id);
      studying.delete(id);
      shown.delete(id);
    }
    if (rerun.delete(id) && again === undefined && !removed.has(id)) startWork(id, root);
    if (again !== undefined && !removed.has(id)) {
      const timer = setTimeout(() => startWork(id, root), Math.max(1_000, again));
      timer.unref();
      timers.set(id, timer);
    }
  })();
}

/**
 * One question to the model. A failure is tried twice more, a little later each time.
 * An empty string means there is no model to ask, or it had nothing to say.
 */
async function ask(instructions: string, prompt: string): Promise<string> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await seams.ask({ instructions, prompt, faux: () => "" });
    } catch (error: unknown) {
      const detail = error instanceof Error && "detail" in error && typeof error.detail === "string" ? error.detail : "";
      const message = `${error instanceof Error ? error.message : ""} ${detail}`.trim();
      if (/empty summary|no answer$/.test(message)) return "";
      if (attempt >= 2) throw new ModelDown(message);
      await new Promise((resolve) => setTimeout(resolve, seams.wait * (attempt === 0 ? 1 : 4)));
    }
  }
}

const NARRATOR = "You tell what is in books, articles and talks aloud, for the ear: connected, concrete and faithful to the text. You answer with the telling only.";

/** One model call's worth of work. Answers whether there is more to do. */
async function stepWork(id: string, root: string): Promise<boolean> {
  let work = await readWork(id, root);
  if (!work || removed.has(id) || work.byAgent || work.status === "ready" || work.status === "reading" || work.status === "original" || work.units === 0) return false;
  if (!(await mayRetell(work, root))) {
    await rest(id, root);
    return false;
  }
  if (work.status === "paused" || work.status === "error") {
    work = (await change(id, root, (now) => ({ ...withoutPause(now), status: now.cutTo === null ? "writing" : "cutting" }))) ?? work;
  }
  const units = await readUnits(id, root);
  if (units.length === 0) throw new LibraryRequestError("The text of this is missing. Remove it and add it again.");

  // What the listener is about to hear comes first. Then the outline, as soon as the cutting is done,
  // so the parts are there long before the last story is written.
  const asked = (wanted.get(id) ?? []).find((index) => work?.stories[index] !== undefined && work.stories[index]?.spoken === undefined);
  if (asked !== undefined) return writeStory(work, asked, units, root);
  if (work.cutTo === null && !work.outlined && work.stories.length >= OVERVIEW_MIN) return outline(work, root);
  // The questions for parts the listener has reached come before the stories far ahead of them.
  const at0 = listening.get(id);
  const reached = at0 === undefined ? undefined : nextStudy(work, at0 + WANT_AHEAD);
  if (reached && (studyTries.get(`${id}:${reached.part}`) ?? 0) < 2) {
    try {
      return await study(work, reached, root);
    } catch (error: unknown) {
      if (!(error instanceof ModelDown)) throw error;
      studyTries.set(`${id}:${reached.part}`, 2);
    }
  }
  const at = nextStory(work);
  if (at >= 0) return writeStory(work, at, units, root);
  if (work.cutTo !== null) return cutMore(work, units, root);
  const done = await change(id, root, (now) => (now.stories.every((story) => story.spoken !== undefined) ? { ...withoutPause(now), status: "ready", pauses: 0 } : undefined));
  return done ? done.status !== "ready" : false;
}

async function cutMore(work: Work, units: readonly string[], root: string): Promise<boolean> {
  const id = work.id;
  const start = work.cutTo ?? 0;
  const end = windowEnd(units, start);
  const last = end >= units.length;
  const began = Date.now();
  const instructions = "You are an editor who divides long texts into pieces worth hearing one at a time. You answer with JSON only.";
  const prompt = cutPrompt(work, units, start, end, last);
  const usable = (found: ReturnType<typeof parseCut>) => found !== undefined && !(found.cuts.length === 0 && found.next <= start);
  let answer = await ask(instructions, prompt);
  let found = answer ? parseCut(answer, start, end, last) : undefined;
  // An answer that cannot be used is asked for once more before the text is cut evenly.
  if (answer && !usable(found)) {
    answer = await ask(instructions, prompt);
    found = answer ? parseCut(answer, start, end, last) : undefined;
  }
  // Losing the text is worse than a plain cut.
  const cut = found && usable(found) ? found : { cuts: plainCut(units, start, end), next: end };
  const took = (Date.now() - began) / Math.max(1, end - start);
  const next = await change(id, root, (now) => {
    if (now.cutTo !== start || now.byAgent) return undefined;
    const stories: WorkStory[] = [
      ...now.stories,
      ...cut.cuts.map((item, index) => ({
        id: createHash("sha256").update(`${id}:${item.from}:${item.to}`).digest("hex").slice(0, 10),
        title: item.title || `Part ${now.stories.length + index + 1}`,
        about: item.about,
        from: item.from,
        to: item.to,
        chars: passageOf(units, item).length,
      })),
    ];
    const done = cut.next >= units.length;
    return { ...now, stories, cutTo: done ? null : cut.next, status: done ? "writing" : "cutting", pauses: 0, pace: { ...now.pace, ...(answer ? { cut: blend(now.pace?.cut, took) } : {}) } };
  });
  if (!next) return false;
  if (answer) timed(id, "cut", Date.now() - began);
  if (next.cutTo === null && next.stories.length === 0) throw new LibraryRequestError("Nothing in this was worth making a story of");
  fails.delete(id);
  return true;
}

/** Group the stories into parts and say what the whole work is. It is tried once; a work with no parts is listed flat. */
const studying = new Set<string>();
const studyTries = new Map<string, number>();

/** One group's questions, for a work that can already be heard in full. Answers whether another group is waiting. */
async function stepStudy(id: string, root: string): Promise<boolean> {
  const work = await readWork(id, root);
  if (!work || removed.has(id) || work.status !== "ready" || !(await mayRetell(work, root))) return false;
  const group = nextStudy(work);
  if (!group) return false;
  studying.add(id);
  await study(work, group, root);
  studying.delete(id);
  return true;
}

/** Ask for a group's questions and the lines to remember its stories by, and keep what can be used. */
async function study(work: Work, group: StudyGroup, root: string): Promise<boolean> {
  const tries = `${work.id}:${group.part}`;
  const answer = await ask("You write short questions that test whether a text was understood, and one line to remember each of its parts by. You answer with JSON only.", studyPrompt(work, work.stories, group));
  const found = answer ? parseStudy(answer, group) : undefined;
  const count = (studyTries.get(tries) ?? 0) + 1;
  studyTries.set(tries, count);
  // With no model there is nothing to ask. An answer that cannot be used is asked for once more.
  if (!found && answer && count < 2) return true;
  const questions = found && found.questions.length >= 2 ? found.questions : undefined;
  const next = await change(work.id, root, (now) => {
    const stories = found && found.takeaways.size > 0 ? now.stories.map((story, index) => (found.takeaways.has(index) && story.spoken !== undefined ? { ...story, takeaway: found.takeaways.get(index) as string, tv: STUDY_V } : story)) : now.stories;
    if (group.part < 0) return { ...now, stories, studied: STUDY_V, ...(questions ? { questions } : {}) };
    const parts = (now.parts ?? []).map((part, index) => (index === group.part && part.first === group.first && part.last === group.last ? { ...part, studied: STUDY_V, ...(questions ? { questions } : {}) } : part));
    return { ...now, stories, parts };
  });
  return next !== undefined;
}

async function outline(work: Work, root: string): Promise<boolean> {
  const count = work.stories.length;
  const instructions = "You lay out a long work for someone who wants to learn what is in it. You answer with JSON only.";
  let parts: WorkPart[] | undefined;
  let overview: WorkOverview | undefined;
  if (count <= OUTLINE_WINDOW) {
    const answer = await ask(instructions, outlinePrompt(work, work.stories, 0, count, { parts: count >= PARTS_MIN, overview: true }));
    parts = count >= PARTS_MIN ? parseParts(answer, 0, count) : undefined;
    overview = parseOverview(answer);
  } else {
    const all: WorkPart[] = [];
    for (let start = 0; start < count; start += OUTLINE_WINDOW) {
      const end = Math.min(count, start + OUTLINE_WINDOW);
      const found = parseParts(await ask(instructions, outlinePrompt(work, work.stories, start, end, { parts: true, overview: false })), start, end);
      all.push(...(found ?? [{ title: `Stories ${start + 1} to ${end}`, about: "", first: start, last: end - 1 }]));
    }
    parts = all;
    const named = all.map((part) => ({ title: part.title, about: part.about }));
    overview = parseOverview(await ask(instructions, outlinePrompt(work, named, 0, named.length, { parts: false, overview: true })));
  }
  const by = lastModel();
  const next = await change(work.id, root, (now) => ({ ...now, outlined: true, ...(parts ? { parts } : {}), ...(overview ? { overview } : {}), ...(by && (parts || overview) ? { outlineModel: by } : {}) }));
  return next !== undefined;
}

async function writeStory(work: Work, at: number, units: readonly string[], root: string): Promise<boolean> {
  const id = work.id;
  const story = work.stories[at] as WorkStory;
  const passage = passageOf(units, story);
  const began = Date.now();
  let told = "";
  let takeaway: string | undefined;
  let by: string | undefined;
  let answered = false;
  try {
    const style = await readBook(root).then(
      (book) => (typeof book.style === "string" ? book.style : ""),
      () => "",
    );
    const first = splitTelling(await ask(NARRATOR, retellPrompt(work, story, passage, { style })));
    told = first.spoken;
    takeaway = first.takeaway;
    answered = told !== "";
    if (answered) by = lastModel();
    const most = tellingLimit(passage);
    const count = told ? told.split(/\s+/).length : 0;
    // A telling that ran long kept too much. It is told once more, shorter, from itself.
    if (count > most * 1.1) {
      const again = splitTelling(
        await ask(
          NARRATOR,
          [
            `This telling runs to ${count} words, and it must be ${most} at most. Tell it again from the top in ${Math.round(most * 0.8)} to ${most} words.`,
            "Keep the one thread, or the whole method with every step, and the details that carry it. Cut side matters whole instead of squeezing them in. Keep it flowing, each sentence growing out of the one before, with an opening that sets the scene and an ending that lands.",
            "Add nothing that is not here. Never speak as I or we. Answer with the telling only, and no line to remember after it.",
            "",
            told,
          ].join("\n"),
        ).catch(() => ""),
      ).spoken;
      if (again && again.split(/\s+/).length < count) told = again;
    }
  } catch (error: unknown) {
    if (!(error instanceof ModelDown)) throw error;
    // One story the model fails on must not hold up the rest. Two failures in a row mean the model is away.
    const row = (fails.get(id) ?? 0) + 1;
    fails.set(id, row);
    const tried = (story.fails ?? 0) + 1;
    // Only a story that fails again while others are going through is given up on. With the model away, every story fails.
    if (tried < 2 || !going.has(id)) {
      await change(id, root, (now) => ({ ...now, stories: now.stories.map((item) => (item.id === story.id ? { ...item, fails: tried } : item)) }));
      wanted.set(
        id,
        (wanted.get(id) ?? []).filter((index) => index !== at),
      );
      if (row >= 2) throw error;
      return true;
    }
    if (row >= 2) throw error;
    // It has failed on this one before while others went through, so the passage itself is what plays.
  }
  // With no model, or a story the model cannot tell, the story is the passage itself.
  const spoken = told || passage.replace(/\s+/g, " ").trim();
  const took = Date.now() - began;
  const next = await change(id, root, (now) => {
    const stories = now.stories.map((item) => {
      if (item.id !== story.id) return item;
      const { fails: _fails, ...rest } = item;
      return { ...rest, spoken, seconds: spokenSeconds(spoken), ...(told && takeaway ? { takeaway, tv: STUDY_V } : {}), ...(told && by ? { model: by } : {}), ...(told ? {} : { plain: true }) };
    });
    const left = stories.some((item) => item.spoken === undefined);
    const status: WorkStatus = now.cutTo !== null ? "cutting" : left || (!now.outlined && stories.length >= OVERVIEW_MIN) ? "writing" : "ready";
    return { ...withoutPause(now), stories, status, pauses: 0, pace: { ...now.pace, ...(answered ? { write: blend(now.pace?.write, took) } : {}) } };
  });
  if (answered) {
    fails.delete(id);
    going.add(id);
    timed(id, "write", took);
    // The first stories get their screens at once; after that, only those just ahead of the listener.
    const at1 = listening.get(id);
    if (next && (at < EARLY || (at1 !== undefined && at >= at1 && at <= at1 + DRAW_AHEAD))) warmFrom({ ...next, stories: next.stories.map((item, index) => (index === at ? item : { ...item, plain: true })) }, at, units, root);
  }
  // A work that can be heard in full still has its questions to come, so the loop goes on to them.
  return next !== undefined && next.status !== "ready";
}

/** A running average that leans on the recent calls. */
function blend(before: number | undefined, latest: number): number {
  return Math.round(before === undefined ? latest : before * 0.7 + latest * 0.3);
}

function cleanSpoken(answer: string): string {
  return answer
    .replace(/^```[a-z]*\n?|```$/g, "")
    .replace(/^\s*#+\s.*$/gm, "")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 6_000);
}

async function videoTitle(url: string): Promise<{ readonly title: string; readonly author?: string }> {
  try {
    const response = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(15_000) });
    const body = (await response.json()) as unknown;
    if (isRecord(body) && typeof body.title === "string") return { title: body.title, ...(typeof body.author_name === "string" ? { author: body.author_name } : {}) };
  } catch {
    // The transcript is what matters. A video with no title is named plainly.
  }
  return { title: "" };
}

/**
 * Reads a PDF, an EPUB, a Word document, or a video's transcript. Each needs a parser
 * this program does not carry, so it runs a short Python script through uv, which the voice already needs.
 */
function extract(kind: "pdf" | "epub" | "docx" | "youtube", target: string): Promise<{ readonly title: string; readonly author: string; readonly text: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn("uv", ["run", "--quiet", "--no-project", "--with", "pypdf", "--with", "youtube-transcript-api", "python", "-", kind, target], { stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), EXTRACT_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => {
      err = (err + chunk.toString("utf8")).slice(-2_000);
    });
    child.on("error", () => {
      clearTimeout(timer);
      reject(new LibraryRequestError("Reading this needs uv, and it is not on the PATH. Install it from https://docs.astral.sh/uv/ and try again.", 500));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      try {
        const value = JSON.parse(Buffer.concat(out).toString("utf8")) as unknown;
        if (isRecord(value) && typeof value.error === "string") return reject(new LibraryRequestError(value.error));
        if (code === 0 && isRecord(value) && typeof value.text === "string") {
          return resolve({ title: typeof value.title === "string" ? value.title.trim() : "", author: typeof value.author === "string" ? value.author.trim() : "", text: value.text });
        }
      } catch {
        // Falls through to the plain failure below.
      }
      reject(new LibraryRequestError(kind === "youtube" ? "That video's transcript could not be read." : "That file could not be read.", 502));
    });
    child.stdin.end(EXTRACT_PY);
  });
}

const EXTRACT_PY = String.raw`
import json, re, sys, zipfile, html
from html.parser import HTMLParser

kind, target = sys.argv[1], sys.argv[2]

class Text(HTMLParser):
    BLOCK = {"p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "br", "tr", "blockquote", "section"}
    SKIP = {"script", "style", "head", "nav"}
    def __init__(self):
        super().__init__()
        self.parts, self.skip = [], 0
    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP: self.skip += 1
        if tag in self.BLOCK: self.parts.append("\n\n")
    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skip: self.skip -= 1
        if tag in self.BLOCK: self.parts.append("\n\n")
    def handle_data(self, data):
        if not self.skip: self.parts.append(data)

def plain(markup):
    parser = Text()
    parser.feed(markup)
    return "".join(parser.parts)

def first(pattern, text):
    found = re.search(pattern, text, re.S | re.I)
    return html.unescape(re.sub(r"<[^>]+>", "", found.group(1))).strip() if found else ""

def pdf(path):
    from pypdf import PdfReader
    reader = PdfReader(path)
    if reader.is_encrypted:
        try: reader.decrypt("")
        except Exception: return {"error": "That PDF is locked with a password."}
    pages = []
    for page in reader.pages:
        try: text = page.extract_text() or ""
        except Exception: text = ""
        lines = [line for line in text.split("\n") if not re.fullmatch(r"\s*(page\s*)?\d{1,4}\s*", line, re.I)]
        pages.append("\n".join(lines))
    # A line that tops or tails many pages is a running head, not the text.
    heads = {}
    for text in pages:
        lines = [line.strip() for line in text.split("\n") if line.strip()]
        for line in set(lines[:1] + lines[-1:]):
            key = re.sub(r"\d+", "", line)
            if 3 < len(key) < 80: heads[key] = heads.get(key, 0) + 1
    repeated = {key for key, count in heads.items() if count >= max(4, len(pages) // 6)}
    cleaned = []
    for text in pages:
        lines = [line for line in text.split("\n") if re.sub(r"\d+", "", line.strip()) not in repeated]
        cleaned.append("\n".join(lines))
    meta = reader.metadata or {}
    title = str(meta.get("/Title") or "")
    if re.search(r"\.(pdf|docx?|indd|qxd)$|^untitled|^microsoft word", title, re.I): title = ""
    return {"title": title, "author": str(meta.get("/Author") or ""), "text": "\n".join(cleaned)}

def epub(path):
    book = zipfile.ZipFile(path)
    container = book.read("META-INF/container.xml").decode("utf8", "ignore")
    opf_path = first(r'full-path="([^"]+)"', container)
    opf = book.read(opf_path).decode("utf8", "ignore")
    base = opf_path.rsplit("/", 1)[0] + "/" if "/" in opf_path else ""
    items = {}
    for tag in re.findall(r"<item\b[^>]*>", opf):
        ident, href = re.search(r'\bid="([^"]+)"', tag), re.search(r'\bhref="([^"]+)"', tag)
        if ident and href: items[ident.group(1)] = href.group(1)
    parts = []
    for ref in re.findall(r'<itemref\b[^>]*?\bidref="([^"]+)"', opf):
        href = items.get(ref)
        if not href: continue
        from urllib.parse import unquote
        try: parts.append(plain(book.read(base + unquote(href.split("#")[0])).decode("utf8", "ignore")))
        except KeyError: continue
    return {"title": first(r"<dc:title[^>]*>(.*?)</dc:title>", opf), "author": first(r"<dc:creator[^>]*>(.*?)</dc:creator>", opf), "text": "\n\n".join(parts)}

def docx(path):
    body = zipfile.ZipFile(path).read("word/document.xml").decode("utf8", "ignore")
    paragraphs = []
    for block in re.findall(r"<w:p[ >].*?</w:p>", body, re.S):
        text = "".join(html.unescape(run) for run in re.findall(r"<w:t[^>]*>(.*?)</w:t>", block, re.S))
        if text.strip(): paragraphs.append(text)
    return {"title": "", "author": "", "text": "\n\n".join(paragraphs)}

def youtube(video):
    from youtube_transcript_api import YouTubeTranscriptApi
    api = YouTubeTranscriptApi()
    try:
        listing = api.list(video)
        try: chosen = listing.find_transcript(["en", "en-US", "en-GB"])
        except Exception: chosen = next(iter(listing))
        lines = [snippet.text.replace("\n", " ").strip() for snippet in chosen.fetch().snippets]
    except Exception as error:
        return {"error": "That video has no transcript to read." if "Transcript" in type(error).__name__ or "Disabled" in type(error).__name__ else "That video could not be reached."}
    lines = [line for line in lines if line and not re.fullmatch(r"\[[^\]]*\]|[♪\s]+", line)]
    text = " ".join(lines)
    # Captions made by machine have no full stops. Break them into paragraphs by length so they can still be cut.
    if text.count(".") < len(text) / 600:
        words, out = text.split(), []
        for at in range(0, len(words), 110): out.append(" ".join(words[at:at + 110]))
        text = "\n\n".join(out)
    return {"title": "", "author": "", "text": text}

try:
    print(json.dumps({"pdf": pdf, "epub": epub, "docx": docx, "youtube": youtube}[kind](target)))
except Exception as error:
    print(json.dumps({"error": "That file could not be read. It may be damaged, or not the kind of file its name says."}))
`;

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)));
}

let writes = 0;

async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  writes += 1;
  const temp = `${file}.${process.pid}.${writes}.partial`;
  await writeFile(temp, JSON.stringify(value));
  await rename(temp, file);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
