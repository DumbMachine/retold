import { useEffect, useState, type MouseEvent } from "react";

export type Route =
  | { readonly kind: "feeds" }
  | { readonly kind: "issue"; readonly day: string }
  | { readonly kind: "stand" }
  | { readonly kind: "back" }
  | { readonly kind: "editor" }
  | { readonly kind: "brief" }
  | { readonly kind: "read"; readonly day?: string }
  | { readonly kind: "missing" }
  | { readonly kind: "discover" }
  | { readonly kind: "discover-feed"; readonly id: string }
  | { readonly kind: "feed"; readonly id: string }
  | { readonly kind: "post"; readonly id: string; readonly index: number }
  | { readonly kind: "chat"; readonly id: number }
  | { readonly kind: "playlist"; readonly id: string }
  | { readonly kind: "algorithm"; readonly id: string }
  | { readonly kind: "library" }
  | { readonly kind: "work"; readonly id: string }
  | { readonly kind: "list"; readonly id: string }
  | { readonly kind: "gallery" }
  | { readonly kind: "review" }
  | { readonly kind: "settings" };

export type Place = "home" | "library" | "agent";

export const PLACE_ROOT: Record<Place, string> = { home: "/", library: "/library", agent: "/editor" };

/**
 * How moving about works. It is the rule of a phone app with tabs.
 *
 * Each of the three places keeps its own stack of pages. Opening a page pushes it onto the stack of the
 * place it belongs to. Going to another place shows the page that place was left on. Pressing the place
 * you are in goes to its first page and the top of it.
 *
 * The chevron goes one page up the stack of the place you are in. The browser's own back button undoes
 * the last move, whatever it was. The two do the same thing except straight after changing place: there
 * the browser goes to the place you came from, and the chevron still goes up.
 *
 * Every page on a stack has a key, and the scroll position is kept under that key. Coming back to a page
 * puts the scroll where it was; a page opened fresh starts at the top.
 */
interface Entry {
  readonly path: string;
  readonly key: string;
}

type Stacks = Record<Place, readonly Entry[]>;

interface Mark {
  readonly hello: number;
  readonly place: Place;
  readonly stacks: Stacks;
}

let count = 0;
let trail: (string | undefined)[] = [];
let mark: Mark = boot();
const scrolls = new Map<string, number>();

function newKey(): string {
  count += 1;
  return `${Date.now().toString(36)}-${count}`;
}

function entry(path: string): Entry {
  return { path, key: newKey() };
}

/** The place a page belongs to. Settings and an address that leads nowhere belong to the place they were opened from. */
export function placeOfPath(href: string): Place | null {
  const path = bare(href);
  if (path === "/" || path === "" || /^\/(issue|read|review)(\/|$)/.test(path) || path === "/stand/back" || path === "/stand/back/") return "home";
  if (/^\/(library|stand|feed|discover|list)(\/|$)/.test(path)) return "library";
  if (/^\/(editor|brief|chat|playlist|algorithm)(\/|$)/.test(path)) return "agent";
  return null;
}

