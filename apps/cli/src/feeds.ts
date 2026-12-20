import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import { parseFeed, type AnyFeed } from "feedsmith";

import { cutShort, excerpt, fillItemText, FULL_TEXT_MIN, plainArticle, type RawFeedItem } from "./article.ts";
import {
  FEED_TIMEOUT_MS,
  emptyStoredFeed,
  feedIsDue,
  floorMs,
  gapMs,
  isRefreshMinutes,
  normalizeInterval,
  readFeedSettings,
  readStoredFeed,
  removeStoredFeed,
  writeFeedSettings,
  writeStoredFeed,
  type FeedSettings,
  type RefreshMinutes,
  type StoredFeed,
  type StoredInterval,
} from "./feed-store.ts";

export interface FeedSource {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly url: string;
}

export interface FeedItem {
  readonly title: string;
  readonly link?: string;
  readonly publishedAt?: string;
  readonly summary?: string;
  readonly body?: string;
  /** A podcast episode's own sound. It plays instead of the voice. */
  readonly audio?: string;
  /** How long the episode runs, in seconds, when the feed says. */
  readonly audioSeconds?: number;
}

export interface FeedDocument {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly title: string;
  readonly siteUrl?: string;
  readonly items: readonly FeedItem[];
}

export interface FeedView extends FeedDocument {
  readonly home: string;
  readonly checkedAt: number | null;
  readonly succeededAt: number | null;
  readonly error: string | null;
  readonly refreshing: boolean;
}

export interface FeedSettingsView {
  readonly refreshMinutes: RefreshMinutes;
  readonly refreshOnStart: boolean;
  readonly feeds: readonly FeedStatus[];
}

export interface FeedStatus {
  readonly id: string;
  readonly name: string;
  readonly interval: StoredInterval;
  readonly succeededAt: number | null;
  readonly error: string | null;
}

const DEFAULT_FEEDS: readonly FeedSource[] = [
  {
    id: "hn",
    name: "Hacker News",
    description: "Front page stories.",
    url: "https://hnrss.org/frontpage",
  },
  {
    id: "bbc",
    name: "BBC News",
    description: "Top stories from BBC News.",
    url: "https://feeds.bbci.co.uk/news/rss.xml",
  },
  {
    id: "nasa",
    name: "NASA",
    description: "Latest NASA news.",
    url: "https://www.nasa.gov/feed/",
  },
];

const ITEM_LIMIT = 20;
const FEED_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface FeedChange {
  readonly name?: string;
  readonly description?: string;
  readonly url?: string;
}

export interface FeedPreviewItem {
  readonly index: number;
  readonly title: string;
  readonly link?: string;
  readonly publishedAt?: string;
  readonly summary?: string;
}

export interface FeedPreview {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly title: string;
  readonly siteUrl?: string;
  readonly items: readonly FeedPreviewItem[];
}

export type FeedSyncResult =
  | { readonly id: string; readonly name: string; readonly title: string; readonly itemCount: number }
  | { readonly id: string; readonly name: string; readonly error: string };

let catalog: FeedSource[] | undefined;
let catalogRoot: string | undefined;
let catalogChain: Promise<unknown> = Promise.resolve();
const refreshing = new Map<string, Promise<void>>();
const filling = new Map<string, Promise<void>>();
let refreshQueue: Promise<void> = Promise.resolve();

export function agentDirectory(): string {
  return process.env.HELLO_AGENT_DIR ?? path.join(homedir(), ".hello");
}

export interface FeedHead {
  readonly index: number;
  readonly title: string;
  readonly link?: string;
  readonly publishedAt?: string;
}

export async function listFeeds(): Promise<
  readonly { id: string; name: string; description: string; home: string; heads: readonly FeedHead[] }[]
> {
  const root = agentDirectory();
  const feeds = await readCatalog();
  const rows: { id: string; name: string; description: string; home: string; heads: FeedHead[] }[] = [];
  for (const feed of feeds) {
    const stored = await readStoredFeed(feed.id, root);
    rows.push({
      id: feed.id,
      name: feed.name,
      description: feed.description,
      home: publicationHome(feed.url, stored.document?.siteUrl),
      heads: feedHeads(stored.document),
    });
  }
  return rows;
}

