import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { readPage } from "./article.ts";
import { createChat, openChatWatch, type ChatStreamFrame } from "./chats.ts";
import { agentDirectory } from "./feeds.ts";
import { EAR_BRIEF } from "./ear.ts";

const ARTICLE_LIMIT = 4_000;
const PROMPT_LIMIT = 4_000;
const RUN_TIMEOUT_MS = 8 * 60 * 1000;
/** A page is read whole. Past this it would crowd everything else out of the chat, and the reader of it is told it goes on. */
const PAGE_LIMIT = 120_000;
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class PlaylistRequestError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "PlaylistRequestError";
    this.status = status;
  }
}

export interface SourceRef {
  readonly title: string;
  readonly url?: string;
  readonly feed?: string;
  readonly index?: number;
}

export interface Algorithm {
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly lastRunOn?: string;
}

export interface PlaylistSummary {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly algorithmId?: string;
  readonly chatId?: number;
  readonly status: "running" | "ready" | "error";
  readonly error?: string;
  readonly createdAt: string;
}

export interface Playlist extends PlaylistSummary {
  readonly markdown: string;
  readonly spoken: string;
  readonly sources: readonly SourceRef[];
}

interface ArticleMeta {
  readonly title: string;
  readonly prompt: string;
  readonly createdAt: string;
  readonly sources: readonly SourceRef[];
  readonly algorithmId?: string;
  readonly chatId?: number;
}

interface IndexFile {
  readonly items: readonly PlaylistSummary[];
}

interface AlgorithmFile {
  readonly items: readonly Algorithm[];
}

let runChain: Promise<void> = Promise.resolve();
let writeChain: Promise<void> = Promise.resolve();

export function capArticle(markdown: string): string {
  const text = markdown.replace(/\r\n/g, "\n").trim();
  if (text.length <= ARTICLE_LIMIT) return text;
  const cut = text.slice(0, ARTICLE_LIMIT);
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  if (sentence >= 2_400) return cut.slice(0, sentence + 1).trim();
  const space = cut.lastIndexOf(" ");
  return (space >= 2_400 ? cut.slice(0, space) : cut).trim();
}

export function spokenFromMarkdown(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function renderArticle(meta: ArticleMeta, markdown: string): string {
  return `---\n${JSON.stringify(meta)}\n---\n\n${markdown.trim()}\n`;
}

export function parseArticle(file: string): { meta: ArticleMeta; markdown: string } | undefined {
  if (!file.startsWith("---\n")) return undefined;
  const end = file.indexOf("\n---\n", 4);
  if (end === -1) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(file.slice(4, end));
  } catch {
    return undefined;
  }
  const meta = metaFrom(parsed);
  if (!meta) return undefined;
  return { meta, markdown: file.slice(end + 5).trim() };
}

export function algorithmsDue(items: readonly Algorithm[], today: string): readonly Algorithm[] {
  return items.filter((item) => item.lastRunOn !== today);
}

