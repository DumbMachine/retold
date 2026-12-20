import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { askOnce, lastModel, modelFailure, modelTrouble } from "./agent.ts";
import { cutShort, FULL_TEXT_MIN, resolveItemText } from "./article.ts";
import { readStoredFeed } from "./feed-store.ts";
import { plainScenes, type Scene } from "./scenes.ts";
import { agentDirectory, listFeedSources, openFeed, type FeedDocument } from "./feeds.ts";
import { tellWhole, type Telling } from "./telling.ts";

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const WINDOW_MS = 4 * 24 * 60 * 60 * 1000;
const CANDIDATE_LIMIT = 120;
const UNDATED_PER_FEED = 3;
const SEEN_DAYS = 10;
/** A post with less text than this is a blurb: there is a fact in it, and no story. */
const BLURB = 600;
const STORY_LIMIT = { brief: 6, deep: 3 } as const;
/** The section nobody made: every followed source that is filed under no section of the reader's own. */
export const EVERYTHING = "everything";
const EVERYTHING_LIMIT = 8;
/** The posts the reader put into today's issue by hand. It is a part of an issue, never a section of the brief. */
export const PICKED = "picked";

export class BandRequestError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "BandRequestError";
    this.status = status;
  }
}

export type Depth = "brief" | "deep";

/** A band is a slice of the listener's world, drawn by two short paragraphs. */
export interface Band {
  readonly id: string;
  readonly name: string;
  readonly is: string;
  readonly isNot: string;
  readonly depth: Depth;
  /** Feeds that mostly belong here. */
  readonly feeds: readonly string[];
}

/** A section of the issue: one the reader made, or the implicit one that holds every source they filed nowhere. */
export type Section = Band & { readonly implicit?: true };

export interface BandBook {
  /** Kept only so an older bands.json still reads. No prompt carries it and nothing asks for it. */
  readonly about: string;
  /** How stories should be told, in the listener's words. Every story prompt carries it. */
  readonly style: string;
  readonly bands: readonly Band[];
}

export interface StorySource {
  readonly title: string;
  readonly url?: string;
  readonly publishedAt?: string;
  readonly feed: string;
  readonly feedName: string;
}

export interface Story {
  readonly id: string;
  readonly title: string;
  readonly spoken: string;
  readonly why: string;
  readonly seconds: number;
  readonly sources: readonly StorySource[];
  /** The figures found in the story's own sentences. The cover takes its figure from here. Drawn visuals are made when asked for, and kept elsewhere. */
  readonly scenes?: readonly Scene[];
  /** The model that wrote it, as provider/model. */
  readonly model?: string;
}

export interface BandDay {
  readonly day: string;
  /** The section's name when it was written, so a past issue can still name a section that has since been removed. */
  readonly name?: string;
  readonly status: "running" | "ready" | "error";
  readonly error?: string;
  /** The run stopped because the model was not answering, not because anything was wrong with the section. */
  readonly away?: boolean;
  /** How many posts were read to make this day. */
  readonly read: number;
  readonly stories: readonly Story[];
}

export interface Candidate {
  readonly feed: string;
  readonly feedName: string;
  readonly key: string;
  readonly title: string;
  readonly link?: string;
  readonly publishedAt?: string;
  readonly text: string;
}

export interface Pick {
  readonly title: string;
  readonly items: readonly number[];
  readonly why: string;
}

let runChain: Promise<void> = Promise.resolve();
let writes = 0;
let bookChain: Promise<unknown> = Promise.resolve();