function feedHeads(document: FeedDocument | null): FeedHead[] {
  if (!document) return [];
  return document.items.map((item, index) => ({
    index,
    title: item.title,
    ...(item.link ? { link: item.link } : {}),
    ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
  }));
}

export async function listFeedSources(): Promise<readonly FeedSource[]> {
  return readCatalog();
}

export async function findFeed(id: string): Promise<FeedSource | undefined> {
  const feeds = await readCatalog();
  return feeds.find((feed) => feed.id === id);
}

export async function addFeed(input: { readonly id?: string; readonly name: string; readonly description?: string; readonly url: string }): Promise<FeedSource> {
  const source: FeedSource = {
    id: input.id === undefined ? feedIdFrom(input.name) : requireFeedId(input.id),
    name: requireName(input.name),
    description: requireDescription(input.description ?? ""),
    url: requireUrl(input.url),
  };
  return mutate(async (feeds) => {
    if (feeds.some((feed) => feed.id === source.id)) throw new Error(`A feed named ${source.id} is already in the library`);
    feeds.push(source);
    await writeCatalog(feeds);
    try {
      await refreshFeed(source.id, { force: true });
      const stored = await readStoredFeed(source.id, agentDirectory());
      if (!stored.document) throw new Error(stored.error ?? `Couldn't read ${source.name}.`);
    } catch (error: unknown) {
      await writeCatalog(feeds.filter((feed) => feed.id !== source.id));
      await removeStoredFeed(source.id, agentDirectory());
      throw error;
    }
    return source;
  });
}

export async function updateFeed(id: string, change: FeedChange): Promise<FeedSource> {
  if (change.name === undefined && change.description === undefined && change.url === undefined) {
    throw new Error("Say what to change");
  }
  const feedId = requireFeedId(id);
  return mutate(async (feeds) => {
    const index = feeds.findIndex((feed) => feed.id === feedId);
    const current = feeds[index];
    if (!current) throw new Error(`Unknown feed: ${feedId}`);
    const next: FeedSource = {
      id: feedId,
      name: change.name === undefined ? current.name : requireName(change.name),
      description: change.description === undefined ? current.description : requireDescription(change.description),
      url: change.url === undefined ? current.url : requireUrl(change.url),
    };
    feeds[index] = next;
    await writeCatalog(feeds);
    if (next.url !== current.url) {
      const backup = await readStoredFeed(feedId, agentDirectory());
      const cleared = emptyStoredFeed();
      cleared.interval = backup.interval;
      await writeStoredFeed(feedId, cleared, agentDirectory());
      try {
        await refreshFeed(feedId, { force: true });
        const stored = await readStoredFeed(feedId, agentDirectory());
        if (!stored.document) throw new Error(stored.error ?? `Couldn't read ${next.name}.`);
      } catch (error: unknown) {
        feeds[index] = current;
        await writeCatalog(feeds);
        await writeStoredFeed(feedId, backup, agentDirectory());
        throw error;
      }
    }
    return next;
  });
}

export async function removeFeed(id: string): Promise<FeedSource> {
  const feedId = requireFeedId(id);
  return mutate(async (feeds) => {
    const current = feeds.find((feed) => feed.id === feedId);
    if (!current) throw new Error(`Unknown feed: ${feedId}`);
    await writeCatalog(feeds.filter((feed) => feed.id !== feedId));
    await removeStoredFeed(feedId, agentDirectory());
    return current;
  });
}

export async function readPost(id: string, index: number): Promise<{ readonly source: FeedSource; readonly item: FeedItem } | undefined> {
  if (!Number.isInteger(index) || index < 0) return undefined;
  const source = await findFeed(id);
  if (!source) return undefined;
  const feed = await openFeed(id);
  const item = feed.items[index];
  if (!item) return undefined;
  return { source, item };
}

