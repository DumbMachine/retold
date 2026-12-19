/**
 * Harnesses: another program on this Mac that already talks to a model, asked to answer one prompt with its tools
 * off. Claude Code, Codex and Cursor each become a provider like any other, so a route is a model through a way of
 * reaching it ("Claude Sonnet 5.5 · Claude Code"), and the order in Settings falls back across routes as it does
 * across models.
 *
 * A harness is slower than calling the model directly, a few seconds to start, so the app's own routes come first by
 * default. It is the way in when a direct route is refused, and the only way to Cursor's models, which have no public
 * API. Each call runs in an empty folder of its own under HELLO_AGENT_DIR/harness, with no session kept: Claude Code
 * with no tools, no MCP servers and no settings or hooks; Codex in its read-only sandbox, ignoring the user's config;
 * Cursor in its read-only ask mode with its sandbox on. A harness cannot call the app's tools, so the chat does not
 * offer one: it is for processing.
 */
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import {
  createAssistantMessageEventStream,
  getSystemMessageText,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Message,
  type Model,
  type Provider,
  type TranscriptContext,
} from "@earendil-works/pi-ai";

import { agentDirectory } from "./feeds.ts";

const API = "harness-cli";

export type HarnessId = "claude-code" | "codex-cli" | "cursor";

export interface HarnessState {
  /** The program was found and is signed in. */
  readonly ok: boolean;
  /** Where it was found, or what is missing, in words. */
  readonly via?: string;
  /** The program's own path. */
  readonly bin?: string;
  /** Model ids the program offers, when it lists them. */
  readonly models?: readonly { readonly id: string; readonly name: string }[];
}

interface HarnessSpec {
  readonly id: HarnessId;
  readonly label: string;
  /** Names the program goes by, first found wins. */
  readonly bins: readonly string[];
  /** Where to sign in, for someone who has not. */
  readonly howTo: string;
  /** Builds the command line for one prompt. */
  readonly argv: (input: { readonly model: string; readonly system: string; readonly folder: string; readonly lastFile: string }) => string[];
  /** Whether the system prompt goes on the command line; otherwise it leads the prompt. */
  readonly systemFlag: boolean;
  /** Reads the program's answer from what it printed. */
  readonly answer: (stdout: string, lastFile: string) => Promise<{ readonly text: string; readonly usage?: { readonly input: number; readonly output: number; readonly dollars: number } }>;
}

const SPECS: readonly HarnessSpec[] = [
  {
    id: "claude-code",
    label: "Claude Code",
    bins: ["claude"],
    howTo: "Install Claude Code and run claude to sign in, then press Check again.",
    systemFlag: true,
    argv: ({ model, system }) => [
      "-p",
      "--output-format",
      "json",
      "--model",
      model,
      "--tools",
      "",
      "--strict-mcp-config",
      "--setting-sources",
      "",
      "--no-session-persistence",
      "--system-prompt",
      system,
    ],
    answer: async (stdout) => {
      const parsed = lastJson(stdout);
      if (!parsed) throw new Error(firstLine(stdout) || "Claude Code gave no answer");
      const text = typeof parsed.result === "string" ? parsed.result : "";
      if (parsed.is_error === true || parsed.subtype === "error" || !text) throw new Error(text || firstLine(stdout) || "Claude Code gave no answer");
      const usage = isRecord(parsed.usage) ? parsed.usage : {};
      const input = num(usage.input_tokens) + num(usage.cache_read_input_tokens) + num(usage.cache_creation_input_tokens);
      return { text, usage: { input, output: num(usage.output_tokens), dollars: num(parsed.total_cost_usd) } };
    },
  },
  {
    id: "codex-cli",
    label: "Codex",
    bins: ["codex"],
    howTo: "Install Codex and run codex login, then press Check again.",
    systemFlag: false,
    argv: ({ model, folder, lastFile }) => [
      "exec",
      "--json",
      "--ephemeral",
      "--skip-git-repo-check",
      "--ignore-user-config",
      "--ignore-rules",
      "-s",
      "read-only",
      "-C",
      folder,
      "-m",
      model,
      "-o",
      lastFile,
      "-",
    ],
    answer: async (stdout, lastFile) => {
      let output = 0;
      let input = 0;
      for (const line of stdout.split("\n")) {
        const event = parseJson(line);
        if (!event) continue;
        if (event.type === "turn.failed" || event.type === "error") {
          const error = isRecord(event.error) ? event.error.message : event.message;
          throw new Error(typeof error === "string" ? error : "Codex did not answer");
        }
        if (event.type === "turn.completed" && isRecord(event.usage)) {
          input += num(event.usage.input_tokens);
          output += num(event.usage.output_tokens);
        }
      }
      const text = (await readFile(lastFile, "utf8").catch(() => "")).trim();
      if (!text) throw new Error("Codex gave no answer");
      return { text, usage: { input, output, dollars: 0 } };
    },
  },
  {
    id: "cursor",
    label: "Cursor",
    bins: ["cursor-agent", "agent"],
    howTo: "Install Cursor's command line (cursor-agent) and run cursor-agent login, then press Check again.",
    systemFlag: false,
    argv: ({ model, folder }) => ["-p", "--output-format", "json", "--mode", "ask", "--sandbox", "enabled", "--trust", "--workspace", folder, "--model", model],
    answer: async (stdout) => {
      const parsed = lastJson(stdout);
      if (!parsed) throw new Error(firstLine(stdout) || "Cursor gave no answer");
      const text = typeof parsed.result === "string" ? parsed.result.trim() : "";
      if (parsed.is_error === true || !text) throw new Error(text || firstLine(stdout) || "Cursor gave no answer");
      const usage = isRecord(parsed.usage) ? parsed.usage : {};
      return { text, usage: { input: num(usage.inputTokens ?? usage.input_tokens), output: num(usage.outputTokens ?? usage.output_tokens), dollars: 0 } };
    },
  },
];

