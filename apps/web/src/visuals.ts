import { useCallback, useEffect, useState } from "react";

/** One drawn scene of a spoken text. `html` is shown by `VisualFrame`, never put into the page itself. */
export interface VisualScene {
  /** Where in the spoken text this scene comes up, in characters. */
  readonly at: number;
  readonly anchor: string;
  readonly title: string;
  readonly html: string;
  /** Names the scene within its set. Stays the same when the scene is drawn again. */
  readonly id: string;
  /** Goes up when the scene was drawn again after its layout was measured. */
  readonly rev: number;
  readonly checked?: boolean;
  readonly repaired?: boolean;
}

/** What the frame measured wrong in a scene as laid out. */
export interface LayoutFault {
  readonly kind: "overlap" | "off-canvas" | "spill" | "small" | "crossed" | "wide";
  readonly text?: string;
  readonly other?: string;
  readonly px?: number;
  readonly blocking: boolean;
}

export interface VisualsAnswer {
  readonly key: string;
  /** `unavailable`: no model is answering (rate limit, not signed in). `reason` says why and `retryAt` when to ask again. */
  readonly state: "ready" | "making" | "none" | "unavailable";
  /** Every scene when ready. While making, the scenes drawn so far. */
  readonly scenes: readonly VisualScene[];
  readonly reason?: string;
  readonly retryAt?: number;
  readonly planned?: number;
  /** While making: "Drawing the scenes", then "2 of 5 drawn". */
  readonly progress?: string;
  readonly error?: string;
}

export interface VisualsOptions {
  readonly title?: string;
  /** The posts or the passage the text was written from, for facts the audio left out. */
  readonly context?: readonly string[];
  /** False keeps the hook from asking. Asking starts the drawing, which costs model calls. */
  readonly enabled?: boolean;
}

/**
 * The one thing a screen switches on.
 * `drawing`: asked, nothing to show yet. `showing`: at least one scene is in `scenes`, and `more`
 * says whether others are still being drawn. `none`: nothing could be drawn for this text.
 * `unavailable`: no model is answering; `reason` is the sentence to show.
 */
export type VisualsStatus = "idle" | "drawing" | "showing" | "none" | "unavailable";

export interface Visuals {
  readonly status: VisualsStatus;
  readonly scenes: readonly VisualScene[];
  /** True while scenes are still being drawn. */
  readonly more: boolean;
  /** How far along, in plain words, while drawing. */
  readonly progress?: string;
  readonly planned?: number;
  readonly error?: string;
  readonly reason?: string;
  readonly retryAt?: number;
  readonly key?: string;
  /** Every scene of the set as the server holds it, measured or not. For the check, not for showing. */
  readonly all: readonly VisualScene[];
  /** True once the set is whole, so its scenes can be measured together. */
  readonly whole: boolean;
  /** Forget the answer and ask again. */
  readonly retry: () => void;
  /** The server's own word, kept for callers written before `status`. */
  readonly state: "idle" | "making" | "ready" | "none" | "unavailable";
}

const POLL_MS = 2500;
const known = new Map<string, VisualsAnswer>();
const listeners = new Set<(text: string) => void>();
const reported = new Set<string>();

function answerFrom(body: Partial<VisualsAnswer> & { readonly error?: string }, key: string): VisualsAnswer {
  const scenes = (body.scenes ?? []).map((scene, index) => ({ ...scene, id: scene.id ?? `${index}:${scene.at}`, rev: scene.rev ?? 0 }));
  return {
    key,
    state: body.state ?? "none",
    scenes,
    ...(body.planned === undefined ? {} : { planned: body.planned }),
    ...(body.progress ? { progress: body.progress } : {}),
    ...(body.error ? { error: body.error } : {}),
    ...(body.reason ? { reason: body.reason } : {}),
    ...(body.retryAt ? { retryAt: body.retryAt } : {}),
  };
}

/** True when every scene of a text is already here, so showing them asks for nothing. */
export function hasVisuals(text: string): boolean {
  return known.get(text)?.state === "ready";
}

function keep(text: string, value: VisualsAnswer): void {
  known.set(text, value);
  for (const listener of listeners) listener(text);
}

/** Asks for the scenes of a text. The first ask starts the drawing; later ones report on it. */
export async function requestVisuals(text: string, options: VisualsOptions = {}, signal?: AbortSignal): Promise<VisualsAnswer> {
  const response = await fetch("/api/visuals", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, ...(options.title ? { title: options.title } : {}), ...(options.context?.length ? { context: options.context } : {}) }),
    ...(signal ? { signal } : {}),
  });
  const body = (await response.json().catch(() => ({}))) as Partial<VisualsAnswer> & { readonly error?: string };
  if (!response.ok || typeof body.key !== "string") throw new Error(body.error ?? "Could not make the visuals");
  return answerFrom(body, body.key);
}

/**
 * What this page has measured, by set, scene and revision: true for a scene that can be read.
 * A scene is shown only once it has been measured clean, here or on an earlier visit, so a
 * drawing with words on top of each other is never on screen, whether or not a model is
 * there to draw it again.
 */
const measured = new Map<string, boolean>();

export function noteMeasured(key: string, scene: string, rev: number, readable: boolean): void {
  measured.set(`${key}:${scene}:${rev}`, readable);
  for (const [text, answer] of known) if (answer.key === key) for (const listener of listeners) listener(text);
}

/** What was measured in one scene of a set. */
export interface SceneReport {
  readonly scene: string;
  readonly rev: number;
  readonly faults: readonly LayoutFault[];
}

