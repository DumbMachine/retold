export interface FeedHead {
  readonly index: number;
  readonly title: string;
  readonly link?: string;
  readonly publishedAt?: string;
}

export interface FeedSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly home?: string;
  readonly heads?: readonly FeedHead[];
}

export interface FeedItem {
  readonly title: string;
  readonly link?: string;
  readonly publishedAt?: string;
  readonly summary?: string;
  readonly body?: string;
  /** A podcast episode's own sound. */
  readonly audio?: string;
  readonly audioSeconds?: number;
}

export interface PostSummary {
  readonly summary: string;
  readonly provider: string;
  readonly model: string;
}

export interface FeedDocument extends FeedSummary {
  readonly title: string;
  readonly siteUrl?: string;
  readonly items: readonly FeedItem[];
  readonly checkedAt: number | null;
  readonly succeededAt: number | null;
  readonly error: string | null;
  readonly refreshing: boolean;
}

export const REFRESH_CHOICES = [20, 60, 120, 360, 720, 1440] as const;

export type RefreshMinutes = (typeof REFRESH_CHOICES)[number];

export const REFRESH_LABELS: Record<RefreshMinutes, string> = {
  20: "20 minutes",
  60: "1 hour",
  120: "2 hours",
  360: "6 hours",
  720: "12 hours",
  1440: "24 hours",
};

export type FeedInterval = "default" | "never" | RefreshMinutes;

export interface FeedStatus {
  readonly id: string;
  readonly name: string;
  readonly interval: FeedInterval;
  readonly succeededAt: number | null;
  readonly error: string | null;
}

export interface FeedSettings {
  readonly refreshMinutes: RefreshMinutes;
  readonly refreshOnStart: boolean;
  readonly feeds: readonly FeedStatus[];
}

export function isFeedSummary(value: unknown): value is FeedSummary {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.description === "string" &&
    (value.home === undefined || typeof value.home === "string") &&
    (value.heads === undefined || (Array.isArray(value.heads) && value.heads.every(isFeedHead)))
  );
}

function isFeedHead(value: unknown): value is FeedHead {
  if (!isRecord(value) || typeof value.index !== "number" || typeof value.title !== "string") return false;
  return optionalString(value.link) && optionalString(value.publishedAt);
}

export function isFeedDocument(value: unknown): value is FeedDocument {
  if (!isFeedSummary(value) || !isRecord(value) || typeof value.title !== "string" || !Array.isArray(value.items)) {
    return false;
  }
  return (
    value.items.every(isFeedItem) &&
    nullableNumber(value.checkedAt) &&
    nullableNumber(value.succeededAt) &&
    (value.error === null || typeof value.error === "string") &&
    typeof value.refreshing === "boolean"
  );
}

function isFeedItem(value: unknown): value is FeedItem {
  if (!isRecord(value) || typeof value.title !== "string") return false;
  return (
    optionalString(value.link) &&
    optionalString(value.publishedAt) &&
    optionalString(value.summary) &&
    optionalString(value.body)
  );
}

function optionalString(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function nullableNumber(value: unknown): boolean {
  return value === null || typeof value === "number";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export async function loadFeeds(): Promise<readonly FeedSummary[]> {
  const body = await readJson("/api/feeds");
  if (!isRecord(body) || !Array.isArray(body.feeds) || !body.feeds.every(isFeedSummary)) {
    throw new Error("Unexpected feed list");
  }
  return body.feeds;
}

export async function loadFeed(id: string): Promise<FeedDocument> {
  const response = await fetch(`/api/feeds/${encodeURIComponent(id)}`);
  const body = await responseJson(response);
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not read that feed";
    throw new Error(message);
  }
  if (!isFeedDocument(body)) {
    throw new Error("Unexpected feed");
  }
  return body;
}

async function readJson(path: string): Promise<unknown> {
  const response = await fetch(path);
  const body = await responseJson(response);
  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`);
  }
  return body;
}

async function responseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("The feed API did not return JSON.");
  }
}

export async function refreshFeed(id: string): Promise<FeedDocument> {
  const response = await fetch(`/api/feeds/${encodeURIComponent(id)}/refresh`, { method: "POST" });
  const body = await responseJson(response);
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not refresh that feed";
    throw new Error(message);
  }
  if (!isFeedDocument(body)) throw new Error("Unexpected feed");
  return body;
}

export async function loadFeedSettings(): Promise<FeedSettings> {
  const body = await readJson("/api/feed-settings");
  if (!isFeedSettings(body)) throw new Error("Could not read feed settings.");
  return body;
}

export async function saveFeedSettings(input: {
  readonly refreshMinutes: FeedSettings["refreshMinutes"];
  readonly refreshOnStart: boolean;
  readonly intervals: Readonly<Record<string, FeedInterval>>;
}): Promise<FeedSettings> {
  const response = await fetch("/api/feed-settings", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const body = await responseJson(response);
  if (!response.ok || !isFeedSettings(body)) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not save feed settings.";
    throw new Error(message);
  }
  return body;
}

export async function refreshAllFeeds(): Promise<void> {
  const response = await fetch("/api/feeds/refresh", { method: "POST" });
  const body = await responseJson(response);
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not refresh feeds.";
    throw new Error(message);
  }
}

export async function summarizePost(id: string, index: number): Promise<PostSummary> {
  const response = await fetch(`/api/feeds/${encodeURIComponent(id)}/items/${index}/summary`, { method: "POST" });
  const body = await responseJson(response);
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not summarize that post";
    throw new Error(message);
  }
  if (!isPostSummary(body)) throw new Error("Unexpected summary");
  return body;
}

function isFeedSettings(value: unknown): value is FeedSettings {
  if (!isRecord(value) || !Array.isArray(value.feeds) || typeof value.refreshOnStart !== "boolean") return false;
  if (!isRefreshMinutes(value.refreshMinutes)) return false;
  return value.feeds.every(isFeedStatus);
}

function isFeedStatus(value: unknown): value is FeedStatus {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.name !== "string") return false;
  if (!nullableNumber(value.succeededAt) || !(value.error === null || typeof value.error === "string")) return false;
  return value.interval === "default" || value.interval === "never" || isRefreshMinutes(value.interval);
}

export function isRefreshMinutes(value: unknown): value is RefreshMinutes {
  return typeof value === "number" && REFRESH_CHOICES.some((choice) => choice === value);
}

function isPostSummary(value: unknown): value is PostSummary {
  if (!isRecord(value)) return false;
  return typeof value.summary === "string" && typeof value.provider === "string" && typeof value.model === "string";
}

export function formatWhen(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
