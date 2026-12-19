import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { AssistantMessage, Message, UserMessage } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, type FauxProviderHandle, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import {
  type Conversation,
  createRegistry,
  defineDoc,
  type EntryRecord,
  type Extension,
  Harness,
  type SettledSubmissionRecord,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

import { agentDirectory, type FeedItem, type FeedSource } from "./feeds.ts";
import type { MutableModels } from "@earendil-works/pi-ai/models";

import { isHarness } from "./harness.ts";
import { DEFAULT_ROUTES, knownModels, pinnedModel, selectRuntime, type Scan } from "./installedAuth.ts";
import { noteAnswer, noteFailure } from "./model-activity.ts";
import { askable, choiceOf, processingList, readModelOrder } from "./model-order.ts";

const context = BACKGROUND_CONTEXT;

type StoredSummary = {
  summary: string;
  provider: string;
  model: string;
};

const Summaries = defineDoc<{ byKey: { [postKey: string]: StoredSummary } }>({
  kind: "app.summaries",
  version: 1,
  scope: "session",
  initial: () => ({ byKey: {} }),
  checkpointWhen: () => false,
});

export interface PostSummary {
  readonly summary: string;
  readonly provider: string;
  readonly model: string;
}

export interface AgentRuntime {
  readonly harness: Harness;
  /** Every provider and its catalog, signed in or not. */
  readonly models: MutableModels;
  /** The model asked first for processing, or the stand-in while nothing is signed in. */
  model: { readonly provider: string; readonly modelId: string };
  /** The processing models to ask, in order, as Settings arranged them. It changes when Settings does. */
  choices: readonly { readonly provider: string; readonly modelId: string }[];
  /** Every model in the reader's lists that can be asked now: the processing ones, on or off, then the chat ones. The chat offers these. */
  ready: readonly { readonly provider: string; readonly modelId: string }[];
  /** The model a new chat starts on, when the reader chose one and it can be asked. */
  chatDefault?: { readonly provider: string; readonly modelId: string };
  /** Providers signed in and answering to their sign-in. */
  usable: ReadonlySet<string>;
  /** Where each provider's sign-in stands, as last read. */
  signIns: Scan["signIns"];
  /** When the sign-ins were last read. */
  checkedAt: number;
  /** The stand-in model, while nothing is signed in. */
  faux?: FauxProviderHandle;
  readonly fauxHandle: FauxProviderHandle;
  readonly rescan: () => Promise<Scan>;
}

let opening: Promise<AgentRuntime> | undefined;
let appTools: Extension | undefined;
const pending = new Map<string, Promise<PostSummary>>();
let chain: Promise<unknown> = Promise.resolve();

/** Installed on the harness registry. Every conversation gets these tools unless it opts out. */
export function useAppTools(extension: Extension): void {
  appTools = extension;
}

export function withAgent<T>(run: (runtime: AgentRuntime) => Promise<T>): Promise<T> {
  const result = chain.then(async () => run(await openAgent()));
  chain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export function summarizePost(source: FeedSource, index: number, item: FeedItem): Promise<PostSummary> {
  const key = summaryKey(source, index, item);
  return trackSummary(key, () => withAgent((runtime) => summarizeOnce(runtime, key, source, item)));
}

export function summarizeWith(runtime: AgentRuntime, source: FeedSource, index: number, item: FeedItem): Promise<PostSummary> {
  const key = summaryKey(source, index, item);
  return trackSummary(key, () => summarizeOnce(runtime, key, source, item));
}

/** Whether the model is answering, in words every page can use. */
export interface ModelStatus {
  readonly state: "ok" | "limited" | "signed-out" | "unknown";
  /** One plain sentence. Empty when there is nothing to say. */
  readonly reason: string;
  /** When what waits on the model will try it again. */
  readonly retryAt?: number;
  /** The model that answered last, as provider/model. */
  readonly using?: string;
  /** The model that is asked first. */
  readonly preferred?: string;
}

type Choice = { readonly provider: string; readonly modelId: string };
const nameOf = (choice: Choice) => `${choice.provider}/${choice.modelId}`;

/** Models the account refuses outright. They are not asked again while the program runs. */
const refused = new Set<string>();
/** Models that failed a moment ago, and when each may be asked again. */
const downUntil = new Map<string, number>();
const DOWN_MS = { limited: 5 * 60_000, other: 3 * 60_000 };
let preferredName: string | undefined;
let lastAnswered: string | undefined;
let noted: { state: ModelStatus["state"]; reason: string; at: number; retryAt?: number; using?: string } = { state: "unknown", reason: "", at: 0 };

/** Why a model call failed, from what the provider said. */
export function modelFailure(message: string): "refused" | "limited" | "signin" | "other" {
  if (/not supported|unsupported|does not exist|model_not_found|not available (?:on|for|with)|no access to/i.test(message)) return "refused";
  if (/\b429\b|rate.?limit|overloaded|\b529\b|quota|usage limit/i.test(message)) return "limited";
  if (/\b401\b|\b403\b|authenticat|credential|sign.?in|api.?key|unauthori[sz]ed/i.test(message)) return "signin";
  return "other";
}

/** Why the model did not answer, in words for the page. */
export function modelTrouble(message: string): string {
  switch (modelFailure(message)) {
    case "limited":
      return "The model is at its rate limit.";
    case "signin":
      return "The model refused the sign-in.";
    default:
      return "The model did not answer.";
  }
}

/** The order to ask in: the preferred model first, unless it failed a moment ago; a refused one never. */
export function askOrder(choices: readonly Choice[], now = Date.now()): Choice[] {
  const open = choices.filter((choice) => !refused.has(nameOf(choice)));
  const up = open.filter((choice) => (downUntil.get(nameOf(choice)) ?? 0) <= now);
  // With every model down, each is asked again anyway: whoever is calling already waits between tries.
  return up.length > 0 ? up : open;
}

/** How a model stands just now, for Settings: refused by the account, resting after a failure, or neither. */
export function modelHealth(model: string, now = Date.now()): { readonly state: "refused" } | { readonly state: "resting"; readonly until: number } | { readonly state: "clear" } {
  if (refused.has(model)) return { state: "refused" };
  const until = downUntil.get(model) ?? 0;
  return until > now ? { state: "resting", until } : { state: "clear" };
}

/** Forgets that models failed, so the next call asks them in the reader's order again. Settings' Check again does this. */
export function clearModelTrouble(): void {
  refused.clear();
  downUntil.clear();
  if (noted.state === "limited") noted = { state: "unknown", reason: "", at: Date.now() };
}

/** Whether a model can be asked now: its provider is signed in and the catalog knows it. */
export function canAsk(runtime: AgentRuntime, choice: Choice): boolean {
  return runtime.usable.has(choice.provider) && runtime.models.getModel(choice.provider, choice.modelId) !== undefined;
}

/**
 * Puts Settings' lists into the running agent. A model signed in after the start joins here,
 * and once one is, the stand-in model is let go; with none left, it comes back.
 */
export async function arrangeModels(runtime: AgentRuntime): Promise<void> {
  const saved = await readModelOrder();
  const pinned = pinnedModel();
  let chain = processingList(knownModels(), saved);
  if (pinned && !chain.some((choice) => nameOf(choice) === nameOf(pinned))) chain = [pinned, ...chain];
  const readyChain = defaultCap(chain.filter((choice) => canAsk(runtime, choice)), saved.chosen === true);
  const inChain = new Set(chain.map(nameOf));
  // A harness cannot call the app's tools, so the chat never offers one.
  const chatOnly = (saved.chat ?? [])
    .map(choiceOf)
    .filter((choice): choice is Choice => choice !== undefined && !inChain.has(nameOf(choice)) && !isHarness(choice.provider) && canAsk(runtime, choice));
  runtime.ready = [...readyChain, ...chatOnly];
  const chatDefault = saved.chatDefault ? runtime.ready.find((choice) => nameOf(choice) === saved.chatDefault) : undefined;
  if (chatDefault) runtime.chatDefault = chatDefault;
  else delete runtime.chatDefault;
  if (runtime.ready.length === 0) {
    runtime.faux = runtime.fauxHandle;
    runtime.model = FAUX;
    runtime.choices = [FAUX];
    preferredName = nameOf(FAUX);
    return;
  }
  // With no processing model signed in, a chat model does the processing rather than nothing.
  runtime.choices = readyChain.length > 0 ? askable(readyChain, { ...saved, order: readyChain.map(nameOf) }, pinned) : chatOnly.slice(0, 1);
  delete runtime.faux;
  const first = runtime.choices[0];
  if (first) {
    runtime.model = first;
    preferredName = nameOf(first);
  }
  if (noted.state === "unknown" || noted.state === "signed-out") noted = { state: "unknown", reason: "", at: Date.now() };
}

const FAUX: Choice = { provider: "faux", modelId: "faux-1" };

/** Before the reader arranges the list, only the first few routes that can be asked are used, so a failure falls back quickly. */
export function defaultCap<T>(ready: readonly T[], chosen: boolean): T[] {
  return chosen ? [...ready] : ready.slice(0, DEFAULT_ROUTES);
}

/** Reads the machine's sign-ins again and puts Settings' lists back into the agent. */
export async function rescanModels(runtime: AgentRuntime): Promise<void> {
  const scan = await runtime.rescan();
  runtime.usable = scan.usable;
  runtime.signIns = scan.signIns;
  runtime.checkedAt = Date.now();
  await arrangeModels(runtime);
}

/**
 * Asks one model one short question, outside the line the background work keeps, so Settings can say whether it
 * answers with this sign-in. It counts in that model's activity, and an answer clears any rest it was given.
 */
export async function testModel(runtime: AgentRuntime, choice: Choice): Promise<{ readonly ok: true; readonly seconds: number } | { readonly ok: false; readonly trouble: string }> {
  const name = nameOf(choice);
  if (!runtime.usable.has(choice.provider)) return { ok: false, trouble: "Its provider is not connected." };
  if (!runtime.models.getModel(choice.provider, choice.modelId)) return { ok: false, trouble: "This provider does not list that model." };
  const started = Date.now();
  try {
    const answer = await turn(runtime, choice, { instructions: "Answer with the single word OK.", prompt: "Say OK.", timeoutMs: 60_000 }, "test");
    const ms = Date.now() - started;
    noteAnswer(name, ms, answer.cost);
    refused.delete(name);
    downUntil.delete(name);
    return { ok: true, seconds: Math.round(ms / 100) / 10 };
  } catch (error: unknown) {
    const detail = error instanceof Error && "detail" in error && typeof error.detail === "string" ? error.detail : "";
    const message = `${error instanceof Error ? error.message : ""} ${detail}`.trim();
    const trouble = modelFailure(message) === "refused" ? "This account cannot use this model." : /took too long/.test(message) ? "It took too long to answer." : modelTrouble(message);
    noteFailure(name, trouble);
    if (modelFailure(message) === "refused") refused.add(name);
    return { ok: false, trouble };
  }
}

/** Tests start from nothing known. */
export function forgetModels(): void {
  refused.clear();
  downUntil.clear();
  lastAnswered = undefined;
  noted = { state: "unknown", reason: "", at: 0 };
}

export function noteModelOk(model: string): void {
  lastAnswered = model;
  downUntil.delete(model);
  noted = { state: "ok", reason: "", at: Date.now(), using: model };
}

export function noteModelDown(message: string, model?: string): void {
  const kind = modelFailure(message);
  const now = Date.now();
  if (model) {
    if (kind === "refused") refused.add(model);
    else downUntil.set(model, now + (kind === "limited" ? DOWN_MS.limited : DOWN_MS.other));
  }
}

function noteNothingAnswers(message: string): void {
  const now = Date.now();
  const kind = modelFailure(message);
  noted = {
    state: "limited",
    reason: kind === "limited" ? "The model is at its rate limit. What needs it waits and tries again by itself." : kind === "signin" ? "The model refused the sign-in. Sign in again, then try again." : "The model is not answering just now. What needs it waits and tries again by itself.",
    at: now,
    retryAt: now + (kind === "limited" ? DOWN_MS.limited : DOWN_MS.other),
  };
}

/** Where the model stands, for /api/status. With nothing asked lately it says unknown, not a stale failure. */
export function modelStatus(now = Date.now()): ModelStatus {
  const preferred = preferredName ? { preferred: preferredName } : {};
  if (preferredName === "faux/faux-1") return { state: "signed-out", reason: "No model is signed in. Stories play in their original words until one is.", ...preferred };
  if (noted.state === "limited" && noted.retryAt !== undefined && noted.retryAt + 60_000 < now) return { state: "unknown", reason: "", ...preferred };
  return {
    state: noted.state,
    reason: noted.reason,
    ...(noted.state === "limited" && noted.retryAt ? { retryAt: noted.retryAt } : {}),
    ...(noted.using ? { using: noted.using } : {}),
    ...preferred,
  };
}

/** The model that gave the most recent answer through askOnce. Read it straight after the answer. */
export function lastModel(): string | undefined {
  return lastAnswered;
}

/**
 * Ask each model in turn until one answers. A model at its limit or silent is left alone for a few minutes,
 * so the next call goes straight to the one that is answering, and the preferred one is tried again after that.
 */
async function firstAnswer<T>(runtime: AgentRuntime, run: (model: Choice) => Promise<T>): Promise<T> {
  let failure: unknown;
  let summary = "";
  for (const choice of askOrder(runtime.choices)) {
    const name = nameOf(choice);
    const started = Date.now();
    try {
      const value = await run(choice);
      noteModelOk(name);
      noteAnswer(name, Date.now() - started, costIn(value));
      return value;
    } catch (error: unknown) {
      const detail = error instanceof Error && "detail" in error && typeof error.detail === "string" ? error.detail : "";
      const message = `${error instanceof Error ? error.message : ""} ${detail}`.trim();
      // An answer with nothing in it is the model's answer, not the model being away.
      if (/empty summary|returned no answer$/.test(message)) {
        noteModelOk(name);
        noteAnswer(name, Date.now() - started);
        throw error;
      }
      noteModelDown(message, name);
      noteFailure(name, modelFailure(message) === "refused" ? "This account cannot use this model." : /took too long/.test(message) ? "It took too long to answer." : modelTrouble(message));
      // The failure worth reporting is the one that says most: a rate limit over a refusal of one model.
      if (!summary || modelFailure(message) === "limited") {
        summary = message;
        failure = error;
      }
    }
  }
  noteNothingAnswers(summary);
  throw failure ?? new Error("The agent did not answer (no model)");
}

function costIn(value: unknown): AskCost | undefined {
  if (typeof value !== "object" || value === null || !("cost" in value)) return undefined;
  const cost = (value as { cost: unknown }).cost;
  return typeof cost === "object" && cost !== null && "input" in cost && "output" in cost ? (cost as AskCost) : undefined;
}

const ASK_TIMEOUT_MS = 180_000;

/** One turn with one model. A request that hangs is stopped, so it cannot hold the line for ever. */
async function turn(runtime: AgentRuntime, model: Choice, input: { readonly instructions: string; readonly prompt: string; readonly timeoutMs?: number }, tag: string): Promise<{ readonly text: string; readonly cost: AskCost }> {
  const conversation = await runtime.harness.createConversation(
    {
      ownership: { kind: "ownerless" },
      agent: {
        model,
        instructions: input.instructions,
        maxTurns: 1,
        ...(appTools ? { extensions: { remove: [appTools] } } : {}),
      },
    },
    context,
  );
  const submission = await conversation.submit({ type: "input", content: input.prompt, requestId: `${tag}:${randomUUID()}` }, context);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), input.timeoutMs ?? ASK_TIMEOUT_MS);
    timer.unref?.();
  });
  const settled = await Promise.race([submission.wait(context), late]);
  clearTimeout(timer);
  if (settled === "late") {
    await conversation.abort(context).catch(() => undefined);
    throw new Error("The model took too long to answer");
  }
  if (settled.status !== "done" || (settled.type !== "input" && settled.type !== "continue")) {
    const reason = settled.status === "unanswered" ? settled.reason : settled.status;
    const detail = settled.status === "unanswered" && "detail" in settled && typeof settled.detail === "string" ? settled.detail : "";
    throw Object.assign(new Error(`The agent did not answer (${reason})`), { detail });
  }
  const entry = await conversation.commit((tx) => tx.entry(settled.answer), context);
  const message = entry?.model?.find((item): item is AssistantMessage => item.role === "assistant");
  if (!message) throw new Error("The agent returned no answer");
  if (message.stopReason === "error" || message.stopReason === "aborted") throw new Error(message.errorMessage ?? "The model request failed");
  const usage = message.usage;
  return {
    text: assistantText(message),
    cost: { input: usage.input + usage.cacheRead + usage.cacheWrite, output: usage.output, dollars: usage.cost?.total ?? 0, model: `${message.provider}/${message.model}` },
  };
}

