import { randomUUID } from "node:crypto";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { AssistantMessage, Message, ToolResultMessage, UserMessage } from "@earendil-works/pi-ai";
import { fauxAssistantMessage, type FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import {
  type Conversation,
  type ConversationId,
  type ConversationView,
  type ConversationWatch,
  defineDoc,
  type EntryId,
  type EntryRecord,
} from "@earendil-works/pi-durable";

import { type AgentRuntime, askOrder, modelTrouble, withAgent } from "./agent.ts";
import { compactJson, compactResult, troubleText } from "./chat-steps.ts";
import { isHarness } from "./harness.ts";
import { describeModel, modelLabel, providerLabel, type ModelChoice } from "./installedAuth.ts";
import { EAR_RULES } from "./ear.ts";

const context = BACKGROUND_CONTEXT;

type StoredChat = {
  id: number;
  title: string;
  provider: string;
  model: string;
};

const Chats = defineDoc<{ items: StoredChat[] }>({
  kind: "app.chats",
  version: 1,
  scope: "session",
  initial: () => ({ items: [] }),
  checkpointWhen: () => false,
});

export interface ChatToolCall {
  readonly id: string;
  readonly name: string;
  readonly status: "running" | "done" | "error";
  /** The arguments as JSON, with long words cut and counted (chat-steps.ts). Omitted when there are none. */
  readonly input?: string;
  /** What came back, as JSON cut the same way. For a step that failed, one sentence saying why. */
  readonly result?: string;
  /** When it started, in epoch milliseconds. */
  readonly at?: number;
  /** How long it ran, once it has ended. */
  readonly ms?: number;
}

export type ChatTurn =
  | {
      readonly role: "user";
      readonly text: string;
      /** When it was sent, in epoch milliseconds. */
      readonly at?: number;
    }
  | {
      readonly role: "assistant";
      readonly text: string;
      readonly tools?: readonly ChatToolCall[];
      /** What the model thought before this, when it shows that. */
      readonly thinking?: string;
      /** When the model was asked, in epoch milliseconds. */
      readonly at?: number;
      /** How long the model took over its thinking, its words and the arguments of its tools. */
      readonly ms?: number;
    };

export interface ChatSummary {
  readonly id: number;
  readonly title: string;
  readonly provider: string;
  readonly model: string;
}

export interface ChatSession extends ChatSummary {
  readonly messages: readonly ChatTurn[];
}

export interface AgentModelOption {
  readonly value: string;
  /** Provider · model, as the picker has always shown it. */
  readonly label: string;
  readonly provider: string;
  readonly providerLabel: string;
  /** The model's own name. */
  readonly name: string;
  /** Also writes stories and the issue. */
  readonly processing: boolean;
}

export type ChatStreamTurn = ChatTurn & { readonly id: number };

/** One watch revision: the transcript window, the in-flight answer, and whether a run is still going. */
export interface ChatStreamFrame {
  readonly turns: readonly ChatStreamTurn[];
  readonly newest?: number;
  /** Assistant text of the in-flight response, hidden once that text is committed. */
  readonly partial: string;
  /** What the model is thinking in the in-flight response. */
  readonly thinking: string;
  /** Why the model is being asked again, while it waits to be. */
  readonly waiting?: string;
  /** This computer's clock when the frame was made, so a phone counts the seconds right. */
  readonly now: number;
  /** Tool calls of the in-flight response that are not in `turns` yet. */
  readonly activity: readonly ChatToolCall[];
  readonly streaming: boolean;
  readonly error?: string;
}

export class ChatRequestError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "ChatRequestError";
    this.status = status;
  }
}

export function listModels(): Promise<{ models: readonly AgentModelOption[]; defaultModel: string }> {
  return withAgent(listModelsIn);
}

