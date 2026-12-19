/**
 * The screen for a spoken story. A scene stays up for a stretch of the story
 * and is built from blocks, so one scene can hold a figure, the table behind
 * it, and the timeline around it at once.
 */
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

/** Blocks that are a picture of the facts. Every scene leads with one. */
const INFOGRAPHIC = new Set<Block["kind"]>(["stats", "bars", "share", "trend", "versus", "table", "timeline", "flow"]);

export interface Scene {
  /** Where in the spoken text this scene comes up. */
  readonly at: number;
  readonly title: string;
  readonly blocks: readonly Block[];
}

export function scenePrompt(spoken: string, posts: readonly string[]): string {
  return [
    "A listener hears the story below read aloud. You make what their screen shows while they listen, the way a lyrics screen accompanies a song.",
    "The screen is there to be useful: it holds what is hard to keep in your head from audio alone, and what the audio had no time for.",
    `Make ${spoken.length > 900 ? "4 to 6" : "2 to 3"} scenes, in the order the story is told. A scene stays up for several sentences, so make each one worth looking at for that long.`,
    "Each scene has an anchor: 3 to 8 consecutive words copied exactly from the story, at the moment the scene should come up. The first scene's anchor is the story's opening words. Spread the anchors through the whole story, so each scene is up for a similar length of time, and put each scene where the story starts to talk about what it shows.",
    "Write every label so that someone who has not heard the story understands it: say what a number counts and whose it is, give the unit, and spell out a name the first time instead of a nickname or abbreviation.",
    "A scene has a short title and one to three blocks. The first block of every scene is an infographic: stats, bars, share, trend, versus, table, timeline or flow. Pick the one that shows the shape of the facts, and make it rich: fill it with every relevant figure, name and date you have. A list, quote or note may follow an infographic and never stands alone.",
    '- {"kind":"stats","items":[{"value":"$90M","label":"six words at most","note":"optional, twelve words at most"}]} one to four figures side by side: money, percentages, counts, dates. Short values: $1.35B, 42%, 9 days.',
    '- {"kind":"bars","title":"…","rows":[{"label":"…","value":12,"display":"12%"}]} two to five figures in the same unit, compared.',
    '- {"kind":"share","title":"…","parts":[{"label":"…","value":32,"display":"32%"}]} two to five parts of one whole: market share, where a budget goes, a split.',
    '- {"kind":"trend","title":"…","points":[{"label":"Sep","value":26,"display":"26%"}]} two to eight values of the same measure over time, or before and after.',
    '- {"kind":"versus","title":"…","left":"Anthropic","right":"OpenAI","rows":[{"label":"Share of spend","left":"32%","right":"22%"}]} two rivals, plans or options head to head on two to six points.',
    '- {"kind":"table","title":"…","columns":["…","…"],"rows":[["…","…"]]} two to four columns, two to six rows: who raised what from whom, plans and prices, before and after.',
    '- {"kind":"timeline","title":"…","events":[{"when":"Dec 8","what":"…"}]} two to six dated steps.',
    '- {"kind":"flow","title":"…","steps":["…","…"]} two to five steps of a process or a chain of cause, in order.',
    '- {"kind":"list","title":"…","items":["…"]} two to five short lines.',
    '- {"kind":"quote","text":"…","who":"…"} words someone actually said or published.',
    '- {"kind":"note","title":"…","text":"…"} two or three sentences of background or of what this means for the listener.',
    "",
    posts.length > 0
      ? "You may show facts from the source posts that the story left out, such as the other figures, the investors, the dates and the plan names. Never show anything that is in neither the story nor the posts."
      : "Use only what the story says. Do not add a figure, a name or a claim that is not in it.",
    "Do not repeat the same figure in two scenes. Do not make a block that only restates the sentence being spoken.",
    'Answer with JSON only: {"scenes":[{"anchor":"…","title":"…","blocks":[…]}]}',
    "",
    "Story:",
    spoken,
    ...(posts.length > 0 ? ["", "Source posts:", ...posts] : []),
  ].join("\n");
}

export function parseScenes(answer: string, spoken: string): Scene[] | undefined {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start === -1 || end <= start) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(answer.slice(start, end + 1));
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.scenes)) return undefined;
  const lower = spoken.toLowerCase();
  const scenes: Scene[] = [];
  for (const item of parsed.scenes) {
    if (!isRecord(item) || typeof item.anchor !== "string" || !item.anchor.trim() || !Array.isArray(item.blocks)) continue;
    const at = lower.indexOf(item.anchor.trim().toLowerCase());
    if (at === -1) continue;
    const blocks = item.blocks.flatMap((block) => {
      const made = isRecord(block) ? blockFrom(block) : undefined;
      return made ? [made] : [];
    });
    // A scene with no infographic is only more words on a screen that already has the words.
    if (!blocks.some((block) => INFOGRAPHIC.has(block.kind))) continue;
    blocks.sort((left, right) => Number(INFOGRAPHIC.has(right.kind)) - Number(INFOGRAPHIC.has(left.kind)));
    scenes.push({ at, title: text(item.title, 80), blocks: blocks.slice(0, 3) });
    if (scenes.length >= 8) break;
  }
  scenes.sort((left, right) => left.at - right.at);
  // A scene that comes up a breath after the one before it is never seen.
  const gap = Math.max(60, Math.round(spoken.length * 0.1));
  const kept: Scene[] = [];
  for (const scene of scenes) {
    const before = kept.at(-1);
    if (!before || scene.at - before.at >= gap) kept.push(scene);
  }
  // The screen is never empty at the start: the first scene opens with the story.
  const first = kept[0];
  if (first) kept[0] = { ...first, at: 0 };
  return kept;
}