export function todayKey(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export async function listAlgorithms(root = agentDirectory()): Promise<readonly Algorithm[]> {
  return readAlgorithms(root);
}

export async function listPlaylists(root = agentDirectory()): Promise<readonly PlaylistSummary[]> {
  return readIndex(root);
}

export async function readPlaylist(id: string, root = agentDirectory()): Promise<Playlist | undefined> {
  const record = (await readIndex(root)).find((item) => item.id === id);
  if (!record) return undefined;
  if (record.status !== "ready") return { ...record, markdown: "", spoken: "", sources: [] };
  const article = await readArticle(root, id);
  if (!article) return { ...record, markdown: "", spoken: "", sources: [] };
  return {
    ...record,
    title: article.meta.title,
    markdown: article.markdown,
    spoken: spokenFromMarkdown(article.markdown),
    sources: article.meta.sources,
    ...(article.meta.chatId !== undefined ? { chatId: article.meta.chatId } : {}),
  };
}

export async function saveAlgorithm(prompt: string, id?: string, root = agentDirectory()): Promise<Algorithm> {
  const text = requirePrompt(prompt);
  return mutateAlgorithms(root, (items) => {
    const name = lineTitle(text);
    if (id) {
      const current = items.find((item) => item.id === id);
      if (!current) throw new PlaylistRequestError("Unknown algorithm", 404);
      const next: Algorithm = { ...current, name, prompt: text };
      return { items: items.map((item) => (item.id === id ? next : item)), value: next };
    }
    const algorithm: Algorithm = { id: uniqueId(name, items), name, prompt: text };
    return { items: [algorithm, ...items], value: algorithm };
  });
}

export async function dropAlgorithm(id: string, root = agentDirectory()): Promise<void> {
  await mutateAlgorithms(root, (items) => {
    if (!items.some((item) => item.id === id)) throw new PlaylistRequestError("Unknown algorithm", 404);
    return { items: items.filter((item) => item.id !== id), value: undefined };
  });
  await mutateIndex(root, (items) => ({
    items: items.map((item) => (item.algorithmId === id ? { ...item, algorithmId: undefined } : item)),
    value: undefined,
  }));
}

/** Save the prompt as a morning algorithm and keep it on this playlist. Today already ran. */
export async function keepMorning(playlistId: string, prompt: string, root = agentDirectory()): Promise<Algorithm> {
  const text = requirePrompt(prompt);
  const current = (await readIndex(root)).find((item) => item.id === playlistId);
  if (!current) throw new PlaylistRequestError("Unknown playlist", 404);
  const existing = current.algorithmId ?? (await readAlgorithms(root)).find((item) => item.prompt === text)?.id;
  const saved = await saveAlgorithm(text, existing, root);
  await markRan(root, saved.id, todayKey());
  await mutateIndex(root, (items) => ({
    items: items.map((item) => (item.id === playlistId ? { ...item, prompt: text, algorithmId: saved.id } : item)),
    value: undefined,
  }));
  return saved;
}

export async function sweepInterrupted(root = agentDirectory()): Promise<void> {
  await mutateIndex(root, (items) => ({
    items: items.map((item) =>
      item.status === "running" ? { ...item, status: "error" as const, error: "The run stopped. Run it again." } : item,
    ),
    value: undefined,
  }));
}

export function startPlaylist(input: {
  readonly prompt: string;
  readonly everyMorning?: boolean;
  readonly model?: string;
  readonly algorithmId?: string;
  readonly force?: boolean;
  /** Leave the playlist running without asking the agent. Tests use this. */
  readonly hold?: boolean;
}): Promise<PlaylistSummary> {
  const prompt = requirePrompt(input.prompt);
  const root = agentDirectory();
  return insertPlaylist(root, prompt, input).then((record) => {
    if (!input.hold && record.status === "running") enqueueRun(record.id, input.model);
    return record;
  });
}

export function runDuePlaylists(now = new Date()): Promise<void> {
  const root = agentDirectory();
  const today = todayKey(now);
  return readAlgorithms(root).then(async (items) => {
    for (const algorithm of algorithmsDue(items, today)) {
      await startPlaylist({ prompt: algorithm.prompt, everyMorning: true, algorithmId: algorithm.id });
    }
  });
}

export function publishPlaylist(
  id: string,
  input: { readonly title?: string; readonly markdown: string; readonly sources?: readonly SourceRef[] },
  root = agentDirectory(),
): Promise<Playlist> {
  return publishIn(root, id, input);
}

export async function readPlaylistPage(url: string): Promise<string> {
  const read = await readPage(url, { cacheDir: path.join(agentDirectory(), "articles") });
  if ("trouble" in read) throw new PlaylistRequestError(read.trouble, 502);
  const { text } = read;
  return text.length > PAGE_LIMIT ? `${text.slice(0, PAGE_LIMIT).trimEnd()}\n\n[The page goes on past here. Add it to the library to hear all of it.]` : text;
}

async function insertPlaylist(
  root: string,
  prompt: string,
  input: { readonly everyMorning?: boolean; readonly algorithmId?: string; readonly force?: boolean },
): Promise<PlaylistSummary> {
  const today = todayKey();
  let algorithmId = input.algorithmId;
  if (input.everyMorning) {
    if (!algorithmId) {
      algorithmId = (await readAlgorithms(root)).find((item) => item.prompt === prompt)?.id;
    }
    const saved = await saveAlgorithm(prompt, algorithmId, root);
    algorithmId = saved.id;
    await markRan(root, algorithmId, today);
    if (!input.force) {
      const open = (await readIndex(root)).find(
        (item) => item.algorithmId === algorithmId && todayKey(new Date(item.createdAt)) === today && item.status !== "error",
      );
      if (open) return open;
    }
  }
  const record: PlaylistSummary = {
    id: `p${randomBytes(4).toString("hex")}`,
    title: lineTitle(prompt),
    prompt,
    ...(algorithmId ? { algorithmId } : {}),
    status: "running",
    createdAt: new Date().toISOString(),
  };
  await mutateIndex(root, (items) => ({ items: [record, ...items].slice(0, 200), value: record }));
  return record;
}

function enqueueRun(id: string, model: string | undefined): void {
  const run = runChain.then(() => execute(id, model));
  runChain = run.then(
    () => undefined,
    () => undefined,
  );
}

async function execute(id: string, model: string | undefined): Promise<void> {
  const root = agentDirectory();
  const playlist = (await readIndex(root)).find((item) => item.id === id);
  if (!playlist || playlist.status !== "running") return;
  try {
    const chat = await createChat(jobMessage(playlist.prompt, playlist.id), model);
    await mutateIndex(root, (items) => ({
      items: items.map((item) => (item.id === id ? { ...item, chatId: chat.id } : item)),
      value: undefined,
    }));
    await settle(chat.id, id);
  } catch (error: unknown) {
    await fail(root, id, error instanceof Error && error.message ? error.message : "Could not write that playlist");
  }
}

function jobMessage(prompt: string, id: string): string {
  return [
    prompt,
    "",
    "Write this playlist as Markdown made only of paragraphs: no lists, tables, links or emphasis. The same text is read aloud and shown on the page, so stay under 4000 characters and stop on a sentence.",
    EAR_BRIEF,
    "Use list_feeds, read_feed, read_post, and read_page. Open a source before you cite it.",
    `The playlist already exists. Call publish_playlist with id "${id}", a title, the markdown, and the sources you opened.`,
    "A source from the library includes its feed id and item index. Do not start another playlist.",
  ].join("\n");
}

async function settle(chatId: number, playlistId: string): Promise<void> {
  const root = agentDirectory();
  const opened = await openChatWatch(chatId, undefined);
  let settled = false;
  try {
    await new Promise<void>((resolve) => {
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        void fail(root, playlistId, "The playlist took too long.").then(finish, finish);
      }, RUN_TIMEOUT_MS);
      const consider = (frame: ChatStreamFrame) => {
        if (frame.streaming || frame.activity.some((tool) => tool.status === "running")) return;
        const text = assistantText(frame);
        if (!text) {
          if (frame.error) void fail(root, playlistId, frame.error).then(finish, finish);
          return;
        }
        if (text.trimStart().startsWith("I heard you.")) {
          void fail(root, playlistId, "The model did not write a playlist.").then(finish, finish);
          return;
        }
        void publishIn(root, playlistId, { markdown: text, sources: linksFrom(text) }).then(finish, finish);
      };
      consider(opened.frame);
      opened.listen(consider);
    });
  } finally {
    await opened.close();
  }
}

