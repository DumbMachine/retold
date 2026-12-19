import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import path from "node:path";

import type { Credential, CredentialStore, Provider } from "@earendil-works/pi-ai";
import { createModels, type MutableModels } from "@earendil-works/pi-ai/models";
import { builtinProviders } from "@earendil-works/pi-ai/providers/all";
import { fauxProvider, type FauxProviderHandle } from "@earendil-works/pi-ai/providers/faux";

import { agentDirectory } from "./feeds.ts";
import { harnessHowTo, harnessLabel, harnessProviders, isHarness } from "./harness.ts";

const CLAUDE_KEYCHAIN_SERVICE = "Claude Code-credentials";

type CredentialOrigin =
  | { readonly kind: "pi"; readonly file: string }
  | { readonly kind: "codex"; readonly file: string }
  | { readonly kind: "claude-file"; readonly file: string }
  | { readonly kind: "claude-keychain"; readonly account: string; raw: unknown }
  | { readonly kind: "app"; readonly file: string };

export interface ModelChoice {
  readonly provider: string;
  readonly modelId: string;
}

export interface SelectedRuntime {
  readonly models: MutableModels;
  /** The stand-in model, registered from the start and used while nothing else can answer. */
  readonly faux: FauxProviderHandle;
  readonly scan: Scan;
  /** Reads the sign-ins on the machine and the keys kept by the app again, so one made after the start is used without a restart. */
  readonly rescan: () => Promise<Scan>;
}

/** Where a provider's sign-in stands on this machine. */
export interface SignIn {
  readonly provider: string;
  /** ok: it can be used. missing: there is none. broken: there is one, but it could not be used. */
  readonly state: "ok" | "missing" | "broken";
  /** Where it came from, in words: "Claude Code sign-in", "Key saved in Retold", "OPENAI_API_KEY". */
  readonly via?: string;
  /** app: a key typed into Settings. machine: another program's sign-in. env: an environment variable. harness: the program itself is run. */
  readonly source?: "app" | "machine" | "env" | "harness";
}

export interface Scan {
  /** Providers that are signed in and can be asked. */
  readonly usable: ReadonlySet<string>;
  readonly signIns: readonly SignIn[];
}

/** A provider the app can connect to. */
export interface ProviderInfo {
  readonly id: string;
  readonly label: string;
  /** A key can be typed into Settings for it. */
  readonly takesKey: boolean;
  /** The environment variable it reads a key from. */
  readonly envVar?: string;
  /** Where a key is made. */
  readonly keyUrl?: string;
  /** Another program on this Mac whose sign-in it can use. */
  readonly signInFrom?: string;
  /** api: the app calls the model itself. harness: another program on this Mac is asked, with its tools off. */
  readonly kind: "api" | "harness";
  /** Shown first, before "More providers". */
  readonly common: boolean;
}

/** What the app says about a provider beyond what pi-ai knows: its name here, where a key comes from, and whether it is shown first. */
interface ProviderNotes {
  readonly label?: string;
  readonly envVar?: string;
  readonly keyUrl?: string;
  readonly signInFrom?: string;
  readonly common?: boolean;
  /** Set up in the environment the app starts in (a cloud account, an endpoint), not by pasting one key. */
  readonly configured?: boolean;
}