/**
 * One question, one answer, no tools. `faux` is what the stand-in model says
 * when no real model is signed in, so the caller still gets its own shape back.
 * When the preferred model is at its limit, the next signed-in one is asked.
 */
export function askOnce(input: {
  readonly instructions: string;
  readonly prompt: string;
  readonly faux: () => string;
}): Promise<string> {
  return withAgent(async (runtime) => {
    if (runtime.faux) {
      const conversation = await runtime.harness.createConversation(
        {
          ownership: { kind: "ownerless" },
          agent: {
            model: runtime.model,
            instructions: input.instructions,
            maxTurns: 1,
            ...(appTools ? { extensions: { remove: [appTools] } } : {}),
          },
        },
        context,
      );
      runtime.faux.appendResponses([() => fauxAssistantMessage(input.faux())]);
      const submission = await conversation.submit({ type: "input", content: input.prompt, requestId: `ask:${randomUUID()}` }, context);
      const settled = await submission.wait(context);
      lastAnswered = undefined;
      return (await answerFrom(conversation, settled)).summary;
    }
    const answer = await firstAnswer(runtime, async (model) => {
      const found = await turn(runtime, model, input, "ask");
      if (!found.text) throw new Error("The agent returned an empty summary");
      return found;
    });
    return answer.text;
  });
}