function assistantText(frame: ChatStreamFrame): string {
  for (let index = frame.turns.length - 1; index >= 0; index -= 1) {
    const turn = frame.turns[index];
    if (turn?.role === "assistant" && turn.text.trim()) return turn.text.trim();
  }
  return frame.partial.trim();
}

async function publishIn(
  root: string,
  id: string,
  input: { readonly title?: string; readonly markdown: string; readonly sources?: readonly SourceRef[] },
): Promise<Playlist> {
  const markdown = capArticle(input.markdown);
  if (!markdown) throw new PlaylistRequestError("The playlist has no article");
  let published: Playlist | undefined;
  await mutateIndex(root, async (items) => {
    const current = items.find((item) => item.id === id);
    if (!current) throw new PlaylistRequestError("Unknown playlist", 404);
    if (current.status === "ready") {
      const existing = await readPlaylist(id, root);
      if (!existing) throw new PlaylistRequestError("Unknown playlist", 404);
      published = existing;
      return { items, value: undefined };
    }
    const sources = (input.sources ?? []).length > 0 ? cleanSources(input.sources ?? []) : linksFrom(markdown);
    const title = clip(input.title?.trim() || headingTitle(markdown) || current.title, 80);
    const meta: ArticleMeta = {
      title,
      prompt: current.prompt,
      createdAt: current.createdAt,
      sources,
      ...(current.algorithmId ? { algorithmId: current.algorithmId } : {}),
      ...(current.chatId !== undefined ? { chatId: current.chatId } : {}),
    };
    await writeArticle(root, id, renderArticle(meta, markdown));
    const next: PlaylistSummary = { ...current, title, status: "ready" };
    published = { ...next, markdown, spoken: spokenFromMarkdown(markdown), sources };
    return { items: items.map((item) => (item.id === id ? next : item)), value: undefined };
  });
  if (!published) throw new PlaylistRequestError("Unknown playlist", 404);
  return published;
}