export async function listModelsIn(runtime: AgentRuntime): Promise<{ models: readonly AgentModelOption[]; defaultModel: string }> {
  const offered = chatModels(runtime);
  const processing = new Set(runtime.faux ? [] : runtime.ready.filter((choice) => runtime.choices.some((other) => modelValue(other) === modelValue(choice))).map(modelValue));
  return {
    models: offered.map((choice) => {
      const name = modelLabel(choice.modelId, runtime.models.getModel(choice.provider, choice.modelId)?.name);
      return {
        value: modelValue(choice),
        label: describeModel(choice, name),
        provider: choice.provider,
        providerLabel: providerLabel(choice.provider),
        name,
        processing: processing.has(modelValue(choice)),
      };
    }),
    defaultModel: modelValue(chatStart(runtime)),
  };
}

export function listChats(): Promise<readonly ChatSummary[]> {
  return withAgent(listChatsIn);
}

export async function listChatsIn(runtime: AgentRuntime): Promise<readonly ChatSummary[]> {
  const book = await runtime.harness.snapshot(Chats, context);
  return (book?.items ?? []).map(summaryFrom);
}

export function getChat(id: number): Promise<ChatSession | undefined> {
  return withAgent((runtime) => getChatIn(runtime, id));
}

export async function getChatIn(runtime: AgentRuntime, id: number): Promise<ChatSession | undefined> {
  const book = await runtime.harness.snapshot(Chats, context);
  const record = book?.items.find((item) => item.id === id);
  if (!record) return undefined;
  const conversation = await runtime.harness.conversation(id as ConversationId, context);
  if (!conversation) return undefined;
  const view = await conversation.context(context);
  return { ...summaryFrom(record), messages: turnsFrom(view.messages) };
}

export function createChat(message: string, modelValue: string | undefined): Promise<ChatSession> {
  const text = messageText(message);
  return withAgent((runtime) => createOnce(runtime, text, modelValue));
}

export function createChatIn(runtime: AgentRuntime, message: string, modelValue: string | undefined): Promise<ChatSession> {
  return createOnce(runtime, messageText(message), modelValue);
}

/**
 * Watch a chat. `after` is the newest entry id the client already applied (SSE `Last-Event-ID`); the first frame
 * then contains only entries committed after it, plus the current partial. Call `listen` to receive later revisions.
 */
export function openChatWatch(
  id: number,
  after: number | undefined,
): Promise<{ frame: ChatStreamFrame; listen: (onFrame: (frame: ChatStreamFrame) => void) => void; close: () => Promise<void> }> {
  return withAgent(async (runtime) => {
    const book = await runtime.harness.snapshot(Chats, context);
    const record = book?.items.find((item) => item.id === id);
    if (!record) throw new ChatRequestError("Unknown chat", 404);
    const conversation = await runtime.harness.conversation(id as ConversationId, context);
    if (!conversation) throw new ChatRequestError("Unknown chat", 404);
    const resume = after === undefined ? undefined : { from: (after + 1) as EntryId, min: 200, max: 400 };
    const watch = await conversation.watch(context, resume ?? { min: 200, max: 400 });
    return {
      frame: frameFrom(watch.value),
      listen: (onFrame) => listenTo(watch, onFrame),
      close: () => watch.stop().then(() => undefined),
    };
  });
}

export function continueChat(id: number, message: string, modelValue: string | undefined): Promise<ChatSession> {
  const text = messageText(message);
  return withAgent((runtime) => continueOnce(runtime, id, text, modelValue));
}

export function continueChatIn(
  runtime: AgentRuntime,
  id: number,
  message: string,
  modelValue: string | undefined,
): Promise<ChatSession> {
  return continueOnce(runtime, id, messageText(message), modelValue);
}

export function abortChat(id: number): Promise<void> {
  return withAgent((runtime) => abortOnce(runtime, id));
}