/** What one answer cost: tokens in and out, and dollars when the catalog knows the price. */
export interface AskCost {
  readonly input: number;
  readonly output: number;
  readonly dollars: number;
  readonly model: string;
}

/**
 * One question, one answer, no tools, without waiting in the line `withAgent` keeps.
 * It is for what a listener is waiting on, and for calls that may run side by side.
 * With no model signed in it answers with an empty string.
 */
export async function askAside(input: { readonly instructions: string; readonly prompt: string; readonly timeoutMs?: number }): Promise<{ readonly text: string; readonly cost: AskCost }> {
  const runtime = await openAgent();
  if (runtime.faux) return { text: "", cost: { input: 0, output: 0, dollars: 0, model: "none" } };
  return firstAnswer(runtime, (model) => turn(runtime, model, { timeoutMs: 120_000, ...input }, "aside"));
}

function summaryKey(source: FeedSource, index: number, item: FeedItem): string {
  return `${source.id}:${index}:${item.link ?? item.title}`;
}

function trackSummary(key: string, start: () => Promise<PostSummary>): Promise<PostSummary> {
  const current = pending.get(key);
  if (current) return current;
  const run = start();
  pending.set(key, run);
  void run.finally(() => {
    if (pending.get(key) === run) pending.delete(key);
  });
  return run;
}

