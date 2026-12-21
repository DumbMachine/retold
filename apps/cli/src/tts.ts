import { EngineError, engineSupported, ensureEngine } from "./engine.ts";
import { forTheVoice } from "./ear.ts";

// The model and the voice the engine speaks with. Settings holds both.
export interface Voice {
  readonly model: string;
  readonly voice: string;
  /** The language the engine reads in, for a voice of another language than the one in Settings. */
  readonly lang?: string;
}

/** Words common in one language and rare in the others, to tell which language a text is in. */
const MARKERS: Readonly<Record<string, readonly string[]>> = {
  en: ["the", "and", "of", "to", "is", "that", "with", "for", "was", "this", "are", "it"],
  es: ["el", "los", "las", "del", "que", "una", "por", "con", "para", "es", "pero", "como", "más"],
  fr: ["le", "les", "des", "est", "une", "que", "dans", "pour", "pas", "qui", "sur", "avec", "au"],
  it: ["il", "che", "della", "di", "una", "per", "non", "sono", "gli", "nel", "anche", "più", "è"],
  pt: ["o", "os", "que", "uma", "não", "com", "para", "dos", "das", "são", "mais", "também", "é"],
};

/** The language of a text, from its common words, or English when it cannot tell. */
export function languageOf(text: string): string {
  const words = text.toLowerCase().slice(0, 4_000).match(/[\p{L}]+/gu) ?? [];
  if (words.length < 20) return "en";
  let best = "en";
  let most = 0;
  for (const [language, markers] of Object.entries(MARKERS)) {
    const set = new Set(markers);
    const count = words.reduce((sum, word) => sum + (set.has(word) ? 1 : 0), 0);
    if (count > most) {
      best = language;
      most = count;
    }
  }
  return most >= words.length * 0.06 ? best : "en";
}

/** Kokoro's voice and language code for each language it speaks besides English. */
const KOKORO: Readonly<Record<string, { readonly voice: string; readonly lang: string }>> = {
  es: { voice: "ef_dora", lang: "e" },
  fr: { voice: "ff_siwis", lang: "f" },
  it: { voice: "if_sara", lang: "i" },
  pt: { voice: "pf_dora", lang: "p" },
};

/**
 * The voice to read a text in. Settings chooses the voice for English; a text in Spanish, French, Italian or
 * Portuguese is read by Kokoro's voice for that language, since an English voice cannot pronounce it.
 */
export function voiceFor(chosen: Voice, text: string): Voice {
  if (!/kokoro/i.test(chosen.model) || !/^[ab][fm]_/.test(chosen.voice)) return chosen;
  const native = KOKORO[languageOf(text)];
  return native ? { ...chosen, voice: native.voice, lang: native.lang } : chosen;
}

export class TtsError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "TtsError";
    this.status = status;
  }
}

// A recording's file name includes this, so a file made by one model or voice
// is not played for another.
export function recordingIdentity(voice: Voice): string {
  return `local\n${voice.model}\n${voice.voice}`;
}

// Keep this in step with spokenText in apps/web/src/player/speech.ts. An
// article is spoken in pieces and plays while it is spoken, so it is read to
// its end however long it is. This is about three and a half hours of audio:
// it keeps a mistake, such as a whole site in one post, from being recorded.
export const SPOKEN_LIMIT = 200_000;

export function speechText(input: string, limit = SPOKEN_LIMIT): string {
  const text = normalizeSpeech(input, limit);
  if (!text) throw new TtsError("That item has nothing to read.", 400);
  return text;
}

export function normalizeSpeech(input: string, limit = SPOKEN_LIMIT): string {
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

// Asks the engine for one piece of text as mp3. The engine is started first if it is not running.
export async function speakPiece(text: string, signal: AbortSignal, voice: Voice): Promise<Response> {
  let base: string;
  try {
    base = await ensureEngine();
  } catch (error: unknown) {
    throw new TtsError(error instanceof EngineError ? error.message : "The voice did not start.", 503);
  }
  return speakAt(base, text, signal, voice);
}

/** Asks an engine that is already running for one piece. */
export async function speakAt(base: string, text: string, signal: AbortSignal, voice: Voice): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${base}/audio/speech`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: voice.model, voice: voice.voice, input: forTheVoice(text), response_format: "mp3", ...(voice.lang ? { lang_code: voice.lang } : {}) }),
      signal,
    });
  } catch (error: unknown) {
    if (signal.aborted) throw error;
    console.error(`[voice] request failed: ${error instanceof Error ? error.message : String(error)}`);
    throw new TtsError("The voice did not answer. Press play to try again.", 502);
  }
  if (!response.ok || !response.body) {
    const detail = (await response.text().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 180);
    throw new TtsError(detail ? `The voice failed (HTTP ${response.status}): ${detail}` : `The voice failed (HTTP ${response.status}).`, 502);
  }
  return response;
}

export function voiceUnavailable(): string | null {
  return engineSupported();
}