export async function readFeed(id: string): Promise<FeedView> {
  await openFeed(id);
  await waitForArticles(id);
  const source = await findFeed(id);
  if (!source) throw new Error("No feed with that id.");
  const stored = await readStoredFeed(id, agentDirectory());
  if (!stored.document) throw new Error(stored.error ?? `Couldn't read ${source.name}.`);
  return viewOf(source, stored, busy(id));
}

export async function openFeed(id: string): Promise<FeedView> {
  const source = await findFeed(id);
  if (!source) throw new Error(`Unknown feed: ${id}`);
  const root = agentDirectory();
  const settings = await readFeedSettings(root);
  const stored = await readStoredFeed(id, root);
  if (stored.document) {
    const started = scheduleIfDue(id, stored, settings);
    resumeArticleFill(id, stored);
    return viewOf(source, stored, started || busy(id));
  }
  if (stored.checkedAt !== null && !feedIsDue(stored, settings, Date.now())) {
    throw new Error(stored.error ?? `Couldn't read ${source.name}.`);
  }
  await enqueueRefresh(id, true);
  const next = await readStoredFeed(id, root);
  if (!next.document) throw new Error(next.error ?? `Couldn't read ${source.name}.`);
  return viewOf(source, next, busy(id));
}

export function refreshFeed(id: string, options?: { readonly force?: boolean }): Promise<void> {
  return enqueueRefresh(id, options?.force === true);
}

export async function refreshDueFeeds(): Promise<void> {
  const root = agentDirectory();
  const settings = await readFeedSettings(root);
  const now = Date.now();
  for (const source of await readCatalog()) {
    const stored = await readStoredFeed(source.id, root);
    if (!feedIsDue(stored, settings, now)) continue;
    await enqueueRefresh(source.id, false);
  }
}

export async function refreshOnStartup(): Promise<void> {
  const settings = await readFeedSettings(agentDirectory());
  if (!settings.refreshOnStart) return;
  for (const source of await readCatalog()) {
    const stored = await readStoredFeed(source.id, agentDirectory());
    if (stored.interval === "never") continue;
    await enqueueRefresh(source.id, true);
  }
}

export async function feedSettingsView(): Promise<FeedSettingsView> {
  const root = agentDirectory();
  const settings = await readFeedSettings(root);
  const feeds = await readCatalog();
  const rows: FeedStatus[] = [];
  for (const source of feeds) {
    const stored = await readStoredFeed(source.id, root);
    rows.push({
      id: source.id,
      name: source.name,
      interval: normalizeInterval(stored.interval, settings.refreshMinutes),
      succeededAt: stored.succeededAt,
      error: stored.error,
    });
  }
  return { refreshMinutes: settings.refreshMinutes, refreshOnStart: settings.refreshOnStart, feeds: rows };
}

export async function saveFeedSettings(input: unknown): Promise<FeedSettingsView> {
  if (!isRecord(input)) throw new Error("Expected feed settings.");
  if (!isRefreshMinutes(input.refreshMinutes)) throw new Error("Choose a refresh interval from the list.");
  const settings: FeedSettings = {
    refreshMinutes: input.refreshMinutes,
    refreshOnStart: input.refreshOnStart === true,
  };
  const root = agentDirectory();
  await writeFeedSettings(settings, root);
  const intervals = isRecord(input.intervals) ? input.intervals : {};
  for (const source of await readCatalog()) {
    const stored = await readStoredFeed(source.id, root);
    stored.interval = normalizeInterval(intervals[source.id], settings.refreshMinutes);
    await writeStoredFeed(source.id, stored, root);
  }
  return feedSettingsView();
}

export async function syncFeeds(): Promise<readonly FeedSyncResult[]> {
  const sources = await readCatalog();
  const results: FeedSyncResult[] = [];
  for (const source of sources) {
    await enqueueRefresh(source.id, true);
    const stored = await readStoredFeed(source.id, agentDirectory());
    if (stored.error) {
      results.push({ id: source.id, name: source.name, error: stored.error });
      continue;
    }
    results.push({
      id: source.id,
      name: source.name,
      title: stored.document?.title ?? source.name,
      itemCount: stored.document?.items.length ?? 0,
    });
  }
  return results;
}