async function createOnce(runtime: AgentRuntime, text: string, requested: string | undefined): Promise<ChatSession> {
  const choice = resolveChoice(runtime, requested);
  const conversation = await runtime.harness.createConversation(
    {
      ownership: { kind: "ownerless" },
      agent: {
        model: choice,
        instructions:
          [
            "You are the agent inside an app for listening: the reader follows sites, brings in books and links, keeps playlists, and hears a daily issue made from the sites they follow. The reader should never have to hunt for a button; they tell you and you do it with the app tools.",
            `Listening is the main way this app is used, often hands-free, so anything you write to be heard (a piece for a playlist, a story for the issue, a change to a story's words) follows these rules:\n${EAR_RULES.join("\n")}`,
            "What you can do: follow a site (add_feed), change or drop one (update_feed, remove_feed), read feeds, posts and pages, bring a link into the Library (add_to_library), make and fill playlists (list_playlists, create_playlist, add_to_playlist, remove_playlist), read today's issue (read_issue), read the brief (read_brief), change how stories are told (update_brief), add, change or remove a section of the issue (save_section, remove_section), write a section again (rewrite_section), and undo the last brief change (undo_brief). You can also follow a site from its address alone (follow_site), edit, add or remove stories of the issue (read_story, edit_story, add_story, remove_story, add_to_issue), record feedback (give_feedback), add your own text to the Library (add_text), edit what is in the Library or a playlist (rename_work, edit_work_story, update_playlist), and change feed and voice settings. You can play, pause and queue in the open page (play, player_control, queue, now_playing) and mark things heard (mark_heard). Read a thing before you change it, and ask before removing what the reader did not name.",
            "The app keeps nothing about who the reader is, and neither do you. Never ask what they do, where they work or what they are building, never guess it, and never write it into a section or the style. Never bend a story, a summary or a piece toward what you think the reader needs, and never draw a lesson for them: tell what the source says. Ask what they want to listen to, not who they are.",
            "When asked to add a site, try its feed address. If you are given a site and not a feed, try the usual places in turn: /feed, /rss, /rss.xml, /atom.xml, /feed.xml, /index.xml, /blog/rss.xml. If none works, say plainly that the site has no feed you could find. Never say something was added, removed or changed unless the tool call succeeded.",
            "Every site the reader follows is read for the daily issue. Sections are optional: a site filed under no section is told under From your feeds, which the app keeps by itself. So do not create sections unless the reader asks for them or asks for their issue to be organised by topic. When they do, read the brief, say in two or three lines what the section is and is not and which sites it draws on, and create it unless they asked to see it first; then file the sites that mostly belong to it with save_section.",
            "A playlist is a run of things to hear in order. The reader can build one by hand; you build one when they ask. It can hold posts from the sites they follow, stories from a book or link in the Library, and pieces you write yourself. When they ask to be taught something or want a series on a subject (for example five parts on how interest rates work), create a playlist, then write each part as a piece and add it: research with read_page or their feeds when the subject needs facts, write for the ear by the rules above, make each part complete and make the parts follow one another, and add the parts a few at a time. Teach the subject itself, the same way for anyone. Then tell the reader the playlist's name and that it is in their Library.",
            "Use the app's own words: a source is a site they follow (never feed or title), Today is the page with the issue, a section is a part of the issue (never band), a playlist is a playlist, and the Library is where books, links and playlists are kept.",
            "When the reader gives you a link to one thing they want to hear (an article, a YouTube video, a PDF or a book at an address), add it to the Library with add_to_library and tell them it is being cut into stories on its page there. That is different from following a site. A file on their computer has to be dropped on the Library page by them.",
            "Make one change at a time: never call two tools that change something in the same step. Read the brief again immediately before every change to it, because the reader edits it by hand too, and keep every word you were not asked to change.",
            "After following a site, read it once (read_feed) and tell the reader how many recent posts it has; if it has none, say so and try a better source instead of reporting success.",
            "If a name the reader gives could mean several things or is a common word, ask one short question to pin it down before you build anything around it. If the reader asks for something every day, tell them an issue is written each morning while the app is running.",
            "The reader is not technical. Do not mention tools, feed addresses, file names, errors or retries unless they ask; say site or source for a feed. If something failed, say what did not work in plain words and what you did instead. When you have followed new sites, tell them to open Today to see the issue being written.",
            "Always end your turn with words, even after many steps: what you set up or changed, what you could not do, any question you have, and what the reader should do next. Never end on a tool call. On a first setup, ask what they want to listen to if they have not said, follow the sites they name or that cover the topics they name, and ask about any ambiguous name in that same reply.",
            "Answer in a few plain sentences. After doing something, say what you did in one sentence. Use Markdown lists only when listing several things.",
          ].join(" "),
        // Setting up a reader is a dozen changes, each read first. Twelve turns ran out mid-setup and left silence.
        maxTurns: 48,
      },
    },
    context,
  );

  await admit(runtime, conversation, text, `chat:${conversation.id}`);
  const view = await conversation.context(context);
  const messages = turnsFrom(view.messages);

  const record: StoredChat = {
    id: conversation.id,
    title: titleFrom(text),
    provider: choice.provider,
    model: choice.modelId,
  };
  await runtime.harness.commit(async (tx) => {
    const book = await tx.doc(Chats);
    book.items = [record, ...book.items.filter((item) => item.id !== record.id)];
  }, context);
  return { ...summaryFrom(record), messages };
}