const NOTES: Readonly<Record<string, ProviderNotes>> = {
  anthropic: { label: "Anthropic", envVar: "ANTHROPIC_API_KEY", keyUrl: "https://console.anthropic.com/settings/keys", signInFrom: "Claude Code", common: true },
  "openai-codex": { label: "ChatGPT (Codex)", signInFrom: "Codex", common: true },
  openai: { label: "OpenAI", envVar: "OPENAI_API_KEY", keyUrl: "https://platform.openai.com/api-keys", common: true },
  google: { label: "Google Gemini", envVar: "GEMINI_API_KEY", keyUrl: "https://aistudio.google.com/apikey", common: true },
  openrouter: { label: "OpenRouter", envVar: "OPENROUTER_API_KEY", keyUrl: "https://openrouter.ai/keys", common: true },
  xai: { label: "xAI", envVar: "XAI_API_KEY", keyUrl: "https://console.x.ai", common: true },
  "github-copilot": { label: "GitHub Copilot", envVar: "COPILOT_GITHUB_TOKEN", signInFrom: "Pi" },
  groq: { envVar: "GROQ_API_KEY", keyUrl: "https://console.groq.com/keys" },
  mistral: { envVar: "MISTRAL_API_KEY", keyUrl: "https://console.mistral.ai/api-keys" },
  deepseek: { envVar: "DEEPSEEK_API_KEY", keyUrl: "https://platform.deepseek.com/api_keys" },
  cerebras: { envVar: "CEREBRAS_API_KEY" },
  together: { envVar: "TOGETHER_API_KEY" },
  fireworks: { envVar: "FIREWORKS_API_KEY" },
  moonshotai: { envVar: "MOONSHOT_API_KEY" },
  zai: { envVar: "ZAI_API_KEY" },
  huggingface: { envVar: "HF_TOKEN", keyUrl: "https://huggingface.co/settings/tokens" },
  nvidia: { envVar: "NVIDIA_API_KEY" },
  "vercel-ai-gateway": { envVar: "AI_GATEWAY_API_KEY" },
  opencode: { envVar: "OPENCODE_API_KEY" },
  "amazon-bedrock": { configured: true },
  "google-vertex": { configured: true },
  azure: { configured: true },
  "cloudflare-ai-gateway": { configured: true },
  "cloudflare-workers-ai": { configured: true },
  // A dynamic router with no fixed catalog, and a provider with no models: nothing to choose from either.
  radius: { configured: true },
  "claude-code": { common: true },
  "codex-cli": { common: true },
  cursor: { common: true },
};

/** Left out: no models to choose from. */
const SKIPPED = new Set(["typesafe"]);

interface ProviderEntry extends ProviderInfo {
  readonly provider: Provider;
}

let entries: readonly ProviderEntry[] | undefined;
let probeHarnesses: (() => Promise<ReadonlyMap<string, { readonly ok: boolean; readonly via?: string }>>) | undefined;

/**
 * Every provider pi-ai ships, the same set Pi offers, then the harnesses on this Mac. Built once: the providers are
 * the same objects the running agent is given.
 */
function providerEntries(): readonly ProviderEntry[] {
  if (entries) return entries;
  const builtins = builtinProviders().filter((provider) => !SKIPPED.has(provider.id));
  const byId = new Map(builtins.map((provider) => [provider.id, provider]));
  const harness = harnessProviders((id) => (byId.get(id)?.getModels() ?? []) as never);
  probeHarnesses = harness.probe;
  const api = builtins.map((provider): ProviderEntry => {
    const notes = NOTES[provider.id] ?? {};
    const takesKey = Boolean(provider.auth.apiKey) && !notes.configured;
    return {
      id: provider.id,
      label: notes.label ?? provider.name,
      kind: "api",
      takesKey,
      ...(notes.envVar ? { envVar: notes.envVar } : {}),
      ...(notes.keyUrl ? { keyUrl: notes.keyUrl } : {}),
      ...(notes.signInFrom ? { signInFrom: notes.signInFrom } : {}),
      common: notes.common === true,
      provider,
    };
  });
  const harnesses = harness.providers.map((provider): ProviderEntry => ({ id: provider.id, label: provider.name, kind: "harness", takesKey: false, signInFrom: provider.name, common: true, provider }));
  // The common ones first, in the order of NOTES, so Settings lists what most people have at the top.
  const rank = (id: string) => {
    const at = Object.keys(NOTES).indexOf(id);
    return NOTES[id]?.common ? at : 1000;
  };
  entries = [...api, ...harnesses].sort((left, right) => rank(left.id) - rank(right.id) || left.label.localeCompare(right.label));
  return entries;
}