export function previewFeed(document: FeedDocument): FeedPreview {
  return {
    id: document.id,
    name: document.name,
    description: document.description,
    title: document.title,
    ...(document.siteUrl ? { siteUrl: document.siteUrl } : {}),
    items: document.items.map((item, index) => ({
      index,
      title: item.title,
      ...(item.link ? { link: item.link } : {}),
      ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
      ...(item.summary ? { summary: item.summary } : {}),
      ...(item.audio ? { audio: item.audio } : {}),
      ...(item.audioSeconds ? { audioSeconds: item.audioSeconds } : {}),
    })),
  };
}

/** Read a feed once and return it. Nothing is written to the library. */
export async function sampleFeed(source: FeedSource): Promise<FeedDocument> {
  const outcome = await fetchSource(
    {
      id: requireFeedId(source.id),
      name: requireName(source.name),
      description: requireDescription(source.description),
      url: requireUrl(source.url),
    },
    emptyStoredFeed(),
  );
  switch (outcome.kind) {
    case "ok":
      return outcome.document;
    case "same":
      throw new Error(`${source.name} returned an empty update.`);
    case "retry":
    case "parse":
      throw new Error(outcome.error);
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
}

function mutate<T>(run: (feeds: FeedSource[]) => Promise<T>): Promise<T> {
  const result = catalogChain.then(async () => run(await readCatalog()));
  catalogChain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function readCatalog(): Promise<FeedSource[]> {
  const root = agentDirectory();
  if (catalog && catalogRoot === root) return catalog.map(cloneFeed);
  try {
    catalog = parseCatalog(await readFile(catalogPath(), "utf8"));
  } catch (error: unknown) {
    if (!isNotFound(error)) throw error;
    // A new install follows nothing. First-time testers were shown sites they had never asked for.
    catalog = [];
  }
  catalogRoot = root;
  return catalog.map(cloneFeed);
}

async function writeCatalog(feeds: readonly FeedSource[]): Promise<void> {
  const directory = agentDirectory();
  await mkdir(directory, { recursive: true });
  const file = catalogPath();
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ feeds: feeds.map(cloneFeed) }, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, file);
  catalog = feeds.map(cloneFeed);
  catalogRoot = directory;
}

function catalogPath(): string {
  return path.join(agentDirectory(), "feeds.json");
}

function publicationHome(feedUrl: string, siteUrl: string | undefined): string {
  const candidate = siteUrl?.trim() ? siteUrl.trim() : feedUrl;
  try {
    const url = new URL(candidate);
    if ((url.protocol === "http:" || url.protocol === "https:") && url.username === "" && url.password === "") return url.toString();
  } catch {
    // The stored page address is not a URL. The feed address is already known to be one.
  }
  return feedUrl;
}

function parseCatalog(text: string): FeedSource[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new Error("The feed library is not valid JSON");
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.feeds)) throw new Error("The feed library is unreadable");
  return parsed.feeds.map((feed) => {
    if (!isRecord(feed) || typeof feed.id !== "string" || typeof feed.name !== "string" || typeof feed.description !== "string" || typeof feed.url !== "string") {
      throw new Error("The feed library is unreadable");
    }
    return {
      id: requireFeedId(feed.id),
      name: requireName(feed.name),
      description: requireDescription(feed.description),
      url: requireUrl(feed.url),
    };
  });
}

function scheduleIfDue(id: string, stored: StoredFeed, settings: FeedSettings): boolean {
  if (!feedIsDue(stored, settings, Date.now())) return false;
  void enqueueRefresh(id, false);
  return true;
}

function enqueueRefresh(id: string, force: boolean): Promise<void> {
  const key = refreshKey(id);
  const existing = refreshing.get(key);
  if (existing && !force) return existing;
  const run = refreshQueue.then(() => refreshUnlocked(id, force));
  refreshQueue = run.then(
    () => undefined,
    () => undefined,
  );
  const tracked = run.finally(() => {
    if (refreshing.get(key) === tracked) refreshing.delete(key);
  });
  refreshing.set(key, tracked);
  return tracked;
}