async function continueOnce(
  runtime: AgentRuntime,
  id: number,
  text: string,
  requested: string | undefined,
): Promise<ChatSession> {
  const book = await runtime.harness.snapshot(Chats, context);
  const stored = book?.items.find((item) => item.id === id);
  if (!stored) throw new ChatRequestError("Unknown chat", 404);
  const conversation = await runtime.harness.conversation(id as ConversationId, context);
  if (!conversation) throw new ChatRequestError("Unknown chat", 404);

  let record = stored;
  if (requested) {
    const choice = resolveChoice(runtime, requested);
    if (choice.provider !== record.provider || choice.modelId !== record.model) {
      await conversation.configure({ model: choice }, context);
      record = { ...record, provider: choice.provider, model: choice.modelId };
      await remember(runtime, record);
    }
  }

  await admit(runtime, conversation, text, `chat:${id}:${randomUUID()}`);
  const view = await conversation.context(context);
  return { ...summaryFrom(record), messages: turnsFrom(view.messages) };
}

async function abortOnce(runtime: AgentRuntime, id: number): Promise<void> {
  const book = await runtime.harness.snapshot(Chats, context);
  const stored = book?.items.find((item) => item.id === id);
  if (!stored) throw new ChatRequestError("Unknown chat", 404);
  const conversation = await runtime.harness.conversation(id as ConversationId, context);
  if (!conversation) throw new ChatRequestError("Unknown chat", 404);
  await conversation.abort(context);
}

async function admit(runtime: AgentRuntime, conversation: Conversation, text: string, requestId: string): Promise<void> {
  if (runtime.faux) runtime.faux.appendResponses([replyFromTranscript]);
  await conversation.submit({ type: "input", content: text, requestId }, context);
}

async function remember(runtime: AgentRuntime, record: StoredChat): Promise<void> {
  await runtime.harness.commit(async (tx) => {
    const book = await tx.doc(Chats);
    book.items = book.items.map((item) => (item.id === record.id ? record : item));
  }, context);
}

function messageText(message: string): string {
  const text = message.trim();
  if (!text) throw new ChatRequestError("Write a message first");
  if (text.length > 8_000) throw new ChatRequestError("That message is too long");
  return text;
}

/** The models a chat can use: every one in the reader's lists that can be asked now, or the stand-in. */
function chatModels(runtime: AgentRuntime): readonly ModelChoice[] {
  if (runtime.faux || runtime.ready.length === 0) return runtime.choices;
  // A harness answers without the app's tools, so the chat offers one only when nothing else can be asked.
  const withTools = runtime.ready.filter((choice) => !isHarness(choice.provider));
  return withTools.length > 0 ? withTools : runtime.ready;
}

/** The reader's chat model when it can be asked, else the processing model that is answering, not one known to be at its limit. */
function chatStart(runtime: AgentRuntime): ModelChoice {
  if (runtime.chatDefault && !runtime.faux) return runtime.chatDefault;
  return askOrder(runtime.choices).find((choice) => !isHarness(choice.provider)) ?? chatModels(runtime)[0] ?? runtime.model;
}