/** An address without its question or its fragment. */
function bare(href: string): string {
  return href.split(/[?#]/)[0] ?? href;
}

function here(): string {
  return window.location.pathname + window.location.search;
}

function isMark(value: unknown): value is Mark {
  if (typeof value !== "object" || value === null) return false;
  const state = value as Partial<Mark>;
  return typeof state.hello === "number" && typeof state.place === "string" && typeof state.stacks === "object" && state.stacks !== null && Array.isArray(state.stacks[state.place as Place]);
}

function boot(): Mark {
  if (typeof window === "undefined") return { hello: 0, place: "home", stacks: emptyStacks() };
  const stored: unknown = window.history.state;
  if (isMark(stored)) return stored;
  const path = window.location.pathname;
  const place = placeOfPath(path) ?? "home";
  const stacks = { ...emptyStacks() };
  // A page opened by its address still has its place's first page under it, so the chevron leads somewhere.
  if (path !== PLACE_ROOT[place]) stacks[place] = [...stacks[place], ...parentsOf(path).map(entry), entry(path)];
  else if (window.location.search) stacks[place] = [entry(here())];
  const first: Mark = { hello: 0, place, stacks };
  window.history.replaceState(first, "");
  return first;
}

/** The pages that sit between a place's first page and a page opened by its address. */
function parentsOf(path: string): string[] {
  const post = /^(\/feed\/[a-z0-9-]+)\/\d+\/?$/.exec(path);
  if (post?.[1]) return [post[1]];
  if (/^\/discover\/[a-z0-9-]+\/?$/.test(path)) return ["/discover"];
  if (/^\/issue\//.test(path)) return ["/stand/back"];
  return [];
}

function emptyStacks(): Stacks {
  return { home: [entry("/")], library: [entry("/library")], agent: [entry("/editor")] };
}

function top(stacks: Stacks, place: Place): Entry {
  const stack = stacks[place];
  return stack[stack.length - 1] ?? { path: PLACE_ROOT[place], key: "root" };
}

function announce(): void {
  window.dispatchEvent(new PopStateEvent("popstate", { state: mark }));
}

/**
 * Now Playing and the queue each sit on a history entry of their own (screen.ts). Leaving for another page
 * with one open marks that entry as gone, so Back passes over it instead of opening it again.
 */
function leaveOverlay(): void {
  const held: unknown = window.history.state;
  if (typeof held === "object" && held !== null && typeof (held as { screen?: unknown }).screen === "object") {
    window.history.replaceState({ ...(held as Record<string, unknown>), screen: "gone" }, "");
  }
}

function push(next: Omit<Mark, "hello">): void {
  leaveOverlay();
  trail[mark.hello] = here();
  mark = { ...next, hello: mark.hello + 1 };
  trail.length = mark.hello;
  window.history.pushState(mark, "", top(mark.stacks, mark.place).path);
  announce();
}

function replace(next: Omit<Mark, "hello">): void {
  mark = { ...next, hello: mark.hello };
  window.history.replaceState(mark, "", top(mark.stacks, mark.place).path);
  announce();
}

if (typeof window !== "undefined") {
  window.history.scrollRestoration = "manual";
  // The browser's back and forward carry the stacks as they were on that entry.
  window.addEventListener("popstate", (event) => {
    if (isMark(event.state)) mark = event.state;
  });
}

export function usePath(): string {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const onChange = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onChange);
    return () => window.removeEventListener("popstate", onChange);
  }, []);
  return path;
}

