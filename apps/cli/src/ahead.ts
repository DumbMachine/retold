import { openSpeech } from "./speak.ts";
import { pendingSpeech, preparesAhead, type PendingSpeechItem } from "./speech.ts";

// Records every current article that has no recording yet, so play starts from
// a file. It runs in this program, with or without the page open, when
// Settings asks for every article.

export interface AheadItem {
  readonly title: string;
  readonly feed: string;
}

export interface AheadProgress {
  // False when Settings does not ask for every article.
  readonly here: boolean;
  readonly running: boolean;
  readonly paused: boolean;
  readonly done: number;
  readonly total: number;
  readonly current: AheadItem | null;
  readonly queue: readonly AheadItem[];
  readonly error: string | null;
}

let here = false;
let running = false;
let paused = false;
let again = false;
let done = 0;
let total = 0;
let current: AheadItem | null = null;
let queue: readonly AheadItem[] = [];
let error: string | null = null;

export function aheadProgress(): AheadProgress {
  return { here, running, paused, done, total, current, queue, error };
}

// Stops after the article being recorded. Resuming looks through the feeds again.
export function pauseAhead(next: boolean): void {
  paused = next;
  if (!next) recordAhead();
}

// Safe to call often. One pass runs at a time, and a call during a pass asks for one more.
export function recordAhead(): void {
  if (running) {
    again = true;
    return;
  }
  running = true;
  void pass()
    .catch((caught: unknown) => {
      error = caught instanceof Error ? caught.message : "Could not record ahead.";
    })
    .finally(() => {
      running = false;
      current = null;
      if (again && !paused) {
        again = false;
        recordAhead();
      }
    });
}

async function pass(): Promise<void> {
  again = false;
  if (!(await mine())) {
    here = false;
    done = 0;
    total = 0;
    queue = [];
    error = null;
    return;
  }
  here = true;
  if (paused) return;
  const items = await pendingSpeech();
  done = 0;
  total = items.length;
  queue = items.map(view);
  error = null;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (!item) continue;
    if (paused || !(await mine())) return;
    current = view(item);
    queue = items.slice(index + 1).map(view);
    try {
      const opened = await openSpeech(item.spoken, false);
      if (opened.kind === "live") await opened.job.finished();
    } catch (caught: unknown) {
      error = caught instanceof Error ? caught.message : "Could not record an article.";
      // A voice that is not answering fails every article the same way. Try again on the next pass.
      return;
    }
    done += 1;
  }
  current = null;
}

function mine(): Promise<boolean> {
  return preparesAhead();
}

function view(item: PendingSpeechItem): AheadItem {
  return { title: item.title, feed: item.feed };
}