async function summarizeOnce(
  runtime: AgentRuntime,
  key: string,
  source: FeedSource,
  item: FeedItem,
): Promise<PostSummary> {
  const cached = await runtime.harness.snapshot(Summaries, context);
  const hit = cached?.byKey[key];
  if (hit) return hit;

  const conversation = await runtime.harness.createConversation(
    {
      ownership: { kind: "ownerless" },
      agent: {
        model: runtime.model,
        instructions:
          "You summarize news posts in two or three plain sentences. Use only the post. Do not add a preamble.",
        maxTurns: 1,
        ...(appTools ? { extensions: { remove: [appTools] } } : {}),
      },
    },
    context,
  );

  runtime.faux?.appendResponses([summarizeFromTranscript]);
  const submission = await conversation.submit({ type: "input", content: promptFor(source, item), requestId: key }, context);
  const settled = await submission.wait(context);
  const summary = await answerFrom(conversation, settled);
  await runtime.harness.commit(async (tx) => {
    const book = await tx.doc(Summaries);
    book.byKey = { ...book.byKey, [key]: summary };
  }, context);
  return summary;
}

async function answerFrom(conversation: Conversation, settled: SettledSubmissionRecord): Promise<StoredSummary> {
  if (settled.status !== "done" || (settled.type !== "input" && settled.type !== "continue")) {
    const reason = settled.status === "unanswered" ? settled.reason : settled.status;
    // What the provider said (a rate limit, a refused sign-in) rides along for whoever decides when to try again.
    const detail = settled.status === "unanswered" && "detail" in settled && typeof settled.detail === "string" ? settled.detail : "";
    throw Object.assign(new Error(`The agent did not answer (${reason})`), { detail });
  }

  const entry = await conversation.commit((tx) => tx.entry(settled.answer), context);
  return summaryFrom(entry);
}

