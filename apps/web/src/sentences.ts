/**
 * A text as its sentences, each with where it starts and ends in the text. Now Playing lights the one being
 * spoken and seeks to one that is pressed, so a sentence must not break at "R. K. Hazare", "Dr. Singh",
 * "the U.S. market", "e.g. yarn" or "3.5 per cent".
 */
export interface Sentence {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** Never the end of a sentence: a title before a name, or a short form that is always followed by more. */
const NEVER = new Set(["mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "mt", "gen", "col", "lt", "sgt", "capt", "cmdr", "rev", "hon", "pres", "gov", "sen", "rep", "vs", "v", "eg", "ie", "cf", "viz", "no", "nos", "fig", "vol", "pp", "approx", "rs", "us", "uk", "usa", "un", "eu"]);
/** The end of a sentence only when a capital follows. */
const SOMETIMES = new Set(["etc", "inc", "ltd", "co", "corp", "bros", "am", "pm", "ad", "bc", "est", "dept", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec"]);

export function splitSentences(text: string): Sentence[] {
  const parts: Sentence[] = [];
  let start = 0;
  for (const match of text.matchAll(/([.!?]+)["”’')\]]*\s+/g)) {
    const at = match.index;
    const end = at + match[0].length;
    if (startsSmall(text, end) || (match[1] === "." && !endsSentence(text, at, end))) continue;
    push(parts, text, start, end);
    start = end;
  }
  if (start < text.length) push(parts, text, start, text.length);
  return parts;
}

function push(parts: Sentence[], text: string, start: number, end: number): void {
  const piece = text.slice(start, end).trim();
  if (piece) parts.push({ start, end, text: piece });
}

function firstLetter(text: string, next: number): string {
  return text
    .slice(next, next + 3)
    .replace(/^["“‘'(\[]+/, "")
    .charAt(0);
}

/** A sentence does not start with a small letter: '"Is that all?" she asked.' is one sentence. */
function startsSmall(text: string, next: number): boolean {
  const follows = firstLetter(text, next);
  return follows !== "" && follows === follows.toLowerCase() && follows !== follows.toUpperCase();
}

/** Whether the full stop at `at` ends a sentence, given what comes before it and what starts at `next`. */
function endsSentence(text: string, at: number, next: number): boolean {
  const follows = firstLetter(text, next);
  const before = /([A-Za-z][A-Za-z.]*)$/.exec(text.slice(Math.max(0, at - 12), at))?.[1] ?? "";
  if (!before) return true;
  // An initial: one capital letter, as in "R. K. Hazare" or "J. R. D. Tata". "Plan B." at the very end is still an end.
  if (/^[A-Z]$/.test(before)) return !follows;
  const word = before.replace(/\./g, "").toLowerCase();
  // Letters with full stops between them: "U.S.", "e.g.", "a.m.".
  if (NEVER.has(word)) return !follows;
  if (SOMETIMES.has(word) || /^(?:[A-Za-z]\.)+[A-Za-z]$/.test(before)) return !follows || /[A-Z]/.test(follows);
  return true;
}