export function harnessIds(): readonly HarnessId[] {
  return SPECS.map((spec) => spec.id);
}

export function isHarness(provider: string): provider is HarnessId {
  return SPECS.some((spec) => spec.id === provider);
}

export function harnessLabel(id: HarnessId): string {
  return specOf(id).label;
}

export function harnessHowTo(id: HarnessId): string {
  return specOf(id).howTo;
}

/**
 * The models each harness offers. Claude Code and Codex reach the same models as the app's own routes, so they list
 * the catalog of the provider behind them; Cursor lists its own when it is asked, and "auto" until then.
 */
const CATALOG_FROM: Readonly<Record<Exclude<HarnessId, "cursor">, string>> = { "claude-code": "anthropic", "codex-cli": "openai-codex" };
const CURSOR_FALLBACK = [{ id: "auto", name: "Auto" }];

/** The harness providers, to register beside the app's own. `catalog` lends a provider's models to a harness that reaches them. */
export function harnessProviders(catalog: (provider: string) => readonly Model<string>[]): { readonly providers: readonly Provider[]; readonly probe: () => Promise<ReadonlyMap<HarnessId, HarnessState>> } {
  const states = new Map<HarnessId, HarnessState>();
  const providers = SPECS.map((spec) => harnessProvider(spec, states, catalog));
  const probe = async () => {
    const found = await Promise.all(SPECS.map(async (spec) => [spec.id, await probeHarness(spec)] as const));
    for (const [id, state] of found) states.set(id, state);
    return new Map(states);
  };
  return { providers, probe };
}

function harnessProvider(spec: HarnessSpec, states: ReadonlyMap<HarnessId, HarnessState>, catalog: (provider: string) => readonly Model<string>[]): Provider {
  const modelOf = (id: string, name: string, base?: Model<string>): Model<string> => ({
    id,
    name,
    api: API,
    provider: spec.id,
    baseUrl: "",
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    reasoning: base?.reasoning ?? false,
    contextWindow: base?.contextWindow ?? 200_000,
    maxTokens: base?.maxTokens ?? 32_000,
  });
  const getModels = (): Model<string>[] => {
    if (spec.id === "cursor") return (states.get("cursor")?.models ?? CURSOR_FALLBACK).map((model) => modelOf(model.id, model.name));
    return catalog(CATALOG_FROM[spec.id]).map((model) => modelOf(model.id, model.name || model.id, model));
  };
  const check = async () => {
    const state = states.get(spec.id);
    return state?.ok ? { type: "api_key" as const, source: state.via ?? spec.label } : undefined;
  };
  const stream = (model: Model<string>, context: TranscriptContext, options?: { readonly signal?: AbortSignal }): AssistantMessageEventStream => {
    const events = createAssistantMessageEventStream();
    void runOnce(spec, states.get(spec.id), model, context.messages, options?.signal, events);
    return events;
  };
  return {
    id: spec.id,
    name: spec.label,
    auth: {
      apiKey: {
        name: `${spec.label} on this Mac`,
        check,
        resolve: async () => {
          const state = states.get(spec.id);
          return state?.ok ? { auth: { apiKey: "harness" }, source: state.via ?? spec.label } : undefined;
        },
      },
    },
    getModels,
    stream: stream as Provider["stream"],
    streamSimple: stream as Provider["streamSimple"],
  };
}

