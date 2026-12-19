import { useSyncExternalStore } from "react";

/**
 * The two things that open over the page: Now Playing, and the queue.
 * The queue can be open over Now Playing; closing Now Playing closes both.
 *
 * Opening one adds an entry to the browser's history, so the phone's Back (and the browser's) closes it and
 * stays on the page. Closing it from its own control takes that entry away again. When the reader goes to
 * another page with one open, its entry is left behind marked as gone, and Back passes over it.
 */
interface Screen {
  readonly stage: boolean;
  readonly upNext: boolean;
}

type Flag = Screen | "gone";

const CLOSED: Screen = { stage: false, upNext: false };
let state: Screen = CLOSED;
const listeners = new Set<() => void>();
/** True while Back is passing over entries that were left behind. */
let passing = false;

function set(next: Screen): void {
  if (next.stage === state.stage && next.upNext === state.upNext) return;
  state = next;
  for (const listener of listeners) listener();
}

function flagOf(value: unknown): Flag | null {
  if (typeof value !== "object" || value === null) return null;
  const flag = (value as { readonly screen?: unknown }).screen;
  if (flag === "gone") return "gone";
  if (typeof flag !== "object" || flag === null) return null;
  const screen = flag as Partial<Screen>;
  return { stage: screen.stage === true, upNext: screen.upNext === true };
}

function depthOf(screen: Screen): number {
  return (screen.stage ? 1 : 0) + (screen.upNext ? 1 : 0);
}

function withFlag(flag: Flag): Record<string, unknown> {
  const held: unknown = window.history.state;
  return { ...(typeof held === "object" && held !== null ? (held as Record<string, unknown>) : {}), screen: flag };
}

/** Show `next`, which has one more thing open than now, on an entry of its own. */
function open(next: Screen): void {
  const held = flagOf(window.history.state);
  // Now Playing takes the queue's place when the queue was open by itself.
  if (held && held !== "gone" && depthOf(held) >= depthOf(next)) window.history.replaceState(withFlag(next), "");
  else window.history.pushState(withFlag(next), "");
  set(next);
}

/** Take away `count` entries that this file added, when the history is really on one. */
function back(count: number, next: Screen): void {
  set(next);
  const held = flagOf(window.history.state);
  if (held && held !== "gone" && count > 0) window.history.go(-Math.min(count, depthOf(held)));
}

if (typeof window !== "undefined") {
  // A reload on an entry that had something open comes back closed. Back passes over that entry.
  if (flagOf(window.history.state)) window.history.replaceState(withFlag("gone"), "");
  window.addEventListener("popstate", (event) => {
    // The router announces its own moves with an event that is not the browser's.
    if (!event.isTrusted) return;
    const flag = flagOf(window.history.state);
    if (flag === "gone" || (passing && flag)) {
      passing = true;
      set(CLOSED);
      window.history.back();
      return;
    }
    passing = false;
    set(flag ?? CLOSED);
  });
}

export function useScreen(): Screen {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export function openStage(): void {
  if (state.stage && !state.upNext) return;
  if (state.stage) {
    closeUpNext();
    return;
  }
  open({ stage: true, upNext: false });
}

export function closeStage(): void {
  if (!state.stage && !state.upNext) return;
  back(depthOf(state), CLOSED);
}

export function openUpNext(): void {
  if (state.upNext) return;
  open({ ...state, upNext: true });
}

export function closeUpNext(): void {
  if (!state.upNext) return;
  back(1, { ...state, upNext: false });
}

export function toggleUpNext(): void {
  if (state.upNext) closeUpNext();
  else openUpNext();
}

/**
 * Close everything because the reader is going to another page. The history is not walked back, since a new
 * page is about to be put on it: the entry is marked instead, and Back passes over it later.
 */
export function leaveScreen(): void {
  if (flagOf(window.history.state)) window.history.replaceState(withFlag("gone"), "");
  set(CLOSED);
}
