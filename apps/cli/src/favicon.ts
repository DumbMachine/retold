import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { DISCOVER_SOURCES } from "./discover.ts";
import { agentDirectory, listFeedSources } from "./feeds.ts";
import { readStoredFeed } from "./feed-store.ts";
import { listWorks } from "./library.ts";

const ICON_BYTES = 1_000_000;
const PAGE_BYTES = 500_000;
const CACHE_MS = 7 * 24 * 60 * 60 * 1000;
const MISS_MS = 60 * 60 * 1000;

export interface FaviconFile {
  readonly bytes: Buffer;
  readonly type: string;
}

export class FaviconError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "FaviconError";
    this.status = status;
  }
}

const pending = new Map<string, Promise<FaviconFile | null>>();
const misses = new Map<string, number>();
let hostsInFlight: Promise<Set<string>> | undefined;

export async function loadFavicon(pageUrl: string, allow?: (host: string) => boolean | Promise<boolean>): Promise<FaviconFile | null> {
  const page = parseHttpUrl(pageUrl);
  if (!page) throw new FaviconError(400, "A favicon address must be http or https");
  const permitted = allow ? await allow(page.host) : await libraryHost(page.host);
  if (!permitted) throw new FaviconError(403, "That site is not followed or in the library");
  const key = page.href;
  const existing = pending.get(key);
  if (existing) return existing;
  const run = resolveFavicon(page).finally(() => {
    if (pending.get(key) === run) pending.delete(key);
  });
  pending.set(key, run);
  return run;
}

export function iconCandidates(html: string, base: string): readonly string[] {
  const found: { href: string; score: number }[] = [];
  const tags = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    const rel = attr(tag, "rel")?.toLowerCase() ?? "";
    if (!/\b(?:shortcut icon|apple-touch-icon(?:-precomposed)?|icon)\b/.test(rel)) continue;
    const href = attr(tag, "href");
    if (!href || href.startsWith("data:") || href.startsWith("javascript:")) continue;
    if (/\.svg(?:$|\?)/i.test(href)) continue;
    let absolute: URL;
    try {
      absolute = new URL(href, base);
    } catch {
      continue;
    }
    if (absolute.protocol !== "http:" && absolute.protocol !== "https:") continue;
    found.push({ href: absolute.href, score: sizeScore(attr(tag, "sizes"), rel) });
  }
  found.sort((left, right) => right.score - left.score);
  const hrefs = [...new Set(found.map((item) => item.href))];
  try {
    const fallback = new URL("/favicon.ico", base).href;
    if (!hrefs.includes(fallback)) hrefs.push(fallback);
  } catch {
    // The page address was not a URL. Candidates already collected stay as they are.
  }
  return hrefs;
}

export function sniffImage(bytes: Buffer): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 6) {
    const gif = bytes.toString("ascii", 0, 6);
    if (gif === "GIF87a" || gif === "GIF89a") return "image/gif";
  }
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) return "image/x-icon";
  return null;
}

async function resolveFavicon(page: URL): Promise<FaviconFile | null> {
  const missed = misses.get(page.href);
  if (missed !== undefined && Date.now() - missed < MISS_MS) return null;
  const cached = await readCache(page.href);
  if (cached) return cached;
  for (const candidate of await discoverIcons(page)) {
    const icon = await fetchIcon(candidate, page);
    if (!icon) continue;
    await writeCache(page.href, icon);
    return icon;
  }
  misses.set(page.href, Date.now());
  return null;
}

async function discoverIcons(page: URL): Promise<readonly string[]> {
  try {
    const response = await fetchChecked(page, page, "text/html,application/xhtml+xml");
    if (!response) return [new URL("/favicon.ico", page).href];
    if (!response.ok) {
      await response.body?.cancel();
      return [new URL("/favicon.ico", page).href];
    }
    const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    const bytes = await readLimited(response, PAGE_BYTES);
    if (type.startsWith("image/") && sniffImage(bytes)) return [response.url || page.href];
    const html = bytes.toString("utf8");
    if (!html.includes("<")) return [new URL("/favicon.ico", page).href];
    return iconCandidates(html, response.url || page.href);
  } catch {
    return [new URL("/favicon.ico", page).href];
  }
}

async function fetchIcon(href: string, page: URL): Promise<FaviconFile | null> {
  let icon: URL;
  try {
    icon = new URL(href);
  } catch {
    return null;
  }
  if (!samePrivateNetwork(icon, page)) return null;
  try {
    const response = await fetchChecked(icon, page, "image/avif,image/webp,image/png,image/jpeg,image/gif,image/x-icon,*/*");
    if (!response?.ok) {
      await response?.body?.cancel();
      return null;
    }
    const bytes = await readLimited(response, ICON_BYTES);
    const type = sniffImage(bytes);
    if (!type) return null;
    return { bytes, type };
  } catch {
    return null;
  }
}

