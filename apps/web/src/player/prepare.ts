// Settings for the voice and for recording ahead, and the app's progress when
// it records every article. The app does that recording. This page shows it.

export type AheadMode = "off" | "today" | "all";

export interface SpeechSettings {
  readonly ahead: AheadMode;
  readonly retentionDays: number;
  readonly directory: string;
  readonly model: string;
  readonly voice: string;
  readonly count: number;
  readonly bytes: number;
}

export interface PreparationItem {
  readonly title: string;
  readonly feed: string;
}

export interface PreparationProgress {
  readonly running: boolean;
  readonly paused: boolean;
  readonly enabled: boolean;
  readonly done: number;
  readonly total: number;
  readonly current: PreparationItem | null;
  readonly queue: readonly PreparationItem[];
  readonly error: string | null;
}

type Listener = (progress: PreparationProgress) => void;

export const idlePreparation: PreparationProgress = {
  running: false,
  paused: false,
  enabled: false,
  done: 0,
  total: 0,
  current: null,
  queue: [],
  error: null,
};

let token = 0;
let mode: AheadMode = "off";
let progress: PreparationProgress = idlePreparation;
const listeners = new Set<Listener>();
const modeListeners = new Set<() => void>();

export async function loadSpeechSettings(): Promise<SpeechSettings> {
  const response = await fetch("/api/speech/settings");
  const body = (await response.json().catch(() => null)) as unknown;
  if (!response.ok || !isSpeechSettings(body)) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not read speech settings.";
    throw new Error(message);
  }
  return body;
}

export async function saveSpeechSettings(input: {
  readonly ahead: AheadMode;
  readonly retentionDays: number;
  readonly directory: string;
  readonly model: string;
  readonly voice: string;
}): Promise<SpeechSettings> {
  const response = await fetch("/api/speech/settings", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const body = (await response.json().catch(() => null)) as unknown;
  if (!response.ok || !isSpeechSettings(body)) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not save speech settings.";
    throw new Error(message);
  }
  applyPreparationSetting(body.ahead);
  return body;
}

export function subscribePreparation(listener: Listener): () => void {
  listener(progress);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// What the saved setting says to record ahead. The player reads this for Today.
export function aheadMode(): AheadMode {
  return mode;
}

export function onAheadMode(listener: () => void): () => void {
  modeListeners.add(listener);
  return () => {
    modeListeners.delete(listener);
  };
}

// Applies the saved choice. Only "all" has progress to show.
export function applyPreparationSetting(next: AheadMode): void {
  mode = next;
  for (const listener of modeListeners) listener();
  token += 1;
  if (next !== "all") {
    publish(idlePreparation);
    return;
  }
  publish({ ...idlePreparation, enabled: true, running: true });
  void follow(token);
}

export function stopPreparation(): void {
  token += 1;
  publish(idlePreparation);
}

// The app stops after the article it is on.
export function pausePreparation(): void {
  if (!progress.enabled || progress.paused) return;
  publish({ ...progress, paused: true });
  void tellApp(true);
}

export function resumePreparation(): void {
  if (!progress.enabled) return;
  publish({ ...progress, paused: false, running: true });
  void tellApp(false);
}

export function pausedQueue(left: number): string {
  if (left === 0) return "Paused.";
  if (left === 1) return "Paused. 1 article left.";
  return `Paused. ${left} articles left.`;
}

async function follow(current: number): Promise<void> {
  while (current === token) {
    try {
      const response = await fetch("/api/speech/ahead");
      const body = (await response.json()) as unknown;
      if (current !== token) return;
      if (response.ok && isRecord(body)) publish(progressFrom(body));
    } catch {
      // The header already says when the app is not running.
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}

async function tellApp(paused: boolean): Promise<void> {
  await fetch("/api/speech/ahead", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ paused }),
  }).catch(() => undefined);
}

function progressFrom(body: Record<string, unknown>): PreparationProgress {
  const queue: PreparationItem[] = [];
  if (Array.isArray(body.queue)) {
    for (const entry of body.queue) {
      const next = itemFrom(entry);
      if (next) queue.push(next);
    }
  }
  const paused = body.paused === true;
  return {
    running: body.running === true && !paused,
    paused,
    enabled: true,
    done: typeof body.done === "number" ? body.done : 0,
    total: typeof body.total === "number" ? body.total : 0,
    current: itemFrom(body.current),
    queue,
    error: typeof body.error === "string" ? body.error : null,
  };
}

function itemFrom(value: unknown): PreparationItem | null {
  if (!isRecord(value) || typeof value.title !== "string" || typeof value.feed !== "string") return null;
  return { title: value.title, feed: value.feed };
}

function publish(next: PreparationProgress): void {
  progress = next;
  for (const listener of listeners) listener(progress);
}

function isSpeechSettings(value: unknown): value is SpeechSettings {
  if (!isRecord(value)) return false;
  return (
    (value.ahead === "off" || value.ahead === "today" || value.ahead === "all") &&
    typeof value.retentionDays === "number" &&
    typeof value.directory === "string" &&
    typeof value.model === "string" &&
    typeof value.voice === "string" &&
    typeof value.count === "number" &&
    typeof value.bytes === "number"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
