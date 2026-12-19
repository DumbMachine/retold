import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { askOnce, modelStatus, type ModelStatus } from "./agent.ts";
import { afterBands, dayKey, EVERYTHING, implicitSection, postsPath, readBook, readDay, readSections, type Band, type BandDay, type Section, type Story, PICKED, pickedSection } from "./bands.ts";
import { readStoredFeed } from "./feed-store.ts";
import { agentDirectory, listFeeds } from "./feeds.ts";

const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const FRESH_MS = 4 * 24 * 60 * 60 * 1000;
const USED_DAYS = 30;

/** The one figure a story is known by: on the cover, in the contents, and in the player. */
export function leadFigure(story: Story): string {
  return storyFigures(story)[0] ?? "";
}

/** Every short figure a story's screen shows, in the order it shows them. */
export function storyFigures(story: Story): string[] {
  return labelledFigures(story).map((item) => item.value);
}

/**
 * A figure with the words the story itself puts under it. The cover never
 * writes its own words for a number, so a figure cannot be given a meaning
 * the story did not give it.
 */
export function labelledFigures(story: Story): { value: string; label: string }[] {
  const found: { value: string; label: string }[] = [];
  const add = (value: string | undefined, label: string) => {
    const text = value?.trim() ?? "";
    if (text && text.length <= 8 && /\d/.test(text) && !found.some((item) => item.value === text)) found.push({ value: text, label: label.trim() });
  };
  for (const scene of story.scenes ?? []) {
    for (const block of scene.blocks) {
      if (block.kind === "stats") for (const item of block.items) add(item.value, item.label);
    }
  }
  for (const scene of story.scenes ?? []) {
    for (const block of scene.blocks) {
      if (block.kind === "bars") for (const row of block.rows) add(row.display, [block.title, row.label].filter(Boolean).join(": "));
      if (block.kind === "share") for (const part of block.parts) add(part.display, [block.title, part.label].filter(Boolean).join(": "));
      if (block.kind === "trend") add(block.points.at(-1)?.display, [block.title, block.points.at(-1)?.label ?? ""].filter(Boolean).join(": "));
    }
  }
  add(/\$\d[\d.,]*\s?(?:billion|million|[BMK]\b)?|\d[\d.,]*\s?%/i.exec(story.title)?.[0].replace(/\s?billion/i, "B").replace(/\s?million/i, "M"), "");
  return found;
}

export interface CoverLine {
  readonly figure: string;
  /** What the figure measures, in the story's own words. */
  readonly label: string;
  /** The story's title. */
  readonly text: string;
  readonly band: string;
  readonly story: string;
}

export interface Cover {
  readonly lead: CoverLine;
  readonly lines: readonly CoverLine[];
}

export interface IssueStory extends Story {
  readonly figure: string;
}

export interface IssueSection {
  readonly id: string;
  readonly name: string;
  readonly depth: Band["depth"];
  /** True for "From your feeds": the sources filed under no section of the reader's own. */
  readonly implicit?: true;
  readonly status: BandDay["status"] | "waiting";
  readonly error?: string;
  /** One plain sentence when the section has no stories because the model is not answering. Then there is no error. */
  readonly waiting?: string;
  readonly stories: readonly IssueStory[];
  /** How many of the section's own titles there are, and how many recent posts they had. */
  readonly titles: number;
  readonly posts: number;
}

export interface Issue {
  readonly day: string;
  readonly number: number;
  readonly today: boolean;
  readonly status: "empty" | "running" | "ready";
  readonly cover: Cover | null;
  readonly sections: readonly IssueSection[];
  readonly seconds: number;
  readonly read: number;
  /** Null when what was read for this day was not kept, so there is nothing honest to count. */
  readonly leftOut: number | null;
  /** Whether the model is answering, the same as /api/status says. */
  readonly model?: ModelStatus;
  /** The most recent earlier issue that has stories, when this one has none. */
  readonly latest?: { readonly day: string; readonly stories: number; readonly seconds: number };
}

interface Listed {
  readonly section: IssueSection;
  readonly story: IssueStory;
}

function coverLine(item: Listed): CoverLine {
  const lead = labelledFigures(item.story)[0];
  return { figure: lead?.value ?? "", label: lead?.label ?? "", text: item.story.title, band: item.section.id, story: item.story.id };
}