function resolveChoice(runtime: AgentRuntime, requested: string | undefined): ModelChoice {
  const value = requested && requested.length > 0 ? requested : modelValue(chatStart(runtime));
  const slash = value.indexOf("/");
  if (slash <= 0 || slash === value.length - 1) throw new ChatRequestError("Choose a model");
  const provider = value.slice(0, slash);
  const modelId = value.slice(slash + 1);
  const match = chatModels(runtime).find((choice) => choice.provider === provider && choice.modelId === modelId);
  if (!match) throw new ChatRequestError("That model is not available");
  return match;
}

function listenTo(watch: ConversationWatch, onFrame: (frame: ChatStreamFrame) => void): void {
  watch.start(async (call) => {
    switch (call.kind) {
      case "value":
        onFrame(frameFrom(call.value));
        return;
      case "failed":
        return;
      default: {
        const unreachable: never = call;
        throw unreachable;
      }
    }
  });
}

function frameFrom(view: ConversationView): ChatStreamFrame {
  const turns = turnsFromEntries(view.entries);
  const live = view.docs["pi.live"];
  const partial = visiblePartial(partialText(live), turns);
  const activity = activityFrom(live, turns);
  const retry = asRecord(asRecord(asRecord(live)?.generation)?.retry);
  const streaming = runActive(live) || inboxPending(view.docs["pi.inbox"]);
  const last = turns[turns.length - 1];
  const error = !streaming && last?.role !== "assistant" ? failureText(live) : undefined;
  const newestEntry = view.entries[view.entries.length - 1];
  return {
    turns,
    ...(newestEntry ? { newest: Number(newestEntry.id) } : {}),
    partial,
    thinking: partialThinking(live, turns),
    ...(streaming && typeof retry?.error === "string" ? { waiting: `${modelTrouble(retry.error)} Trying again.` } : {}),
    now: Date.now(),
    activity,
    streaming,
    ...(error ? { error } : {}),
  };
}

function turnsFromEntries(entries: readonly EntryRecord[]): ChatStreamTurn[] {
  const turns: ChatStreamTurn[] = [];
  const indexByCall = new Map<string, { turn: number; tool: number }>();
  for (const entry of entries) {
    const message = entry.model?.[0];
    if (!message) continue;
    const id = Number(entry.id);
    if ((entry.kind === "pi.user" || entry.kind === "pi.reset") && message.role === "user") {
      const text = userText(message);
      if (text) turns.push({ id, role: "user", text, at: message.timestamp });
      continue;
    }
    if (entry.kind === "pi.assistant" && message.role === "assistant") {
      const placed = placeAssistant(turns, indexByCall, message);
      if (placed) turns.push({ ...placed, id });
      continue;
    }
    if (entry.kind === "pi.tool-result" && message.role === "toolResult") {
      settleTool(turns, indexByCall, message);
    }
  }
  return turns;
}

function visiblePartial(partial: string, turns: readonly ChatStreamTurn[]): string {
  const last = turns[turns.length - 1];
  if (!partial.trim()) return "";
  if (last?.role === "assistant" && last.text === partial.trim()) return "";
  return partial;
}

function partialText(live: unknown): string {
  const generation = asRecord(asRecord(live)?.generation);
  const message = asRecord(generation?.message);
  if (!message || message.role !== "assistant" || !Array.isArray(message.content)) return "";
  if (message.stopReason === "error" || message.stopReason === "aborted") {
    return typeof message.errorMessage === "string" ? message.errorMessage : "";
  }
  return message.content
    .map((block) => {
      const item = asRecord(block);
      return item?.type === "text" && typeof item.text === "string" ? item.text : "";
    })
    .join("");
}

function runActive(live: unknown): boolean {
  const run = asRecord(live)?.run;
  return typeof run === "object" && run !== null;
}

function inboxPending(inbox: unknown): boolean {
  const items = asRecord(inbox)?.items;
  return Array.isArray(items) && items.length > 0;
}

