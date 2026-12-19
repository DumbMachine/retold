/**
 * The page's client for the models: /api/agent/models (providers, the processing models in order, the chat's
 * models), /api/agent/catalog (every model a provider offers), keys and the one-question test.
 */

export interface ModelFacts {
  readonly contextWindow: number;
  readonly reasoning: boolean;
  readonly images: boolean;
  readonly price?: { readonly input: number; readonly output: number };
}

export interface ModelRow {
  readonly value: string;
  readonly provider: string;
  readonly providerLabel: string;
  readonly label: string;
  readonly role: "processing" | "chat";
  /** api: the app calls the model. harness: a program on this Mac (Claude Code, Codex, Cursor) is run for it, with its tools off. */
  readonly route: "api" | "harness";
  readonly on: boolean;
  readonly rank?: number;
  readonly signIn: { readonly state: "ok" | "missing" | "broken"; readonly via?: string; readonly howTo?: string };
  readonly state: "answering" | "ready" | "resting" | "refused" | "off" | "signed-out" | "chat";
  readonly sentence: string;
  readonly until?: string;
  readonly activity: {
    readonly calls: number;
    readonly failed: number;
    readonly lastOkAt?: string;
    readonly lastFailAt?: string;
    readonly lastTrouble?: string;
    readonly averageSeconds?: number;
    readonly tokens: number;
    readonly dollars: number;
  };
  readonly facts?: ModelFacts;
}

export interface ProviderRow {
  readonly id: string;
  readonly label: string;
  readonly kind: "api" | "harness";
  readonly state: "ok" | "missing" | "broken";
  readonly via?: string;
  readonly source?: "app" | "machine" | "env" | "harness";
  readonly takesKey: boolean;
  readonly keySaved: boolean;
  readonly envVar?: string;
  readonly keyUrl?: string;
  readonly howTo: string;
  readonly common: boolean;
  readonly catalog: number;
  readonly chosen: number;
}

export interface ModelsReport {
  readonly models: readonly ModelRow[];
  readonly providers: readonly ProviderRow[];
  readonly chatDefault?: string;
  readonly chatDefaultChosen: boolean;
  readonly using?: string;
  readonly pinned?: string;
  readonly suggestions: readonly Suggestion[];
  readonly checkedAt: string;
  readonly since: string;
}

export interface Suggestion {
  readonly value: string;
  readonly label: string;
  readonly provider: string;
  readonly providerLabel: string;
  readonly route: "api" | "harness";
}

export interface CatalogModel {
  readonly value: string;
  readonly id: string;
  readonly name: string;
  readonly facts: ModelFacts;
  readonly inProcessing: boolean;
  readonly inChat: boolean;
  readonly suggested: boolean;
}

export interface Catalog {
  readonly provider: string;
  readonly label: string;
  readonly kind: "api" | "harness";
  readonly connected: boolean;
  readonly models: readonly CatalogModel[];
}

export interface ModelChange {
  readonly order?: readonly string[];
  readonly off?: readonly string[];
  readonly chat?: readonly string[];
  readonly chatDefault?: string | null;
}

export async function loadModels(): Promise<ModelsReport> {
  return report(await fetch("/api/agent/models"), "Could not read the models.");
}

export async function saveModels(input: ModelChange): Promise<ModelsReport> {
  return report(await fetch("/api/agent/models", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(input) }), "Could not save the models.");
}

export async function checkModels(): Promise<ModelsReport> {
  return report(await fetch("/api/agent/models/check", { method: "POST" }), "Could not check the sign-ins.");
}

export async function testModel(model: string): Promise<{ readonly ok: boolean; readonly sentence: string; readonly report: ModelsReport }> {
  const body = await json(await fetch("/api/agent/models/test", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ model }) }), "Could not try the model.");
  if (!isRecord(body) || typeof body.sentence !== "string" || !isReport(body.report)) throw new Error("Could not try the model.");
  return { ok: body.ok === true, sentence: body.sentence, report: body.report };
}

export async function loadCatalog(provider: string): Promise<Catalog> {
  const body = await json(await fetch(`/api/agent/catalog?provider=${encodeURIComponent(provider)}`), "Could not list the models.");
  if (!isRecord(body) || !Array.isArray(body.models)) throw new Error("Could not list the models.");
  return body as unknown as Catalog;
}

/** Keeps a key for a provider, or forgets it with undefined. */
export async function saveKey(provider: string, key: string | undefined): Promise<{ readonly sentence: string; readonly report: ModelsReport }> {
  const address = `/api/agent/providers/${encodeURIComponent(provider)}/key`;
  const response = key === undefined ? await fetch(address, { method: "DELETE" }) : await fetch(address, { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ key }) });
  const body = await json(response, "Could not keep the key.");
  if (!isRecord(body) || typeof body.sentence !== "string" || !isReport(body.report)) throw new Error("Could not keep the key.");
  return { sentence: body.sentence, report: body.report };
}

const JSON_HEADERS = { "content-type": "application/json" };

async function json(response: Response, fallback: string): Promise<unknown> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(fallback);
  }
  if (!response.ok) throw new Error(isRecord(body) && typeof body.error === "string" ? body.error : fallback);
  return body;
}

async function report(response: Response, fallback: string): Promise<ModelsReport> {
  const body = await json(response, fallback);
  if (!isReport(body)) throw new Error(fallback);
  return body;
}

function isReport(value: unknown): value is ModelsReport {
  return isRecord(value) && Array.isArray(value.models) && Array.isArray(value.providers);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