/** A cover made without a model: the first story with a figure leads, the next three follow. */
export function plainCover(sections: readonly IssueSection[]): Cover | null {
  const all = listed(sections);
  const withFigure = all.filter((item) => item.story.figure);
  // One story from each section first, so the cover shows the range of the issue.
  const firsts = new Map<string, Listed>();
  for (const item of withFigure) if (!firsts.has(item.section.id)) firsts.set(item.section.id, item);
  const order = [...firsts.values(), ...withFigure];
  const unique = [...new Map(order.map((item) => [item.story.id, item])).values()];
  const lead = unique[0] ?? all[0];
  if (!lead) return null;
  return { lead: coverLine(lead), lines: unique.slice(1, 4).map(coverLine) };
}

export function coverPrompt(sections: readonly IssueSection[]): string {
  const rows = listed(sections).map((item, index) => `${index}. [${item.section.name}] ${item.story.title}${item.story.figure ? "" : " (no figure)"} — ${item.story.why}`);
  return [
    "These are the stories in today's issue. Choose the cover: the most consequential story leads, and three others follow, from different sections where you can.",
    "Choose by what the story is, not by how large a number is and not by a guess at who is reading. Do not choose a story marked (no figure).",
    'Answer with JSON only: {"lead":3,"others":[0,5,9]}',
    "",
    ...rows,
  ].join("\n");
}

/**
 * The sections of one day. The implicit section is there when some source is filed nowhere now,
 * and for a past day whenever it was written that day. A past day also keeps every section that told
 * stories that day and has since been removed, so removing a section never empties an old issue.
 */
async function sectionsOn(day: string, root: string): Promise<Section[]> {
  const made = await readSections(root);
  const sections = (await readDay(PICKED, day, root)) ? [pickedSection(), ...made] : made;
  const gone: Section[] = [];
  if (day < dayKey()) {
    const known = new Set([...sections.map((section) => section.id), EVERYTHING, PICKED]);
    for (const id of await bandFolders(root)) {
      if (known.has(id)) continue;
      const kept = await readDay(id, day, root);
      if (kept && kept.stories.length > 0) gone.push({ id, name: kept.name ?? nameFromId(id), is: "", isNot: "", depth: "brief", feeds: [] });
    }
  }
  const all = [...sections, ...gone];
  if (all.some((section) => section.implicit)) return all;
  return (await readDay(EVERYTHING, day, root)) ? [...all, implicitSection([])] : all;
}

