import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { askAside, modelFailure, modelStatus, modelTrouble, type AskCost } from "./agent.ts";
import { afterBands } from "./bands.ts";
import { SPOKEN_LIMIT } from "./tts.ts";
import { agentDirectory } from "./feeds.ts";

/**
 * The visuals for a spoken text. The model draws each scene itself, as HTML, CSS and
 * inline SVG, and the page shows it in a sandboxed frame. A set of scenes belongs to
 * the text, not to where the text is kept, so anything that can be heard can have one:
 * a story of the issue, a story of a book, an article from a feed.
 */

/** Part of the key. Raise it when the prompts change enough that old scenes should be made again. */
export const VISUALS_VERSION = "9";
const SCENE_BYTES_MAX = 24_000;
const CONTEXT_MAX = 16_000;
/** One answer carries every scene of a text, so it is given longer than a single drawing would be. */
const DRAW_MS = 240_000;

export class VisualsRequestError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "VisualsRequestError";
    this.status = status;
  }
}

export interface VisualScene {
  /** Where in the spoken text this scene comes up, in characters. */
  readonly at: number;
  /** The words of the text it was anchored on. */
  readonly anchor: string;
  readonly title: string;
  readonly html: string;
  /** Names the scene within its set. It stays the same when the scene is drawn again. */
  readonly id: string;
  /** Goes up each time the scene is drawn again after the page found faults in its layout. */
  readonly rev: number;
  /** The page has measured this drawing as laid out, and what it found has been dealt with. */
  readonly checked?: boolean;
  /** This drawing is the one repair a scene gets. */
  readonly repaired?: boolean;
}

export interface VisualSet {
  readonly key: string;
  readonly version: string;
  readonly scenes: readonly VisualScene[];
  readonly model: string;
  readonly madeAt: number;
  /** The set has had its one repair call. Scenes found broken after it are left out, not drawn again. */
  readonly repaired?: boolean;
  /** What it took to make: seconds, tokens and dollars. */
  readonly cost?: { readonly seconds: number; readonly input: number; readonly output: number; readonly dollars: number };
}

export interface VisualsAnswer {
  readonly key: string;
  /**
   * `unavailable` is the model not answering at all: over its rate limit, timed out, or not signed in.
   * It carries a plain reason and when asking again is worth it. `none` is a text nothing could be drawn for.
   */
  readonly state: "ready" | "making" | "none" | "unavailable";
  /** Every scene when ready. While making, the scenes drawn so far, in order. */
  readonly scenes: readonly VisualScene[];
  readonly reason?: string;
  /** When to ask again, in milliseconds since 1970. */
  readonly retryAt?: number;
  /** How many scenes there will be, once that is known. */
  readonly planned?: number;
  /** While making: how far along, in plain words. */
  readonly progress?: string;
  readonly error?: string;
}

export interface Plan {
  readonly anchor: string;
  readonly title: string;
  readonly form: string;
  readonly show: string;
  /** Present when the answer carried the drawing itself. */
  readonly html?: string;
}

interface Job {
  readonly key: string;
  /** True once a listener has asked for it. Its calls then go ahead of background drawing. */
  first: boolean;
  scenes: VisualScene[];
  planned?: number;
  readonly done: Promise<VisualSet | undefined>;
}

const jobs = new Map<string, Job>();

/**
 * Every call to the model from here takes a turn at this gate, a few at a time, since a
 * provider handed many requests at once leaves some hanging. A listener's call goes to the
 * front of those waiting, ahead of drawing done in the background.
 */
const GATE = 4;
let passing = 0;
const waiting: { readonly first: boolean; readonly go: () => void }[] = [];

async function gated<T>(first: boolean, run: () => Promise<T>): Promise<T> {
  if (passing >= GATE) {
    await new Promise<void>((go) => {
      const entry = { first, go };
      const at = first ? waiting.findIndex((item) => !item.first) : -1;
      if (at === -1) waiting.push(entry);
      else waiting.splice(at, 0, entry);
    });
  } else {
    passing += 1;
  }
  try {
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next.go();
    else passing -= 1;
  }
}
const failed = new Map<string, { readonly error: string; readonly at: number }>();
/** Set while the model is not answering. Until it passes, nothing is asked and every request is told so. */
let down: { readonly reason: string; readonly retryAt: number } | undefined;
const DOWN_MS = 5 * 60_000;

/** Thrown when the model gave no answer at all, as opposed to an answer that could not be used. */
export class ModelUnavailable extends Error {}

function unavailable(key: string): VisualsAnswer | undefined {
  if (!down) return undefined;
  if (Date.now() >= down.retryAt) {
    down = undefined;
    return undefined;
  }
  return { key, state: "unavailable", scenes: [], reason: down.reason, retryAt: down.retryAt };
}

/** For tests: forget that the model was not answering. */
export function forgetUnavailable(): void {
  down = undefined;
}

export function visualsKey(text: string): string {
  return createHash("sha256").update(`${VISUALS_VERSION}\n${spokenOf(text)}`).digest("hex");
}

function spokenOf(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, SPOKEN_LIMIT);
}

/** How many scenes a text of this length gets. */
export function sceneCount(text: string): { readonly least: number; readonly most: number } {
  if (text.length < 900) return { least: 2, most: 3 };
  if (text.length < 2200) return { least: 3, most: 4 };
  if (text.length < 6_000) return { least: 4, most: 6 };
  return { least: 6, most: 8 };
}

