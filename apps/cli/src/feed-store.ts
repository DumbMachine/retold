import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import type { FeedDocument } from "./feeds.ts";

export const REFRESH_CHOICES = [20, 60, 120, 360, 720, 1440] as const;
export const DEFAULT_REFRESH_MINUTES = 60;
export const MAX_STRETCH_MS = 5 * 60 * 60 * 1000;
export const PARSE_ERROR_LIMIT = 3;
export const FEED_TIMEOUT_MS = 20_000;

export type RefreshMinutes = (typeof REFRESH_CHOICES)[number];
export type StoredInterval = "default" | "never" | RefreshMinutes;

export interface FeedSettings {
  readonly refreshMinutes: RefreshMinutes;
  readonly refreshOnStart: boolean;
}

export interface StoredFeed {
  etag: string | null;
  lastModified: string | null;
  bodyHash: string | null;
  checkedAt: number | null;
  succeededAt: number | null;
  error: string | null;
  errorCount: number;
  nextCheckAt: number | null;
  interval: StoredInterval;
  document: FeedDocument | null;
}

export function emptyStoredFeed(): StoredFeed {
  return {
    etag: null,
    lastModified: null,
    bodyHash: null,
    checkedAt: null,
    succeededAt: null,
    error: null,
    errorCount: 0,
    nextCheckAt: null,
    interval: "default",
    document: null,
  };
}

export function defaultFeedSettings(): FeedSettings {
  return { refreshMinutes: DEFAULT_REFRESH_MINUTES, refreshOnStart: false };
}

export function isRefreshMinutes(value: unknown): value is RefreshMinutes {
  return typeof value === "number" && REFRESH_CHOICES.some((choice) => choice === value);
}

export function gapMs(floorMs: number, hintMs: number | null): number {
  const hinted = hintMs === null ? floorMs : Math.max(floorMs, hintMs);
  return Math.min(MAX_STRETCH_MS, hinted);
}

export function floorMs(settings: FeedSettings, interval: StoredInterval): number | null {
  if (interval === "never") return null;
  const minutes = interval === "default" ? settings.refreshMinutes : Math.max(settings.refreshMinutes, interval);
  return minutes * 60 * 1000;
}

export function feedIsDue(stored: StoredFeed, settings: FeedSettings, now: number): boolean {
  const floor = floorMs(settings, stored.interval);
  if (floor === null) return false;
  if (stored.errorCount >= PARSE_ERROR_LIMIT) return false;
  if (stored.nextCheckAt === null) return true;
  return now >= stored.nextCheckAt;
}

export async function readFeedSettings(root: string): Promise<FeedSettings> {
  try {
    const parsed = JSON.parse(await readFile(settingsPath(root), "utf8")) as unknown;
    if (!isRecord(parsed)) return defaultFeedSettings();
    return {
      refreshMinutes: isRefreshMinutes(parsed.refreshMinutes) ? parsed.refreshMinutes : DEFAULT_REFRESH_MINUTES,
      refreshOnStart: parsed.refreshOnStart === true,
    };
  } catch {
    return defaultFeedSettings();
  }
}

export async function writeFeedSettings(settings: FeedSettings, root: string): Promise<void> {
  await writeJson(settingsPath(root), settings);
}

export async function readStoredFeed(id: string, root: string): Promise<StoredFeed> {
  try {
    const parsed = JSON.parse(await readFile(cachePath(root, id), "utf8")) as unknown;
    return normalizeStored(parsed);
  } catch {
    return emptyStoredFeed();
  }
}

export async function writeStoredFeed(id: string, stored: StoredFeed, root: string): Promise<void> {
  await writeJson(cachePath(root, id), stored);
}

export async function removeStoredFeed(id: string, root: string): Promise<void> {
  await rm(cachePath(root, id), { force: true });
}

export function normalizeInterval(value: unknown, floorMinutes: RefreshMinutes): StoredInterval {
  if (value === "default" || value === "never") return value;
  if (isRefreshMinutes(value) && value >= floorMinutes) return value;
  return "default";
}

function normalizeStored(value: unknown): StoredFeed {
  const empty = emptyStoredFeed();
  if (!isRecord(value)) return empty;
  return {
    etag: typeof value.etag === "string" && value.etag.length > 0 ? value.etag : null,
    lastModified: typeof value.lastModified === "string" && value.lastModified.length > 0 ? value.lastModified : null,
    bodyHash: typeof value.bodyHash === "string" && value.bodyHash.length > 0 ? value.bodyHash : null,
    checkedAt: typeof value.checkedAt === "number" ? value.checkedAt : null,
    succeededAt: typeof value.succeededAt === "number" ? value.succeededAt : null,
    error: typeof value.error === "string" && value.error.length > 0 ? value.error : null,
    errorCount: typeof value.errorCount === "number" && value.errorCount > 0 ? Math.floor(value.errorCount) : 0,
    nextCheckAt: typeof value.nextCheckAt === "number" ? value.nextCheckAt : null,
    interval: value.interval === "never" || isRefreshMinutes(value.interval) ? value.interval : "default",
    document: isDocument(value.document) ? value.document : null,
  };
}

function isDocument(value: unknown): value is FeedDocument {
  if (!isRecord(value) || typeof value.title !== "string" || !Array.isArray(value.items)) return false;
  return value.items.every((item) => isRecord(item) && typeof item.title === "string");
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  await rename(temporary, file);
}

function settingsPath(root: string): string {
  return path.join(root, "feed-settings.json");
}

function cachePath(root: string, id: string): string {
  return path.join(root, "feed-cache", `${id}.json`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