async function fail(root: string, id: string, message: string): Promise<void> {
  await mutateIndex(root, (items) => ({
    items: items.map((item) => (item.id === id && item.status === "running" ? { ...item, status: "error" as const, error: message } : item)),
    value: undefined,
  }));
}

async function markRan(root: string, id: string, today: string): Promise<void> {
  await mutateAlgorithms(root, (items) => ({
    items: items.map((item) => (item.id === id ? { ...item, lastRunOn: today } : item)),
    value: undefined,
  }));
}

function linksFrom(markdown: string): SourceRef[] {
  const sources: SourceRef[] = [];
  for (const match of markdown.matchAll(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g)) {
    const title = match[1]?.trim();
    const url = match[2];
    if (!title || !url) continue;
    sources.push({ title: clip(title, 200), url });
    if (sources.length >= 12) break;
  }
  return sources;
}

function cleanSources(values: readonly SourceRef[]): SourceRef[] {
  const sources: SourceRef[] = [];
  for (const value of values) {
    const source = sourceFrom(value);
    if (!source) continue;
    sources.push(source);
    if (sources.length >= 12) break;
  }
  return sources;
}

function sourceFrom(value: unknown): SourceRef | undefined {
  if (!isRecord(value) || typeof value.title !== "string") return undefined;
  const title = value.title.trim();
  if (!title) return undefined;
  const source: { title: string; url?: string; feed?: string; index?: number } = { title: clip(title, 200) };
  if (typeof value.url === "string" && /^https?:\/\//i.test(value.url) && value.url.length <= 2_000) source.url = value.url;
  if (typeof value.feed === "string" && ID.test(value.feed) && value.feed.length <= 40) source.feed = value.feed;
  if (typeof value.index === "number" && Number.isInteger(value.index) && value.index >= 0 && value.index <= 500) {
    source.index = value.index;
  }
  return source;
}

function metaFrom(value: unknown): ArticleMeta | undefined {
  if (!isRecord(value) || typeof value.title !== "string" || typeof value.prompt !== "string" || typeof value.createdAt !== "string") {
    return undefined;
  }
  if (!Array.isArray(value.sources)) return undefined;
  const sources = value.sources.flatMap((item) => {
    const source = sourceFrom(item);
    return source ? [source] : [];
  });
  return {
    title: value.title,
    prompt: value.prompt,
    createdAt: value.createdAt,
    sources,
    ...(typeof value.algorithmId === "string" ? { algorithmId: value.algorithmId } : {}),
    ...(typeof value.chatId === "number" ? { chatId: value.chatId } : {}),
  };
}

function headingTitle(markdown: string): string {
  const heading = /^#{1,2}\s+(.+)$/m.exec(markdown);
  return heading?.[1]?.replace(/[*_`#]/g, "").trim() ?? "";
}

function lineTitle(prompt: string): string {
  const line = prompt.split("\n")[0]?.trim() ?? "";
  return clip(line || "Playlist", 80);
}

function clip(value: string, limit: number): string {
  const text = value.trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, limit - 1).trimEnd()}…`;
}

function requirePrompt(prompt: string): string {
  const text = prompt.trim();
  if (!text) throw new PlaylistRequestError("Write a prompt first");
  if (text.length > PROMPT_LIMIT) throw new PlaylistRequestError("That prompt is too long");
  return text;
}

function uniqueId(name: string, items: readonly { readonly id: string }[]): string {
  const base = slug(name);
  if (!items.some((item) => item.id === base)) return base;
  for (let suffix = 2; suffix < 100; suffix += 1) {
    const id = `${base.slice(0, 36)}-${suffix}`;
    if (!items.some((item) => item.id === id)) return id;
  }
  return `p${randomBytes(4).toString("hex")}`;
}

function slug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return base || "algorithm";
}

async function readArticle(root: string, id: string): Promise<{ meta: ArticleMeta; markdown: string } | undefined> {
  try {
    const file = await readFile(articlePath(root, id), "utf8");
    return parseArticle(file);
  } catch {
    return undefined;
  }
}

async function writeArticle(root: string, id: string, file: string): Promise<void> {
  const target = articlePath(root, id);
  await mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.partial`;
  await writeFile(temp, file);
  await rename(temp, target);
}

function articlePath(root: string, id: string): string {
  return path.join(root, "playlists", `${id}.md`);
}

async function readIndex(root: string): Promise<PlaylistSummary[]> {
  return readJson(path.join(root, "playlists", "index.json"), indexFrom);
}

async function readAlgorithms(root: string): Promise<Algorithm[]> {
  return readJson(path.join(root, "algorithms.json"), algorithmsFrom);
}

async function readJson<T>(file: string, parse: (value: unknown) => T[] | undefined): Promise<T[]> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as unknown;
    return parse(parsed) ?? [];
  } catch {
    return [];
  }
}

function indexFrom(value: unknown): PlaylistSummary[] | undefined {
  const items = isRecord(value) && Array.isArray(value.items) ? value.items : undefined;
  if (!items) return undefined;
  const records: PlaylistSummary[] = [];
  for (const item of items) {
    const record = summaryFrom(item);
    if (record) records.push(record);
  }
  return records;
}

function summaryFrom(value: unknown): PlaylistSummary | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.id !== "string" || !ID.test(value.id)) return undefined;
  if (typeof value.title !== "string" || typeof value.prompt !== "string" || typeof value.createdAt !== "string") return undefined;
  if (value.status !== "running" && value.status !== "ready" && value.status !== "error") return undefined;
  return {
    id: value.id,
    title: value.title,
    prompt: value.prompt,
    status: value.status,
    createdAt: value.createdAt,
    ...(typeof value.algorithmId === "string" ? { algorithmId: value.algorithmId } : {}),
    ...(typeof value.chatId === "number" ? { chatId: value.chatId } : {}),
    ...(typeof value.error === "string" ? { error: value.error } : {}),
  };
}

function algorithmsFrom(value: unknown): Algorithm[] | undefined {
  const items = isRecord(value) && Array.isArray(value.items) ? value.items : undefined;
  if (!items) return undefined;
  const records: Algorithm[] = [];
  for (const item of items) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string" || typeof item.prompt !== "string") continue;
    if (!ID.test(item.id)) continue;
    records.push({
      id: item.id,
      name: item.name,
      prompt: item.prompt,
      ...(typeof item.lastRunOn === "string" ? { lastRunOn: item.lastRunOn } : {}),
    });
  }
  return records;
}

async function mutateIndex<T>(root: string, change: (items: PlaylistSummary[]) => Promise<{ items: PlaylistSummary[]; value: T }> | { items: PlaylistSummary[]; value: T }): Promise<T> {
  const run = writeChain.then(async () => {
    const current = await readIndex(root);
    const next = await change([...current]);
    await writeJson(path.join(root, "playlists", "index.json"), { items: next.items } satisfies IndexFile);
    return next.value;
  });
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function mutateAlgorithms<T>(
  root: string,
  change: (items: Algorithm[]) => { items: Algorithm[]; value: T },
): Promise<T> {
  const run = writeChain.then(async () => {
    const current = await readAlgorithms(root);
    const next = change([...current]);
    await writeJson(path.join(root, "algorithms.json"), { items: next.items } satisfies AlgorithmFile);
    return next.value;
  });
  writeChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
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
