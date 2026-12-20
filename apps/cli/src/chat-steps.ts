/**
 * What the chat page is told about one step of the agent: what it was asked to do and what came of it.
 *
 * A page of text or a written piece can be thousands of words, so long words are cut for the transcript. They are cut
 * inside the JSON and never through it, and what was cut is counted beside it (`text` gets `textWords`, a long list
 * `posts` gets `postsCount`), so the page can say how much was really read or written.
 */

const ROOMS = [
  { words: 480, items: 24 },
  { words: 160, items: 24 },
  { words: 80, items: 10 },
] as const;
const MOST = 6_000;

/** The arguments or the result of a step as JSON that always parses, small enough to send with every frame. */
export function compactJson(value: unknown): string {
  let text = "";
  for (const room of ROOMS) {
    text = JSON.stringify(trim(value, room.words, room.items)) ?? "";
    if (text.length <= MOST) return text;
  }
  return JSON.stringify(outline(value));
}

/** A result's text as the page gets it. Text that is not JSON is one field of its own. */
export function compactResult(text: string): string {
  const plain = withoutNotes(text);
  if (!plain) return "";
  const parsed = parse(plain);
  return compactJson(parsed ?? { text: plain });
}

/** Why a step failed, without the marks the harness puts around it for the model. */
export function troubleText(text: string): string {
  const said = text
    .replace(/<\/?harness>/g, "")
    .replace(/^\s*\[(?:error|warning|info)\]\s*/gim, "")
    .trim();
  return said.length > 400 ? `${said.slice(0, 399).trimEnd()}…` : said;
}

export function countWords(text: string): number {
  return text.match(/\S+/g)?.length ?? 0;
}

/** Notes the harness appends for the model are not part of what the tool answered. */
function withoutNotes(text: string): string {
  return text.replace(/\s*<harness>[\s\S]*<\/harness>\s*$/, "").trim();
}

function parse(text: string): unknown {
  if (!/^[[{]/.test(text)) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function trim(value: unknown, words: number, items: number): unknown {
  if (typeof value === "string") return value.length > words ? `${value.slice(0, words - 1).trimEnd()}…` : value;
  if (Array.isArray(value)) return value.slice(0, items).map((item) => trim(item, words, items));
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = trim(item, words, items);
    if (typeof item === "string" && item.length > words) out[`${key}Words`] = countWords(item);
    if (Array.isArray(item) && item.length > items) out[`${key}Count`] = item.length;
  }
  return out;
}

/** The last resort for something with very many parts: its short facts, and how many of everything else. */
function outline(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value).slice(0, 40)) {
    if (Array.isArray(item)) out[`${key}Count`] = item.length;
    else if (typeof item === "string") out[key] = trim(item, 80, 0);
    else if (typeof item === "number" || typeof item === "boolean") out[key] = item;
  }
  return out;
}