const BRIEF = [
  "The canvas. Each scene's HTML is placed inside <main id=\"scene\"> on a page the host has already styled. It is a phone screen, 360 CSS pixels wide and sometimes as narrow as 320. A whole scene is seen at once, without scrolling, and the room for it is small: about 360 pixels of height. That is a headline of at most two lines, then ONE drawing or kit piece with at most four items (five only when each is two or three words), and at most one short line under it. A drawing with a legend counts as the one piece: keep the drawing to 150 pixels of height and the legend to three or four chips. If it does not fit, show less. One idea per scene.",
  "The first rule: words never go inside a drawing. Every word is HTML, which wraps to fit: the headline, rows, chips, captions, table cells. Inline SVG is for shapes only. The only text allowed inside an <svg> is a numeral or a single letter on a marker (1, 2, 3, A, B). A scene with any longer <text> in an SVG is thrown away. A drawing is labelled by a legend under it: numbered markers in the drawing, and the same numbers on HTML chips in a .v-legend. An SVG numeral is centred on its x and y by the host and is paper-coloured and bold, so put it on a filled circle of radius 15 or more. Fill markers in this order so they match the legend's colours: var(--accent), var(--accent-2), var(--accent-3), var(--accent-4), var(--accent-5).",
  "Colour and type. The host supplies CSS variables with light and dark values, and every colour you write is one of them: --paper (page), --card (a lifted surface), --ink (text and strokes), --ink-soft (secondary text), --rule (hairlines), --accent (brick red), --accent-2 (blue), --accent-3 (green), --accent-4 (ochre), --accent-5 (plum), and a soft tint of each for fills: --tint, --tint-2, --tint-3, --tint-4, --tint-5. Fonts: --font-display (serif, for headlines and figures), --font-text (sans). Never write a hex, rgb or named colour, and no gradients. The host already styles h1 (the scene's headline, 25px serif), h3, p, small, strong, table, and .eyebrow (small capitals in the accent, a kicker above the headline), .card (a rounded panel), .soft (secondary text). No text smaller than 15px. If you need CSS of your own, put one <style> block at the top of the scene and prefix class names with s-.",
  [
    "The kit. These classes are laid out by the host so their words can never overlap or run off the screen. Use them for anything that holds words; combine them freely with a drawing of your own. Items take the five accent colours in order by themselves.",
    "- Steps in order: <ol class=\"v-steps\"><li><b>Name of the step</b><span>One short line about it.</span></li>...</ol>",
    "- A flow, one thing leading to the next: <div class=\"v-flow\"><div><b>Cause</b>a few words</div><div>...</div></div> stacks top to bottom with arrows. Add class h (class=\"v-flow h\") for two or three very short boxes side by side.",
    "- A cycle that returns to its start: <ol class=\"v-cycle\"><li>Predict</li><li>Compare</li><li>Adjust</li></ol>. The host draws the ring with numbered stops above the list; write only the list, two to five items.",
    "- One thing tied to several: <ol class=\"v-hub\" data-centre=\"The thing in the middle\"><li>First tie</li>...</ol>. The host draws the hub and numbered spokes; two to five items.",
    "- Two or three things side by side: <div class=\"v-compare\"><section><h3>Before</h3><p>...</p></section><section><h3>After</h3><p>...</p></section></div>",
    "- Dated events: <ol class=\"v-timeline\"><li><time>1958</time><span>What happened.</span></li>...</ol>",
    "- Quantities to scale: <div class=\"v-bars\"><div style=\"--v:33\"><span>Old plan</span><b>$10</b><i></i></div><div style=\"--v:100\"><span>New plan</span><b>$30</b><i></i></div></div> where --v is the value as a percentage of the largest.",
    "- One figure that matters: <div class=\"v-stat\"><b>146</b><span>what it counts, with its unit</span></div>. Several small ones: <div class=\"v-stats\"><div><b>17</b><span>...</span></div>...</div>",
    "- People or companies: <ul class=\"v-cast\"><li><b>Full Name</b><span>Who they are in this story.</span></li>...</ul> (the host draws initials).",
    "- Words someone said: <blockquote class=\"v-quote\">The words.<cite>Who said them</cite></blockquote>",
    "- A worked calculation with the text's own numbers: <div class=\"v-formula\"><span><b>8</b>reps</span><i>&times;</i><span><b>$26,000</b>lost per rep</span><i>=</i><span class=\"v-result\"><b>$208,000</b>a year</span></div>",
    "- A legend for a drawing: <div class=\"v-legend\"><span><b>1</b>What marker 1 is</span><span><b>2</b>...</span></div> (add class col for one chip per line when the labels are long).",
  ].join("\n"),
  "Drawing. A real drawing is wanted wherever it shows the shape of the idea better than a kit piece alone: a machine with an input and an output, a balance, a ladder, a funnel, a route between points, nested or overlapping regions, a simple pictogram of the object the story is about. It sits above the legend that labels it. Use viewBox=\"0 0 340 H\" with H at most 150 and width=\"100%\"; strokes of 2 to 2.5 in var(--ink) with round caps and joins; flat fills from the tints and accents; a few large confident shapes, like a good textbook figure. Set fill on every shape, since SVG defaults to black. Define an arrowhead once in <defs> as a <marker> and reuse it. A connector starts on the edge of one shape and ends on the edge of the other. Every marker in the drawing has its chip in the legend. A drawing that only decorates is left out: if it does not show structure, quantity, sequence or contrast, use a kit piece alone. Never draw the outline of a real country or coast, or the likeness of a real person.",
  "Truth. Every figure says what it counts and its unit. Bars are scaled to the real values. Show figures as the text gives them and work out no new ones. Use only facts that are in the text or the source material: never invent a number, a date, a name, a quote or a cause to make a picture fuller, and show no chart when the text gives no quantities.",
  "Words. The headline states the point in plain words, not a label like Overview. At most about 40 words on a scene besides the headline. No paragraph of prose and no restating the sentence being spoken. No emoji and no icon fonts.",
  "Motion. Everything is fully visible and correct with no animation. You may add class draw to an SVG path or line so its stroke draws in. The host sets --progress on :root from 0 to 1 as the voice moves through the scene; a scene may use it to move a highlight. No other script is needed, and nothing may load from the network: no external images, fonts, scripts, stylesheets or links.",
].join("\n\n");

const TECHNIQUE = [
  "Two short examples of technique. They show craft, not content; do not copy their subject.",
  "",
  "Example A, a drawing with numbered markers and its legend:",
  "<p class=\"eyebrow\">Why small problems stall</p><h1>A small problem cannot lift a large price</h1>",
  "<svg viewBox=\"0 0 340 140\" width=\"100%\" role=\"img\" aria-label=\"A balance tipped to one side\"><g fill=\"none\" stroke=\"var(--ink)\" stroke-width=\"2.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M170 130V34\"/><path d=\"M128 130h84\"/><path class=\"draw\" d=\"M70 64L270 20\"/><path d=\"M70 64l-30 52h60z\" fill=\"var(--tint)\"/><path d=\"M270 20l-28 48h56z\" fill=\"var(--tint-2)\"/></g><circle cx=\"170\" cy=\"42\" r=\"6\" fill=\"var(--ink)\"/><g stroke=\"var(--ink)\" stroke-width=\"2\"><circle cx=\"70\" cy=\"96\" r=\"15\" fill=\"var(--accent)\"/><circle cx=\"270\" cy=\"50\" r=\"15\" fill=\"var(--accent-2)\"/></g><text x=\"70\" y=\"96\">1</text><text x=\"270\" y=\"50\">2</text></svg>",
  "<div class=\"v-legend\"><span><b>1</b>The price being asked</span><span><b>2</b>The problem as the buyer sees it</span></div>",
  "",
  "Example B, a kit piece alone, with one line under it:",
  "<p class=\"eyebrow\">Price per seat, per month</p><h1>The new plan costs three times the old one</h1>",
  "<div class=\"v-bars\"><div style=\"--v:33\"><span>Old plan</span><b>$10</b><i></i></div><div style=\"--v:100\"><span>New plan</span><b>$30</b><i></i></div></div>",
  "<p class=\"soft\">Bars are drawn to scale.</p>",
].join("\n");

const ILLUSTRATOR = "You design and draw the illustrated scenes that accompany a spoken text, in hand-written HTML, CSS and inline SVG. You answer in the exact block format asked for and nothing else.";