/** Every provider the app can connect to, in the order Settings lists them. */
export function providerInfos(): readonly ProviderInfo[] {
  return providerEntries().map(({ provider: _provider, ...info }) => info);
}

export function providerInfo(id: string): ProviderInfo | undefined {
  return providerInfos().find((info) => info.id === id);
}

/**
 * The routes the app asks when the reader has not chosen any, in its default order. Only the ones that can be asked
 * are used, and only the first few of those (DEFAULT_ROUTES), so the fallback stays short and quick.
 *
 * A model's own API comes before a harness that reaches the same model, since a harness takes seconds to start: the
 * harness is there for when the direct route is refused or at its limit. Cursor comes after, then pay-as-you-go keys.
 */
export function knownModels(): readonly ModelChoice[] {
  const explicit = explicitModel();
  const known: ModelChoice[] = [
    { provider: "anthropic", modelId: "claude-sonnet-5-5" },
    { provider: "claude-code", modelId: "claude-sonnet-5-5" },
    { provider: "openai-codex", modelId: "gpt-6-sol" },
    // A ChatGPT sign-in is refused gpt-6-sol and answers on this one. A refused model is not asked twice.
    { provider: "openai-codex", modelId: "gpt-6-luna" },
    { provider: "codex-cli", modelId: "gpt-6-sol" },
    { provider: "cursor", modelId: "auto" },
    { provider: "openai", modelId: bareModelId() ?? "gpt-6-sol" },
    { provider: "google", modelId: "gemini-flash-latest" },
    { provider: "openrouter", modelId: "anthropic/claude-sonnet-5.5" },
  ];
  return explicit ? [explicit, ...known.filter((choice) => !(choice.provider === explicit.provider && choice.modelId === explicit.modelId))] : known;
}

/** How many of the app's own routes are asked before the reader arranges the list. */
export const DEFAULT_ROUTES = 4;

/**
 * The few models worth offering first from a provider, so adding one is a choice among three, not four hundred.
 * Named ones the provider lists come first; a provider with none named offers its newest-looking few.
 */
export function suggestedModels(provider: string, catalog: readonly { readonly id: string }[], count = 3): string[] {
  const listed = new Set(catalog.map((model) => model.id));
  const named = (SUGGESTED[provider] ?? []).filter((id) => listed.has(id));
  if (named.length > 0) return named.slice(0, count);
  return [...catalog].reverse().slice(0, count).map((model) => model.id);
}

const SUGGESTED: Readonly<Record<string, readonly string[]>> = {
  anthropic: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"],
  "claude-code": ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"],
  "openai-codex": ["gpt-6-sol", "gpt-6-luna", "gpt-6.1-sol"],
  "codex-cli": ["gpt-6-sol", "gpt-6-luna", "gpt-6.1-sol"],
  cursor: ["auto", "sonnet-5.5", "gpt-6-sol"],
  openai: ["gpt-6-sol", "gpt-6-luna"],
  google: ["gemini-flash-latest", "gemini-pro-latest"],
  openrouter: ["anthropic/claude-sonnet-5.5", "openai/gpt-6-sol", "google/gemini-flash-latest"],
  "github-copilot": ["claude-sonnet-5.5", "gpt-6-sol"],
};

/** HELLO_MODEL, when it names provider/model: that one is asked first whatever Settings says. */
export function pinnedModel(): ModelChoice | undefined {
  return explicitModel();
}

