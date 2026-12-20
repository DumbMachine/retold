/**
 * The clipper's one way to Retold: the app on this computer, at http://127.0.0.1:<port>. It asks the app once for
 * a token (the app gives it only to an extension), keeps it, and sends it with every clip. A clip is the page as
 * the browser shows it, a link, a selection, or a site to follow.
 */
import { browser, type Browser } from "wxt/browser";
import { storage } from "wxt/utils/storage";

export const portItem = storage.defineItem<number>("local:port", { fallback: 4173 });
const tokenItem = storage.defineItem<string | null>("local:token", { fallback: null });

export class NotRunning extends Error {}
export class CannotSave extends Error {}

export type Action = "page" | "link" | "selection" | "follow" | "remove";

export interface Clip {
  readonly action: Action;
  readonly url: string;
  readonly title?: string;
  readonly html?: string;
  readonly text?: string;
  readonly id?: string;
}

/** How far something saved has got: its text is fetched after the save is answered. */
export interface SavedStatus {
  readonly id: string;
  readonly title: string;
  readonly state: "reading" | "ready" | "failed";
  readonly detail: string;
}

export type Saved =
  | { readonly kind: "saved"; readonly id: string; readonly title: string; readonly existing: boolean; readonly page: string; readonly status?: SavedStatus }
  | { readonly kind: "followed"; readonly id: string; readonly name: string; readonly page: string }
  | { readonly kind: "removed"; readonly id: string };

export async function appBase(): Promise<string> {
  return `http://127.0.0.1:${await portItem.getValue()}`;
}

/** Asks the app who it is, and takes its token. Says plainly when the app is not open. */
async function greet(): Promise<string> {
  const base = await appBase();
  let response: Response;
  try {
    response = await fetch(`${base}/api/clipper/hello`, { signal: AbortSignal.timeout(3_000) });
  } catch {
    throw new NotRunning("Retold isn't open. Open it on this computer, then try again.");
  }
  const body = (await response.json().catch(() => null)) as { app?: string; token?: string; error?: string } | null;
  if (!response.ok || body?.app !== "Retold" || !body.token) throw new NotRunning(body?.error ?? "Something else is answering on that port. Check the port Retold uses.");
  await tokenItem.setValue(body.token);
  return body.token;
}

/** Whether the app is open and answering, for the popup's first look. */
export async function connected(): Promise<boolean> {
  try {
    await greet();
    return true;
  } catch {
    return false;
  }
}

/** Sends one clip. A token the app no longer knows is asked for again, once. */
export async function send(clip: Clip): Promise<Saved> {
  const base = await appBase();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = (attempt === 0 ? await tokenItem.getValue() : null) ?? (await greet());
    let response: Response;
    try {
      response = await fetch(`${base}/api/clip`, { method: "POST", headers: { "content-type": "application/json", "x-retold-token": token }, body: JSON.stringify(clip) });
    } catch {
      throw new NotRunning("Retold isn't open. Open it on this computer, then try again.");
    }
    if (response.status === 401 && attempt === 0) continue;
    const body = (await response.json().catch(() => null)) as (Saved & { error?: string }) | null;
    if (!response.ok || !body) throw new CannotSave(body?.error ?? "Retold could not save that.");
    return body;
  }
  throw new CannotSave("Retold did not accept the clipper. Open the clipper again.");
}

/** How what was saved is going, or null when the app cannot say. */
export async function statusOf(id: string): Promise<SavedStatus | null> {
  try {
    const response = await fetch(`${await appBase()}/api/clip/${id}`, { headers: { "x-retold-token": (await tokenItem.getValue()) ?? "" }, signal: AbortSignal.timeout(5_000) });
    return response.ok ? ((await response.json()) as SavedStatus) : null;
  } catch {
    return null;
  }
}

/** What the page holds, read from the tab: its HTML as shown, its title, the selection, and whether it has a feed. */
export interface PageLook {
  readonly url: string;
  readonly title: string;
  readonly html: string;
  readonly selection: string;
  readonly hasFeed: boolean;
}

export async function look(tabId: number): Promise<PageLook | null> {
  try {
    const [result] = await browser.scripting.executeScript({
      target: { tabId },
      func: () => ({
        url: location.href,
        title: document.title,
        html: document.documentElement.outerHTML,
        selection: String(window.getSelection() ?? "").trim(),
        hasFeed: Boolean(document.querySelector('link[rel~="alternate"][type*="rss"], link[rel~="alternate"][type*="atom"]')),
      }),
    });
    return (result?.result as PageLook | undefined) ?? null;
  } catch {
    // A browser page, the store, or a PDF in the viewer: nothing can be read from it.
    return null;
  }
}