/** Asks for every scene of a text in one answer: where each comes up, its headline, and its drawing. */
export function scenesPrompt(text: string, title: string | undefined, context: readonly string[]): string {
  const count = sceneCount(text);
  return [
    "A listener hears the text below read aloud. While they listen, their phone shows one illustrated scene at a time, the way a good explainer cuts to a diagram at the right moment. Decide the scenes and draw them.",
    `Make ${count.least} to ${count.most} scenes, in the order the text is told, spread through the whole text so each is up for a similar time. Every scene shows a different idea in a different form: do not use the same kit piece twice unless the text really repeats its shape, and make at least one scene a drawing of your own. Do not make a closing scene that sums up or repeats: the app adds its own closing card.`,
    "Choose the form the content demands. People and what passes between them: a cast, or a hub with its ties. A method: its steps. A mechanism: a drawing of it, or a flow. An argument: what is weighed against what. Real quantities: bars or a figure. A sequence of dates: a timeline.",
    "When the text teaches a method with steps, one scene is those steps as .v-steps, each named as the text names it. When the text works an example with numbers, one scene is that calculation as .v-formula with the text's own figures in the order they are said.",
    context.length > 0
      ? "You may use facts from the source material that the spoken text left out (other figures, names, dates). Never use anything that is in neither."
      : "Use only what the text says. Do not add a figure, a name or a claim that is not in it.",
    "",
    BRIEF,
    "",
    TECHNIQUE,
    "",
    "Before writing each scene, check it against the brief: no words inside any SVG beyond a numeral on a marker; one drawing or kit piece of at most five items; every marker in the legend; every colour a variable; every fact from the text; about 360 pixels tall.",
    "Answer in exactly this form and nothing else, one block per scene, each scene written once:",
    "=== SCENE",
    "anchor: 3 to 8 consecutive words copied exactly from the text, at the moment this scene should come up (the first scene's anchor is the text's opening words)",
    "title: the point of the scene in at most nine words",
    "--- html",
    "the scene's markup: an optional <style> block, an optional .eyebrow, the h1, then the drawing or kit piece. No <html>, <head> or <body>, no markdown fence, no commentary.",
    "",
    ...(title ? [`Title: ${title}`, ""] : []),
    "Text:",
    spokenOf(text),
    ...contextLines(context),
  ].join("\n");
}

function contextLines(context: readonly string[]): string[] {
  if (context.length === 0) return [];
  const lines: string[] = ["", "Source material:"];
  let room = CONTEXT_MAX;
  for (const piece of context) {
    if (room <= 0) break;
    const clean = piece.replace(/\s+/g, " ").trim().slice(0, room);
    if (!clean) continue;
    lines.push(clean, "");
    room -= clean.length;
  }
  return lines;
}

/**
 * Reads an answer made of `=== SCENE` blocks. A block has `name: value` lines and may end with
 * `--- html` followed by the drawing itself, which runs to the next block. HTML never sits inside JSON.
 */
export function parsePlans(answer: string): Plan[] {
  const plans: Plan[] = [];
  const blocks = answer.replace(/\r/g, "").split(/^\s*={3,}\s*SCENE\b.*$/im).slice(1);
  for (const block of blocks) {
    const cut = /^\s*-{3,}\s*html\s*$/im.exec(block);
    const head = cut ? block.slice(0, cut.index) : block;
    const html = cut ? block.slice(cut.index + cut[0].length) : undefined;
    const fields = new Map<string, string>();
    let last: string | undefined;
    for (const line of head.split("\n")) {
      const field = /^\s*(anchor|title|form|show)\s*:\s*(.*)$/i.exec(line);
      if (field?.[1]) {
        last = field[1].toLowerCase();
        fields.set(last, (field[2] ?? "").trim());
      } else if (last && line.trim()) {
        // A value that ran onto a second line belongs to the field above it.
        fields.set(last, `${fields.get(last) ?? ""} ${line.trim()}`.trim());
      }
    }
    const anchor = unquote(fields.get("anchor") ?? "");
    const title = clip(unquote(fields.get("title") ?? ""), 90);
    if (!title && !anchor) continue;
    const drawn = html === undefined ? undefined : cleanScene(html);
    plans.push({
      anchor,
      title: title || clip(anchor, 60),
      form: clip(fields.get("form") ?? "", 120),
      show: clip(fields.get("show") ?? "", 1200),
      ...(drawn ? { html: drawn } : {}),
    });
  }
  return plans;
}

/**
 * Where each scene comes up. An anchor found in the text is that place. One that is not
 * found is put between its neighbours by its order, so a good drawing is not lost to a misquote.
 * The first scene always opens the text.
 */
export function placeScenes(anchors: readonly string[], text: string): number[] {
  const spoken = spokenOf(text);
  const lower = spoken.toLowerCase();
  const found: (number | undefined)[] = [];
  let from = 0;
  for (const anchor of anchors) {
    const at = findAnchor(lower, anchor, from);
    found.push(at);
    if (at !== undefined) from = at + 1;
  }
  const places: number[] = [];
  for (let index = 0; index < found.length; index += 1) {
    if (index === 0) {
      places.push(0);
      continue;
    }
    const own = found[index];
    const before = places[index - 1] ?? 0;
    if (own !== undefined && own > before) {
      places.push(own);
      continue;
    }
    // Share the stretch up to the next known place evenly among the scenes with no place.
    let next = index + 1;
    while (next < found.length && !((found[next] ?? -1) > before)) next += 1;
    const end = next < found.length ? (found[next] as number) : spoken.length;
    places.push(Math.round(before + (end - before) / (next - index + 1)));
  }
  return places;
}