async function runOnce(spec: HarnessSpec, state: HarnessState | undefined, model: Model<string>, messages: readonly Message[], signal: AbortSignal | undefined, events: AssistantMessageEventStream): Promise<void> {
  const started = Date.now();
  const message: AssistantMessage = {
    role: "assistant",
    content: [],
    api: API,
    provider: spec.id,
    model: model.id,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: "stop",
    timestamp: started,
  };
  const fail = (text: string, reason: "error" | "aborted" = "error") => {
    const failed: AssistantMessage = { ...message, stopReason: reason, errorMessage: text };
    events.push({ type: "error", reason, error: failed });
    events.end(failed);
  };
  if (!state?.ok || !state.bin) return fail(`${spec.label} is not signed in on this Mac`);

  const { system, prompt } = render(messages);
  const root = path.join(agentDirectory(), "harness");
  let folder: string | undefined;
  try {
    await mkdir(root, { recursive: true });
    folder = await mkdtemp(path.join(root, `${spec.id}-`));
    const lastFile = path.join(folder, ".answer.txt");
    const argv = spec.argv({ model: model.id, system, folder, lastFile });
    const input = spec.systemFlag || !system ? prompt : `${system}\n\n---\n\n${prompt}`;
    const stdout = await runProgram(state.bin, argv, input, folder, signal);
    const answer = await spec.answer(stdout, lastFile);
    const usage = answer.usage;
    const done: AssistantMessage = {
      ...message,
      content: [{ type: "text", text: answer.text }],
      usage: {
        ...message.usage,
        input: usage?.input ?? 0,
        output: usage?.output ?? 0,
        totalTokens: (usage?.input ?? 0) + (usage?.output ?? 0),
        cost: { ...message.usage.cost, total: usage?.dollars ?? 0 },
      },
    };
    events.push({ type: "start", partial: { ...message } });
    events.push({ type: "text_start", contentIndex: 0, partial: { ...message } });
    events.push({ type: "text_delta", contentIndex: 0, delta: answer.text, partial: done });
    events.push({ type: "text_end", contentIndex: 0, content: answer.text, partial: done });
    events.push({ type: "done", reason: "stop", message: done });
    events.end(done);
  } catch (error: unknown) {
    if (signal?.aborted) return fail("The request was stopped", "aborted");
    fail(plainFailure(error instanceof Error ? error.message : String(error)));
  } finally {
    if (folder) await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** The transcript as one prompt: system messages become the instructions, the rest is the conversation in order. */
export function render(messages: readonly Message[]): { readonly system: string; readonly prompt: string } {
  const system: string[] = [];
  const turns: { readonly who: string; readonly text: string }[] = [];
  for (const message of messages) {
    if (message.role === "system") system.push(getSystemMessageText(message));
    else if (message.role === "user") turns.push({ who: "User", text: typeof message.content === "string" ? message.content : message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n") });
    else if (message.role === "assistant") turns.push({ who: "Assistant", text: message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("") });
  }
  const prompt = turns.length === 1 ? (turns[0]?.text ?? "") : turns.map((turn) => `${turn.who}:\n${turn.text}`).join("\n\n");
  return { system: system.join("\n\n").trim(), prompt };
}

/** What a harness said when it failed, worded so the app's fallback can tell a rate limit and a refused model from the rest. */
export function plainFailure(text: string): string {
  const line = text.trim().split("\n").find((part) => part.trim()) ?? "";
  if (/unrecognized_model|unknown model|invalid model|model .*not (?:found|available)|cannot use this model/i.test(text)) return `model_not_found: ${line}`;
  if (/usage limit|rate.?limit|too many requests|quota|try again at/i.test(text)) return `rate limit: ${line}`;
  if (/not logged in|login required|authentication required|please run .*login|sign in/i.test(text)) return `authentication: ${line}`;
  return line || "The harness did not answer";
}

/** Runs the program in its folder, prompt on stdin, and gives back what it printed. A stop kills its whole process group. */
function runProgram(bin: string, argv: readonly string[], input: string, cwd: string, signal: AbortSignal | undefined): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, argv, { cwd, env: harnessEnv(), stdio: ["pipe", "pipe", "pipe"], detached: true });
    let stdout = "";
    let stderr = "";
    const stop = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    signal?.addEventListener("abort", stop, { once: true });
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr = (stderr + chunk).slice(-8_000)));
    child.on("error", (error) => {
      signal?.removeEventListener("abort", stop);
      reject(error);
    });
    child.on("close", (code) => {
      signal?.removeEventListener("abort", stop);
      // Codex writes its events to stdout and exits 1 on a failed turn: the events say why.
      if (code === 0 || stdout.trim()) resolve(code === 0 ? stdout : `${stdout}\n${stderr}`);
      else reject(new Error(stderr.trim() || `exited with ${code}`));
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
  });
}

/** The program gets this one's environment without what marks a Claude Code session, so it does not think it is nested. */
function harnessEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (name === "CLAUDECODE" || name.startsWith("CLAUDE_CODE_")) delete env[name];
  env.PATH = searchPath().join(path.delimiter);
  return env;
}