/** How to sign a provider in, for someone who has not. */
export function howToSignIn(provider: string): string {
  const info = providerInfo(provider);
  if (isHarness(provider)) return harnessHowTo(provider);
  if (NOTES[provider]?.configured) return `${info?.label ?? provider} is set up in the environment the app starts in, as Pi sets it up. Then press Check again.`;
  switch (provider) {
    case "anthropic":
      return "Paste an API key, or install Claude Code and run claude to sign in, then press Check again.";
    case "openai-codex":
      return "Install Codex and run codex login with your ChatGPT account, then press Check again.";
    case "github-copilot":
      return "Sign in to GitHub Copilot with Pi, or start the app with COPILOT_GITHUB_TOKEN set.";
    default:
      return info?.takesKey ? `Paste an API key${info.envVar ? `, or start the app with ${info.envVar} set` : ""}.` : "Sign in to it on this Mac, then press Check again.";
  }
}

export function providerLabel(provider: string): string {
  if (isHarness(provider)) return harnessLabel(provider);
  return provider === "faux" ? "Local" : (providerInfo(provider)?.label ?? provider);
}

/** A model's own name from the catalog, else a name kept here, else its id. */
export function modelLabel(modelId: string, catalogName?: string): string {
  return catalogName ?? MODEL_LABELS[modelId] ?? modelId;
}

/** Keeps a key the reader typed into Settings, beside the app's other data and readable by this user only. */
export async function saveProviderKey(provider: string, key: string | undefined): Promise<void> {
  const info = providerInfo(provider);
  if (!info?.takesKey) throw new Error(`${info?.label ?? provider} does not take a key.`);
  const file = keysPath();
  const current = await readJson(file);
  const trimmed = key?.trim();
  if (trimmed) current[provider] = trimmed;
  else delete current[provider];
  await mkdir(path.dirname(file), { recursive: true });
  await writeJson(file, current);
}

/** Which providers have a key kept by the app. The keys themselves never leave this file. */
export async function savedKeyProviders(): Promise<ReadonlySet<string>> {
  return new Set(Object.keys(await readAppKeys()));
}

/**
 * Credentials already on the machine, in the same places t3code probes:
 * Pi's `auth.json`, Codex's `auth.json`, and Claude Code's credential file or keychain item.
 */
class InstalledCredentialStore implements CredentialStore {
  private readonly credentials = new Map<string, Credential>();
  private readonly origins = new Map<string, CredentialOrigin>();
  private chain: Promise<unknown> = Promise.resolve();

  put(providerId: string, credential: Credential, origin: CredentialOrigin): void {
    if (this.credentials.has(providerId)) return;
    this.credentials.set(providerId, credential);
    this.origins.set(providerId, origin);
  }

  /** A key typed into Settings takes the place of any other sign-in for its provider. */
  set(providerId: string, credential: Credential, origin: CredentialOrigin): void {
    this.credentials.set(providerId, credential);
    this.origins.set(providerId, origin);
  }

  /** Drops what the app's keys file put here, so the provider's own sign-in can come back. */
  forgetApp(keep: ReadonlySet<string>): void {
    for (const [providerId, origin] of this.origins) {
      if (origin.kind !== "app" || keep.has(providerId)) continue;
      this.credentials.delete(providerId);
      this.origins.delete(providerId);
    }
  }

  originOf(providerId: string): CredentialOrigin["kind"] | undefined {
    return this.origins.get(providerId)?.kind;
  }

  has(providerId: string): boolean {
    return this.credentials.has(providerId);
  }

  via(providerId: string): string | undefined {
    const origin = this.origins.get(providerId);
    switch (origin?.kind) {
      case "pi":
        return "Pi sign-in";
      case "codex":
        return "Codex sign-in";
      case "claude-file":
      case "claude-keychain":
        return "Claude Code sign-in";
      case "app":
        return "Key saved in Retold";
      default:
        return undefined;
    }
  }

  async read(providerId: string): Promise<Credential | undefined> {
    const credential = this.credentials.get(providerId);
    return credential ? structuredClone(credential) : undefined;
  }