/** One change to the brief at a time. A change reads the brief, so two at once would each undo the other. */
function withBook<T>(change: () => Promise<T>): Promise<T> {
  const run = bookChain.then(change);
  bookChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** A short mark of the brief as it is now. A change that names an older mark is refused. */
export function briefVersion(book: BandBook): string {
  return createHash("sha256").update(JSON.stringify(book)).digest("hex").slice(0, 10);
}

/** Run something after the band work already waiting, so background model calls never overlap. */
export function afterBands(work: () => Promise<void>): Promise<void> {
  const run = runChain.then(work);
  runChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
const running = new Set<string>();
const retried = new Map<string, number>();
const RETRY_MS = 15 * 60 * 1000;

export function dayKey(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function bookFrom(value: unknown): BandBook | undefined {
  if (!isRecord(value) || !Array.isArray(value.bands)) return undefined;
  const bands: Band[] = [];
  for (const item of value.bands) {
    // The implicit section is worked out from the sources each time. It is never saved.
    if (isRecord(item) && (item.id === EVERYTHING || item.implicit === true)) continue;
    if (!isRecord(item) || typeof item.id !== "string" || !ID.test(item.id) || item.id.length > 40) return undefined;
    if (typeof item.name !== "string" || !item.name.trim()) return undefined;
    if (bands.some((band) => band.id === item.id)) return undefined;
    bands.push({
      id: item.id,
      name: item.name.trim().slice(0, 40),
      is: typeof item.is === "string" ? item.is.trim().slice(0, 1_200) : "",
      isNot: typeof item.isNot === "string" ? item.isNot.trim().slice(0, 1_200) : "",
      depth: item.depth === "deep" ? "deep" : "brief",
      feeds: Array.isArray(item.feeds) ? item.feeds.filter((feed): feed is string => typeof feed === "string" && ID.test(feed)).slice(0, 60) : [],
    });
    if (bands.length > 6) return undefined;
  }
  return {
    about: typeof value.about === "string" ? value.about.trim().slice(0, 1_200) : "",
    style: typeof value.style === "string" ? value.style.trim().slice(0, 1_200) : "",
    bands,
  };
}

/**
 * The sections an issue is written in. Every followed source is read for the issue:
 * one filed under no section of the reader's own goes to the implicit section, so
 * following a source never leaves it out, and with no sections the issue is that one.
 */
export function sectionsOf(book: BandBook, sources: readonly string[]): Section[] {
  const filed = new Set(book.bands.flatMap((band) => band.feeds));
  const unfiled = sources.filter((id) => !filed.has(id));
  if (unfiled.length === 0) return [...book.bands];
  return [...book.bands, implicitSection(unfiled)];
}

export function implicitSection(feeds: readonly string[]): Section {
  return {
    id: EVERYTHING,
    name: "From your feeds",
    is: "The most notable new posts from these sources: what is new, consequential or surprising in itself. Spread the stories across the sources where you can.",
    isNot: "Housekeeping, promotions, event listings and posts that only repeat an older one.",
    depth: "brief",
    feeds,
    implicit: true,
  };
}

export async function readSections(root = agentDirectory()): Promise<Section[]> {
  const sources = await listFeedSources().catch(() => []);
  return sectionsOf(await readBook(root), sources.map((source) => source.id));
}

export function storyLimit(band: Section): number {
  return band.implicit ? EVERYTHING_LIMIT : STORY_LIMIT[band.depth];
}

/** A post's text with its paragraphs kept, so it can be told in passes that never break one in two. */
function paragraphsOf(text: string): string {
  return text.split(/\n\s*\n/).map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n\n");
}

/** Recent posts across every feed, newest first, without what a band already told. */
export function gatherCandidates(
  feeds: readonly { readonly id: string; readonly name: string; readonly document: FeedDocument | null }[],
  skip: ReadonlySet<string>,
  now: number,
): Candidate[] {
  const found: (Candidate & { readonly at: number })[] = [];
  const taken = new Set<string>();
  for (const feed of feeds) {
    let undated = 0;
    for (const item of feed.document?.items ?? []) {
      const key = item.link ?? `${feed.id}:${item.title}`;
      if (skip.has(key) || taken.has(key)) continue;
      const at = item.publishedAt ? Date.parse(item.publishedAt) : Number.NaN;
      if (Number.isNaN(at)) {
        undated += 1;
        if (undated > UNDATED_PER_FEED) continue;
      } else if (now - at > WINDOW_MS) {
        continue;
      }
      taken.add(key);
      found.push({
        feed: feed.id,
        feedName: feed.name,
        key,
        title: item.title,
        ...(item.link ? { link: item.link } : {}),
        ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
        text: paragraphsOf(item.body ?? item.summary ?? ""),
        at: Number.isNaN(at) ? 0 : at,
      });
    }
  }
  found.sort((left, right) => right.at - left.at);
  return found.slice(0, CANDIDATE_LIMIT).map(({ at: _at, ...candidate }) => candidate);
}

export function triagePrompt(book: BandBook, band: Section, candidates: readonly Candidate[]): string {
  const others = book.bands.filter((item) => item.id !== band.id);
  const lines = [
    `Section: ${band.name}`,
    `It is: ${band.is || "(not described)"}`,
    `It is not: ${band.isNot || "(nothing excluded)"}`,
    ...(band.feeds.length > 0 && !band.implicit ? [`Sources that usually belong here: ${band.feeds.join(", ")}`] : []),
    ...(others.length > 0 ? ["", "Other sections, which take their own stories:", ...others.map((item) => `- ${item.name}: ${item.is}`)] : []),
    "",
    `Pick at most ${storyLimit(band)} stories for this section from the posts below.`,
    "Posts are one story only when each of them is about the same one event and nothing else. Every story tells all of every post in it, so a newsletter, a digest or a roundup that covers many things is never joined to a post about one of them: it would bring everything else in it along. Such a roundup is a story by itself when it is worth hearing whole, or it is left out.",
    "Choose by what the section says it is, and then by what is new, consequential or surprising in itself. You know nothing about who is listening, so do not guess at what would be useful to them.",
    "Each story will be told aloud from all of its posts, so between two that are equally notable take the one with more to tell. A post marked (blurb) gives only a line or two: pick it when the news itself is worth having, or beside a fuller post on the same event.",
    "Leave out anything outside the section. An empty list is a good answer on a quiet day.",
    'Answer with JSON only: {"stories":[{"title":"…","items":[3,17],"why":"one plain sentence on what makes this story notable, as a fact about the story, never addressed to anyone"}]}',
    "",
    "Posts:",
    ...candidates.map((item, index) => `${index}. [${item.feed}]${item.text.length < BLURB ? " (blurb)" : ""} ${item.title}${item.text ? ` — ${item.text.slice(0, 400).replace(/\s+/g, " ").slice(0, 220)}` : ""}`),
  ];
  return lines.join("\n");
}

export function parsePicks(answer: string, count: number, limit: number): Pick[] | undefined {
  const parsed = jsonIn(answer);
  if (!isRecord(parsed) || !Array.isArray(parsed.stories)) return undefined;
  const picks: Pick[] = [];
  const used = new Set<number>();
  for (const story of parsed.stories) {
    if (!isRecord(story) || !Array.isArray(story.items)) continue;
    const items = story.items.filter((item): item is number => Number.isInteger(item) && item >= 0 && item < count && !used.has(item)).slice(0, 5);
    if (items.length === 0) continue;
    for (const item of items) used.add(item);
    picks.push({
      title: typeof story.title === "string" ? story.title.trim().slice(0, 160) : "",
      items,
      why: typeof story.why === "string" ? story.why.trim().slice(0, 300) : "",
    });
    if (picks.length >= limit) break;
  }
  return picks;
}

/** What plays when no model is signed in: the newest posts from the band's own feeds. */
export function plainPicks(band: Section, candidates: readonly Candidate[]): Pick[] {
  const picks: Pick[] = [];
  candidates.forEach((item, index) => {
    if (picks.length >= storyLimit(band)) return;
    if (band.feeds.length > 0 && !band.feeds.includes(item.feed)) return;
    picks.push({ title: item.title, items: [index], why: `New from ${item.feedName}.` });
  });
  return picks;
}

/** Where a post really is. A link found on another site is told as that page's, and the teller is not left to guess whose it is. */
function siteOf(link: string): string {
  return URL.canParse(link) ? new URL(link).hostname.replace(/^www\./, "") : "the web";
}

/** A story of the issue, as the whole of every post it was picked from. The fullest comes first, and the others add to it. */
export function storyTelling(book: { readonly style: string }, pick: Pick, candidates: readonly Candidate[]): Telling {
  const posts = pick.items.flatMap((index) => candidates[index] ?? []).sort((left, right) => right.text.length - left.text.length);
  return {
    about: posts.length > 1 ? "Below are posts about the same event. Tell the story in them aloud, as one, to someone who has not read them." : "Below is a post. Tell the story in it aloud, to someone who has not read it.",
    sources: posts.map((item) => ({ head: `From ${[item.feedName, item.link ? `the page is on ${siteOf(item.link)}` : "", item.publishedAt?.slice(0, 10) ?? ""].filter(Boolean).join(", ")}: ${item.title}`, text: item.text })),
    rules: [
      "Name the publication once, inside a sentence, where a narrator would. Name another only when a fact is its alone. A site that only links to other people's pages, such as Hacker News, is where the story was found and not who reported it.",
      ...(posts.reduce((sum, item) => sum + item.text.length, 0) < BLURB ? ["There are only a line or two here. Tell that well and stop. Do not stretch it, and do not guess at what is not there."] : []),
    ],
    ...(book.style ? { style: book.style } : {}),
    opening: "The first line is a title of at most nine words. Then a blank line. Then the story.",
  };
}

/** A feed that sends only the opening of a post leaves the rest on its page, so a story is told from the page. */
async function wholePost(item: Candidate, root: string): Promise<Candidate> {
  if (!item.link || (item.text.length >= FULL_TEXT_MIN && !cutShort(item.text))) return item;
  const found = await resolveItemText(item.text, undefined, item.link, { cacheDir: path.join(root, "articles") });
  return found.body && found.body.length > item.text.length ? { ...item, text: found.body } : item;
}

/** Tells one story. With no model to tell it, the story is the fullest post's own words. */
async function tellStory(book: BandBook, pick: Pick, candidates: readonly Candidate[], root: string): Promise<Story | undefined> {
  const read = [...candidates];
  await Promise.all(pick.items.map(async (index) => {
    const item = candidates[index];
    if (item) read[index] = await wholePost(item, root);
  }));
  const job = storyTelling(book, pick, read);
  const told = await tellWhole((instructions, prompt) => askAgain({ instructions, prompt, faux: () => "" }), job);
  const written = storyFrom(told || `${pick.title}\n\n${job.sources[0]?.text || pick.title}`, pick, read);
  if (!written) return undefined;
  const by = told ? lastModel() : undefined;
  return { ...written, scenes: plainScenes(written.spoken), ...(by ? { model: by } : {}) };
}

export function storyFrom(answer: string, pick: Pick, candidates: readonly Candidate[]): Story | undefined {
  const text = answer.replace(/\r\n/g, "\n").trim();
  const split = text.indexOf("\n");
  const first = (split === -1 ? "" : text.slice(0, split)).replace(/^[#*\s"]+|[*"\s]+$/g, "");
  const body = (split === -1 ? text : text.slice(split + 1)).replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim();
  if (!body) return undefined;
  const title = (first && first.length <= 120 ? first : pick.title) || "Untitled";
  const sources = pick.items.flatMap((index) => {
    const item = candidates[index];
    return item
      ? [{ title: item.title, ...(item.link ? { url: item.link } : {}), ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}), feed: item.feed, feedName: item.feedName }]
      : [];
  });
  const words = body.split(" ").length;
  return {
    id: createHash("sha256").update(sources.map((source) => source.url ?? source.title).join("\n")).digest("hex").slice(0, 12),
    title,
    spoken: body,
    why: pick.why,
    seconds: Math.max(10, Math.round(words / 2.6)),
    sources,
  };
}

export function edgesPrompt(book: BandBook, complaint: string, context: { readonly band?: string; readonly story?: string }): string {
  return [
    "The sections of the listener's daily issue (call them sections when you reply):",
    JSON.stringify(book.bands.map((band) => ({ id: band.id, name: band.name, is: band.is, isNot: band.isNot }))),
    `How stories are told (style): ${book.style || "(nothing yet)"}`,
    "",
    ...(context.story ? [`They were listening to the story "${context.story}" in the ${context.band ?? "unknown"} section and said:`] : ["They said:"]),
    complaint,
    "",
    "Change what is written so this does not happen again. Write what a section covers or how stories are told. Never write down who the listener is, what they do or what they are building. A complaint about what was chosen changes what a section is or is not. A complaint about how it was told (length, tone, order, wording) changes the style. Change as little as possible, keep each paragraph short, and keep their wording where you can.",
    'Answer with JSON only: {"reply":"one or two plain sentences telling them what you changed, naming what the story was about, saying section and never band","bands":[{"id":"…","is":"…","isNot":"…"}],"style":"…"}. Include only bands you changed, and style only if you changed it.',
  ].join("\n");
}

export function applyEdges(book: BandBook, answer: string): { readonly book: BandBook; readonly reply: string } | undefined {
  const parsed = jsonIn(answer);
  if (!isRecord(parsed) || !Array.isArray(parsed.bands)) return undefined;
  const changes = new Map<string, { is?: string; isNot?: string }>();
  for (const item of parsed.bands) {
    if (!isRecord(item) || typeof item.id !== "string") continue;
    changes.set(item.id, {
      ...(typeof item.is === "string" && item.is.trim() ? { is: item.is.trim().slice(0, 1_200) } : {}),
      ...(typeof item.isNot === "string" ? { isNot: item.isNot.trim().slice(0, 1_200) } : {}),
    });
  }
  const bands = book.bands.map((band) => ({ ...band, ...(changes.get(band.id) ?? {}) }));
  const style = typeof parsed.style === "string" && parsed.style.trim() ? parsed.style.trim().slice(0, 1_200) : book.style;
  const same = bands.every((band, index) => band.is === book.bands[index]?.is && band.isNot === book.bands[index]?.isNot);
  if (same && style === book.style) return undefined;
  const reply = typeof parsed.reply === "string" && parsed.reply.trim() ? parsed.reply.trim().slice(0, 400) : "I changed the brief.";
  return { book: { ...book, style, bands }, reply };
}

export async function readBook(root = agentDirectory()): Promise<BandBook> {
  return (await readJson(bookPath(root), bookFrom)) ?? { about: "", style: "", bands: [] };
}

export function saveBook(value: unknown, root = agentDirectory()): Promise<BandBook> {
  return withBook(() => writeBook(value, root));
}

async function writeBook(value: unknown, root: string): Promise<BandBook> {
  const book = bookFrom(value);
  if (!book) throw new BandRequestError("Expected sections with an id and a name, six at most");
  await keepUndo(root);
  await writeJson(bookPath(root), book);
  return book;
}

/** Refuse a change made from a reading of the brief that is no longer what the brief says. */
function checkVersion(book: BandBook, version: string | undefined): void {
  if (version !== undefined && version !== briefVersion(book)) {
    throw new BandRequestError("The brief changed since you read it, perhaps by the reader's own hand. Read it again with read_brief, then make your change to what it says now, keeping everything else as it is.", 409);
  }
}

export async function canUndo(root = agentDirectory()): Promise<boolean> {
  return (await readJson(undoPath(root), bookFrom)) !== undefined;
}

/** The brief as it was before the last change, for showing what changed. */
export async function previousBook(root = agentDirectory()): Promise<BandBook | undefined> {
  return readJson(undoPath(root), bookFrom);
}

/** Change how stories are told, leaving the sections alone. Who the listener is is not kept: `about` is accepted and ignored. */
export function updateBrief(change: { readonly about?: string; readonly style?: string; readonly version?: string }, root = agentDirectory()): Promise<BandBook> {
  return withBook(async () => {
    const book = await readBook(root);
    checkVersion(book, change.version);
    if (change.style === undefined) return book;
    return writeBook({ ...book, style: change.style }, root);
  });
}

/** Add a section, or change one. A new section is written for today straight away. */
export async function saveSection(
  input: {
    readonly id?: string;
    readonly name?: string;
    readonly is?: string;
    readonly isNot?: string;
    readonly depth?: Depth;
    readonly feeds?: readonly string[];
    readonly version?: string;
  },
  root = agentDirectory(),
): Promise<Band> {
  const made = await withBook(async () => {
    const book = await readBook(root);
    const current = input.id ? book.bands.find((band) => band.id === input.id) : undefined;
    if (input.id === EVERYTHING) throw new BandRequestError("That section holds every source filed nowhere else. It cannot be changed; make a section of your own and file sources under it.", 400);
    if (input.id && !current) throw new BandRequestError("Unknown section", 404);
    // Adding a section changes nothing that is already written, so it needs no reading first.
    if (current) checkVersion(book, input.version);
    const name = (input.name ?? current?.name ?? "").trim();
    if (!name) throw new BandRequestError("A section needs a name");
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "section";
    let id = current?.id ?? base;
    for (let suffix = 2; !current && (id === EVERYTHING || book.bands.some((band) => band.id === id)); suffix += 1) id = `${base}-${suffix}`;
    const band: Band = {
      id,
      name,
      is: input.is ?? current?.is ?? "",
      isNot: input.isNot ?? current?.isNot ?? "",
      depth: input.depth ?? current?.depth ?? "brief",
      feeds: input.feeds ?? current?.feeds ?? [],
    };
    const bands = current ? book.bands.map((item) => (item.id === id ? band : item)) : [...book.bands, band];
    const saved = await writeBook({ ...book, bands }, root);
    return { band: saved.bands.find((item) => item.id === id) ?? band, added: !current };
  });
  if (made.added && root === agentDirectory()) startBand(made.band.id);
  return made.band;
}

export function removeSection(id: string, root = agentDirectory()): Promise<Band> {
  return withBook(async () => {
    const book = await readBook(root);
    if (id === EVERYTHING) throw new BandRequestError("That section holds every source filed nowhere else. It goes away by itself once every source is filed under a section.", 400);
    const band = book.bands.find((item) => item.id === id);
    if (!band) throw new BandRequestError("Unknown section", 404);
    await writeBook({ ...book, bands: book.bands.filter((item) => item.id !== id) }, root);
    return band;
  });
}

export function undoEdges(root = agentDirectory()): Promise<BandBook> {
  return withBook(async () => {
    const previous = await readJson(undoPath(root), bookFrom);
    if (!previous) throw new BandRequestError("Nothing to undo", 404);
    await writeJson(bookPath(root), previous);
    await rm(undoPath(root), { force: true });
    return previous;
  });
}

/** The listener says what was wrong; the model rewrites the edges and says what it did. */
/** What the model is asked when a source is followed: which section, if any, it should feed. */
export function filePrompt(book: BandBook, source: { readonly name: string; readonly description?: string; readonly titles: readonly string[] }): string {
  return [
    "A reader has just followed a new source. Decide which one of their sections it should feed, or none.",
    "Sections:",
    ...book.bands.map((band) => `- ${band.id} (${band.name}). It is: ${band.is || "not said"}. It is not: ${band.isNot || "not said"}.`),
    `The source: ${source.name}${source.description ? `. ${source.description}` : ""}`,
    source.titles.length > 0 ? `Its latest posts:\n${source.titles.slice(0, 12).map((title) => `- ${title}`).join("\n")}` : "It has no posts yet.",
    'Choose a section only when most of what this source posts belongs in it. Otherwise choose none: it is still read for the issue, with the other sources filed nowhere.',
    'Answer with JSON only: {"section": "<a section id from the list, or null>", "why": "<one short plain sentence to the reader, without the word section id>"}',
  ]
    .filter(Boolean)
    .join("\n");
}

/** The model's choice, kept only when it names a section the reader has. */
export function parseFiling(answer: string, book: BandBook): { readonly section: string | null; readonly why: string } | undefined {
  const match = /\{[\s\S]*\}/.exec(answer);
  if (!match) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(match[0]);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const why = typeof record.why === "string" ? record.why.trim().slice(0, 300) : "";
  if (record.section === null || record.section === undefined || record.section === "") return { section: null, why };
  if (typeof record.section !== "string" || !book.bands.some((band) => band.id === record.section)) return undefined;
  return { section: record.section, why };
}

/**
 * Files a newly followed source under the section it fits, as the Editor would.
 * With no sections, no model, or no clear fit it stays filed nowhere, and is read for the issue under "From your feeds".
 */
export async function fileSource(
  source: { readonly id: string; readonly name: string; readonly description?: string; readonly titles: readonly string[] },
  root = agentDirectory(),
): Promise<{ readonly section: { readonly id: string; readonly name: string } | null; readonly why: string }> {
  const book = await readBook(root);
  if (book.bands.length === 0) return { section: null, why: "" };
  let filing: ReturnType<typeof parseFiling>;
  try {
    filing = parseFiling(
      await askOnce({
        instructions: "You are the editor of a reader's daily audio issue. You answer with JSON only.",
        prompt: filePrompt(book, source),
        faux: () => JSON.stringify({ section: null, why: "" }),
      }),
      book,
    );
  } catch {
    filing = undefined;
  }
  if (!filing?.section) return { section: null, why: filing?.why ?? "" };
  const chosen = filing.section;
  // The model call was outside the lock. The source is added to the brief as it is now.
  return withBook(async () => {
    const now = await readBook(root);
    const band = now.bands.find((item) => item.id === chosen);
    if (!band) return { section: null, why: "" };
    if (!band.feeds.includes(source.id)) {
      await writeJson(bookPath(root), { ...now, bands: now.bands.map((item) => (item.id === chosen ? { ...item, feeds: [...item.feeds, source.id] } : item)) });
    }
    return { section: { id: band.id, name: band.name }, why: filing.why };
  });
}

export async function moveEdges(
  complaint: string,
  context: { readonly band?: string; readonly story?: string },
  root = agentDirectory(),
): Promise<{ readonly book: BandBook; readonly reply: string }> {
  const text = complaint.trim();
  if (!text) throw new BandRequestError("Say what was wrong first");
  if (text.length > 1_000) throw new BandRequestError("That is too long");
  const book = await readBook(root);
  // With no section of the reader's own, or about a story from the implicit one, only the style can change.
  const target = book.bands.find((band) => band.id === context.band) ?? (context.band === EVERYTHING ? undefined : book.bands[0]);
  const answer = await askOnce({
    instructions: "You keep the sections of a daily audio issue. You answer with JSON only.",
    prompt: edgesPrompt(book, text, { ...(target ? { band: target.name } : {}), ...(context.story ? { story: context.story } : {}) }),
    faux: () =>
      JSON.stringify({
        reply: `Noted on ${target?.name ?? "how stories are told"}: ${text}`,
        bands: target ? [{ id: target.id, is: target.is, isNot: [target.isNot, text].filter(Boolean).join(" ") }] : [],
        ...(target ? {} : { style: [book.style, text].filter(Boolean).join(" ") }),
      }),
  });
  // The model call was outside the lock. Its answer is applied to the brief as it is now.
  return withBook(async () => {
    const next = applyEdges(await readBook(root), answer);
    if (!next) throw new BandRequestError("The Editor did not change anything. Try saying it another way.", 502);
    await keepUndo(root);
    await writeJson(bookPath(root), next.book);
    return next;
  });
}

export async function readDay(band: string, day = dayKey(), root = agentDirectory()): Promise<BandDay | undefined> {
  return readJson(dayPath(root, band, day), dayFrom);
}

/** One story told on a day, with the section that told it. */
export async function findStory(storyId: string, day = dayKey(), root = agentDirectory()): Promise<{ readonly section: string; readonly story: Story } | undefined> {
  for (const section of [PICKED, EVERYTHING, ...(await readBook(root)).bands.map((band) => band.id)]) {
    const story = (await readDay(section, day, root))?.stories.find((item) => item.id === storyId);
    if (story) return { section, story };
  }
  return undefined;
}

/**
 * Rewrite or take out one story of a day. A section being written keeps its stories in memory
 * and saves them over the file, so a change made then would be lost and is refused.
 */
export async function changeStory(
  storyId: string,
  change: { readonly title?: string; readonly spoken?: string; readonly remove?: boolean },
  day = dayKey(),
  root = agentDirectory(),
): Promise<Story> {
  const found = await findStory(storyId, day, root);
  if (!found) throw new BandRequestError("There is no story with that id on that day", 404);
  const made = await readDay(found.section, day, root);
  if (!made || running.has(found.section) || made.status === "running") throw new BandRequestError("That section is being written now. Try again when it has finished.", 409);
  const title = change.title?.replace(/\s+/g, " ").trim() || found.story.title;
  const spoken = change.spoken === undefined ? found.story.spoken : change.spoken.replace(/\s+/g, " ").trim();
  if (!spoken) throw new BandRequestError("A story cannot be empty. Remove it instead.");
  const next: Story = change.spoken === undefined ? { ...found.story, title } : { ...found.story, title, spoken, seconds: storySeconds(spoken), scenes: plainScenes(spoken) };
  const stories = change.remove ? made.stories.filter((item) => item.id !== storyId) : made.stories.map((item) => (item.id === storyId ? next : item));
  await writeJson(dayPath(root, found.section, day), { ...made, stories } satisfies BandDay);
  return next;
}

/** A story someone wrote themselves, put in today's issue under "Picked by you" as it is. */
export async function addWrittenStory(
  input: { readonly title: string; readonly text: string; readonly sources?: readonly { readonly title: string; readonly url?: string }[] },
  root = agentDirectory(),
): Promise<Story> {
  const day = dayKey();
  const title = input.title.replace(/\s+/g, " ").trim().slice(0, 160);
  const spoken = input.text.replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim();
  if (!title || !spoken) throw new BandRequestError("A story needs a title and its text");
  const made = await readDay(PICKED, day, root);
  if (running.has(PICKED)) throw new BandRequestError("A story you picked is being written now. Try again when it has finished.", 409);
  const story: Story = {
    id: createHash("sha256").update(`${title}\n${spoken}`).digest("hex").slice(0, 12),
    title,
    spoken,
    why: "You added it.",
    seconds: storySeconds(spoken),
    sources: (input.sources ?? []).map((source) => ({ title: source.title, ...(source.url ? { url: source.url } : {}), feed: "", feedName: "Written for you" })),
    scenes: plainScenes(spoken),
  };
  const stories = [...(made?.stories ?? []).filter((item) => item.id !== story.id), story];
  await writeJson(dayPath(root, PICKED, day), { day, status: "ready", read: made?.read ?? 0, stories } satisfies BandDay);
  return story;
}

function storySeconds(spoken: string): number {
  return Math.max(10, Math.round(spoken.split(" ").length / 2.6));
}

export async function listBands(root = agentDirectory()): Promise<{
  readonly about: string;
  readonly style: string;
  readonly previous: BandBook | null;
  readonly canUndo: boolean;
  readonly bands: readonly (Band & { readonly today: BandDay | null })[];
  /** The implicit section, when some followed source is filed under no section. It is not in `bands` and cannot be saved. */
  readonly everything: (Section & { readonly today: BandDay | null }) | null;
}> {
  const book = await readBook(root);
  const day = dayKey();
  const withToday = async <T extends Band>(band: T): Promise<T & { readonly today: BandDay | null }> => {
    const today = (await readDay(band.id, day, root)) ?? null;
    // A band waiting its turn behind another has no file yet, and is still on its way.
    const waiting: BandDay | null = running.has(band.id) ? { day, read: today?.read ?? 0, stories: today?.stories ?? [], status: "running" } : today;
    return { ...band, today: waiting };
  };
  const bands = await Promise.all(book.bands.map(withToday));
  const implicit = (await readSections(root)).find((section) => section.implicit);
  const previous = (await previousBook(root)) ?? null;
  // `about` is no longer kept or used. It is sent empty so a page that still shows it shows nothing.
  return { about: "", style: book.style, previous, canUndo: previous !== null, bands, everything: implicit ? await withToday(implicit) : null };
}

/** A run that the process stopped in the middle of is shown as stopped, not as running forever. */
export async function sweepBands(root = agentDirectory()): Promise<void> {
  const day = dayKey();
  for (const band of await readSections(root)) {
    const current = await readDay(band.id, day, root);
    if (current?.status === "running") {
      await writeJson(dayPath(root, band.id, day), { ...current, status: "error", error: "The run stopped. Run it again." } satisfies BandDay);
    }
  }
}

export async function runDueBands(): Promise<void> {
  const root = agentDirectory();
  const day = dayKey();
  if ((await readWanted(root)).length > 0) startPicked(root);
  for (const band of await readSections(root)) {
    if (running.has(band.id)) continue;
    const made = await readDay(band.id, day, root);
    // A section that stopped before its last story goes on from there, a quarter of an hour apart: the usual cause is a model asked too much for a while.
    const failed = made?.status === "error" && (made.stories.length === 0 || (await readOwed(root, band.id, day)).length > 0);
    if (made && !(failed && Date.now() - (retried.get(band.id) ?? 0) >= RETRY_MS)) continue;
    if (failed) retried.set(band.id, Date.now());
    startBand(band.id, true);
  }
}

/** Stories written before the screen existed get one now, from the spoken text alone. */
export function fillScenes(): void {
  if (running.has("scenes")) return;
  running.add("scenes");
  const run = runChain.then(async () => {
    const root = agentDirectory();
    const day = dayKey();
    for (const band of (await readBook(root)).bands) {
      let current = await readDay(band.id, day, root);
      if (current?.status !== "ready") continue;
      for (const story of current.stories) {
        if (story.scenes) continue;
        // No model is asked: these are the figures in the story's own sentences, which the cover needs.
        const scenes = plainScenes(story.spoken);
        current = { ...current, stories: current.stories.map((item) => (item.id === story.id ? { ...item, scenes } : item)) };
        await writeJson(dayPath(root, band.id, day), current);
      }
    }
  });
  runChain = run.then(
    () => undefined,
    () => undefined,
  );
  void run.finally(() => running.delete("scenes")).catch(() => undefined);
}

/** Writes a section from the start, or with `resume` goes on with the stories today's run still owes. */
export function startBand(id: string, resume = false): void {
  if (running.has(id)) return;
  running.add(id);
  const run = runChain.then(() => runBand(id, resume));
  runChain = run.then(
    () => undefined,
    () => undefined,
  );
  void run.finally(() => running.delete(id)).catch(() => undefined);
}

/** What the sections reach the model through. The tests put their own in its place. */
export const seams: { ask: typeof askOnce; waits: readonly number[] } = { ask: askOnce, waits: [4_000, 15_000, 45_000] };

/**
 * A model that fails once has usually only been asked too much at that moment. One failed
 * call used to end the whole section with "The agent did not answer", so it is asked again.
 */
async function askAgain(input: Parameters<typeof askOnce>[0]): Promise<string> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await seams.ask(input);
    } catch (error: unknown) {
      const wait = seams.waits[attempt];
      // An answer with nothing in it means there is no model, or that it had nothing to say. Asking again and again does not help.
      if (/empty summary|no answer$/.test(error instanceof Error ? error.message : "") && (attempt > 0 || lastModel() === undefined)) return "";
      if (wait === undefined) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/** A story picked for today and not told yet, with the posts it is told from, so it can be told after a stop. */
interface Owed {
  readonly title: string;
  readonly why: string;
  readonly posts: readonly Candidate[];
}

function owedPath(root: string, band: string, day: string): string {
  return path.join(root, "bands", band, `${day}.owed.json`);
}

async function readOwed(root: string, band: string, day: string): Promise<Owed[]> {
  return (await readJson(owedPath(root, band, day), (value) => (Array.isArray(value) ? (value as Owed[]) : undefined))) ?? [];
}

/** Reads the posts and chooses today's stories. `read` is told how many there were before the model is asked. */
async function pickStories(root: string, book: BandBook, band: Section, day: string, read: (candidates: readonly Candidate[]) => Promise<void>): Promise<Owed[]> {
  const candidates = await loadCandidates(root, book, band, day);
  // What was read, so the issue can show what it left out.
  await writeJson(
    postsPath(root, band.id, day),
    candidates.map((item) => ({ title: item.title, feed: item.feed, feedName: item.feedName, ...(item.link ? { url: item.link } : {}) })),
  );
  await read(candidates);
  if (candidates.length === 0) return [];
  const fallback = plainPicks(band, candidates);
  const answer = await askAgain({
    instructions: "You are the producer of a daily audio issue made from the sources its listener follows. You choose what goes in by what is notable in itself. You answer with JSON only.",
    prompt: triagePrompt(book, band, candidates),
    faux: () => JSON.stringify({ stories: fallback }),
  });
  const picks = parsePicks(answer, candidates.length, storyLimit(band)) ?? fallback;
  return picks.map((pick) => ({ title: pick.title, why: pick.why, posts: pick.items.flatMap((index) => candidates[index] ?? []) }));
}

async function runBand(id: string, resume = false): Promise<void> {
  const root = agentDirectory();
  const book = await readBook(root);
  const band = (await readSections(root)).find((item) => item.id === id);
  if (!band) return;
  const day = dayKey();
  const file = dayPath(root, id, day);
  let owed = resume ? await readOwed(root, id, day) : [];
  const before = owed.length > 0 ? await readDay(id, day, root) : undefined;
  let current: BandDay = { day, name: band.name, status: "running", read: before?.read ?? 0, stories: before?.stories ?? [] };
  await writeJson(file, current);
  try {
    if (owed.length === 0) {
      await rm(owedPath(root, id, day), { force: true });
      owed = await pickStories(root, book, band, day, async (candidates) => {
        current = { ...current, read: candidates.length };
        await writeJson(file, current);
      });
      await writeJson(owedPath(root, id, day), owed);
    }
    const seen = await readSeen(root, id);
    for (let next = owed[0]; next; next = owed[0]) {
      const story = await tellStory(book, { title: next.title, why: next.why, items: next.posts.map((_, index) => index) }, next.posts, root);
      if (story) {
        current = { ...current, stories: [...current.stories, story] };
        await writeJson(file, current);
        for (const post of next.posts) seen[post.key] = day;
        await writeSeen(root, id, seen);
      }
      owed = owed.slice(1);
      await writeJson(owedPath(root, id, day), owed);
    }
    await rm(owedPath(root, id, day), { force: true });
    await writeJson(file, { ...current, status: "ready" } satisfies BandDay);
  } catch (error: unknown) {
    const detail = error instanceof Error && "detail" in error && typeof error.detail === "string" ? error.detail : "";
    const raw = `${error instanceof Error ? error.message : ""} ${detail}`.trim();
    // A model that is away is said in plain words, and marked, so the page can say it is waiting and not broken.
    const away = /agent did not answer|agent returned|model|rate.?limit|\b429\b|\b529\b|too long/i.test(raw) || modelFailure(raw) !== "other";
    const message = away ? modelTrouble(raw) : raw || "Could not make this section";
    await writeJson(file, { ...current, status: "error", error: message, ...(away ? { away: true } : {}) } satisfies BandDay);
  }
}

export function pickedSection(): Section {
  return { id: PICKED, name: "Picked by you", is: "Posts the reader chose.", isNot: "", depth: "brief", feeds: [] };
}

export interface PickedPost {
  readonly title: string;
  readonly feed: string;
  readonly feedName: string;
  readonly url?: string;
  readonly text: string;
}

/** Puts a post into today's issue. It is kept until its story is written, so a model that is away only delays it. */
export async function addPicked(post: PickedPost, root = agentDirectory()): Promise<{ readonly already: boolean }> {
  const day = dayKey();
  const key = post.url ?? post.title;
  const already = await withBook(async () => {
    for (const id of [PICKED, ...(await readSections(root)).map((section) => section.id)]) {
      const made = await readDay(id, day, root);
      if (made?.stories.some((story) => story.sources.some((source) => (source.url ?? source.title) === key))) return true;
    }
    const wanted = await readWanted(root);
    if (wanted.some((item) => (item.url ?? item.title) === key)) return true;
    await writeJson(wantedPath(root), [...wanted, post]);
    const made = await readDay(PICKED, day, root);
    await writeJson(dayPath(root, PICKED, day), { day, status: "running", read: 0, stories: made?.stories ?? [] } satisfies BandDay);
    return false;
  });
  startPicked(root);
  return { already };
}

/** Writes the stories still owed to the reader's picks, in turn with the other model work. */
export function startPicked(root = agentDirectory()): void {
  if (running.has(PICKED)) return;
  running.add(PICKED);
  void afterBands(() => writePicked(root))
    .catch(() => undefined)
    .finally(() => running.delete(PICKED));
}

async function writePicked(root: string): Promise<void> {
  for (;;) {
    const post = (await readWanted(root))[0];
    if (!post) return;
    const day = dayKey();
    const file = dayPath(root, PICKED, day);
    const stories = (await readDay(PICKED, day, root))?.stories ?? [];
    await writeJson(file, { day, status: "running", read: 0, stories } satisfies BandDay);
    const candidates: Candidate[] = [{ feed: post.feed, feedName: post.feedName, key: post.url ?? post.title, title: post.title, ...(post.url ? { link: post.url } : {}), text: post.text }];
    const pick: Pick = { title: post.title, items: [0], why: "You added it." };
    let story: Story | undefined;
    try {
      story = await tellStory(await readBook(root), pick, candidates, root);
    } catch (error: unknown) {
      // It stays wanted, and the minute tick asks again.
      const message = modelTrouble(error instanceof Error ? error.message : "");
      await writeJson(file, { day, status: "error", read: 0, stories, error: message, away: true } satisfies BandDay);
      return;
    }
    const told = story ? [...stories, story] : stories;
    await writeJson(file, { day, status: "ready", read: 0, stories: told } satisfies BandDay);
    await withBook(async () => writeJson(wantedPath(root), (await readWanted(root)).filter((item) => (item.url ?? item.title) !== (post.url ?? post.title))));
  }
}

async function readWanted(root: string): Promise<PickedPost[]> {
  return (await readJson(wantedPath(root), (value) => (Array.isArray(value) ? (value as PickedPost[]) : undefined))) ?? [];
}

function wantedPath(root: string): string {
  return path.join(root, "bands", PICKED, "wanted.json");
}

async function loadCandidates(root: string, book: BandBook, band: Section, day: string): Promise<Candidate[]> {
  // The implicit section reads the sources filed nowhere. A section of the reader's own reads every source
  // filed under any of them, since a story can turn up in a neighbouring source. Until any is filed, every source is read.
  const filed = new Set(book.bands.flatMap((item) => item.feeds));
  const own = new Set(band.feeds);
  const sources = (await listFeedSources()).filter((source) => (band.implicit ? own.has(source.id) : filed.size === 0 || filed.has(source.id)));
  const feeds: { id: string; name: string; document: FeedDocument | null }[] = [];
  for (const source of sources) {
    let stored = await readStoredFeed(source.id, root);
    if (!stored.document && stored.checkedAt === null) {
      await openFeed(source.id).catch(() => undefined);
      stored = await readStoredFeed(source.id, root);
    }
    feeds.push({ id: source.id, name: source.name, document: stored.document });
  }
  const seen = await readSeen(root, band.id);
  // Making today again may tell today's stories again, so only earlier days are skipped.
  const skip = new Set(Object.keys(seen).filter((key) => seen[key] !== day));
  for (const other of [...book.bands.map((item) => item.id), EVERYTHING, PICKED]) {
    if (other === band.id) continue;
    const told = await readDay(other, day, root);
    for (const story of told?.stories ?? []) for (const source of story.sources) if (source.url) skip.add(source.url);
  }
  return gatherCandidates(feeds, skip, Date.now());
}

async function readSeen(root: string, band: string): Promise<Record<string, string>> {
  const all = (await readJson(seenPath(root, band), (value) => (isRecord(value) ? (value as Record<string, unknown>) : undefined))) ?? {};
  const floor = dayKey(new Date(Date.now() - SEEN_DAYS * 24 * 60 * 60 * 1000));
  const kept: Record<string, string> = {};
  for (const [key, value] of Object.entries(all)) if (typeof value === "string" && value >= floor) kept[key] = value;
  return kept;
}

async function writeSeen(root: string, band: string, seen: Record<string, string>): Promise<void> {
  await writeJson(seenPath(root, band), seen);
}

async function keepUndo(root: string): Promise<void> {
  const current = await readJson(bookPath(root), bookFrom);
  if (current && current.bands.length > 0) await writeJson(undoPath(root), current);
}

function dayFrom(value: unknown): BandDay | undefined {
  if (!isRecord(value) || typeof value.day !== "string" || !Array.isArray(value.stories)) return undefined;
  if (value.status !== "running" && value.status !== "ready" && value.status !== "error") return undefined;
  return {
    day: value.day,
    ...(typeof value.name === "string" && value.name.trim() ? { name: value.name.trim() } : {}),
    status: value.status,
    ...(typeof value.error === "string" ? { error: value.error } : {}),
    ...(value.away === true ? { away: true } : {}),
    read: typeof value.read === "number" ? value.read : 0,
    stories: value.stories.filter(isStory),
  };
}

function isStory(value: unknown): value is Story {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    typeof value.spoken === "string" &&
    typeof value.why === "string" &&
    typeof value.seconds === "number" &&
    Array.isArray(value.sources) &&
    (value.scenes === undefined || Array.isArray(value.scenes))
  );
}

function jsonIn(answer: string): unknown {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start === -1 || end <= start) return undefined;
  try {
    return JSON.parse(answer.slice(start, end + 1)) as unknown;
  } catch {
    return undefined;
  }
}

function bookPath(root: string): string {
  return path.join(root, "bands.json");
}

function undoPath(root: string): string {
  return path.join(root, "bands.undo.json");
}

function dayPath(root: string, band: string, day: string): string {
  return path.join(root, "bands", band, `${day}.json`);
}

export function postsPath(root: string, band: string, day: string): string {
  return path.join(root, "bands", band, `${day}.posts.json`);
}

function seenPath(root: string, band: string): string {
  return path.join(root, "bands", band, "seen.json");
}

async function readJson<T>(file: string, parse: (value: unknown) => T | undefined): Promise<T | undefined> {
  try {
    return parse(JSON.parse(await readFile(file, "utf8")) as unknown);
  } catch {
    return undefined;
  }
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  writes += 1;
  const temp = `${file}.${process.pid}.${writes}.partial`;
  await writeFile(temp, JSON.stringify(value, null, 2));
  await rename(temp, file);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
