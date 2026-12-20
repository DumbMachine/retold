/**
 * The browser clipper's side of the app. The clipper is an extension (apps/clipper) that saves the page the reader
 * is on, a link, or a selection into the Library, or follows the site.
 *
 *   GET  /api/clipper/hello   { app, token }: only to an extension, never to a web page
 *   POST /api/clip            x-retold-token: the token. { action, url, title?, html?, text? }
 *   GET  /api/clip/{id}       x-retold-token: the token. How getting the text of what was saved is going
 *
 * A web page in the same browser can reach this program too, so nothing is taken on its word: the token is given
 * only to a request with no Origin or an extension's own (a page's request always names the page), on a loopback
 * address (a rebound host name is refused), and every clip must carry it.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { agentDirectory } from "./feeds.ts";
import { fileFollowed, followAddress } from "./follow.ts";
import { addFromAddress, addPage, addSelection, LibraryRequestError, progressOf, readingStep, readWork, removeWork, type Work } from "./library.ts";

export class ClipperRefused extends Error {}

const EXTENSION_ORIGIN = /^(?:chrome|moz|safari-web|edge)-extension:\/\//;
const LOOPBACK_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;

/** Whether a request may be given the token: from an extension, to this machine by a loopback name. */
export function mayGreet(headers: { readonly origin?: string | undefined; readonly host?: string | undefined }): boolean {
  if (!headers.host || !LOOPBACK_HOST.test(headers.host)) return false;
  return !headers.origin || EXTENSION_ORIGIN.test(headers.origin);
}

const cached = new Map<string, string>();

/** The token the clipper sends with every clip. Made once and kept in the app's folder. */
export async function clipperToken(root = agentDirectory()): Promise<string> {
  const known = cached.get(root);
  if (known) return known;
  const file = path.join(root, "clipper.json");
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as { token?: unknown };
    if (typeof parsed.token === "string" && parsed.token.length >= 32) {
      cached.set(root, parsed.token);
      return parsed.token;
    }
  } catch {
    // None yet.
  }
  const token = randomBytes(24).toString("base64url");
  await mkdir(root, { recursive: true });
  await writeFile(file, `${JSON.stringify({ token }, null, 2)}\n`, { mode: 0o600 });
  cached.set(root, token);
  return token;
}

export async function tokenMatches(sent: string | undefined, root = agentDirectory()): Promise<boolean> {
  if (!sent) return false;
  const token = Buffer.from(await clipperToken(root));
  const given = Buffer.from(sent);
  return given.length === token.length && timingSafeEqual(given, token);
}

export interface ClipInput {
  readonly action: "page" | "link" | "selection" | "follow" | "remove";
  readonly url: string;
  readonly title?: string;
  readonly html?: string;
  readonly text?: string;
  /** For remove: the work a save just made. */
  readonly id?: string;
}

/** How far something saved has got, as the clipper says it. Its text is fetched after the save is answered. */
export interface ClipStatus {
  readonly id: string;
  readonly title: string;
  readonly state: "reading" | "ready" | "failed";
  /** One plain sentence: what is being done, that the text is here, or why it could not be read. */
  readonly detail: string;
}

export type ClipResult =
  | { readonly kind: "saved"; readonly id: string; readonly title: string; readonly existing: boolean; readonly page: string; readonly status: ClipStatus }
  | { readonly kind: "followed"; readonly id: string; readonly name: string; readonly page: string }
  | { readonly kind: "removed"; readonly id: string };

export function clipInput(value: unknown): ClipInput {
  if (typeof value !== "object" || value === null) throw new ClipperRefused("Expected a clip");
  const record = value as Record<string, unknown>;
  const action = record.action;
  if (action !== "page" && action !== "link" && action !== "selection" && action !== "follow" && action !== "remove") throw new ClipperRefused("Unknown action");
  if (typeof record.url !== "string" || !/^https?:\/\//i.test(record.url)) throw new ClipperRefused("Only a web page can be saved.");
  const text = (field: unknown, limit: number) => (typeof field === "string" ? field.slice(0, limit) : undefined);
  const title = text(record.title, 300);
  const html = text(record.html, 20_000_000);
  const words = text(record.text, 200_000);
  const id = typeof record.id === "string" && /^[a-z0-9-]{1,80}$/.test(record.id) ? record.id : undefined;
  if (action === "remove" && !id) throw new ClipperRefused("Name what to take back.");
  return { action, url: record.url, ...(title ? { title } : {}), ...(html ? { html } : {}), ...(words ? { text: words } : {}), ...(id ? { id } : {}) };
}

export function statusOf(work: Work, now = Date.now()): ClipStatus {
  const { id, title } = work;
  if (work.status === "reading") return { id, title, state: "reading", detail: progressOf(work, now).detail };
  // Nothing was read. A work whose text is here can be heard, whatever the model did after that.
  if (work.units === 0) return { id, title, state: "failed", detail: work.error ?? "This could not be read." };
  return { id, title, state: "ready", detail: `${readingStep(work).done}. You can listen now.` };
}

export async function clipStatus(id: string, root = agentDirectory()): Promise<ClipStatus | undefined> {
  const work = await readWork(id, root);
  return work ? statusOf(work) : undefined;
}

export async function clip(input: ClipInput): Promise<ClipResult> {
  switch (input.action) {
    case "page": {
      const { work, existing } = await addPage({ url: input.url, ...(input.title ? { title: input.title } : {}), html: input.html ?? "" });
      return { kind: "saved", id: work.id, title: work.title, existing, page: `/library/${work.id}`, status: statusOf(work) };
    }
    case "link": {
      const work = await addFromAddress(input.url, agentDirectory(), input.title ?? "");
      return { kind: "saved", id: work.id, title: work.title, existing: work.status !== "reading", page: `/library/${work.id}`, status: statusOf(work) };
    }
    case "selection": {
      const work = await addSelection({ url: input.url, ...(input.title ? { title: input.title } : {}), text: input.text ?? "" });
      return { kind: "saved", id: work.id, title: work.title, existing: false, page: `/library/${work.id}`, status: statusOf(work) };
    }
    case "follow": {
      const feed = await followAddress(input.url);
      await fileFollowed(feed).catch(() => undefined);
      return { kind: "followed", id: feed.id, name: feed.name, page: `/feed/${feed.id}` };
    }
    case "remove": {
      // Undo takes back only what was saved from this very page, never anything else in the library.
      const work = await readWork(input.id ?? "");
      if (!work || work.origin !== input.url) throw new ClipperRefused("That is not the page just saved.");
      await removeWork(work.id);
      return { kind: "removed", id: work.id };
    }
    default: {
      const unreachable: never = input.action;
      return unreachable;
    }
  }
}

export function isClipProblem(error: unknown): boolean {
  return error instanceof ClipperRefused || error instanceof LibraryRequestError;
}