async function refreshUnlocked(id: string, force: boolean): Promise<void> {
  const root = agentDirectory();
  const source = await findFeed(id);
  if (!source) return;
  const settings = await readFeedSettings(root);
  const stored = await readStoredFeed(id, root);
  if (!force && !feedIsDue(stored, settings, Date.now())) return;
  const floor = floorMs(settings, stored.interval) ?? settings.refreshMinutes * 60 * 1000;
  const now = Date.now();
  stored.checkedAt = now;
  let fill = false;
  try {
    const outcome = await fetchSource(source, stored);
    switch (outcome.kind) {
      case "same":
        commitSuccess(stored, now, gapMs(floor, outcome.hintMs), outcome.etag, outcome.lastModified);
        break;
      case "ok":
        if (outcome.document.items.length === 0 && stored.document && stored.document.items.length > 0) {
          stored.error = `${source.name} returned no items.`;
          stored.nextCheckAt = now + gapMs(floor, outcome.hintMs);
          break;
        }
        stored.document = outcome.document;
        stored.bodyHash = outcome.bodyHash;
        commitSuccess(stored, now, gapMs(floor, outcome.hintMs), outcome.etag, outcome.lastModified);
        fill = outcome.document.items.length > 0;
        break;
      case "retry":
        stored.error = outcome.error;
        stored.nextCheckAt = now + gapMs(floor, outcome.hintMs);
        break;
      case "parse":
        stored.error = outcome.error;
        stored.errorCount += 1;
        stored.nextCheckAt = now + floor;
        break;
      default: {
        const unreachable: never = outcome;
        return unreachable;
      }
    }
  } catch (error: unknown) {
    stored.error = fetchFailure(error, source);
    stored.nextCheckAt = now + floor;
  }
  await writeStoredFeed(id, stored, root);
  if (fill) startArticleFill(id);
}

function commitSuccess(
  stored: StoredFeed,
  now: number,
  gap: number,
  etag: string | null,
  lastModified: string | null,
): void {
  stored.succeededAt = now;
  stored.error = null;
  stored.errorCount = 0;
  stored.nextCheckAt = now + gap;
  if (etag) stored.etag = etag;
  if (lastModified) stored.lastModified = lastModified;
}

type FetchOutcome =
  | { readonly kind: "same"; readonly hintMs: number | null; readonly etag: string | null; readonly lastModified: string | null }
  | { readonly kind: "ok"; readonly document: FeedDocument; readonly bodyHash: string; readonly hintMs: number | null; readonly etag: string | null; readonly lastModified: string | null }
  | { readonly kind: "retry"; readonly error: string; readonly hintMs: number | null }
  | { readonly kind: "parse"; readonly error: string };

async function fetchSource(source: FeedSource, stored: StoredFeed): Promise<FetchOutcome> {
  const response = await fetch(source.url, {
    headers: {
      accept: "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/xml",
      "user-agent": "hello-rss/0.2",
      ...(stored.etag ? { "if-none-match": stored.etag } : {}),
      ...(stored.lastModified ? { "if-modified-since": stored.lastModified } : {}),
    },
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
  });
  const etag = headerOrNull(response.headers.get("etag"));
  const lastModified = headerOrNull(response.headers.get("last-modified"));
  if (response.status === 304) {
    return { kind: "same", hintMs: cacheHint(response, null, Date.now()), etag, lastModified };
  }
  if (response.status === 429 || response.status === 503) {
    return { kind: "retry", error: `${source.name} returned HTTP ${response.status}.`, hintMs: retryAfterMs(response, Date.now()) };
  }
  if (!response.ok) return { kind: "retry", error: `${source.name} returned HTTP ${response.status}.`, hintMs: null };
  const raw = await response.text();
  const hintMs = cacheHint(response, raw, Date.now());
  const bodyHash = createHash("sha256").update(raw).digest("hex");
  if (stored.bodyHash === bodyHash && stored.document) return { kind: "same", hintMs, etag, lastModified };
  let parsed: AnyFeed<string>;
  try {
    parsed = parseFeed(raw);
  } catch {
    return { kind: "parse", error: `${source.name} returned a feed that could not be read.` };
  }
  const view = feedView(parsed, source.url);
  const items = view.items.slice(0, ITEM_LIMIT);
  return {
    kind: "ok",
    hintMs,
    etag,
    lastModified,
    bodyHash,
    document: {
      id: source.id,
      name: source.name,
      description: source.description,
      title: view.title || source.name,
      siteUrl: view.siteUrl,
      items: items.map((item) => itemFromFeed(item)),
    },
  };
}