function summaryFrom(entry: EntryRecord | undefined): StoredSummary {
  const message = entry?.model?.find((item): item is AssistantMessage => item.role === "assistant");
  if (!message) throw new Error("The agent returned no answer");
  if (message.stopReason === "error" || message.stopReason === "aborted") {
    throw new Error(message.errorMessage ?? "The model request failed");
  }
  const summary = assistantText(message);
  if (!summary) throw new Error("The agent returned an empty summary");
  return { summary, provider: message.provider, model: message.model };
}

function assistantText(message: AssistantMessage): string {
  return message.content
    .flatMap((block) => {
      switch (block.type) {
        case "text":
          return [block.text];
        case "thinking":
        case "toolCall":
          return [];
        default: {
          const unreachable: never = block;
          return unreachable;
        }
      }
    })
    .join("")
    .trim();
}

const summarizeFromTranscript: FauxResponseFactory = (transcript) =>
  fauxAssistantMessage(localSummary(userPrompt(transcript.messages)));

function userPrompt(messages: readonly Message[]): string {
  const message = [...messages].reverse().find((item): item is UserMessage => item.role === "user");
  if (!message) return "";
  if (typeof message.content === "string") return message.content;
  return message.content
    .flatMap((block) => {
      switch (block.type) {
        case "text":
          return [block.text];
        case "image":
          return [];
        default: {
          const unreachable: never = block;
          return unreachable;
        }
      }
    })
    .join("\n");
}