export function savable(url: string | undefined): url is string {
  return Boolean(url && /^https?:\/\//i.test(url) && !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(url));
}

/** Sites whose feed the app finds by itself, so Follow is offered on them whether or not the page names one. */
export function followable(url: string, hasFeed: boolean): boolean {
  return hasFeed || /^https?:\/\/(?:www\.)?(?:youtube\.com\/(?:@|channel\/|c\/)|podcasts\.apple\.com\/|reddit\.com\/r\/)/i.test(url);
}

/** Saves a tab's page: as the browser shows it when it can be read, else by its address. */
export async function savePage(tab: Browser.tabs.Tab): Promise<Saved> {
  if (!savable(tab.url) || tab.id === undefined) throw new CannotSave("This page can't be saved. Open an article or a video first.");
  const page = /\.pdf(?:$|[?#])/i.test(tab.url) ? null : await look(tab.id);
  if (!page) return send({ action: "link", url: tab.url, ...(tab.title ? { title: tab.title } : {}) });
  return send({ action: "page", url: page.url, title: page.title, html: page.html });
}

export async function openInRetold(page: string): Promise<void> {
  await browser.tabs.create({ url: `${await appBase()}${page}` });
}

/** A small note on the page itself, in Retold's colours, for a save made without the popup. */
export async function toast(tabId: number, text: string, detail: string, href?: string): Promise<void> {
  try {
    await browser.scripting.executeScript({ target: { tabId }, func: drawToast, args: [text, detail, href ?? ""] });
  } catch {
    // The page cannot be drawn on. The badge says it instead. Firefox's older manifest calls the button browserAction.
    const button = browser.action ?? (browser as unknown as { browserAction: typeof browser.action }).browserAction;
    await button.setBadgeBackgroundColor({ color: "#f0a531" }).catch(() => undefined);
    await button.setBadgeText({ text: "✓", tabId }).catch(() => undefined);
    setTimeout(() => void button.setBadgeText({ text: "", tabId }).catch(() => undefined), 3_000);
  }
}

/** Runs in the page. Kept to itself: a shadow root, so the page's styles cannot reach it nor it the page's. */
function drawToast(text: string, detail: string, href: string): void {
  document.getElementById("retold-clipper-toast")?.remove();
  const host = document.createElement("div");
  host.id = "retold-clipper-toast";
  host.style.cssText = "all:initial;position:fixed;z-index:2147483647;right:20px;bottom:20px;";
  const root = host.attachShadow({ mode: "closed" });
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const colours = dark ? { bg: "#1e2029", fg: "#f3efe9", muted: "#a9a9b8", line: "#2f323f", echo: "#b7a6dc" } : { bg: "#ffffff", fg: "#25233a", muted: "#6c6878", line: "#e7e0d5", echo: "#1c2a66" };
  const r = "M12 8H34C46.5 8 54 14.8 54 24.5C54 31.6 50 36.6 43.5 38.8L56.5 56H42.5L31.5 40.8H25V56H12Z M25 19H33C38 19 41 21.3 41 24.9C41 28.5 38 30.8 33 30.8H25Z";
  root.innerHTML = `<style>
    .t{display:flex;align-items:center;gap:12px;min-width:240px;max-width:340px;padding:12px 14px;border-radius:16px;background:${colours.bg};color:${colours.fg};border:2px solid ${colours.line};box-shadow:4px 3px 0 ${colours.echo};font:500 14px/1.35 -apple-system,BlinkMacSystemFont,"DM Sans","Segoe UI",sans-serif;animation:in .26s cubic-bezier(.3,1.4,.5,1)}
    .t b{display:block;font-weight:800}.t span{color:${colours.muted};font-size:12.5px}
    .t a{margin-left:auto;padding:7px 12px;border-radius:12px;background:#f0a531;color:#1c2a66;font-weight:800;font-size:11.5px;letter-spacing:.06em;text-transform:uppercase;text-decoration:none;box-shadow:2px 2px 0 ${colours.echo};white-space:nowrap}
    @keyframes in{from{opacity:0;transform:translateY(12px) scale(.96)}}
    @media (prefers-reduced-motion:reduce){.t{animation:none}}
  </style>
  <div class="t" role="status"><svg width="30" height="30" viewBox="-2 0 68 64" aria-hidden="true"><path fill="${colours.echo}" fill-rule="evenodd" transform="translate(5 3)" d="${r}"/><path fill="#f0a531" fill-rule="evenodd" d="${r}"/></svg><div><b></b><span></span></div>${href ? '<a target="_blank" rel="noopener">Open</a>' : ""}</div>`;
  root.querySelector("b")!.textContent = text;
  root.querySelector("span")!.textContent = detail;
  const link = root.querySelector("a");
  if (link) link.href = href;
  document.documentElement.append(host);
  setTimeout(() => host.remove(), 4_500);
}
