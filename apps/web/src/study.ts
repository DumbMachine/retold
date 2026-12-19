import { readHeard, subscribeHeard } from "@/triage";

/**
 * What the listener has been tested on, and when each story was heard. Both are kept in the browser.
 * A question answered "Got it" comes back after a day, then three, then seven. "Again" brings it back today.
 */

const RESULTS_KEY = "hello.study";
const HEARD_AT_KEY = "hello.heard-at";
const DAY = 86_400_000;
const GAPS = [1, 3, 7] as const;

export interface Result {
  /** How it went last time. */
  readonly r: "got" | "again";
  readonly at: number;
  /** How many times in a row it was known. */
  readonly n: number;
}

type Results = Record<string, Record<string, Result>>;

const listeners = new Set<() => void>();
let cache: Results | null = null;

export function questionKey(question: string): string {
  return question.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 90);
}

export function readResults(): Results {
  if (cache) return cache;
  try {
    const value = JSON.parse(localStorage.getItem(RESULTS_KEY) ?? "{}") as unknown;
    cache = value && typeof value === "object" ? (value as Results) : {};
  } catch {
    cache = {};
  }
  return cache;
}

export function subscribeResults(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function record(work: string, question: string, got: boolean, now = Date.now()): void {
  const all = readResults();
  const before = all[work]?.[questionKey(question)];
  const next: Result = { r: got ? "got" : "again", at: now, n: got ? (before?.r === "got" ? before.n + 1 : 1) : 0 };
  cache = { ...all, [work]: { ...all[work], [questionKey(question)]: next } };
  try {
    localStorage.setItem(RESULTS_KEY, JSON.stringify(cache));
  } catch {
    // It lasts for this visit.
  }
  for (const listener of listeners) listener();
}

/** When a question is next due. One never answered is not due: it is new, and is asked with its part. */
export function dueAt(result: Result | undefined): number | undefined {
  if (!result) return undefined;
  if (result.r === "again") return result.at;
  return result.at + (GAPS[Math.min(result.n, GAPS.length) - 1] ?? 7) * DAY;
}

export function isDue(result: Result | undefined, now = Date.now()): boolean {
  const at = dueAt(result);
  return at !== undefined && at <= now;
}

/** When each story of the library was first seen as heard, by its heard key. */
export function readHeardAt(): Record<string, number> {
  try {
    const value = JSON.parse(localStorage.getItem(HEARD_AT_KEY) ?? "{}") as unknown;
    return value && typeof value === "object" ? (value as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function stamp(): void {
  const at = readHeardAt();
  const now = Date.now();
  let changed = false;
  const heard = new Set(readHeard());
  for (const key of heard) {
    if (key.startsWith("|lib:") && at[key] === undefined) {
      at[key] = now;
      changed = true;
    }
  }
  // Marked as not heard again: the time goes too.
  for (const key of Object.keys(at)) {
    if (!heard.has(key)) {
      delete at[key];
      changed = true;
    }
  }
  if (!changed) return;
  try {
    localStorage.setItem(HEARD_AT_KEY, JSON.stringify(at));
  } catch {
    // Without it the review lists what was heard without the day.
  }
}

// The heard list has no times of its own, so they are noted here as it changes.
if (typeof window !== "undefined") {
  stamp();
  subscribeHeard(stamp);
}