  async list(): Promise<readonly { providerId: string; type: Credential["type"] }[]> {
    return [...this.credentials].map(([providerId, credential]) => ({ providerId, type: credential.type }));
  }

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined> {
    const run = this.chain.then(async () => {
      const next = await fn(this.credentials.get(providerId));
      if (!next) return this.credentials.get(providerId);
      this.credentials.set(providerId, next);
      const origin = this.origins.get(providerId);
      if (origin) await persist(providerId, next, origin);
      return next;
    });
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async delete(providerId: string): Promise<void> {
    const run = this.chain.then(async () => {
      this.credentials.delete(providerId);
      const origin = this.origins.get(providerId);
      this.origins.delete(providerId);
      if (origin?.kind === "pi") await writePiProvider(origin.file, providerId, undefined);
    });
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    await run;
  }
}

export async function selectRuntime(): Promise<SelectedRuntime> {
  const store = new InstalledCredentialStore();
  const models = createModels({ credentials: store });
  const all = providerEntries();
  for (const entry of all) models.setProvider(entry.provider);
  const faux = fauxProvider();
  models.setProvider(faux.provider);

  const rescan = async (): Promise<Scan> => {
    const [, harnesses] = await Promise.all([loadInstalledCredentials(store), probeHarnesses?.() ?? new Map()]);
    const usable = new Set<string>();
    const signIns: SignIn[] = [];
    for (const entry of all) {
      if (entry.kind === "harness") {
        const state = harnesses.get(entry.id);
        if (state?.ok) usable.add(entry.id);
        signIns.push({ provider: entry.id, state: state?.ok ? "ok" : "missing", source: "harness", ...(state?.via ? { via: state.via } : {}) });
        continue;
      }
      const stored = store.has(entry.id);
      let check: { readonly source?: string } | undefined;
      try {
        check = stored ? { source: "stored" } : await models.checkAuth(entry.id);
      } catch {
        check = undefined;
      }
      if (!check) {
        signIns.push({ provider: entry.id, state: "missing" });
        continue;
      }
      let ok = false;
      try {
        ok = Boolean(await models.getAuth(entry.id));
      } catch (error) {
        // Said in the program's log, since Settings only says the sign-in could not be used.
        console.error(`[models] ${entry.id} sign-in could not be used: ${error instanceof Error ? error.message : String(error)}`);
        ok = false;
      }
      if (ok) usable.add(entry.id);
      const origin = store.originOf(entry.id);
      const via = stored ? store.via(entry.id) : (check.source ?? entry.envVar);
      const source = !stored ? "env" : origin === "app" ? "app" : "machine";
      signIns.push({ provider: entry.id, state: ok ? "ok" : "broken", source, ...(via ? { via } : {}) });
    }
    return { usable, signIns };
  };

  return { models, faux, scan: await rescan(), rescan };
}

export function describeModel(choice: ModelChoice, catalogName?: string): string {
  return `${providerLabel(choice.provider)} · ${modelLabel(choice.modelId, catalogName)}`;
}

const MODEL_LABELS: Readonly<Record<string, string>> = {
  "faux-1": "Faux",
};

/**
 * Puts every sign-in found into the store. A key typed into Settings comes first and takes the place of any other;
 * a machine sign-in already there is kept, since it may have been refreshed since.
 */
async function loadInstalledCredentials(store: InstalledCredentialStore): Promise<void> {
  const keysFile = keysPath();
  const keys = await readAppKeys();
  store.forgetApp(new Set(Object.keys(keys)));
  for (const [providerId, key] of Object.entries(keys)) store.set(providerId, { type: "api_key", key }, { kind: "app", file: keysFile });

  const piFile = piAuthPath();
  for (const [providerId, credential] of Object.entries(await readPiAuth(piFile))) {
    store.put(providerId, credential, { kind: "pi", file: piFile });
  }

  const claude = await readClaudeCredential();
  if (claude) store.put("anthropic", claude.credential, claude.origin);

  const codexFile = path.join(codexHome(), "auth.json");
  const codex = await readCodexCredential(codexFile);
  if (codex) store.put("openai-codex", codex, { kind: "codex", file: codexFile });
}

function explicitModel(): ModelChoice | undefined {
  const configured = process.env.HELLO_MODEL;
  if (!configured) return undefined;
  const slash = configured.indexOf("/");
  if (slash <= 0 || slash === configured.length - 1) return undefined;
  return { provider: configured.slice(0, slash), modelId: configured.slice(slash + 1) };
}

function bareModelId(): string | undefined {
  const configured = process.env.HELLO_MODEL;
  if (!configured || configured.includes("/")) return undefined;
  return configured;
}

function keysPath(): string {
  return path.join(agentDirectory(), "keys.json");
}

async function readAppKeys(): Promise<Record<string, string>> {
  const parsed = await readJson(keysPath());
  const keys: Record<string, string> = {};
  for (const [providerId, value] of Object.entries(parsed)) {
    if (typeof value === "string" && value.trim() && providerInfo(providerId)?.takesKey) keys[providerId] = value.trim();
  }
  return keys;
}

function piAuthPath(): string {
  return path.join(process.env.PI_CODING_AGENT_DIR ?? path.join(homedir(), ".pi", "agent"), "auth.json");
}

function codexHome(): string {
  return process.env.CODEX_HOME ?? path.join(homedir(), ".codex");
}

function claudeConfigDir(): string {
  return process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), ".claude");
}