/** With no model, the screen still shows the figures the story speaks, sentence by sentence. */
export function plainScenes(spoken: string): Scene[] {
  const scenes: Scene[] = [];
  let start = 0;
  for (const sentence of spoken.split(/(?<=[.!?])\s+/)) {
    const at = spoken.indexOf(sentence, start);
    start = at + sentence.length;
    const items = [...sentence.matchAll(/\$?\d[\d,.]*\d?\s?(?:billion|million|thousand|percent|%)?/gi)]
      .map((match) => match[0].trim().replace(/[.,]$/, ""))
      .filter((value) => /\D/.test(value) || value.length >= 2)
      .slice(0, 4)
      .map((value) => ({ value: value.slice(0, 16), label: "" }));
    if (items.length === 0) continue;
    scenes.push({ at: scenes.length === 0 ? 0 : at, title: sentence.slice(0, 80), blocks: [{ kind: "stats", items }] });
    if (scenes.length >= 6) break;
  }
  return scenes;
}

function blockFrom(item: Record<string, unknown>): Block | undefined {
  switch (item.kind) {
    case "stats": {
      const items = list(item.items).flatMap((entry) => {
        if (!isRecord(entry)) return [];
        const value = text(entry.value, 16);
        const note = text(entry.note, 120);
        return value ? [{ value, label: text(entry.label, 60), ...(note ? { note } : {}) }] : [];
      });
      return items.length > 0 ? { kind: "stats", items: items.slice(0, 4) } : undefined;
    }
    case "bars": {
      const rows = measured(item.rows);
      return rows.length >= 2 ? { kind: "bars", title: text(item.title, 80), rows: rows.slice(0, 5) } : undefined;
    }
    case "share":
    case "trend": {
      const rows = measured(item.kind === "share" ? item.parts : item.points);
      if (rows.length < 2) return undefined;
      return item.kind === "share"
        ? { kind: "share", title: text(item.title, 80), parts: rows.slice(0, 5) }
        : { kind: "trend", title: text(item.title, 80), points: rows.slice(0, 8) };
    }
    case "versus": {
      const left = text(item.left, 30);
      const right = text(item.right, 30);
      const rows = list(item.rows).flatMap((row) => {
        if (!isRecord(row)) return [];
        const label = text(row.label, 50);
        return label ? [{ label, left: text(row.left, 40), right: text(row.right, 40) }] : [];
      });
      return left && right && rows.length >= 2 ? { kind: "versus", title: text(item.title, 80), left, right, rows: rows.slice(0, 6) } : undefined;
    }
    case "table": {
      const columns = list(item.columns).map((column) => text(column, 30)).slice(0, 4);
      const rows = list(item.rows)
        .filter((row): row is unknown[] => Array.isArray(row))
        .map((row) => columns.map((_, index) => text(row[index], 90)))
        .filter((row) => row.some((cell) => cell))
        .slice(0, 6);
      return columns.length >= 2 && rows.length >= 2 ? { kind: "table", title: text(item.title, 80), columns, rows } : undefined;
    }
    case "timeline": {
      const events = list(item.events).flatMap((event) => {
        if (!isRecord(event)) return [];
        const what = text(event.what, 120);
        return what ? [{ when: text(event.when, 24), what }] : [];
      });
      return events.length >= 2 ? { kind: "timeline", title: text(item.title, 80), events: events.slice(0, 6) } : undefined;
    }
    case "flow": {
      const steps = lines(item.steps, 80);
      return steps.length >= 2 ? { kind: "flow", title: text(item.title, 80), steps: steps.slice(0, 5) } : undefined;
    }
    case "list": {
      const items = lines(item.items, 110);
      return items.length >= 2 ? { kind: "list", title: text(item.title, 80), items: items.slice(0, 5) } : undefined;
    }
    case "quote": {
      const quote = text(item.text, 280);
      return quote ? { kind: "quote", text: quote, who: text(item.who, 80) } : undefined;
    }
    case "note": {
      const body = text(item.text, 420);
      return body ? { kind: "note", title: text(item.title, 80), text: body } : undefined;
    }
    default:
      return undefined;
  }
}

function measured(value: unknown): { label: string; value: number; display: string }[] {
  return list(value).flatMap((row) => {
    if (!isRecord(row) || typeof row.value !== "number" || !Number.isFinite(row.value) || row.value < 0) return [];
    const label = text(row.label, 60);
    return label ? [{ label, value: row.value, display: text(row.display, 16) || String(row.value) }] : [];
  });
}

function text(value: unknown, limit: number): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function lines(value: unknown, limit: number): string[] {
  return list(value).flatMap((line) => (text(line, limit) ? [text(line, limit)] : []));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