/**
 * What the page measured in every unchecked scene of a set, sent once. Clean scenes are
 * marked checked; faulty ones are drawn again together, once for the set. The set held
 * here is replaced with what the server answers, so the screen swaps a repaired scene in,
 * or loses one that could not be saved.
 */
export function reportScenes(key: string, reports: readonly SceneReport[]): void {
  const fresh = reports.filter((report) => !reported.has(`${key}:${report.scene}:${report.rev}`));
  if (fresh.length === 0) return;
  for (const report of fresh) reported.add(`${key}:${report.scene}:${report.rev}`);
  fetch(`/api/visuals/${key}/faults`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reports: fresh }),
  })
    .then(async (response) => {
      const body = (await response.json().catch(() => ({}))) as Partial<VisualsAnswer>;
      if (!response.ok || typeof body.key !== "string" || body.state !== "ready") return;
      for (const [text, answer] of known) if (answer.key === key) keep(text, answerFrom(body, body.key));
    })
    .catch(() => {
      for (const report of fresh) reported.delete(`${key}:${report.scene}:${report.rev}`);
    });
}

/**
 * The scenes for a text. It asks once, then asks again every few seconds while they are
 * being drawn, so scenes appear one by one. A text asked for before answers at once.
 */
export function useVisuals(text: string | undefined, options: VisualsOptions = {}): Visuals {
  const enabled = options.enabled !== false && Boolean(text && text.trim().length >= 40);
  const [answer, setAnswer] = useState<{ readonly text: string; readonly value: VisualsAnswer | { readonly failed: string } } | null>(() => {
    const hit = text ? known.get(text) : undefined;
    return text && hit ? { text, value: hit } : null;
  });
  const [again, setAgain] = useState(0);
  const title = options.title;
  const context = options.context;
  const contextKey = context?.join("\u0001") ?? "";

  useEffect(() => {
    if (!enabled || !text) return;
    const hit = known.get(text);
    if (hit?.state === "ready") {
      setAnswer({ text, value: hit });
      return;
    }
    const abort = new AbortController();
    let timer = 0;
    const ask = () => {
      requestVisuals(text, { ...(title ? { title } : {}), ...(context ? { context } : {}) }, abort.signal)
        .then((value) => {
          if (abort.signal.aborted) return;
          if (value.state !== "unavailable") known.set(text, value);
          setAnswer({ text, value });
          if (value.state === "making") timer = window.setTimeout(ask, POLL_MS);
          // Not answering is not forever: ask once more when the server says it is worth it.
          if (value.state === "unavailable" && value.retryAt) timer = window.setTimeout(ask, Math.max(5000, value.retryAt - Date.now() + 1000));
        })
        .catch((error: unknown) => {
          if (abort.signal.aborted) return;
          setAnswer({ text, value: { failed: error instanceof Error ? error.message : "Could not make the visuals" } });
        });
    };
    ask();
    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
    // The context is compared by its content, not by the array handed in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, enabled, title, contextKey, again]);

  // A scene drawn again after its layout was measured replaces the one on screen.
  useEffect(() => {
    if (!text) return;
    const listener = (changed: string) => {
      const value = known.get(changed);
      if (changed === text && value) setAnswer({ text, value });
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [text]);

  const retry = useCallback(() => {
    if (text) known.delete(text);
    setAnswer(null);
    setAgain((count) => count + 1);
  }, [text]);

  if (!enabled || !text) return { status: "idle", state: "idle", scenes: [], all: [], whole: false, more: false, retry };
  if (!answer || answer.text !== text) return { status: "drawing", state: "making", scenes: [], all: [], whole: false, more: true, progress: "Drawing the scenes", retry };
  if ("failed" in answer.value) return { status: "none", state: "none", scenes: [], all: [], whole: false, more: false, error: answer.value.failed, retry };
  const value = answer.value;
  const making = value.state === "making";
  const shown = value.scenes.filter((scene) => scene.checked || measured.get(`${value.key}:${scene.id}:${scene.rev}`) === true);
  // Scenes of a whole set that nobody has measured yet. They are held back for the few seconds that takes.
  const checking = value.state === "ready" && value.scenes.some((scene) => !scene.checked && !measured.has(`${value.key}:${scene.id}:${scene.rev}`));
  const status: VisualsStatus = value.state === "unavailable" ? "unavailable" : shown.length > 0 ? "showing" : making || checking ? "drawing" : "none";
  return {
    status,
    state: value.state,
    scenes: shown,
    all: value.scenes,
    whole: value.state === "ready",
    more: making || checking,
    key: value.key,
    retry,
    ...(making ? { progress: value.progress ?? "Drawing the scenes" } : checking ? { progress: "Checking the drawings" } : {}),
    ...(value.planned === undefined ? {} : { planned: value.planned }),
    ...(value.error ? { error: value.error } : status === "none" ? { error: value.scenes.length > 0 ? "The drawings for this one did not come out right." : "Nothing could be drawn for this." } : {}),
    ...(value.reason ? { reason: value.reason } : {}),
    ...(value.retryAt ? { retryAt: value.retryAt } : {}),
  };
}

/** The scene for a place in the text: the last one that has come up. */
export function sceneAt(scenes: readonly VisualScene[], at: number): number {
  let index = 0;
  for (let i = 0; i < scenes.length; i += 1) if ((scenes[i]?.at ?? 0) <= at) index = i;
  return index;
}