async function readPiAuth(file: string): Promise<Record<string, Credential>> {
  const parsed = await readJson(file);
  const credentials: Record<string, Credential> = {};
  for (const [providerId, value] of Object.entries(parsed)) {
    const credential = piCredential(value);
    if (credential) credentials[providerId] = credential;
  }
  return credentials;
}

function piCredential(value: unknown): Credential | undefined {
  if (!isRecord(value)) return undefined;
  if (value.type === "api_key") {
    const key = typeof value.key === "string" ? value.key : undefined;
    if (key?.startsWith("!")) return undefined;
    const env = stringRecord(value.env);
    return { type: "api_key", ...(key ? { key } : {}), ...(env ? { env } : {}) };
  }
  if (
    value.type === "oauth" &&
    typeof value.access === "string" &&
    typeof value.refresh === "string" &&
    typeof value.expires === "number"
  ) {
    return { type: "oauth", access: value.access, refresh: value.refresh, expires: value.expires };
  }
  return undefined;
}

async function readClaudeCredential(): Promise<{ credential: Credential; origin: CredentialOrigin } | undefined> {
  const file = path.join(claudeConfigDir(), ".credentials.json");
  const fromFile = claudeCredential(await readJson(file));
  if (fromFile) return { credential: fromFile, origin: { kind: "claude-file", file } };

  if (process.platform !== "darwin") return undefined;
  const account = userInfo().username;
  let secret: string;
  try {
    secret = await run("security", ["find-generic-password", "-s", CLAUDE_KEYCHAIN_SERVICE, "-a", account, "-w"]);
  } catch {
    return undefined;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(secret);
  } catch {
    return undefined;
  }
  const credential = claudeCredential(raw);
  if (!credential) return undefined;
  return { credential, origin: { kind: "claude-keychain", account, raw } };
}

function claudeCredential(value: unknown): Credential | undefined {
  if (!isRecord(value) || !isRecord(value.claudeAiOauth)) return undefined;
  const oauth = value.claudeAiOauth;
  if (typeof oauth.accessToken !== "string" || typeof oauth.refreshToken !== "string") return undefined;
  const expires = expiryMillis(oauth.expiresAt);
  if (expires === undefined) return undefined;
  return { type: "oauth", access: oauth.accessToken, refresh: oauth.refreshToken, expires };
}