function busy(id: string): boolean {
  const key = refreshKey(id);
  return refreshing.has(key) || filling.has(key);
}

async function waitForArticles(id: string): Promise<void> {
  const key = refreshKey(id);
  for (;;) {
    const pending = refreshing.get(key);
    const articles = filling.get(key);
    if (!pending && !articles) return;
    await Promise.all([pending, articles].filter((job) => job !== undefined));
  }
}

// Reading the articles follows a download. If the program stopped before that
// finished, the saved items still have no text, and a feed that has not
// changed is never downloaded again. So the read is started again here, once
// per saved copy, since a page that cannot be read stays without text.
const fillTried = new Map<string, string>();

function resumeArticleFill(id: string, stored: StoredFeed): void {
  const document = stored.document;
  if (!document || !document.items.some((item) => item.link && (!item.body || cutShort(item.body)))) return;
  const key = refreshKey(id);
  const mark = stored.bodyHash ?? "";
  if (fillTried.get(key) === mark || busy(id)) return;
  fillTried.set(key, mark);
  startArticleFill(id);
}

function startArticleFill(id: string): void {
  const key = refreshKey(id);
  if (filling.has(key)) return;
  // Nothing waits on this. A failure leaves the feed's own text, and must not end the program.
  const task = fillArticles(id)
    .catch(() => undefined)
    .finally(() => {
      if (filling.get(key) === task) filling.delete(key);
    });
  filling.set(key, task);
}