/** The value of one name in the address's question, kept in step with moves: `useQuery("kind")` on /library?kind=feeds is "feeds". */
export function useQuery(name: string): string | null {
  const read = () => new URLSearchParams(window.location.search).get(name);
  const [value, setValue] = useState(read);
  useEffect(() => {
    const onChange = () => setValue(read());
    window.addEventListener("popstate", onChange);
    return () => window.removeEventListener("popstate", onChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);
  return value;
}

export function go(event: MouseEvent<HTMLElement>, href: string): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();
  navigate(href);
}

/** Open a page. It goes on the stack of the place it belongs to. */
export function navigate(href: string): void {
  const path = bare(href);
  const target = href.split("#")[0] ?? href;
  if (target === here()) return;
  const place = placeOfPath(path) ?? mark.place;
  const stack = mark.stacks[place];
  // A place's first page is the bottom of its stack, never a page on top of it. Its question (a filter) may change.
  const next = path === PLACE_ROOT[place] ? [{ path: target, key: stack[0]?.key ?? newKey() }] : [...stack, entry(path)];
  push({ place, stacks: { ...mark.stacks, [place]: next } });
}

/** Put another page where this one is, as when a thing just made gets its own address. The chevron then skips the page replaced. */
export function replacePage(href: string): void {
  const place = placeOfPath(href) ?? mark.place;
  const stack = mark.stacks[mark.place];
  if (bare(href) === PLACE_ROOT[place]) {
    // Replacing a page with a place's first page leaves that place on its first page, with nothing above it.
    const root = mark.stacks[place][0];
    const stacks = place === mark.place ? mark.stacks : { ...mark.stacks, [mark.place]: stack.length > 1 ? stack.slice(0, -1) : stack };
    replace({ place, stacks: { ...stacks, [place]: [{ path: href, key: root?.key ?? newKey() }] } });
    return;
  }
  const kept = place === mark.place ? stack.slice(0, -1) : mark.stacks[place];
  replace({ place, stacks: { ...mark.stacks, [place]: [...kept, entry(href)] } });
}

/** Go to a place: where it was left, or its first page when it is the place already showing. */
export function goPlace(place: Place): void {
  if (place !== mark.place) {
    push({ place, stacks: mark.stacks });
    return;
  }
  const stack = mark.stacks[place];
  if (stack.length > 1) {
    push({ place, stacks: { ...mark.stacks, [place]: [stack[0] ?? entry(PLACE_ROOT[place])] } });
    return;
  }
  for (const listener of topListeners) listener();
}

/** One page up the stack of the place showing. Does nothing on a place's first page. */
export function goBack(): void {
  const stack = mark.stacks[mark.place];
  if (stack.length < 2) return;
  const target = stack[stack.length - 2];
  if (!target) return;
  // When the browser's last entry is that same page, going back there keeps the two in step.
  if (mark.hello > 0 && trail[mark.hello - 1] === target.path) {
    window.history.back();
    return;
  }
  replace({ place: mark.place, stacks: { ...mark.stacks, [mark.place]: stack.slice(0, -1) } });
}

const topListeners = new Set<() => void>();

/** Called when the place showing is pressed again on its first page: the page scrolls to its top. */
export function onScrollToTop(listener: () => void): () => void {
  topListeners.add(listener);
  return () => topListeners.delete(listener);
}

export interface Nav {
  readonly place: Place;
  /** True when the chevron has somewhere to go. */
  readonly canBack: boolean;
  /** The address the chevron leads to. */
  readonly backPath: string | null;
  /** The key of the page showing. Scroll is kept under it. */
  readonly key: string;
}

function snapshot(): Nav {
  const stack = mark.stacks[mark.place];
  return { place: mark.place, canBack: stack.length > 1, backPath: stack[stack.length - 2]?.path ?? null, key: top(mark.stacks, mark.place).key };
}

export function useNav(): Nav {
  const [nav, setNav] = useState(snapshot);
  useEffect(() => {
    const sync = () => setNav(snapshot());
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  return nav;
}

/** Where a page was scrolled to when it was last left, and the way to record it. */
export function savedScroll(key: string): number {
  return scrolls.get(key) ?? 0;
}

export function saveScroll(key: string, value: number): void {
  scrolls.set(key, value);
  if (scrolls.size > 200) {
    const oldest = scrolls.keys().next().value;
    if (oldest !== undefined) scrolls.delete(oldest);
  }
}

export function routeFromPath(path: string): Route {
  if (path === "/library" || path === "/library/") return { kind: "library" };
  if (path === "/ui") return { kind: "gallery" };
  if (path === "/review" || path === "/review/") return { kind: "review" };
  const list = /^\/list\/([a-z0-9-]+)\/?$/.exec(path);
  if (list?.[1]) return { kind: "list", id: list[1] };
  const work = /^\/library\/([a-z0-9-]+)\/?$/.exec(path);
  if (work?.[1]) return { kind: "work", id: work[1] };
  const playlist = /^\/playlist\/([a-z0-9-]+)\/?$/.exec(path);
  if (playlist?.[1]) return { kind: "playlist", id: playlist[1] };
  const algorithm = /^\/algorithm\/([a-z0-9-]+)\/?$/.exec(path);
  if (algorithm?.[1]) return { kind: "algorithm", id: algorithm[1] };
  const chat = /^\/chat\/(\d+)\/?$/.exec(path);
  if (chat?.[1]) return { kind: "chat", id: Number(chat[1]) };
  const post = /^\/feed\/([a-z0-9-]+)\/(\d+)\/?$/.exec(path);
  if (post?.[1] && post[2]) return { kind: "post", id: post[1], index: Number(post[2]) };
  const feed = /^\/feed\/([a-z0-9-]+)\/?$/.exec(path);
  if (feed?.[1]) return { kind: "feed", id: feed[1] };
  const publication = /^\/discover\/([a-z0-9-]+)\/?$/.exec(path);
  if (publication?.[1]) return { kind: "discover-feed", id: publication[1] };
  // Today's issue. An empty day means today.
  if (path === "/issue" || path === "/issue/") return { kind: "issue", day: "" };
  const issue = /^\/issue\/(\d{4}-\d{2}-\d{2})\/?$/.exec(path);
  if (issue?.[1]) return { kind: "issue", day: issue[1] };
  if (path === "/stand/back" || path === "/stand/back/") return { kind: "back" };
  if (path === "/stand" || path === "/stand/") return { kind: "stand" };
  if (path === "/editor" || path === "/editor/") return { kind: "editor" };
  if (path === "/brief" || path === "/brief/") return { kind: "brief" };
  if (path === "/discover" || path === "/discover/") return { kind: "discover" };
  if (path === "/settings" || path === "/settings/") return { kind: "settings" };
  const read = /^\/read(?:\/(\d{4}-\d{2}-\d{2}))?\/?$/.exec(path);
  if (read) return read[1] ? { kind: "read", day: read[1] } : { kind: "read" };
  if (path === "/" || path === "") return { kind: "feeds" };
  return { kind: "missing" };
}