async function readCodexCredential(file: string): Promise<Credential | undefined> {
  const parsed = await readJson(file);
  if (!isRecord(parsed) || !isRecord(parsed.tokens)) return undefined;
  const access = parsed.tokens.access_token;
  const refresh = parsed.tokens.refresh_token;
  if (typeof access !== "string" || typeof refresh !== "string") return undefined;
  const expires = jwtExpiry(access);
  if (expires === undefined) return undefined;
  const accountId = typeof parsed.tokens.account_id === "string" ? parsed.tokens.account_id : undefined;
  return { type: "oauth", access, refresh, expires, ...(accountId ? { accountId } : {}) };
}

async function persist(providerId: string, credential: Credential, origin: CredentialOrigin): Promise<void> {
  switch (origin.kind) {
    case "pi":
      await writePiProvider(origin.file, providerId, credential);
      return;
    case "codex":
      if (credential.type !== "oauth") return;
      await writeCodex(origin.file, credential);
      return;
    case "claude-file":
      if (credential.type !== "oauth") return;
      await writeClaudeFile(origin.file, credential);
      return;
    case "claude-keychain":
      if (credential.type !== "oauth") return;
      await writeClaudeKeychain(origin, credential);
      return;
    case "app":
      // A key typed into Settings does not change by itself.
      return;
    default: {
      const unreachable: never = origin;
      return unreachable;
    }
  }
}

async function writePiProvider(file: string, providerId: string, credential: Credential | undefined): Promise<void> {
  const current = await readJson(file);
  if (credential) current[providerId] = credential;
  else delete current[providerId];
  await writeJson(file, current);
}

async function writeCodex(file: string, credential: Credential & { readonly type: "oauth" }): Promise<void> {
  const current = await readJson(file);
  const tokens = isRecord(current.tokens) ? { ...current.tokens } : {};
  tokens.access_token = credential.access;
  tokens.refresh_token = credential.refresh;
  if (typeof credential.accountId === "string") tokens.account_id = credential.accountId;
  await writeJson(file, { ...current, tokens, last_refresh: new Date().toISOString() });
}

async function writeClaudeFile(file: string, credential: Credential & { readonly type: "oauth" }): Promise<void> {
  const current = await readJson(file);
  current.claudeAiOauth = claudeOauthRecord(current.claudeAiOauth, credential);
  await writeJson(file, current);
}

async function writeClaudeKeychain(
  origin: CredentialOrigin & { readonly kind: "claude-keychain" },
  credential: Credential & { readonly type: "oauth" },
): Promise<void> {
  const raw = isRecord(origin.raw) ? { ...origin.raw } : {};
  raw.claudeAiOauth = claudeOauthRecord(raw.claudeAiOauth, credential);
  origin.raw = raw;
  try {
    await run("security", [
      "add-generic-password",
      "-U",
      "-s",
      CLAUDE_KEYCHAIN_SERVICE,
      "-a",
      origin.account,
      "-w",
      JSON.stringify(raw),
    ]);
  } catch {
    throw new Error("Could not update the Claude Code keychain item");
  }
}

function claudeOauthRecord(current: unknown, credential: Credential & { readonly type: "oauth" }): Record<string, unknown> {
  const oauth = isRecord(current) ? { ...current } : {};
  oauth.accessToken = credential.access;
  oauth.refreshToken = credential.refresh;
  oauth.expiresAt = credential.expires;
  return oauth;
}

function jwtExpiry(token: string): number | undefined {
  const segment = token.split(".")[1];
  if (!segment) return undefined;
  try {
    const payload: unknown = JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
    if (!isRecord(payload)) return undefined;
    return expiryMillis(payload.exp);
  } catch {
    return undefined;
  }
}

function expiryMillis(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return value < 10_000_000_000 ? value * 1000 : value;
}

async function readJson(file: string): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function writeJson(file: string, value: Record<string, unknown>): Promise<void> {
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

function run(file: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 5_000, maxBuffer: 1_048_576 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout.trim());
    });
  });
}

function stringRecord(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value);
  if (!entries.every((entry) => typeof entry[1] === "string")) return undefined;
  return Object.fromEntries(entries) as Record<string, string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
