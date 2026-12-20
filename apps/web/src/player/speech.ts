// What the player shows while it waits for the first sound of an article.
export type SpeechProgress = { readonly kind: "speak"; readonly done: number; readonly total: number };

export class SpeechCancelled extends Error {
  constructor() {
    super("Stopped.");
    this.name = "SpeechCancelled";
  }
}

// Keep this in step with normalizeSpeech in apps/cli/src/tts.ts. An article
// plays while it is spoken and is read to its end. The limit only keeps a
// mistake, such as a whole site in one post, from being recorded.
export const SPOKEN_LIMIT = 200_000;

// A browser holds about twelve megabytes of sound handed to it in pieces,
// which is some twenty minutes. A longer text plays from its address instead.
export const FEED_LIMIT = 20_000;

export function spokenText(input: string, limit = SPOKEN_LIMIT): string {
  const text = input
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const floor = Math.floor(limit * 0.6);
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  if (sentence >= floor) return cut.slice(0, sentence + 1).trim();
  const space = cut.lastIndexOf(" ");
  return (space >= floor ? cut.slice(0, space) : cut).trim();
}

// The app speaks, not this page. A saved recording has an address and plays
// from it. One that is not saved yet is answered with LIVE_SPEECH, and the
// player asks for the audio itself and plays it as it is spoken. A call that
// is not urgent asks for the same audio, reads it to the end without playing
// it, and by then the app has saved the recording.
export const LIVE_SPEECH = "live:";

export function isLiveSpeech(url: string): boolean {
  return url === LIVE_SPEECH;
}

export async function audioFor(source: string, urgent = true, signal?: AbortSignal): Promise<string> {
  const text = spokenText(source);
  if (!text) throw new Error("That item has nothing to read.");
  if (signal?.aborted) throw new SpeechCancelled();
  const before = await speechState(text);
  if (signal?.aborted) throw new SpeechCancelled();
  if (before.file) return before.file;
  if (urgent) return LIVE_SPEECH;
  try {
    const response = await requestSpeech(text, true, signal);
    await response.arrayBuffer();
  } catch (error: unknown) {
    if (signal?.aborted) throw new SpeechCancelled();
    throw error instanceof Error ? error : new Error("Could not prepare that item.");
  }
  const after = await speechState(text);
  if (!after.file) throw new Error(after.error ?? "Could not prepare that item.");
  return after.file;
}

// The audio for an article, as it is spoken. The article goes in the body because it is too long for an address.
export async function requestSpeech(source: string, background: boolean, signal?: AbortSignal): Promise<Response> {
  const response = await fetch("/api/speech/play", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: spokenText(source), bg: background }),
    signal,
  });
  if (!response.ok || !response.body) {
    const body = (await response.json().catch(() => null)) as unknown;
    throw new Error(isRecord(body) && typeof body.error === "string" ? body.error : "Could not play that item.");
  }
  return response;
}

// An address that plays a recording while it is being spoken, for a browser that cannot be handed the pieces.
export async function liveAddress(source: string, signal?: AbortSignal): Promise<string> {
  const response = await fetch("/api/speech/play", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: spokenText(source), address: true }),
    signal,
  });
  const body = (await response.json().catch(() => null)) as unknown;
  if (!response.ok || !isRecord(body) || typeof body.file !== "string") {
    throw new Error(isRecord(body) && typeof body.error === "string" ? body.error : "Could not play that item.");
  }
  return body.file;
}

// Why the app could not speak an item, when it knows.
export async function speechProblem(source: string): Promise<string | null> {
  try {
    return (await speechState(spokenText(source))).error;
  } catch (caught: unknown) {
    return caught instanceof Error ? caught.message : null;
  }
}

// Deletes the saved recording, so the next play speaks the item again.
export async function dropRecording(source: string): Promise<void> {
  const response = await fetch("/api/speech/play", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: spokenText(source), drop: true }),
  });
  if (response.ok) return;
  const body = (await response.json().catch(() => null)) as unknown;
  throw new Error(isRecord(body) && typeof body.error === "string" ? body.error : "Could not drop that recording.");
}

async function speechState(text: string): Promise<{ readonly file: string | null; readonly error: string | null }> {
  let response: Response;
  try {
    response = await fetch("/api/speech/play", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, probe: true }),
    });
  } catch {
    throw new Error("hello is not running.");
  }
  const body = (await response.json().catch(() => null)) as unknown;
  if (!response.ok || !isRecord(body)) {
    throw new Error(isRecord(body) && typeof body.error === "string" ? body.error : "Could not play that item.");
  }
  return { file: typeof body.file === "string" ? body.file : null, error: typeof body.error === "string" ? body.error : null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