function localSummary(prompt: string): string {
  const marker = "\n\nBody:\n";
  const at = prompt.lastIndexOf(marker);
  const body = (at === -1 ? prompt : prompt.slice(at + marker.length)).replace(/\s+/g, " ").trim();
  if (body.length === 0 || body === "(no body)") return "This post has no article text to summarize.";

  const sentences = body.split(/(?<=[.!?])\s+/).filter((sentence) => sentence.length > 0);
  const chosen = (sentences.length > 2 ? sentences.slice(0, 2) : sentences).join(" ");
  if (chosen.length <= 420) return chosen;

  const cut = chosen.slice(0, 417);
  const space = cut.lastIndexOf(" ");
  const shortened = (space > 240 ? cut.slice(0, space) : cut).trim();
  return `${shortened}...`;
}

function promptFor(source: FeedSource, item: FeedItem): string {
  const lines = ["Summarize this post in two or three sentences.", "", `Title: ${item.title}`, `Source: ${source.name}`];
  if (item.publishedAt) lines.push(`Published: ${item.publishedAt}`);
  if (item.link) lines.push(`Link: ${item.link}`);
  lines.push("", "Body:", item.body ?? item.summary ?? "(no body)");
  return lines.join("\n");
}

export function openAgent(): Promise<AgentRuntime> {
  opening ??= openAgentOnce();
  return opening;
}

async function openAgentOnce(): Promise<AgentRuntime> {
  const selected = await selectRuntime();
  const directory = agentDirectory();
  await mkdir(directory, { recursive: true });
  const storage = await openNodeSqliteStorage(path.join(directory, "reader.sqlite"));
  const registry = createRegistry();
  if (appTools) registry.install(appTools);
  const harness = await Harness.open(
    storage,
    {
      models: selected.models,
      registry,
      settings: { retry: { enabled: false, maxRetries: 0, baseDelayMs: 0 } },
    },
    context,
  );
  harness.resume();
  const runtime: AgentRuntime = {
    harness,
    models: selected.models,
    model: FAUX,
    choices: [FAUX],
    ready: [],
    usable: selected.scan.usable,
    signIns: selected.scan.signIns,
    checkedAt: Date.now(),
    rescan: selected.rescan,
    faux: selected.faux,
    fauxHandle: selected.faux,
  };
  preferredName = nameOf(FAUX);
  await arrangeModels(runtime).catch(() => undefined);
  return runtime;
}
