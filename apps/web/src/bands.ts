export interface StorySource {
  readonly title: string;
  readonly url?: string;
  readonly publishedAt?: string;
  readonly feed: string;
  readonly feedName: string;
}

export type Block =
  | { readonly kind: "stats"; readonly items: readonly { readonly value: string; readonly label: string; readonly note?: string }[] }
  | { readonly kind: "bars"; readonly title: string; readonly rows: readonly { readonly label: string; readonly value: number; readonly display: string }[] }
  | { readonly kind: "share"; readonly title: string; readonly parts: readonly { readonly label: string; readonly value: number; readonly display: string }[] }
  | { readonly kind: "trend"; readonly title: string; readonly points: readonly { readonly label: string; readonly value: number; readonly display: string }[] }
  | {
      readonly kind: "versus";
      readonly title: string;
      readonly left: string;
      readonly right: string;
      readonly rows: readonly { readonly label: string; readonly left: string; readonly right: string }[];
    }
  | { readonly kind: "table"; readonly title: string; readonly columns: readonly string[]; readonly rows: readonly (readonly string[])[] }
  | { readonly kind: "timeline"; readonly title: string; readonly events: readonly { readonly when: string; readonly what: string }[] }
  | { readonly kind: "flow"; readonly title: string; readonly steps: readonly string[] }
  | { readonly kind: "list"; readonly title: string; readonly items: readonly string[] }
  | { readonly kind: "quote"; readonly text: string; readonly who: string }
  | { readonly kind: "note"; readonly title: string; readonly text: string };

export interface Scene {
  readonly at: number;
  readonly title: string;
  readonly blocks: readonly Block[];
}

export interface Story {
  readonly id: string;
  readonly title: string;
  readonly spoken: string;
  readonly why: string;
  readonly seconds: number;
  readonly sources: readonly StorySource[];
  readonly scenes?: readonly Scene[];
}

export interface BandDay {
  readonly day: string;
  readonly status: "running" | "ready" | "error";
  readonly error?: string;
  readonly read: number;
  readonly stories: readonly Story[];
}

export interface Band {
  readonly id: string;
  readonly name: string;
  readonly is: string;
  readonly isNot: string;
  readonly depth: "brief" | "deep";
  readonly feeds: readonly string[];
  readonly today: BandDay | null;
}

export interface Tuner {
  /** Always empty now. The app keeps nothing about who the reader is. */
  readonly about: string;
  readonly style: string;
  /** The brief before its last change, when there is one to go back to. */
  readonly previous: { readonly about: string; readonly style: string; readonly bands: readonly Omit<Band, "today">[] } | null;
  readonly canUndo: boolean;
  readonly bands: readonly Band[];
  /** "From your feeds": the section the app keeps for every source filed under no section. It cannot be edited, saved or removed. */
  readonly everything?: (Band & { readonly implicit?: true }) | null;
  readonly reply?: string;
}

export function loadTuner(): Promise<Tuner> {
  return call("/api/bands", "GET");
}

export function saveTuner(tuner: Tuner): Promise<Tuner> {
  return call("/api/bands", "PUT", {
    about: tuner.about,
    style: tuner.style,
    bands: tuner.bands.map(({ today: _today, ...band }) => band),
  });
}

export function sendFeedback(text: string, band: string, story?: string): Promise<Tuner> {
  return call("/api/bands/feedback", "POST", { text, band, ...(story ? { story } : {}) });
}

export function undoEdges(): Promise<Tuner> {
  return call("/api/bands/undo", "POST");
}

export async function runBand(id: string): Promise<void> {
  await request(`/api/bands/${encodeURIComponent(id)}/run`, "POST");
}

async function call(path: string, method: string, body?: unknown): Promise<Tuner> {
  const value = await request(path, method, body);
  if (!isRecord(value) || !Array.isArray(value.bands)) throw new Error("Unexpected bands");
  return value as unknown as Tuner;
}

async function request(path: string, method: string, body?: unknown): Promise<unknown> {
  const response = await fetch(path, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(isRecord(value) && typeof value.error === "string" ? value.error : "Could not reach the tuner");
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