/** Every folder under bands/, which is every section that has ever been written, removed or not. */
async function bandFolders(root: string): Promise<string[]> {
  try {
    return (await readdir(path.join(root, "bands"), { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    return [];
  }
}

/** A name for a removed section saved before days kept their name: "vc" is "VC", "deep-tech" is "Deep tech". */
export function nameFromId(id: string): string {
  const words = id.split(/[-_]+/).filter(Boolean);
  if (words.length === 1 && (words[0] ?? "").length <= 3) return id.toUpperCase();
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The model chooses which stories are on the cover. The figures and their words come from the stories. */
export function parseCover(answer: string, sections: readonly IssueSection[]): Cover | undefined {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start === -1 || end <= start) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(answer.slice(start, end + 1));
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || typeof parsed.lead !== "number") return undefined;
  const all = listed(sections);
  const taken = new Set<string>();
  const pick = (value: unknown): CoverLine | undefined => {
    const item = typeof value === "number" ? all[value] : undefined;
    if (!item || !item.story.figure || taken.has(item.story.id)) return undefined;
    taken.add(item.story.id);
    return coverLine(item);
  };
  const lead = pick(parsed.lead);
  if (!lead) return undefined;
  const lines = (Array.isArray(parsed.others) ? parsed.others : []).flatMap((value) => {
    const made = pick(value);
    return made ? [made] : [];
  });
  return { lead, lines: lines.slice(0, 3) };
}

export async function readIssue(day = dayKey(), root = agentDirectory(), alone = false): Promise<Issue> {
  const days = await issueDays(root);
  const model = modelStatus();
  const away = model.state === "limited" || model.state === "signed-out";
  const sections: IssueSection[] = [];
  let read = 0;
  for (const band of await sectionsOn(day, root)) {
    const made = await readDay(band.id, day, root);
    // The implicit section reads its own sources, which no other section reads, so its posts are counted on top.
    read = band.implicit ? read + (made?.read ?? 0) : Math.max(read, made?.read ?? 0);
    const considered = (await readJson(postsPath(root, band.id, day), postsFrom)) ?? [];
    sections.push({
      titles: band.feeds.length,
      posts: considered.filter((post) => band.feeds.includes(post.feed)).length,
      id: band.id,
      name: band.name,
      depth: band.depth,
      ...(band.implicit ? { implicit: true as const } : {}),
      status: made?.status ?? "waiting",
      ...waitingOrError(made, day === dayKey(), away ? model.reason : ""),
      stories: (made?.stories ?? []).map((story) => ({ ...story, figure: leadFigure(story) })),
    });
  }
  const stories = sections.flatMap((section) => section.stories);
  const busy = sections.some((section) => section.status === "running" || (section.status === "waiting" && day === dayKey()));
  const index = days.indexOf(day);
  return {
    day,
    number: index === -1 ? days.length + 1 : index + 1,
    today: day === dayKey(),
    status: busy ? "running" : stories.length > 0 ? "ready" : "empty",
    cover: (await readJson(coverPath(root, day), coverFrom)) ?? plainCover(sections),
    sections,
    seconds: stories.reduce((sum, story) => sum + story.seconds, 0),
    read,
    leftOut: await leftOutOrNull(day, root),
    ...(alone ? {} : { model }),
    ...(alone || stories.length > 0 ? {} : await latestBefore(day, days, root)),
  };
}

/** A section stopped by a model that was away says it is waiting. Anything else that went wrong is an error. */
export function waitingOrError(made: Pick<BandDay, "status" | "error" | "away" | "stories"> | undefined, today: boolean, awayNow: string): { readonly waiting?: string; readonly error?: string } {
  const empty = (made?.stories.length ?? 0) === 0;
  // A day saved before the mark existed carries the old raw message. It means the same thing.
  const wasAway = made?.away === true || /agent did not answer|model_error|agent returned/i.test(made?.error ?? "");
  if (made?.status === "error" && wasAway && empty) {
    return { waiting: awayNow || (today ? "The model was not answering when this was tried. It is tried again by itself." : "The model was not answering that day, so nothing was written.") };
  }
  if (!made && today && awayNow) return { waiting: awayNow };
  return made?.error ? { error: made.error } : {};
}

async function latestBefore(day: string, days: readonly string[], root: string): Promise<{ latest?: { day: string; stories: number; seconds: number } }> {
  for (const earlier of days.filter((item) => item < day).reverse().slice(0, 30)) {
    const issue = await readIssue(earlier, root, true);
    const stories = issue.sections.reduce((sum, section) => sum + section.stories.length, 0);
    if (stories > 0) return { latest: { day: earlier, stories, seconds: issue.seconds } };
  }
  return {};
}

/** Posts that were read for this day and are in no story. */
export async function leftOut(day = dayKey(), root = agentDirectory()): Promise<{ title: string; feed: string; feedName: string; url?: string }[]> {
  const used = new Set<string>();
  const posts = new Map<string, { title: string; feed: string; feedName: string; url?: string }>();
  for (const band of await sectionsOn(day, root)) {
    const made = await readDay(band.id, day, root);
    for (const story of made?.stories ?? []) for (const source of story.sources) used.add(source.url ?? `${source.feed}:${source.title}`);
    for (const post of (await readJson(postsPath(root, band.id, day), postsFrom)) ?? []) posts.set(post.url ?? `${post.feed}:${post.title}`, post);
  }
  return [...posts].filter(([key]) => !used.has(key)).map(([, post]) => post);
}

async function leftOutOrNull(day: string, root: string): Promise<number | null> {
  for (const band of await sectionsOn(day, root)) if (await readJson(postsPath(root, band.id, day), postsFrom)) return (await leftOut(day, root)).length;
  return null;
}

/** Every day that has an issue, newest first, with its cover. */
export async function listIssues(root = agentDirectory()): Promise<{ day: string; number: number; cover: Cover | null; stories: number; seconds: number }[]> {
  const days = await issueDays(root);
  const issues = [];
  for (const day of [...days].reverse().slice(0, 60)) {
    const issue = await readIssue(day, root, true);
    const stories = issue.sections.reduce((sum, section) => sum + section.stories.length, 0);
    if (stories > 0) issues.push({ day, number: issue.number, cover: issue.cover, stories, seconds: issue.seconds });
  }
  return issues;
}

/** Once every section of today is written, ask for the cover. It is asked for once a day. */
export function ensureCover(): Promise<void> {
  return afterBands(async () => {
    const root = agentDirectory();
    const day = dayKey();
    if (await readJson(coverPath(root, day), coverFrom)) return;
    const issue = await readIssue(day, root);
    if (issue.status !== "ready" || issue.sections.some((section) => section.stories.some((story) => !story.scenes))) return;
    const fallback = plainCover(issue.sections);
    if (!fallback) return;
    const answer = await askOnce({
      instructions: "You are the art director of a daily audio magazine. You answer with JSON only.",
      prompt: coverPrompt(issue.sections),
      faux: () => "",
    }).catch(() => "");
    await writeJson(coverPath(root, day), parseCover(answer, issue.sections) ?? fallback);
  });
}

/** A cover is made from the stories it was asked for, so a day that is written again loses it. */
export async function dropCover(day = dayKey(), root = agentDirectory()): Promise<void> {
  await rm(coverPath(root, day), { force: true });
}

export interface StandTitle {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly home: string;
  readonly sections: readonly string[];
  /** Posts from the last four days. */
  readonly fresh: number;
  /** Stories made from this title in the last thirty days. */
  readonly used: number;
  readonly error: string | null;
}

export async function standTitles(root = agentDirectory()): Promise<{ titles: StandTitle[]; sections: { id: string; name: string }[] }> {
  const book = await readBook(root);
  const floor = dayKey(new Date(Date.now() - USED_DAYS * 24 * 60 * 60 * 1000));
  const used = new Map<string, number>();
  for (const band of [...book.bands.map((item) => item.id), EVERYTHING]) {
    for (const day of await bandDays(root, band)) {
      if (day < floor) continue;
      for (const story of (await readDay(band, day, root))?.stories ?? []) {
        for (const feed of new Set(story.sources.map((source) => source.feed))) used.set(feed, (used.get(feed) ?? 0) + 1);
      }
    }
  }
  const now = Date.now();
  const titles: StandTitle[] = [];
  for (const feed of await listFeeds()) {
    const stored = await readStoredFeed(feed.id, root);
    titles.push({
      id: feed.id,
      name: feed.name,
      description: feed.description,
      home: feed.home,
      sections: book.bands.filter((band) => band.feeds.includes(feed.id)).map((band) => band.id),
      fresh: feed.heads.filter((head) => head.publishedAt && now - Date.parse(head.publishedAt) <= FRESH_MS).length,
      used: used.get(feed.id) ?? 0,
      // A source that failed its last check is marked, even when older posts are still on hand.
      error: stored.error && (stored.errorCount > 0 || !stored.document) ? stored.error : null,
    });
  }
  return { titles, sections: book.bands.map((band) => ({ id: band.id, name: band.name })) };
}

async function issueDays(root: string): Promise<string[]> {
  const book = await readBook(root);
  const days = new Set<string>();
  for (const band of new Set([...book.bands.map((item) => item.id), ...(await bandFolders(root)), EVERYTHING, PICKED])) for (const day of await bandDays(root, band)) days.add(day);
  return [...days].sort();
}

async function bandDays(root: string, band: string): Promise<string[]> {
  try {
    return (await readdir(path.join(root, "bands", band))).flatMap((name) => {
      const day = DAY_FILE.exec(name)?.[1];
      return day ? [day] : [];
    });
  } catch {
    return [];
  }
}

function listed(sections: readonly IssueSection[]): Listed[] {
  return sections.flatMap((section) => section.stories.map((story) => ({ section, story })));
}

function coverPath(root: string, day: string): string {
  return path.join(root, "covers", `${day}.json`);
}

function coverFrom(value: unknown): Cover | undefined {
  if (!isRecord(value) || !isLine(value.lead) || !Array.isArray(value.lines)) return undefined;
  return { lead: value.lead, lines: value.lines.filter(isLine) };
}

function isLine(value: unknown): value is CoverLine {
  // A cover saved before figures carried their own label is made again.
  return (
    isRecord(value) &&
    typeof value.figure === "string" &&
    typeof value.label === "string" &&
    typeof value.text === "string" &&
    typeof value.band === "string" &&
    typeof value.story === "string"
  );
}

function postsFrom(value: unknown): { title: string; feed: string; feedName: string; url?: string }[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((item) => {
    if (!isRecord(item) || typeof item.title !== "string" || typeof item.feed !== "string" || typeof item.feedName !== "string") return [];
    return [{ title: item.title, feed: item.feed, feedName: item.feedName, ...(typeof item.url === "string" ? { url: item.url } : {}) }];
  });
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
  const temp = `${file}.${process.pid}.partial`;
  await writeFile(temp, JSON.stringify(value, null, 2));
  await rename(temp, file);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