async function fetchChecked(target: URL, page: URL, accept: string): Promise<Response | undefined> {
  let current = target;
  for (let hop = 0; hop < 5; hop += 1) {
    if (!samePrivateNetwork(current, page)) return undefined;
    const response = await fetch(current, {
      redirect: "manual",
      headers: { accept, "user-agent": "hello-rss/0.2" },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status < 300 || response.status >= 400) return response;
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (!location) return undefined;
    current = new URL(location, current);
  }
  return undefined;
}

function samePrivateNetwork(target: URL, page: URL): boolean {
  if (target.protocol !== "http:" && target.protocol !== "https:") return false;
  if (target.username !== "" || target.password !== "") return false;
  if (!isPrivateHost(target.hostname)) return true;
  return target.hostname.toLowerCase() === page.hostname.toLowerCase();
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "::1" || host === "0.0.0.0") return true;
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (!v4) return false;
  const a = Number(v4[1]);
  const b = Number(v4[2]);
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

async function libraryHost(host: string): Promise<boolean> {
  const hosts = await iconHosts();
  return hosts.has(host.toLowerCase());
}

function iconHosts(): Promise<Set<string>> {
  if (hostsInFlight) return hostsInFlight;
  const run = collectHosts().finally(() => {
    if (hostsInFlight === run) hostsInFlight = undefined;
  });
  hostsInFlight = run;
  return run;
}

async function collectHosts(): Promise<Set<string>> {
  const hosts = new Set<string>();
  const add = (value: string) => {
    const url = parseHttpUrl(value);
    if (url) hosts.add(url.host.toLowerCase());
  };
  for (const source of DISCOVER_SOURCES) {
    add(source.site);
    add(source.url);
  }
  const root = agentDirectory();
  for (const feed of await listFeedSources()) {
    add(feed.url);
    const stored = await readStoredFeed(feed.id, root);
    if (stored.document?.siteUrl) add(stored.document.siteUrl);
  }
  // A link, a clipped page or a video in the library wears its site's icon too. An uploaded file has no site.
  for (const work of await listWorks(root)) add(work.origin);
  return hosts;
}

function parseHttpUrl(value: string): URL | undefined {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    if (url.username !== "" || url.password !== "") return undefined;
    return url;
  } catch {
    return undefined;
  }
}

function attr(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>]+))`, "i").exec(tag);
  const value = match?.[1] ?? match?.[2] ?? match?.[3];
  return value && value.length > 0 ? value : undefined;
}

function sizeScore(sizes: string | undefined, rel: string): number {
  if (!sizes || sizes.trim().length === 0) return rel.includes("apple-touch") ? 64 : 16;
  if (sizes.trim() === "any") return 256;
  let best = 0;
  for (const part of sizes.split(/\s+/)) {
    const match = /^(\d+)x\d+$/i.exec(part);
    if (!match?.[1]) continue;
    best = Math.max(best, Number(match[1]));
  }
  return best;
}

async function readLimited(response: Response, max: number): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    total += next.value.byteLength;
    if (total > max) {
      await reader.cancel();
      return Buffer.alloc(0);
    }
    chunks.push(Buffer.from(next.value));
  }
  return Buffer.concat(chunks);
}

function cacheHash(href: string): string {
  return createHash("sha256").update(href).digest("hex");
}

async function readCache(href: string): Promise<FaviconFile | null> {
  const hash = cacheHash(href);
  try {
    const info = await stat(cachePath(hash, "img"));
    if (Date.now() - info.mtimeMs > CACHE_MS) return null;
    const type = (await readFile(cachePath(hash, "type"), "utf8")).trim();
    if (!type.startsWith("image/")) return null;
    const bytes = await readFile(cachePath(hash, "img"));
    if (!sniffImage(bytes)) return null;
    return { bytes, type };
  } catch {
    return null;
  }
}

async function writeCache(href: string, icon: FaviconFile): Promise<void> {
  const directory = path.join(agentDirectory(), "favicons");
  await mkdir(directory, { recursive: true });
  const hash = cacheHash(href);
  await writeAtomic(cachePath(hash, "img"), icon.bytes);
  await writeAtomic(cachePath(hash, "type"), Buffer.from(icon.type));
}

function cachePath(hash: string, kind: "img" | "type"): string {
  return path.join(agentDirectory(), "favicons", `${hash}.${kind}`);
}

async function writeAtomic(file: string, bytes: Buffer): Promise<void> {
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, bytes, { mode: 0o600 });
  await rename(temporary, file);
}
