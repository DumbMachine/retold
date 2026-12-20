export interface ChatSummary {
  readonly id: number;
  readonly title: string;
  readonly provider: string;
  readonly model: string;
}

export interface ChatToolCall {
  readonly id: string;
  readonly name: string;
  readonly status: "running" | "done" | "error";
  /** The arguments as JSON, long words cut and counted beside. */
  readonly input?: string;
  /** What came back, cut the same way, or why it failed. */
  readonly result?: string;
  /** When it started, in epoch milliseconds, and how long it ran. */
  readonly at?: number;
  readonly ms?: number;
}

export type ChatTurn =
  | {
      readonly role: "user";
      readonly text: string;
      readonly at?: number;
    }
  | {
      readonly role: "assistant";
      readonly text: string;
      readonly tools?: readonly ChatToolCall[];
      readonly thinking?: string;
      /** When the model was asked, and how long it took over this turn. */
      readonly at?: number;
      readonly ms?: number;
    };

export interface ChatSession extends ChatSummary {
  readonly messages: readonly ChatTurn[];
}

export interface AgentModel {
  readonly value: string;
  /** Provider · model. */
  readonly label: string;
  readonly provider?: string;
  readonly providerLabel?: string;
  /** The model's own name. */
  readonly name?: string;
  /** Also writes stories and the issue. */
  readonly processing?: boolean;
}

export async function loadModels(): Promise<{ models: readonly AgentModel[]; defaultModel: string }> {
  const body = await requestJson("/api/models");
  if (!isRecord(body) || !Array.isArray(body.models) || !body.models.every(isAgentModel) || typeof body.defaultModel !== "string") {
    throw new Error("Unexpected model list");
  }
  return { models: body.models, defaultModel: body.defaultModel };
}

export async function loadChats(): Promise<readonly ChatSummary[]> {
  const body = await requestJson("/api/chats");
  if (!isRecord(body) || !Array.isArray(body.chats) || !body.chats.every(isChatSummary)) {
    throw new Error("Unexpected chat list");
  }
  return body.chats;
}

export async function loadChat(id: number): Promise<ChatSession> {
  const response = await fetch(`/api/chats/${id}`);
  const body = await responseJson(response);
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not read that chat";
    throw new Error(message);
  }
  if (!isChatSession(body)) throw new Error("Unexpected chat");
  return body;
}

export type ChatStreamTurn = ChatTurn & { readonly id: number };

export interface ChatStreamFrame {
  readonly turns: readonly ChatStreamTurn[];
  readonly newest?: number;
  readonly partial: string;
  readonly thinking: string;
  /** Why the model is being asked again, while it waits to be. */
  readonly waiting?: string;
  /** The program's clock when the frame was made. */
  readonly now?: number;
  readonly activity: readonly ChatToolCall[];
  readonly streaming: boolean;
  readonly error?: string;
}

export function openChatStream(id: number, onFrame: (frame: ChatStreamFrame) => void): () => void {
  const source = new EventSource(`/api/chats/${id}/stream`);
  const onChat = (event: Event) => {
    if (!(event instanceof MessageEvent) || typeof event.data !== "string") return;
    const frame = parseFrame(event.data);
    if (frame) onFrame(frame);
  };
  source.addEventListener("chat", onChat);
  return () => {
    source.removeEventListener("chat", onChat);
    source.close();
  };
}

export async function abortChat(id: number): Promise<void> {
  const response = await fetch(`/api/chats/${id}/abort`, { method: "POST" });
  const body = await responseJson(response);
  if (!response.ok) {
    const detail = isRecord(body) && typeof body.error === "string" ? body.error : "Could not stop that reply";
    throw new Error(detail);
  }
}

export async function sendChatMessage(id: number, message: string, model: string | undefined): Promise<ChatSession> {
  const response = await fetch(`/api/chats/${id}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, ...(model ? { model } : {}) }),
  });
  const body = await responseJson(response);
  if (!response.ok) {
    const detail = isRecord(body) && typeof body.error === "string" ? body.error : "Could not send that message";
    throw new Error(detail);
  }
  if (!isChatSession(body)) throw new Error("Unexpected chat");
  return body;
}

export async function createChat(message: string, model: string | undefined): Promise<ChatSession> {
  const response = await fetch("/api/chats", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message, ...(model ? { model } : {}) }),
  });
  const body = await responseJson(response);
  if (!response.ok) {
    const detail = isRecord(body) && typeof body.error === "string" ? body.error : "Could not start that chat";
    throw new Error(detail);
  }
  if (!isChatSession(body)) throw new Error("Unexpected chat");
  return body;
}

async function requestJson(path: string): Promise<unknown> {
  const response = await fetch(path);
  const body = await responseJson(response);
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return body;
}

async function responseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("The chat API did not return JSON.");
  }
}

function isChatSession(value: unknown): value is ChatSession {
  if (!isChatSummary(value) || !isRecord(value) || !Array.isArray(value.messages)) return false;
  return value.messages.every(isChatTurn);
}

function isChatSummary(value: unknown): value is ChatSummary {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "number" &&
    typeof value.title === "string" &&
    typeof value.provider === "string" &&
    typeof value.model === "string"
  );
}

function parseFrame(text: string): ChatStreamFrame | undefined {
  try {
    const value = JSON.parse(text) as unknown;
    if (!isRecord(value) || !Array.isArray(value.turns) || typeof value.partial !== "string" || typeof value.streaming !== "boolean") {
      return undefined;
    }
    if (value.newest !== undefined && typeof value.newest !== "number") return undefined;
    if (value.error !== undefined && typeof value.error !== "string") return undefined;
    if (value.activity !== undefined && !Array.isArray(value.activity)) return undefined;
    if (!value.turns.every(isStreamTurn)) return undefined;
    const activity = Array.isArray(value.activity) ? value.activity : [];
    if (!activity.every(isToolCall)) return undefined;
    return {
      turns: value.turns,
      ...(typeof value.newest === "number" ? { newest: value.newest } : {}),
      partial: value.partial,
      thinking: typeof value.thinking === "string" ? value.thinking : "",
      ...(typeof value.waiting === "string" ? { waiting: value.waiting } : {}),
      ...(typeof value.now === "number" ? { now: value.now } : {}),
      activity,
      streaming: value.streaming,
      ...(typeof value.error === "string" ? { error: value.error } : {}),
    };
  } catch {
    return undefined;
  }
}

function isStreamTurn(value: unknown): value is ChatStreamTurn {
  if (!isRecord(value) || typeof value.id !== "number" || !isChatTurn(value)) return false;
  return true;
}

function isChatTurn(value: unknown): value is ChatTurn {
  if (!isRecord(value) || typeof value.text !== "string" || !isTimed(value)) return false;
  if (value.role === "user") return value.tools === undefined;
  if (value.role !== "assistant") return false;
  if (value.thinking !== undefined && typeof value.thinking !== "string") return false;
  return value.tools === undefined || (Array.isArray(value.tools) && value.tools.every(isToolCall));
}

function isToolCall(value: unknown): value is ChatToolCall {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.name !== "string") return false;
  if (value.status !== "running" && value.status !== "done" && value.status !== "error") return false;
  if (value.input !== undefined && typeof value.input !== "string") return false;
  if (value.result !== undefined && typeof value.result !== "string") return false;
  return isTimed(value);
}

function isTimed(value: Record<string, unknown>): boolean {
  return (value.at === undefined || typeof value.at === "number") && (value.ms === undefined || typeof value.ms === "number");
}

function isAgentModel(value: unknown): value is AgentModel {
  if (!isRecord(value)) return false;
  return typeof value.value === "string" && typeof value.label === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