function findAnchor(lower: string, anchor: string, from: number): number | undefined {
  const words = anchor
    .toLowerCase()
    .replace(/[“”"'‘’.,;:!?…]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  // Try the whole anchor, then shorter openings of it, down to three words.
  for (let size = words.length; size >= Math.min(3, words.length) && size > 0; size -= 1) {
    const pattern = new RegExp(words.slice(0, size).map(escapeRegExp).join("[^a-z0-9]+"), "g");
    pattern.lastIndex = from;
    const hit = pattern.exec(lower);
    if (hit) return hit.index;
  }
  return undefined;
}

/**
 * Makes a model's HTML safe to hand to the frame. Anything that would load from the network
 * or leave the frame is removed. Inline script stays, because the frame is sandboxed with no
 * same-origin access. Returns undefined when nothing drawable is left or it is too large.
 */
export function cleanScene(raw: string): string | undefined {
  let html = raw.replace(/\r/g, "").trim();
  const fenced = /^```[a-z]*\n([\s\S]*?)\n```\s*$/i.exec(html);
  if (fenced?.[1]) html = fenced[1].trim();
  else html = html.replace(/^```[a-z]*\n/i, "").replace(/\n```\s*$/, "");
  // A whole document was asked not to be sent; keep what is inside its body.
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(html);
  const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html);
  if (body?.[1]) html = `${(head?.[1] ?? "").match(/<style[\s\S]*?<\/style>/gi)?.join("\n") ?? ""}\n${body[1]}`;
  html = html
    .replace(/<!doctype[^>]*>/gi, "")
    .replace(/<\/?(?:html|head|body)[^>]*>/gi, "")
    .replace(/<(iframe|object|embed|form|frame|frameset|applet|portal)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(?:iframe|object|embed|form|frame|frameset|applet|portal|link|meta|base)\b[^>]*>/gi, "")
    .replace(/<\/(?:iframe|object|embed|form|link|meta|base)\s*>/gi, "")
    .replace(/<script\b[^>]*\bsrc\s*=[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/@import[^;]*;?/gi, "")
    .replace(/url\(\s*(['"]?)\s*(?:https?:|\/\/|ftp:)[^)]*\)/gi, "none")
    .replace(/\s(?:src|href|xlink:href|action|formaction|poster|srcset|data|background|ping)\s*=\s*(?:"\s*(?:https?:|\/\/|ftp:|javascript:)[^"]*"|'\s*(?:https?:|\/\/|ftp:|javascript:)[^']*'|(?:https?:|\/\/|ftp:|javascript:)[^\s>]*)/gi, "")
    .trim();
  html = lastDraft(html);
  // A model that runs on after its answer leaves stray tokens and half words behind the last element.
  html = html.replace(/<\|[^>|]{0,40}\|>/g, "");
  const end = Math.max(html.lastIndexOf("</"), html.lastIndexOf("/>"));
  if (end !== -1) {
    const close = html.indexOf(">", end);
    if (close !== -1) html = html.slice(0, close + 1);
  }
  html = html.trim();
  if (!html || Buffer.byteLength(html) > SCENE_BYTES_MAX) return undefined;
  if (!/<(?:svg|div|section|figure|p|h1|h2|ul|ol|table|canvas)\b/i.test(html)) return undefined;
  return html;
}

/**
 * What is plainly wrong with a scene, found by reading it and not by rendering it: a label
 * in a drawing that cannot fit its canvas, type too small to read on a phone, a colour that
 * will not follow the theme. Each line is written to be handed back to the model.
 */
export function lintScene(html: string): string[] {
  const problems: string[] = [];
  const hard = new Set<string>();
  for (const match of html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/url\(\s*["']?#[^)]*\)|href\s*=\s*["']#[^"']*["']|\bid\s*=\s*["'][^"']*["']/gi, "")
    .matchAll(/#[0-9a-f]{3,8}\b|\brgba?\([^)]*\)|\bhsla?\([^)]*\)|(?:fill|stroke|color|background(?:-color)?)\s*[:=]\s*["']?(?:white|black|red|blue|green|gray|grey|orange|yellow|purple)\b/gi)) {
    hard.add(match[0].slice(0, 24));
  }
  if (hard.size > 0) problems.push(`These colours are written directly and will not follow light and dark: ${[...hard].slice(0, 6).join(", ")}. Use only the CSS variables.`);

  for (const svg of html.matchAll(/<svg\b([^>]*)>([\s\S]*?)<\/svg>/gi)) {
    const box = /viewBox\s*=\s*["']\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg[1] ?? "");
    if (!box) {
      problems.push("An <svg> has no viewBox, so it cannot scale to the phone. Give it viewBox=\"0 0 360 H\" and width=\"100%\".");
      continue;
    }
    const left = Number(box[1]);
    const width = Number(box[3]);
    if (width > 480) problems.push(`An <svg> has a viewBox ${width} wide. On a 360px phone everything in it shrinks, text included. Use a viewBox 360 wide.`);
    const scale = width > 0 ? 320 / width : 1;
    const drawn = measureSvg(svg[1] ?? "", svg[2] ?? "");
    for (const label of drawn.labels) {
      const quoted = quote(label.text);
      const wide = label.right - label.left;
      if (wide > width - 16) problems.push(`The SVG label ${quoted} is about ${Math.round(wide)} units wide in a viewBox ${width} wide. SVG text does not wrap. Shorten it to a few words or move the sentence into HTML below the drawing.`);
      else if (label.placed && (label.left < left - 4 || label.right > left + width + 4)) problems.push(`The SVG label ${quoted} runs off the ${label.left < left ? "left" : "right"} edge of the viewBox. Move it or change its anchor so it sits fully inside with a margin.`);
      if (label.size * scale < 11.5) problems.push(`The SVG label ${quoted} is ${Math.round(label.size * scale)}px on a phone, too small to read. Use at least 13px at a 360-wide viewBox.`);
      if (!label.placed) continue;
      // A label whose middle is inside a box or a circle is meant to be in it, and must fit it.
      const midX = (label.left + label.right) / 2;
      const midY = (label.top + label.bottom) / 2;
      const holder = drawn.shapes.filter((shape) => midX > shape.left && midX < shape.right && midY > shape.top && midY < shape.bottom).sort((a, b) => a.right - a.left - (b.right - b.left))[0];
      if (holder && (label.left < holder.left + 2 || label.right > holder.right - 2)) {
        problems.push(`The SVG label ${quoted} is about ${Math.round(wide)} units wide but the ${holder.kind} it sits in is ${Math.round(holder.right - holder.left)} wide, so it spills over the edge. Make the shape wider, shorten the label, or put the label beside the shape.`);
      }
    }
    const placed = drawn.labels.filter((label) => label.placed);
    for (let a = 0; a < placed.length; a += 1) {
      for (let b = a + 1; b < placed.length; b += 1) {
        const one = placed[a];
        const two = placed[b];
        if (!one || !two) continue;
        const across = Math.min(one.right, two.right) - Math.max(one.left, two.left);
        const down = Math.min(one.bottom, two.bottom) - Math.max(one.top, two.top);
        if (across > 4 && down > 3) problems.push(`The SVG labels ${quote(one.text)} and ${quote(two.text)} overlap each other. Move them apart so each has clear space.`);
      }
    }
  }
  return [...new Set(problems)].slice(0, 10);
}

interface Label {
  readonly text: string;
  readonly size: number;
  /** False when the place could not be worked out, for instance under a rotation. */
  readonly placed: boolean;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

interface Shape {
  readonly kind: "box" | "circle";
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * Where the labels, boxes and circles of a drawing are, reckoned from the markup alone:
 * a character is taken as 0.55 of its font size wide. Groups moved with translate are
 * followed; anything under another transform is measured for width only.
 */
function measureSvg(rootAttrs: string, body: string): { readonly labels: Label[]; readonly shapes: Shape[] } {
  interface State {
    readonly size: number;
    readonly anchor: string;
    readonly dx: number;
    readonly dy: number;
    readonly known: boolean;
  }
  const labels: Label[] = [];
  const shapes: Shape[] = [];
  const stack: State[] = [{ size: sizeOf(rootAttrs) ?? 16, anchor: anchorOf(rootAttrs) ?? "start", dx: 0, dy: 0, known: true }];
  const tag = /<(\/?)(g|text|tspan|svg|a|rect|circle)\b([^>]*?)(\/?)>/gi;
  let open: { readonly x: number | undefined; readonly y: number | undefined; readonly state: State; readonly from: number } | undefined;
  for (let hit = tag.exec(body); hit; hit = tag.exec(body)) {
    const name = (hit[2] ?? "").toLowerCase();
    const attrs = hit[3] ?? "";
    const top = stack[stack.length - 1] ?? { size: 16, anchor: "start", dx: 0, dy: 0, known: true };
    if (hit[1] === "/") {
      if (name === "text" && open) {
        const inner = body.slice(open.from, hit.index);
        const state = open.state;
        const pieces = inner.includes("<tspan") ? inner.split(/(?=<tspan\b)/i) : [inner];
        let line = 0;
        for (const piece of pieces) {
          const words = plainText(piece);
          if (!words) continue;
          const own = /^<tspan\b([^>]*)>/i.exec(piece)?.[1] ?? "";
          const x = num(own, "x") ?? open.x;
          const ownY = num(own, "y");
          const size = sizeOf(own) ?? state.size;
          const wide = words.length * size * 0.55;
          const anchor = anchorOf(own) ?? state.anchor;
          const placed = state.known && x !== undefined && open.y !== undefined;
          const start = (x ?? 0) + state.dx - (anchor === "middle" ? wide / 2 : anchor === "end" ? wide : 0);
          const base = (ownY ?? (open.y ?? 0) + line * size * 1.2) + state.dy;
          labels.push({ text: words, size, placed, left: start, right: start + wide, top: base - size * 0.78, bottom: base + size * 0.22 });
          line += 1;
        }
        open = undefined;
      }
      if (name === "g" || name === "svg" || name === "a" || name === "text") {
        if (stack.length > 1) stack.pop();
      }
      continue;
    }
    const move = /transform\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1];
    const shift = move ? /^\s*translate\(\s*(-?[\d.]+)(?:[\s,]+(-?[\d.]+))?\s*\)\s*$/i.exec(move) : undefined;
    const state: State = {
      size: sizeOf(attrs) ?? top.size,
      anchor: anchorOf(attrs) ?? top.anchor,
      dx: top.dx + (shift ? Number(shift[1]) : 0),
      dy: top.dy + (shift?.[2] ? Number(shift[2]) : 0),
      known: top.known && (!move || Boolean(shift)),
    };
    if (name === "rect" && state.known) {
      const x = num(attrs, "x") ?? 0;
      const y = num(attrs, "y") ?? 0;
      const w = num(attrs, "width");
      const h = num(attrs, "height");
      // A hairline or a backdrop the size of the drawing is not a box a label sits in.
      if (w !== undefined && h !== undefined && w >= 24 && h >= 14 && w < 330) shapes.push({ kind: "box", left: x + state.dx, right: x + w + state.dx, top: y + state.dy, bottom: y + h + state.dy });
    }
    if (name === "circle" && state.known) {
      const cx = num(attrs, "cx") ?? 0;
      const cy = num(attrs, "cy") ?? 0;
      const r = num(attrs, "r");
      if (r !== undefined && r >= 12) shapes.push({ kind: "circle", left: cx - r + state.dx, right: cx + r + state.dx, top: cy - r + state.dy, bottom: cy + r + state.dy });
    }
    if (name === "text") open = { x: num(attrs, "x"), y: num(attrs, "y"), state, from: hit.index + hit[0].length };
    if ((name === "g" || name === "svg" || name === "a" || name === "text") && hit[4] !== "/") stack.push(state);
  }
  return { labels, shapes };
}

function num(attrs: string, name: string): number | undefined {
  const value = new RegExp(`(?:^|\\s)${name}\\s*=\\s*["']\\s*(-?[\\d.]+)`, "i").exec(attrs)?.[1];
  return value === undefined ? undefined : Number(value);
}

function quote(text: string): string {
  return `“${text.length > 40 ? `${text.slice(0, 38)}…` : text}”`;
}

function sizeOf(attrs: string): number | undefined {
  const size = /font-size\s*[=:]\s*["']?\s*([\d.]+)(px)?/i.exec(attrs)?.[1] ?? /font\s*:\s*[^;"']*?\b([\d.]+)px/i.exec(attrs)?.[1];
  return size ? Number(size) : undefined;
}

function anchorOf(attrs: string): string | undefined {
  return /text-anchor\s*[=:]\s*["']?\s*(start|middle|end)/i.exec(attrs)?.[1]?.toLowerCase();
}

function plainText(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;|&#\d+;/gi, "x")
    .replace(/\s+/g, " ")
    .trim();
}

function visualsRoot(root: string): string {
  return path.join(root, "visuals");
}

function setPath(root: string, key: string): string {
  return path.join(visualsRoot(root), `${key}.json`);
}

export async function readVisuals(key: string, root = agentDirectory()): Promise<VisualSet | undefined> {
  if (!/^[a-f0-9]{64}$/.test(key)) return undefined;
  try {
    const value: unknown = JSON.parse(await readFile(setPath(root, key), "utf8"));
    const set = setFrom(value);
    // A set drawn under an older brief is not shown: its text has a different key now, and this guards a copied file.
    return set && set.version === VISUALS_VERSION ? set : undefined;
  } catch {
    return undefined;
  }
}

function setFrom(value: unknown): VisualSet | undefined {
  if (!isRecord(value) || typeof value.key !== "string" || !Array.isArray(value.scenes)) return undefined;
  const scenes: VisualScene[] = [];
  for (const scene of value.scenes) {
    if (!isRecord(scene) || typeof scene.at !== "number" || typeof scene.title !== "string" || typeof scene.html !== "string" || typeof scene.anchor !== "string") continue;
    scenes.push({
      at: scene.at,
      anchor: scene.anchor,
      title: scene.title,
      html: scene.html,
      id: typeof scene.id === "string" && scene.id ? scene.id : sceneId(scene.anchor, scene.title),
      rev: typeof scene.rev === "number" ? scene.rev : 0,
      ...(scene.checked === true ? { checked: true } : {}),
      ...(scene.repaired === true ? { repaired: true } : {}),
    });
  }
  if (scenes.length === 0) return undefined;
  return {
    key: value.key,
    version: typeof value.version === "string" ? value.version : "",
    scenes,
    model: typeof value.model === "string" ? value.model : "",
    madeAt: typeof value.madeAt === "number" ? value.madeAt : 0,
    ...(value.repaired === true ? { repaired: true } : {}),
    ...(isRecord(value.cost) ? { cost: value.cost as NonNullable<VisualSet["cost"]> } : {}),
  };
}

/** The state of a key without starting anything. */
export async function visualsState(key: string, root = agentDirectory()): Promise<VisualsAnswer> {
  const saved = await readVisuals(key, root);
  if (saved) return { key, state: "ready", scenes: saved.scenes, planned: saved.scenes.length };
  const job = jobs.get(key);
  if (job) return making(job);
  const off = unavailable(key);
  if (off) return off;
  const failure = failed.get(key);
  return { key, state: "none", scenes: [], ...(failure ? { error: failure.error } : {}) };
}

/** What a set still being drawn answers with: the scenes done so far and how far along it is. */
function making(job: Job): VisualsAnswer {
  const scenes = ordered(job.scenes);
  const progress = job.planned === undefined ? "Drawing the scenes" : `${scenes.length} of ${job.planned} drawn`;
  return { key: job.key, state: "making", scenes, progress, ...(job.planned === undefined ? {} : { planned: job.planned }) };
}

/** Keys with a saved set, read from the folder once and kept up as sets are written. */
let readyKeys: { readonly root: string; readonly keys: Set<string> } | undefined;

async function savedKeys(root: string): Promise<Set<string>> {
  if (readyKeys?.root === root) return readyKeys.keys;
  const keys = new Set<string>();
  try {
    for (const name of await readdir(visualsRoot(root))) if (/^[a-f0-9]{64}\.json$/.test(name)) keys.add(name.slice(0, 64));
  } catch {
    // No folder yet: nothing has been drawn.
  }
  readyKeys = { root, keys };
  return keys;
}

/**
 * Whether a spoken text has its scenes, without starting anything and without reading a set.
 * Cheap enough to ask for every story of a book.
 */
export async function visualsStateOf(text: string, root = agentDirectory()): Promise<"ready" | "making" | "none"> {
  const spoken = spokenOf(text);
  if (spoken.length < 40) return "none";
  const key = visualsKey(spoken);
  if ((await savedKeys(root)).has(key)) return "ready";
  return jobs.has(key) || warming.has(key) ? "making" : "none";
}

export interface VisualsRequest {
  readonly text: string;
  readonly title?: string;
  readonly context?: readonly string[];
  /** Hold the answer until the scenes are made. */
  readonly wait?: boolean;
}

export type Ask = (input: { readonly instructions: string; readonly prompt: string; readonly timeoutMs?: number }) => Promise<{ readonly text: string; readonly cost: AskCost }>;

/**
 * The scenes for a text, made now if there are none. This is the listener's path: it does not
 * wait in the line the background work keeps, so a story someone has open is drawn at once.
 * A second request for the same text joins the first.
 */
export async function requestVisuals(request: VisualsRequest, root = agentDirectory(), ask: Ask = askAside): Promise<VisualsAnswer> {
  const text = spokenOf(request.text);
  if (text.length < 40) throw new VisualsRequestError("There is not enough text to draw from");
  const key = visualsKey(text);
  const saved = await readVisuals(key, root);
  if (saved) return { key, state: "ready", scenes: saved.scenes, planned: saved.scenes.length };
  const running = jobs.get(key);
  if (!running) {
    const off = unavailable(key);
    if (off) return off;
  }
  const job = running ?? startJob(key, { ...request, text }, root, ask, true);
  job.first = true;
  if (request.wait) {
    const made = await job.done;
    if (made) return { key, state: "ready", scenes: made.scenes, planned: made.scenes.length };
    const off = unavailable(key);
    if (off) return off;
    return { key, state: "none", scenes: [], ...(failed.get(key) ? { error: failed.get(key)?.error ?? "" } : {}) };
  }
  return making(job);
}

/**
 * Makes the scenes for a text ahead of play, in the same line as the rest of the background
 * work, so it never competes with what the listener is waiting for.
 */
export function warmVisuals(text: string, context: readonly string[] = [], title?: string, root = agentDirectory()): Promise<void> {
  const spoken = spokenOf(text);
  if (spoken.length < 40) return Promise.resolve();
  const key = visualsKey(spoken);
  // Asked for again while it waits its turn or is being drawn: the first ask stands.
  if (warming.has(key) || jobs.has(key)) return Promise.resolve();
  warming.add(key);
  return afterBands(async () => {
    try {
      if (jobs.has(key) || unavailable(key) || (await savedKeys(root)).has(key)) return;
      const recent = failed.get(key);
      if (recent && Date.now() - recent.at < 10 * 60_000) return;
      await startJob(key, { text: spoken, context, ...(title ? { title } : {}) }, root, askAside, false).done;
    } finally {
      warming.delete(key);
    }
  });
}

/** Texts waiting their turn to be drawn ahead of play. */
const warming = new Set<string>();

function startJob(key: string, request: VisualsRequest, root: string, ask: Ask, first: boolean): Job {
  const job: Job = {
    key,
    first,
    scenes: [],
    done: Promise.resolve(undefined),
  };
  const done = make(job, request, root, ask)
    .then((made) => {
      if (made) failed.delete(key);
      else if (!failed.has(key)) failed.set(key, { error: "No scenes could be drawn for this text", at: Date.now() });
      return made;
    })
    .catch((error: unknown) => {
      if (error instanceof ModelUnavailable) down = { reason: error.message, retryAt: Date.now() + DOWN_MS };
      failed.set(key, { error: error instanceof Error ? error.message : "The scenes could not be made", at: Date.now() });
      return undefined;
    })
    .finally(() => {
      jobs.delete(key);
    });
  (job as { done: Promise<VisualSet | undefined> }).done = done;
  jobs.set(key, job);
  return job;
}

async function make(job: Job, request: VisualsRequest, root: string, asking: Ask): Promise<VisualSet | undefined> {
  const started = Date.now();
  // One answer holds the whole set, so it is given a few minutes before it is taken to have gone wrong.
  const ask: Ask = (input) => gated(job.first, () => asking({ ...input, timeoutMs: DRAW_MS }));
  const context = request.context ?? [];
  const spent = { input: 0, output: 0, dollars: 0 };
  let model = "";
  const tally = (cost: AskCost) => {
    spent.input += cost.input;
    spent.output += cost.output;
    spent.dollars += cost.dollars;
    model = cost.model;
  };

  let plans: Plan[] = [];
  let problem: unknown;
  // Asked for twice at most: once more when the first answer fails or cannot be read.
  for (let attempt = 0; attempt < 2 && plans.length === 0; attempt += 1) {
    try {
      const drawn = await ask({ instructions: ILLUSTRATOR, prompt: scenesPrompt(request.text, request.title, context) });
      tally(drawn.cost);
      plans = distinct(parsePlans(drawn.text).filter((plan) => plan.html)).slice(0, sceneCount(request.text).most);
    } catch (error) {
      problem = error;
    }
  }
  if (model === "none") throw new ModelUnavailable("No model is signed in, so nothing can be drawn. Sign in to a model and try again.");
  if (plans.length === 0) {
    // Two asks and no scenes. When no model is answering anything, that is said, and nothing is asked for a while.
    // Otherwise it is this text that could not be drawn, and the next text is still tried.
    const status = modelStatus();
    const said = problem instanceof Error ? problem.message : "";
    const kind = problem ? modelFailure(said) : "other";
    if (problem && (status.state === "limited" || status.state === "signed-out")) {
      throw new ModelUnavailable(status.reason || "No model is answering right now, so nothing can be drawn. It is tried again by itself.");
    }
    if (problem && (kind === "limited" || kind === "signin")) throw new ModelUnavailable(`${modelTrouble(said)} Nothing can be drawn until it answers. It is tried again by itself.`);
    if (problem) failed.set(job.key, { error: "The scenes could not be drawn just now. Try again in a moment.", at: Date.now() });
    return undefined;
  }
  const places = placeScenes(
    plans.map((plan) => plan.anchor),
    request.text,
  );
  job.planned = plans.length;
  let drawn: VisualScene[] = plans.map((plan, index) => ({ at: places[index] ?? 0, anchor: plan.anchor, title: plan.title, html: plan.html ?? "", id: sceneId(plan.anchor, plan.title), rev: 0 }));
  job.scenes = drawn;

  // What reading the markup can find is put right in one call for the whole set. That call is the set's one repair.
  let repaired = false;
  const found = drawn.map((scene) => sceneFaults(scene.html));
  if (found.some((faults) => faults.blocking.length > 0)) {
    repaired = true;
    const faulty = drawn.map((scene, index) => ({ index, html: scene.html, title: scene.title, faults: [...(found[index]?.blocking ?? []), ...(found[index]?.minor ?? [])] })).filter((item) => item.faults.length > 0);
    try {
      const answer = await ask({ instructions: ILLUSTRATOR, prompt: setRepairPrompt(faulty) });
      tally(answer.cost);
      const again = parseRepairs(answer.text);
      drawn = drawn.map((scene, index) => {
        const html = again.get(index + 1);
        const before = found[index];
        if (!html || !before) return scene;
        const after = sceneFaults(html);
        return after.blocking.length < before.blocking.length || (after.blocking.length === 0 && after.minor.length <= before.minor.length) ? { ...scene, html, rev: 1, repaired: true } : scene;
      });
    } catch {
      // The drawings stand as they are, and what is still wrong is dealt with below.
    }
    // A drawing that still has words in it: left out when the set can spare it, else the words are taken out.
    const spare = drawn.filter((scene) => sceneFaults(scene.html).blocking.length === 0).length >= 2;
    drawn = drawn.flatMap((scene) => {
      if (sceneFaults(scene.html).blocking.length === 0) return [scene];
      return spare ? [] : [{ ...scene, html: withoutSvgWords(scene.html) }];
    });
    job.scenes = drawn;
  }

  const scenes = ordered(job.scenes);
  if (scenes.length === 0) return undefined;
  // Whatever was drawn first opens the text, even when the planned opening scene failed.
  const first = scenes[0];
  if (first && first.at !== 0) scenes[0] = { ...first, at: 0 };
  const set: VisualSet = {
    key: job.key,
    version: VISUALS_VERSION,
    ...(repaired ? { repaired: true } : {}),
    scenes,
    model,
    madeAt: Date.now(),
    cost: { seconds: Math.round((Date.now() - started) / 1000), input: spent.input, output: spent.output, dollars: Math.round(spent.dollars * 10_000) / 10_000 },
  };
  await saveSet(root, set);
  return set;
}

async function saveSet(root: string, set: VisualSet): Promise<void> {
  await writeJson(setPath(root, set.key), set);
  (await savedKeys(root)).add(set.key);
}

/** Forgets the saved scenes of a text, so the next ask draws them again. */
export async function forgetVisuals(text: string, root = agentDirectory()): Promise<void> {
  const key = visualsKey(spokenOf(text));
  await rm(setPath(root, key), { force: true });
  (await savedKeys(root)).delete(key);
  failed.delete(key);
}

export function sceneId(anchor: string, title: string): string {
  return createHash("sha1").update(`${anchor}\n${title}`).digest("hex").slice(0, 10);
}

/**
 * What reading a scene's markup finds wrong with it. Words inside a drawing are the fault
 * that put labels on top of each other, so any SVG text longer than a marker's numeral
 * makes the scene unusable. The rest are blemishes.
 */
export function sceneFaults(html: string): { readonly blocking: string[]; readonly minor: string[] } {
  const blocking: string[] = [];
  const minor: string[] = [];
  for (const svg of html.matchAll(/<svg\b[^>]*>([\s\S]*?)<\/svg>/gi)) {
    const body = svg[1] ?? "";
    if (/<foreignObject\b/i.test(body)) blocking.push("The drawing puts HTML inside the SVG with foreignObject. Put the words in HTML under the drawing.");
    for (const label of body.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/gi)) {
      const words = plainText(label[1] ?? "");
      if (words.length > 2) blocking.push(`The drawing has the words ${quote(words)} inside the SVG. Words never go in a drawing: put a numbered marker there and the words on a chip in a .v-legend under it.`);
    }
  }
  for (const line of lintScene(html)) {
    if (/has no viewBox/.test(line)) blocking.push(line);
    else if (!/SVG label/.test(line)) minor.push(line);
  }
  return { blocking: [...new Set(blocking)].slice(0, 8), minor: [...new Set(minor)].slice(0, 4) };
}

/** A drawing with every word taken out of its SVG, leaving the numerals on its markers. */
export function withoutSvgWords(html: string): string {
  return html.replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, (svg) => svg.replace(/<text\b[^>]*>([\s\S]*?)<\/text>/gi, (label, inner: string) => (plainText(inner).length > 2 ? "" : label)).replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, ""));
}

/** Hands back the scenes of a set that have faults, each with what is wrong, to be drawn again in one answer. */
export function setRepairPrompt(scenes: readonly { readonly index: number; readonly title: string; readonly html: string; readonly faults: readonly string[] }[]): string {
  return [
    "These scenes were drawn for a phone 360 CSS pixels wide, to be shown one at a time while a text is read aloud. A check found faults in them. Draw each one again so none of its faults remains, keeping its idea, its headline and every fact.",
    "",
    BRIEF,
    "",
    "The sure way to clear most faults: take the words out of the drawing and put them on chips in a .v-legend under it, keyed by numbered markers; or drop the drawing and use the kit piece that fits. Show less if that is what it takes to fit one screen.",
    "Answer with one block per scene below, in this exact form and nothing else, keeping each scene's number:",
    "=== SCENE 2",
    "--- html",
    "the whole corrected markup of that scene, once",
    "",
    "The scenes:",
    ...scenes.flatMap((scene) => ["", `=== SCENE ${scene.index + 1}`, `title: ${scene.title}`, "faults:", ...scene.faults.map((fault) => `- ${fault}`), "--- html", scene.html]),
  ].join("\n");
}

/** Reads an answer of numbered `=== SCENE n` blocks, each with its drawing after an html line. */
export function parseRepairs(answer: string): Map<number, string> {
  const out = new Map<number, string>();
  const parts = answer.replace(/\r/g, "").split(/^\s*={3,}\s*SCENE\s*(\d+)\b.*$/im);
  for (let index = 1; index + 1 < parts.length; index += 2) {
    const number = Number(parts[index]);
    const block = parts[index + 1] ?? "";
    const cut = /^\s*-{3,}\s*html\s*$/im.exec(block);
    const html = cleanScene(cut ? block.slice(cut.index + cut[0].length) : block);
    if (html && Number.isInteger(number)) out.set(number, html);
  }
  return out;
}

/**
 * What the page found when it measured a scene as laid out. Reading the HTML cannot tell
 * that two labels landed on each other; the frame that drew it can.
 */
export interface LayoutFault {
  readonly kind: "overlap" | "off-canvas" | "spill" | "small" | "crossed" | "wide";
  /** The words at fault, and for an overlap the words they landed on. */
  readonly text?: string;
  readonly other?: string;
  /** By how much, or how small, in CSS pixels. */
  readonly px?: number;
  /** A scene with a blocking fault cannot be read properly. The rest are blemishes. */
  readonly blocking: boolean;
}

const FAULT_KINDS = new Set(["overlap", "off-canvas", "spill", "small", "crossed", "wide"]);

/** The faults a page sent, kept only when well formed, a dozen at most. */
export function faultsFrom(value: unknown): LayoutFault[] {
  if (!Array.isArray(value)) return [];
  const faults: LayoutFault[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.kind !== "string" || !FAULT_KINDS.has(item.kind)) continue;
    faults.push({
      kind: item.kind as LayoutFault["kind"],
      ...(typeof item.text === "string" && item.text.trim() ? { text: clip(item.text, 60) } : {}),
      ...(typeof item.other === "string" && item.other.trim() ? { other: clip(item.other, 60) } : {}),
      ...(typeof item.px === "number" && Number.isFinite(item.px) ? { px: Math.round(item.px) } : {}),
      blocking: item.blocking === true,
    });
    if (faults.length === 12) break;
  }
  return faults;
}

/** One fault as a sentence for the model, with what to do about it. */
export function faultLine(fault: LayoutFault): string {
  const words = fault.text ? `"${fault.text}"` : "A label";
  switch (fault.kind) {
    case "overlap":
      return `${words} overlaps ${fault.other ? `"${fault.other}"` : "other words"}. Give each its own row or column, or move one out of the drawing into HTML under it.`;
    case "off-canvas":
      return `${words} runs off the edge of the screen${fault.px ? ` by ${fault.px}px` : ""}. Shorten it, wrap it in HTML, or move it inwards.`;
    case "spill":
      return `${words} spills out of the shape that holds it${fault.px ? ` by ${fault.px}px` : ""}. Make the shape wider than the words, or put the words beside it.`;
    case "small":
      return `${words} is set at about ${fault.px ?? 11}px, too small to read on a phone. Nothing under 14px: in an SVG 360 units wide write text at 16 or more.`;
    case "crossed":
      return `${words} has a line or a shape's edge running through it. Move the label into clear space or into its own row, or end the line before the words.`;
    case "wide":
      return "The scene is wider than the screen and is cut off on the right. Nothing may be wider than 320px; let boxes wrap and stack.";
    default:
      return `${words} is not laid out properly.`;
  }
}

/** A scene after its repair: the next revision, marked so it is not repaired again, and still to be measured once. */
export function repairedScene(scene: VisualScene, html: string): VisualScene {
  return { at: scene.at, anchor: scene.anchor, title: scene.title, html, id: scene.id, rev: scene.rev + 1, repaired: true };
}

/** The set without one scene. The last scene of a set is never dropped, and the first one left opens the text. */
export function withoutScene(scenes: readonly VisualScene[], id: string): VisualScene[] {
  if (scenes.length <= 1) return scenes.map((scene) => (scene.id === id ? { ...scene, checked: true } : scene));
  const left = scenes.filter((scene) => scene.id !== id);
  const first = left[0];
  if (first && first.at !== 0) left[0] = { ...first, at: 0 };
  return left;
}

/** What the page measured in one scene of a set. */
export interface SceneReport {
  readonly id: string;
  readonly rev: number;
  readonly faults: readonly LayoutFault[];
}

/** The reports a page sent, kept only where well formed. */
export function reportsFrom(value: unknown): SceneReport[] {
  if (!Array.isArray(value)) return [];
  const reports: SceneReport[] = [];
  for (const item of value.slice(0, 12)) {
    if (!isRecord(item) || typeof item.scene !== "string" || typeof item.rev !== "number") continue;
    reports.push({ id: item.scene.slice(0, 40), rev: item.rev, faults: faultsFrom(item.faults) });
  }
  return reports;
}

const checking = new Map<string, Promise<void>>();
/** What the layout check has done since the program started, for the gallery and for anyone curious. */
export const checkTally = { reported: 0, clean: 0, repaired: 0, dropped: 0, kept: 0, calls: 0 };

/**
 * The page reports what it measured in the scenes of a saved set, all of them at once.
 * A scene with nothing wrong is marked checked. The faulty ones are drawn again together,
 * in the one repair call a set gets; a scene still broken after that call, or found broken
 * in a set that has already had it, is left out. A report for a drawing that has since
 * been replaced changes nothing.
 */
export async function reportSet(key: string, reports: readonly SceneReport[], root = agentDirectory(), ask: Ask = askAside): Promise<VisualsAnswer> {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new VisualsRequestError("No such visuals", 404);
  // A set still being drawn is checked once it has been saved.
  await jobs.get(key)?.done;
  // One report for a set is dealt with at a time, so two never write over each other.
  const work = (checking.get(key) ?? Promise.resolve()).then(() => checkSet(key, reports, root, ask));
  const settled = work.catch(() => undefined);
  checking.set(key, settled);
  try {
    await work;
  } finally {
    if (checking.get(key) === settled) checking.delete(key);
  }
  return visualsState(key, root);
}

/** One scene's report. Kept for callers that measure a single scene. */
export function reportFaults(key: string, id: string, rev: number, found: readonly LayoutFault[], root = agentDirectory(), ask: Ask = askAside): Promise<VisualsAnswer> {
  return reportSet(key, [{ id, rev, faults: found }], root, ask);
}

async function checkSet(key: string, reports: readonly SceneReport[], root: string, ask: Ask): Promise<void> {
  const set = await readVisuals(key, root);
  if (!set) return;
  let scenes = [...set.scenes];
  let used = set.repaired === true;
  const again: { readonly scene: VisualScene; readonly faults: readonly LayoutFault[] }[] = [];
  const mark = (id: string) => {
    scenes = scenes.map((item) => (item.id === id ? { ...item, checked: true } : item));
  };
  for (const report of reports) {
    const scene = scenes.find((item) => item.id === report.id);
    if (!scene || scene.rev !== report.rev) continue;
    checkTally.reported += 1;
    const blocking = report.faults.some((fault) => fault.blocking);
    if (!blocking && report.faults.length < 2) {
      if (report.faults.length === 0) checkTally.clean += 1;
      else checkTally.kept += 1;
      mark(scene.id);
    } else if (scene.repaired || used) {
      if (blocking) {
        checkTally.dropped += 1;
        scenes = withoutScene(scenes, scene.id);
      } else {
        checkTally.kept += 1;
        mark(scene.id);
      }
    } else {
      again.push({ scene, faults: report.faults });
    }
  }
  if (again.length > 0) {
    let answers: Map<number, string> | undefined;
    try {
      checkTally.calls += 1;
      const answer = await gated(true, () =>
        ask({
          instructions: ILLUSTRATOR,
          prompt: setRepairPrompt(again.map((item, index) => ({ index, title: item.scene.title, html: item.scene.html, faults: item.faults.map(faultLine) }))),
          timeoutMs: DRAW_MS,
        }),
      );
      answers = parseRepairs(answer.text);
    } catch {
      // The model did not answer. These scenes stay as they are, unchecked, and are measured again another time.
      checkTally.kept += again.length;
    }
    if (answers) {
      used = true;
      // The set may have changed while the model drew.
      const now = (await readVisuals(key, root))?.scenes ?? scenes;
      scenes = scenes.filter((item) => now.some((other) => other.id === item.id));
      again.forEach((item, index) => {
        const html = answers?.get(index + 1);
        if (html && sceneFaults(html).blocking.length === 0) {
          checkTally.repaired += 1;
          scenes = scenes.map((scene) => (scene.id === item.scene.id ? repairedScene(scene, html) : scene));
        } else if (item.faults.some((fault) => fault.blocking)) {
          checkTally.dropped += 1;
          scenes = withoutScene(scenes, item.scene.id);
        } else {
          checkTally.kept += 1;
          mark(item.scene.id);
        }
      });
    }
  }
  await saveSet(root, { ...set, scenes, ...(used ? { repaired: true } : {}) });
}

/** A plan that comes back to an idea it has already shown is dropped: each scene is a different picture. */
function distinct(plans: readonly Plan[]): Plan[] {
  const seen = new Set<string>();
  return plans.filter((plan) => {
    const title = plan.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(title)) return false;
    seen.add(title);
    return true;
  });
}

/**
 * A model that checks its work sometimes answers with the scene twice, the second a correction
 * of the first. The last complete drawing is the one kept.
 */
function lastDraft(html: string): string {
  const heads = [...html.matchAll(/<h1\b/gi)];
  if (heads.length < 2) return html;
  const last = heads[heads.length - 1]?.index ?? 0;
  const before = html.slice(0, last);
  // The draft starts at its style block or its kicker, whichever opens it, after the previous draft's last element.
  const style = before.lastIndexOf("<style");
  const kicker = before.search(/<p[^>]*class="[^"]*eyebrow[^"]*"[^>]*>(?![\s\S]*<p[^>]*class="[^"]*eyebrow)/i);
  const previousEnd = Math.max(before.lastIndexOf("</svg>"), before.lastIndexOf("</div>"), before.lastIndexOf("</figure>"));
  const starts = [style, kicker].filter((at) => at > previousEnd);
  const from = starts.length > 0 ? Math.min(...starts) : last;
  if (from <= 0) return html;
  const kept = html.slice(from).trim();
  // A draft that repeats the first one's headline is a correction.
  const firstHead = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1]?.replace(/<[^>]+>/g, "").trim().toLowerCase();
  const lastHead = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html.slice(last))?.[1]?.replace(/<[^>]+>/g, "").trim().toLowerCase();
  if (firstHead && firstHead === lastHead) return kept;
  // A second style block after the first headline also marks a fresh start, even under a reworded headline.
  return style > (heads[0]?.index ?? 0) ? kept : html;
}

function ordered(scenes: readonly VisualScene[]): VisualScene[] {
  return [...scenes].sort((a, b) => a.at - b.at);
}

function unquote(value: string): string {
  return value.replace(/^["“'‘]+|["”'’]+$/g, "").trim();
}

function clip(value: string, limit: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length <= limit ? clean : `${clean.slice(0, limit - 1).trimEnd()}…`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const partial = `${file}.${process.pid}.partial`;
  await writeFile(partial, JSON.stringify(value));
  await rename(partial, file);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