function searchPath(): string[] {
  const home = homedir();
  const extra = [path.join(home, ".local", "bin"), path.join(home, ".claude", "local"), "/opt/homebrew/bin", "/usr/local/bin", path.join(home, ".npm-global", "bin")];
  return [...new Set([...(process.env.PATH ?? "").split(path.delimiter).filter(Boolean), ...extra])];
}

function findBin(names: readonly string[]): string | undefined {
  for (const name of names) {
    for (const dir of searchPath()) {
      const file = path.join(dir, name);
      if (existsSync(file)) return file;
    }
  }
  return undefined;
}

async function probeHarness(spec: HarnessSpec): Promise<HarnessState> {
  const bin = findBin(spec.bins);
  if (!bin) return { ok: false, via: `${spec.bins[0]} is not installed` };
  const home = homedir();
  switch (spec.id) {
    case "claude-code": {
      // Claude Code keeps its sign-in in its config folder or the keychain; an API key in the environment also works.
      const dir = process.env.CLAUDE_CONFIG_DIR ?? path.join(home, ".claude");
      const signedIn = existsSync(path.join(dir, ".credentials.json")) || Boolean(process.env.ANTHROPIC_API_KEY) || (await keychainHas("Claude Code-credentials"));
      return signedIn ? { ok: true, bin, via: "Runs claude on this Mac" } : { ok: false, bin, via: "claude is installed but not signed in" };
    }
    case "codex-cli": {
      const dir = process.env.CODEX_HOME ?? path.join(home, ".codex");
      const signedIn = existsSync(path.join(dir, "auth.json")) || Boolean(process.env.OPENAI_API_KEY);
      return signedIn ? { ok: true, bin, via: "Runs codex on this Mac" } : { ok: false, bin, via: "codex is installed but not signed in" };
    }
    case "cursor": {
      // Cursor's status can say signed in when calls are refused, so listing the models is the test.
      try {
        const listed = await runQuick(bin, ["--list-models"]);
        const models = cursorModels(listed);
        if (models.length === 0) return { ok: false, bin, via: plainSignIn(listed) };
        return { ok: true, bin, via: "Runs cursor-agent on this Mac", models };
      } catch (error: unknown) {
        return { ok: false, bin, via: plainSignIn(error instanceof Error ? error.message : "") };
      }
    }
  }
}

function plainSignIn(text: string): string {
  return /auth|login|log in/i.test(text) ? "cursor-agent is installed but not signed in" : "cursor-agent did not list its models";
}

/** cursor-agent --list-models prints one model a line, often as "id - Name" or "id (Name)", with a heading or two. */
export function cursorModels(text: string): { readonly id: string; readonly name: string }[] {
  const models: { id: string; name: string }[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\u001b\[[0-9;]*m/g, "").trim().replace(/^[-*•]\s+/, "");
    if (!line || /^(available|models?|error|usage|tip)\b/i.test(line) || line.endsWith(":")) continue;
    const match = /^([A-Za-z0-9][\w.:\-[\]=,]*)(?:\s+(?:-|–|—)\s+(.+)|\s+\((.+)\))?(?:\s+\(current\)|\s+\(default\))*$/.exec(line);
    if (!match?.[1]) continue;
    const id = match[1];
    const name = (match[2] ?? match[3] ?? id).replace(/\s+\((?:current|default)\)$/i, "").trim();
    if (!models.some((model) => model.id === id)) models.push({ id, name });
  }
  return models;
}

function runQuick(bin: string, argv: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(bin, argv, { timeout: 10_000, maxBuffer: 1_048_576, env: harnessEnv() }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${stdout}\n${stderr}`.trim() || error.message));
      else resolve(`${stdout}`);
    });
  });
}

function keychainHas(service: string): Promise<boolean> {
  if (process.platform !== "darwin") return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile("security", ["find-generic-password", "-s", service], { timeout: 5_000 }, (error) => resolve(!error));
  });
}

function specOf(id: HarnessId): HarnessSpec {
  const spec = SPECS.find((item) => item.id === id);
  if (!spec) throw new Error(`No harness ${id}`);
  return spec;
}

function lastJson(text: string): Record<string, unknown> | undefined {
  const whole = parseJson(text.trim());
  if (whole) return whole;
  const lines = text.trim().split("\n").reverse();
  for (const line of lines) {
    const parsed = parseJson(line);
    if (parsed) return parsed;
  }
  return undefined;
}

function parseJson(text: string): Record<string, unknown> | undefined {
  if (!text.startsWith("{")) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function firstLine(text: string): string {
  return text.trim().split("\n")[0]?.slice(0, 300) ?? "";
}

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