async function fillArticles(id: string): Promise<void> {
  const root = agentDirectory();
  const stored = await readStoredFeed(id, root);
  const document = stored.document;
  if (!document) return;
  // A video from a followed channel is spoken from its transcript, a few new ones each time: the page of a video has no text to read.
  const transcripts = new Map<number, string>();
  const videos = document.items.flatMap((item, index) => (!item.body && item.link && /youtube\.com\/(?:watch|shorts)|youtu\.be\//.test(item.link) ? [index] : [])).slice(0, 5);
  if (videos.length > 0) {
    const { videoTranscript } = await import("./library.ts");
    for (const index of videos) {
      const link = document.items[index]?.link;
      const text = link ? await videoTranscript(link) : undefined;
      if (text) transcripts.set(index, text);
    }
  }
  const raw = document.items.map((item, index) => ({
    title: item.title,
    ...(item.link ? { link: item.link } : {}),
    ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
    ...(item.body || transcripts.has(index) ? { full: item.body ?? transcripts.get(index) } : {}),
    ...(item.summary ? { blurb: item.summary } : {}),
  }));
  const text = await fillItemText(raw, { cacheDir: path.join(root, "articles") });
  const current = await readStoredFeed(id, root);
  if (!current.document || current.bodyHash !== stored.bodyHash) return;
  current.document = {
    ...current.document,
    items: current.document.items.map((item, index) => ({
      ...item,
      ...(text[index]?.summary ? { summary: text[index].summary } : {}),
      ...(text[index]?.body ? { body: text[index].body } : {}),
    })),
  };
  await writeStoredFeed(id, current, root);
}

function itemFromFeed(item: RawFeedItem): FeedItem {
  const summary = excerpt(plainArticle(item.blurb) ?? plainArticle(item.full));
  const embedded = plainArticle(item.full);
  return {
    title: item.title,
    ...(item.link ? { link: item.link } : {}),
    ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
    ...(summary ? { summary } : {}),
    ...(embedded && embedded.length >= FULL_TEXT_MIN ? { body: embedded } : {}),
    ...(item.audio ? { audio: item.audio } : {}),
    ...(item.audioSeconds ? { audioSeconds: item.audioSeconds } : {}),
  };
}

function viewOf(source: FeedSource, stored: StoredFeed, refreshingNow: boolean): FeedView {
  const document = stored.document;
  return {
    id: source.id,
    name: source.name,
    description: source.description,
    title: document?.title || source.name,
    ...(document?.siteUrl ? { siteUrl: document.siteUrl } : {}),
    home: publicationHome(source.url, document?.siteUrl),
    items: document?.items ?? [],
    checkedAt: stored.checkedAt,
    succeededAt: stored.succeededAt,
    error: stored.error,
    refreshing: refreshingNow,
  };
}

function refreshKey(id: string): string {
  return `${agentDirectory()}\n${id}`;
}

function headerOrNull(value: string | null): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function cacheHint(response: Response, raw: string | null, now: number): number | null {
  const maxAge = maxAgeMs(response.headers.get("cache-control"));
  if (maxAge !== null) return maxAge;
  const expires = expiresMs(response.headers.get("expires"), now);
  const ttl = raw ? ttlMs(raw) : null;
  const values = [expires, ttl].filter((value): value is number => value !== null);
  if (values.length === 0) return null;
  return Math.max(...values);
}

function maxAgeMs(header: string | null): number | null {
  if (!header) return null;
  const match = /(?:^|,\s*)max-age=(\d+)/i.exec(header);
  if (!match?.[1]) return null;
  return Number(match[1]) * 1000;
}

function expiresMs(header: string | null, now: number): number | null {
  if (!header) return null;
  const at = Date.parse(header);
  if (Number.isNaN(at)) return null;
  return at - now;
}

function ttlMs(raw: string): number | null {
  const match = /<ttl>\s*(\d+)\s*<\/ttl>/i.exec(raw);
  if (!match?.[1]) return null;
  return Number(match[1]) * 60 * 1000;
}

function retryAfterMs(response: Response, now: number): number | null {
  const header = response.headers.get("retry-after");
  if (!header) return null;
  if (/^\d+$/.test(header.trim())) return Number(header.trim()) * 1000;
  const at = Date.parse(header);
  if (Number.isNaN(at)) return null;
  return Math.max(0, at - now);
}

function fetchFailure(error: unknown, source: FeedSource): string {
  const host = hostOf(source.url);
  if (error instanceof Error && error.name === "TimeoutError") return `${source.name} took too long to answer.`;
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
  if (cause) return `Couldn't reach ${host}: ${cause}.`;
  if (error instanceof Error && error.message && error.message !== "fetch failed") return error.message;
  return `Couldn't reach ${host}.`;
}

function hostOf(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return "the feed";
  }
}

function requireFeedId(value: string): string {
  const id = value.trim();
  if (!FEED_ID.test(id) || id.length > 40) {
    throw new Error("A feed id uses lowercase letters, numbers, and hyphens");
  }
  return id;
}

function feedIdFrom(name: string): string {
  const id = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return requireFeedId(id);
}

function requireName(value: string): string {
  const name = value.trim();
  if (name.length === 0 || name.length > 80) throw new Error("A feed name is required and stays under 80 characters");
  return name;
}

function requireDescription(value: string): string {
  const description = value.trim();
  if (description.length > 280) throw new Error("A feed description stays under 280 characters");
  return description;
}

function requireUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("A feed address must be http or https");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("A feed address must be http or https");
  if (url.username !== "" || url.password !== "") throw new Error("A feed address cannot include a password");
  return url.toString();
}