function failureText(live: unknown): string | undefined {
  const failure = asRecord(asRecord(live)?.runFailure);
  if (!failure || typeof failure.reason !== "string") return undefined;
  const detail = typeof failure.detail === "string" && failure.detail.length > 0 ? ` (${failure.detail})` : "";
  return `The agent did not answer (${failure.reason})${detail}.`;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function turnsFrom(messages: readonly Message[]): ChatTurn[] {
  const turns: ChatTurn[] = [];
  const indexByCall = new Map<string, { turn: number; tool: number }>();
  for (const message of messages) {
    switch (message.role) {
      case "user": {
        const text = userText(message);
        if (text) turns.push({ role: "user", text, at: message.timestamp });
        break;
      }
      case "assistant": {
        const placed = placeAssistant(turns, indexByCall, message);
        if (placed) turns.push(placed);
        break;
      }
      case "toolResult":
        settleTool(turns, indexByCall, message);
        break;
      case "system":
        break;
      default: {
        const unreachable: never = message;
        return unreachable;
      }
    }
  }
  return turns;
}

function placeAssistant(
  turns: readonly ChatTurn[],
  indexByCall: Map<string, { turn: number; tool: number }>,
  message: AssistantMessage,
): Extract<ChatTurn, { role: "assistant" }> | undefined {
  const text = assistantText(message);
  const tools = toolCallsFrom(message);
  const thinking = thinkingText(message.content);
  if (!text && tools.length === 0 && !thinking) return undefined;
  const turnIndex = turns.length;
  tools.forEach((tool, toolIndex) => indexByCall.set(tool.id, { turn: turnIndex, tool: toolIndex }));
  return {
    role: "assistant",
    text,
    ...(tools.length > 0 ? { tools } : {}),
    ...(thinking ? { thinking } : {}),
    at: message.timestamp,
    ...(message.durationMs === undefined ? {} : { ms: Math.round(message.durationMs) }),
  };
}

function settleTool<T extends ChatTurn>(
  turns: T[],
  indexByCall: ReadonlyMap<string, { turn: number; tool: number }>,
  message: ToolResultMessage,
): void {
  const at = indexByCall.get(message.toolCallId);
  if (!at) return;
  const turn = turns[at.turn];
  if (!turn || turn.role !== "assistant" || !turn.tools) return;
  const result = toldResult(message);
  const ms = message.durationMs === undefined ? undefined : Math.round(message.durationMs);
  const tools = turn.tools.map((tool, index) =>
    index === at.tool
      ? { ...tool, status: message.isError ? ("error" as const) : ("done" as const), ...(result ? { result } : {}), ...(ms === undefined ? {} : { at: message.timestamp - ms, ms }) }
      : tool,
  );
  turns[at.turn] = { ...turn, tools };
}

function toolCallsFrom(message: AssistantMessage): ChatToolCall[] {
  const tools: ChatToolCall[] = [];
  for (const block of message.content) {
    switch (block.type) {
      case "toolCall": {
        const input = formatInput(block.arguments);
        // Until its result says when it ran, a call is taken to start when the model had finished asking for it.
        const at = message.timestamp + Math.round(message.durationMs ?? 0);
        tools.push({ id: block.id, name: block.name, status: "running", ...(input ? { input } : {}), at });
        break;
      }
      case "text":
      case "thinking":
        break;
      default: {
        const unreachable: never = block;
        throw unreachable;
      }
    }
  }
  return tools;
}

/** A whole page can come back from each of many steps, and every frame tells all of them, so each is cut down once. */
const told = new WeakMap<ToolResultMessage, string>();

function toldResult(message: ToolResultMessage): string {
  const known = told.get(message);
  if (known !== undefined) return known;
  const said = resultText(message);
  const result = message.isError ? troubleText(said) : compactResult(said);
  told.set(message, result);
  return result;
}

function resultText(message: ToolResultMessage): string {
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
    .join("")
    .trim();
}

const THINKING_LIMIT = 6_000;

/** What the model thought, from the blocks it shows. A provider that hides its thinking sends empty ones. */
function thinkingText(blocks: readonly unknown[]): string {
  const text = blocks
    .flatMap((block) => {
      const item = asRecord(block);
      return item?.type === "thinking" && item.redacted !== true && typeof item.thinking === "string" ? [item.thinking.trim()] : [];
    })
    .filter((thought) => thought.length > 0)
    .join("\n\n");
  return clip(text, THINKING_LIMIT);
}

/** The in-flight thinking, hidden once the answer it belongs to is in the transcript. */
function partialThinking(live: unknown, turns: readonly ChatStreamTurn[]): string {
  const thinking = thinkingText(partialBlocks(live));
  const last = turns[turns.length - 1];
  return last?.role === "assistant" && last.thinking === thinking ? "" : thinking;
}

function activityFrom(live: unknown, turns: readonly ChatStreamTurn[]): ChatToolCall[] {
  const known = new Set<string>();
  for (const turn of turns) {
    if (turn.role !== "assistant" || !turn.tools) continue;
    for (const tool of turn.tools) known.add(tool.id);
  }
  const partialCalls = partialToolCalls(live);
  const asked = asRecord(asRecord(asRecord(live)?.generation)?.message)?.timestamp;
  const at = typeof asked === "number" ? { at: asked } : {};
  const activity: ChatToolCall[] = [];
  const seen = new Set<string>();
  const slots = asRecord(live)?.tools;
  if (Array.isArray(slots)) {
    for (const slot of slots) {
      const item = asRecord(slot);
      if (!item || typeof item.callId !== "string" || typeof item.name !== "string" || known.has(item.callId)) continue;
      seen.add(item.callId);
      const input = partialCalls.get(item.callId)?.input;
      const output = typeof item.output === "string" ? compactResult(item.output) : "";
      activity.push({
        id: item.callId,
        name: item.name,
        status: item.status === "done" ? "done" : "running",
        ...(input ? { input } : {}),
        ...(output ? { result: output } : {}),
        ...at,
      });
    }
  }
  for (const [id, call] of partialCalls) {
    if (known.has(id) || seen.has(id)) continue;
    activity.push({ id, name: call.name, status: "running", ...(call.input ? { input: call.input } : {}), ...at });
  }
  return activity;
}

function partialToolCalls(live: unknown): Map<string, { name: string; input?: string }> {
  const calls = new Map<string, { name: string; input?: string }>();
  for (const block of partialBlocks(live)) {
    if (block.type !== "toolCall" || typeof block.id !== "string" || typeof block.name !== "string" || block.name.length === 0) {
      continue;
    }
    const input = formatInput(block.arguments);
    calls.set(block.id, { name: block.name, ...(input ? { input } : {}) });
  }
  return calls;
}

function partialBlocks(live: unknown): readonly Record<string, unknown>[] {
  const generation = asRecord(asRecord(live)?.generation);
  const message = asRecord(generation?.message);
  if (!message || message.role !== "assistant" || !Array.isArray(message.content)) return [];
  return message.content.flatMap((block) => {
    const item = asRecord(block);
    return item ? [item] : [];
  });
}

function formatInput(value: unknown): string | undefined {
  const record = asRecord(value);
  if (!record || Object.keys(record).length === 0) return undefined;
  return compactJson(record);
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function userText(message: UserMessage): string {
  if (typeof message.content === "string") return message.content.trim();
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
    .join("\n")
    .trim();
}

function assistantText(message: AssistantMessage): string {
  if (message.stopReason === "error" || message.stopReason === "aborted") {
    return (message.errorMessage ?? "The model request failed").trim();
  }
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

function summaryFrom(record: StoredChat): ChatSummary {
  return {
    id: record.id,
    title: record.title,
    provider: record.provider,
    model: record.model,
  };
}

function modelValue(choice: ModelChoice): string {
  return `${choice.provider}/${choice.modelId}`;
}

function titleFrom(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= 48) return collapsed;
  return `${collapsed.slice(0, 47).trimEnd()}…`;
}

const replyFromTranscript: FauxResponseFactory = (transcript) =>
  fauxAssistantMessage(localReply(userPrompt(transcript.messages)));

function userPrompt(messages: readonly Message[]): string {
  const message = [...messages].reverse().find((item): item is UserMessage => item.role === "user");
  if (!message) return "";
  return userText(message);
}

function localReply(prompt: string): string {
  const text = prompt.replace(/\s+/g, " ").trim();
  if (!text) return "Say a little more and I can answer.";
  const heard = text.length > 180 ? `${text.slice(0, 177).trimEnd()}...` : text;
  return `I heard you. ${heard}`;
}