function cloneFeed(feed: FeedSource): FeedSource {
  return { id: feed.id, name: feed.name, description: feed.description, url: feed.url };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

interface ParsedFeed {
  readonly title: string;
  readonly siteUrl?: string;
  readonly items: readonly RawFeedItem[];
}

function feedView(parsed: AnyFeed<string>, base: string): ParsedFeed {
  switch (parsed.format) {
    case "rss":
      return {
        title: parsed.feed.title ?? "",
        siteUrl: parsed.feed.link,
        items: (parsed.feed.items ?? []).map((item) =>
          rawItem(base, item.title ?? "Untitled", item.link, dateText(item.pubDate), item.content?.encoded, item.description, audioOf(item.enclosures), secondsOf((item as { itunes?: { duration?: unknown } }).itunes?.duration)),
        ),
      };
    case "rdf":
      return {
        title: parsed.feed.title ?? "",
        siteUrl: parsed.feed.link,
        items: (parsed.feed.items ?? []).map((item) =>
          rawItem(base, item.title ?? "Untitled", item.link, undefined, item.content?.encoded, item.description),
        ),
      };
    case "atom": {
      const alternate = parsed.feed.links?.find((link) => link.rel === "alternate" || link.rel === undefined);
      return {
        title: parsed.feed.title?.value ?? "",
        siteUrl: alternate?.href,
        items: (parsed.feed.entries ?? []).map((entry) => {
          const entryLink = entry.links?.find((link) => link.rel === "alternate" || link.rel === undefined);
          const sound = entry.links?.find((link) => link.rel === "enclosure" && (link.type ?? "").startsWith("audio/"));
          // A YouTube feed keeps a video's description in its media group, not in the entry's summary.
          const media = (entry as { media?: { groups?: { description?: { value?: string } | string }[] } }).media?.groups?.[0]?.description;
          const mediaText = typeof media === "string" ? media : media?.value;
          return rawItem(
            base,
            entry.title?.value || "Untitled",
            entryLink?.href ?? entry.content?.src,
            dateText(entry.published ?? entry.updated),
            entry.content?.value,
            entry.summary?.value ?? mediaText,
            sound?.href,
          );
        }),
      };
    }
    case "json":
      return {
        title: parsed.feed.title ?? "",
        siteUrl: parsed.feed.home_page_url,
        items: (parsed.feed.items ?? []).map((item) =>
          rawItem(
            base,
            item.title ?? "Untitled",
            item.url ?? item.external_url,
            dateText(item.date_published ?? item.date_modified),
            item.content_html ?? item.content_text,
            item.summary,
          ),
        ),
      };
    default: {
      const unreachable: never = parsed;
      return unreachable;
    }
  }
}

function rawItem(
  base: string,
  title: string,
  link: string | undefined,
  publishedAt: string | undefined,
  full: string | undefined,
  blurb: string | undefined,
  audio?: string,
  audioSeconds?: number,
): RawFeedItem {
  const absolute = absoluteLink(link, base);
  const sound = absoluteLink(audio, base);
  return {
    title,
    ...(absolute ? { link: absolute } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(full ? { full } : {}),
    ...(blurb ? { blurb } : {}),
    ...(sound ? { audio: sound } : {}),
    ...(sound && audioSeconds ? { audioSeconds } : {}),
  };
}

/** A podcast's length as the feed gives it: seconds, or h:mm:ss. */
function secondsOf(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.round(value);
  if (typeof value !== "string") return undefined;
  const parts = value.trim().split(":").map(Number);
  if (parts.length === 0 || parts.some((part) => !Number.isFinite(part))) return undefined;
  const seconds = parts.reduce((sum, part) => sum * 60 + part, 0);
  return seconds > 0 ? Math.round(seconds) : undefined;
}

/** The first enclosure that is sound: a podcast episode. */
export function audioOf(enclosures: readonly { readonly url?: string; readonly type?: string }[] | undefined): string | undefined {
  const found = enclosures?.find((item) => item.url && ((item.type ?? "").startsWith("audio/") || /\.(mp3|m4a|aac|ogg|opus|wav)(?:$|\?)/i.test(item.url)));
  return found?.url;
}

function absoluteLink(value: string | undefined, base: string): string | undefined {
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  if (url.username !== "" || url.password !== "") return undefined;
  return url.toString();
}

function dateText(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim().length > 0) return value;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  return undefined;
}
