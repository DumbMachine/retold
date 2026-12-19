/**
 * The models, for Settings and for the model_settings tool.
 *
 * Three things are set here. Providers: every one the app can connect to, whether it is signed in on this machine
 * and from where, and a key the reader can paste for it. Processing: the models that write the issue, the books,
 * the stories and the visuals, in the order they are asked, each on or off. Chat: the model a new chat starts on,
 * and more models the chat offers. Every model of a connected provider's catalog can be browsed and added.
 *
 *   GET    /api/agent/models                  the report
 *   PUT    /api/agent/models                  { order?, off?, chat?, chatDefault? }
 *   POST   /api/agent/models/check            reads the sign-ins again and forgets past failures, then the report
 *   POST   /api/agent/models/test             { model }: asks it one short question
 *   GET    /api/agent/catalog?provider=        the provider's models, with which are in the reader's lists
 *   PUT    /api/agent/providers/{id}/key      { key }: keeps a key for the provider; DELETE forgets it
 */
import { arrangeModels, canAsk, clearModelTrouble, defaultCap, modelHealth, modelStatus, openAgent, rescanModels, testModel, type AgentRuntime } from "./agent.ts";
import { isHarness } from "./harness.ts";
import { howToSignIn, knownModels, modelLabel, pinnedModel, providerInfo, providerInfos, providerLabel, saveProviderKey, savedKeyProviders, suggestedModels, type SignIn } from "./installedAuth.ts";
import { activityOf, activitySince, type ModelActivity } from "./model-activity.ts";
import { choiceOf, processingList, readModelOrder, writeModelOrder, type ModelOrder } from "./model-order.ts";

export interface ModelRow {
  /** provider/model */
  readonly value: string;
  readonly provider: string;
  readonly providerLabel: string;
  readonly label: string;
  /** processing: in the processing list. chat: offered in the chat only. */
  readonly role: "processing" | "chat";
  /** api: the app calls the model. harness: a program on this Mac is run for it, with its tools off; it is never offered in the chat. */
  readonly route: "api" | "harness";
  /** Asked for processing. A model that cannot be asked is never on. */
  readonly on: boolean;
  /** Its place among the processing models that are on, from 1. */
  readonly rank?: number;
  readonly signIn: { readonly state: SignIn["state"]; readonly via?: string; readonly howTo?: string };
  /**
   * answering: it gave the last answer. ready: it is on and nothing is wrong. resting: it failed a moment ago and is
   * left alone until `until`. refused: the account cannot use it. off: not asked. signed-out: its provider is not connected.
   * chat: offered in the chat and nothing is wrong.
   */
  readonly state: "answering" | "ready" | "resting" | "refused" | "off" | "signed-out" | "chat";
  /** One plain sentence about the state. */
  readonly sentence: string;
  readonly until?: string;
  readonly activity: ModelActivity;
  readonly facts?: ModelFacts;
}

/** What the catalog says about a model. */
export interface ModelFacts {
  readonly contextWindow: number;
  readonly reasoning: boolean;
  readonly images: boolean;
  /** Dollars per million tokens in and out, when the catalog knows them. */
  readonly price?: { readonly input: number; readonly output: number };
}

export interface ProviderRow {
  readonly id: string;
  readonly label: string;
  readonly kind: "api" | "harness";
  readonly state: SignIn["state"];
  readonly via?: string;
  readonly source?: SignIn["source"];
  readonly takesKey: boolean;
  /** A key typed into Settings is kept for it. */
  readonly keySaved: boolean;
  readonly envVar?: string;
  readonly keyUrl?: string;
  readonly howTo: string;
  readonly common: boolean;
  /** Models in its catalog. */
  readonly catalog: number;
  /** Of them, in the reader's lists. */
  readonly chosen: number;
}

export interface ModelsReport {
  /** The processing models, in order, then the chat-only ones. */
  readonly models: readonly ModelRow[];
  readonly providers: readonly ProviderRow[];
  /** The model a new chat starts on. */
  readonly chatDefault?: string;
  /** Whether the reader chose that, or it follows the processing model that answers. */
  readonly chatDefaultChosen: boolean;
  /** The model that answered last, provider/model. */
  readonly using?: string;
  /** HELLO_MODEL, when it puts a model first whatever the order says. */
  readonly pinned?: string;
  /** A few routes from connected providers that are in neither list, best first, to add with one press. */
  readonly suggestions: readonly Suggestion[];
  readonly checkedAt: string;
  /** When the counts in `activity` start. */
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
  /** One of the few the provider offers first. */
  readonly suggested: boolean;
}

export interface Catalog {
  readonly provider: string;
  readonly label: string;
  readonly kind: "api" | "harness";
  readonly connected: boolean;
  readonly models: readonly CatalogModel[];
}

type Choice = { readonly provider: string; readonly modelId: string };
const nameOf = (choice: Choice) => `${choice.provider}/${choice.modelId}`;

export class ModelSettingsError extends Error {}

export async function modelsReport(): Promise<ModelsReport> {
  return reportFor(await openAgent());
}

/** The processing list as Settings shows it. Before the reader arranges it, the app's own models from unconnected providers are left out. */
function shownProcessing(runtime: AgentRuntime, saved: ModelOrder): Choice[] {
  const pinned = pinnedModel();
  let list = processingList(knownModels(), saved);
  if (pinned && !list.some((choice) => nameOf(choice) === nameOf(pinned))) list = [pinned, ...list];
  return saved.chosen ? list : defaultCap(list.filter((choice) => canAsk(runtime, choice)), false);
}

function shownChat(saved: ModelOrder, processing: readonly Choice[]): Choice[] {
  const inProcessing = new Set(processing.map(nameOf));
  return (saved.chat ?? []).map(choiceOf).filter((choice): choice is Choice => choice !== undefined && !inProcessing.has(nameOf(choice)));
}

function factsOf(runtime: AgentRuntime, choice: Choice): ModelFacts | undefined {
  const model = runtime.models.getModel(choice.provider, choice.modelId);
  if (!model) return undefined;
  const cost = model.cost;
  return {
    contextWindow: model.contextWindow,
    reasoning: model.reasoning,
    images: model.input.includes("image"),
    ...(cost && (cost.input > 0 || cost.output > 0) ? { price: { input: cost.input, output: cost.output } } : {}),
  };
}

async function reportFor(runtime: AgentRuntime): Promise<ModelsReport> {
  const saved = await readModelOrder();
  const pinned = pinnedModel();
  const status = modelStatus();
  const using = status.state === "ok" ? status.using : undefined;
  const asked = runtime.faux ? [] : runtime.choices.map(nameOf);
  const signIns = new Map(runtime.signIns.map((signIn) => [signIn.provider, signIn]));
  const keys = await savedKeyProviders();
  const now = Date.now();
  const processing = shownProcessing(runtime, saved);
  const chat = shownChat(saved, processing);

  const row = (choice: Choice, role: ModelRow["role"]): ModelRow => {
    const value = nameOf(choice);
    const signIn = signIns.get(choice.provider) ?? { provider: choice.provider, state: "missing" as const };
    const rank = asked.indexOf(value);
    const on = role === "processing" && rank >= 0;
    const health = modelHealth(value, now);
    const facts = factsOf(runtime, choice);
    const base = {
      value,
      provider: choice.provider,
      providerLabel: providerLabel(choice.provider),
      label: modelLabel(choice.modelId, runtime.models.getModel(choice.provider, choice.modelId)?.name),
      role,
      route: isHarness(choice.provider) ? "harness" : "api",
      on,
      ...(on ? { rank: rank + 1 } : {}),
      signIn: {
        state: signIn.state,
        ...(signIn.via ? { via: signIn.via } : {}),
        ...(signIn.state === "ok" ? {} : { howTo: signIn.state === "missing" ? howToSignIn(choice.provider) : "The sign-in on this Mac could not be used. Sign in again, then press Check again." }),
      },
      activity: activityOf(value),
      ...(facts ? { facts } : {}),
    } satisfies Omit<ModelRow, "state" | "sentence">;
    if (!facts) return { ...base, state: "signed-out", sentence: `${providerLabel(choice.provider)} does not list this model any more.` };
    if (!runtime.usable.has(choice.provider)) return { ...base, state: "signed-out", sentence: signIn.state === "broken" ? "Its sign-in could not be used." : `Connect ${providerLabel(choice.provider)} to use it.` };
    if (health.state === "refused") return { ...base, state: "refused", sentence: "This account cannot use it, so it is not asked again until you check again." };
    if (health.state === "resting") {
      const trouble = base.activity.lastTrouble ?? "It did not answer.";
      return { ...base, state: "resting", until: new Date(health.until).toISOString(), sentence: `${trouble} ${role === "processing" ? "The next one is asked" : "It rests"} until ${clock(health.until)}.` };
    }
    if (role === "chat") return { ...base, state: "chat", sentence: "Offered in the chat." };
    if (!on) return { ...base, state: "off", sentence: "Off. It is not asked for processing, and the chat still offers it." };
    if (value === using) return { ...base, state: "answering", sentence: "Answering." };
    return { ...base, state: "ready", sentence: rank === 0 ? "Asked first." : "Asked when the ones above it cannot answer." };
  };

  const chosenByProvider = new Map<string, number>();
  for (const choice of [...processing, ...chat]) chosenByProvider.set(choice.provider, (chosenByProvider.get(choice.provider) ?? 0) + 1);
  const providers = providerInfos().map((info): ProviderRow => {
    const signIn = signIns.get(info.id);
    const state = signIn?.state ?? "missing";
    return {
      id: info.id,
      label: info.label,
      kind: info.kind,
      state,
      ...(signIn?.via ? { via: signIn.via } : {}),
      ...(signIn?.source ? { source: signIn.source } : {}),
      takesKey: info.takesKey,
      keySaved: keys.has(info.id),
      ...(info.envVar ? { envVar: info.envVar } : {}),
      ...(info.keyUrl ? { keyUrl: info.keyUrl } : {}),
      howTo: state === "broken" ? "The sign-in on this Mac could not be used. Sign in again or paste a key." : howToSignIn(info.id),
      common: info.common,
      catalog: runtime.models.getModels(info.id).length,
      chosen: chosenByProvider.get(info.id) ?? 0,
    };
  });

  const chatStart = runtime.faux ? undefined : (runtime.chatDefault ?? runtime.choices[0]);
  return {
    models: [...processing.map((choice) => row(choice, "processing")), ...chat.map((choice) => row(choice, "chat"))],
    providers,
    ...(chatStart ? { chatDefault: nameOf(chatStart) } : {}),
    chatDefaultChosen: runtime.chatDefault !== undefined,
    ...(using ? { using } : {}),
    ...(pinned ? { pinned: nameOf(pinned) } : {}),
    suggestions: suggestionsFor(runtime, [...processing, ...chat]),
    checkedAt: new Date(runtime.checkedAt).toISOString(),
    since: activitySince(),
  };
}

/**
 * The routes worth adding next: the app's own default routes that can be asked first, then each connected provider's
 * first suggested model, leaving out what is already listed. Four at most, one per provider and route.
 */
function suggestionsFor(runtime: AgentRuntime, listed: readonly Choice[]): Suggestion[] {
  const taken = new Set(listed.map(nameOf));
  const providersTaken = new Set(listed.map((choice) => choice.provider));
  const candidates: Choice[] = [...knownModels()];
  for (const info of providerInfos()) {
    if (!runtime.usable.has(info.id)) continue;
    for (const modelId of suggestedModels(info.id, runtime.models.getModels(info.id), 1)) candidates.push({ provider: info.id, modelId });
  }
  const out: Suggestion[] = [];
  const seenProvider = new Set<string>();
  for (const choice of candidates) {
    if (out.length >= 4) break;
    const value = nameOf(choice);
    if (taken.has(value) || seenProvider.has(choice.provider) || providersTaken.has(choice.provider) || !canAsk(runtime, choice)) continue;
    seenProvider.add(choice.provider);
    out.push({
      value,
      label: modelLabel(choice.modelId, runtime.models.getModel(choice.provider, choice.modelId)?.name),
      provider: choice.provider,
      providerLabel: providerLabel(choice.provider),
      route: isHarness(choice.provider) ? "harness" : "api",
    });
  }
  return out;
}

/**
 * Saves the processing list, the models turned off, the chat's models and its default, and puts them into the
 * running agent at once. A model the catalog does not know is refused. While any model can be asked, one processing
 * model that can be asked stays on.
 */
export async function saveModels(input: {
  readonly order?: readonly string[];
  readonly off?: readonly string[];
  readonly chat?: readonly string[];
  /** provider/model, or null to follow the processing model again. */
  readonly chatDefault?: string | null;
}): Promise<ModelsReport> {
  const runtime = await openAgent();
  const current = await readModelOrder();
  const known = (name: string) => {
    const choice = choiceOf(name);
    return choice !== undefined && runtime.models.getModel(choice.provider, choice.modelId) !== undefined;
  };
  const unknown = [...(input.order ?? []), ...(input.chat ?? []), ...(input.chatDefault ? [input.chatDefault] : [])].find((name) => !known(name));
  if (unknown) throw new ModelSettingsError(`No provider lists ${unknown}.`);
  const harnessInChat = [...(input.chat ?? []), ...(input.chatDefault ? [input.chatDefault] : [])].find((name) => isHarness(choiceOf(name)?.provider ?? ""));
  if (harnessInChat) throw new ModelSettingsError(`${providerLabel(choiceOf(harnessInChat)?.provider ?? "")} runs with its tools off, so the chat cannot use it. It can do the processing.`);

  const order = input.order ? [...new Set(input.order)] : current.chosen ? current.order : shownProcessing(runtime, current).map(nameOf);
  const off = (input.off ?? current.off).filter((name) => order.includes(name));
  const chat = (input.chat ?? current.chat ?? []).filter((name) => !order.includes(name));
  const chatDefault = input.chatDefault === null ? undefined : (input.chatDefault ?? current.chatDefault);
  if (chatDefault && !order.includes(chatDefault) && !chat.includes(chatDefault)) chat.push(chatDefault);

  const anyAskable = [...order, ...chat].some((name) => {
    const choice = choiceOf(name);
    return choice !== undefined && canAsk(runtime, choice);
  });
  const processingOn = order.filter((name) => !off.includes(name)).some((name) => {
    const choice = choiceOf(name);
    return choice !== undefined && canAsk(runtime, choice);
  });
  if (runtime.usable.size > 0 && order.length === 0) throw new ModelSettingsError("Keep one model for processing. Stories and the issue need one to answer.");
  if (anyAskable && !processingOn) throw new ModelSettingsError("Keep one connected model on for processing. Stories and the issue need one to answer.");

  await writeModelOrder({ order, off, chosen: true, chat, ...(chatDefault ? { chatDefault } : {}) });
  await arrangeModels(runtime);
  return reportFor(runtime);
}

/** Check again: reads the sign-ins on this machine again and forgets which models failed. */
export async function checkModels(): Promise<ModelsReport> {
  const runtime = await openAgent();
  clearModelTrouble();
  await rescanModels(runtime);
  return reportFor(runtime);
}

/** Asks one model one short question and says how it went. */
export async function tryModel(name: string): Promise<{ readonly ok: boolean; readonly sentence: string; readonly report: ModelsReport }> {
  const runtime = await openAgent();
  const choice = choiceOf(name);
  if (!choice) throw new ModelSettingsError("Name a model as provider/model.");
  const result = await testModel(runtime, choice);
  const label = modelLabel(choice.modelId, runtime.models.getModel(choice.provider, choice.modelId)?.name);
  return {
    ok: result.ok,
    sentence: result.ok ? `${label} answered in ${result.seconds} sec.` : `${label} did not answer. ${result.trouble}`,
    report: await reportFor(runtime),
  };
}

/** A provider's whole catalog, newest-looking names first within what the provider lists, with which models are already in use. */
export async function catalogOf(provider: string): Promise<Catalog> {
  const runtime = await openAgent();
  const info = providerInfo(provider);
  if (!info) throw new ModelSettingsError("The app does not know that provider.");
  const saved = await readModelOrder();
  const processing = new Set(shownProcessing(runtime, saved).map(nameOf));
  const chat = new Set(saved.chat ?? []);
  const suggested = new Set(suggestedModels(provider, runtime.models.getModels(provider)));
  const models = runtime.models.getModels(provider).map((model): CatalogModel => {
    const value = `${provider}/${model.id}`;
    return {
      value,
      id: model.id,
      name: model.name || model.id,
      facts: factsOf(runtime, { provider, modelId: model.id }) ?? { contextWindow: model.contextWindow, reasoning: model.reasoning, images: false },
      inProcessing: processing.has(value),
      inChat: chat.has(value),
      suggested: suggested.has(model.id),
    };
  });
  return { provider, label: info.label, kind: info.kind, connected: runtime.usable.has(provider), models };
}

/** Keeps or forgets the reader's key for a provider, reads the sign-ins again, and says whether it connected. */
export async function setProviderKey(provider: string, key: string | undefined): Promise<{ readonly sentence: string; readonly report: ModelsReport }> {
  const info = providerInfo(provider);
  if (!info) throw new ModelSettingsError("The app does not know that provider.");
  if (!info.takesKey) throw new ModelSettingsError(`${info.label} connects through its own sign-in, not a key.`);
  if (key !== undefined && key.trim().length < 8) throw new ModelSettingsError("That does not look like a key.");
  try {
    await saveProviderKey(provider, key);
  } catch (error: unknown) {
    throw new ModelSettingsError(error instanceof Error ? error.message : "Could not keep the key.");
  }
  const runtime = await openAgent();
  clearModelTrouble();
  await rescanModels(runtime);
  const report = await reportFor(runtime);
  const row = report.providers.find((item) => item.id === provider);
  const sentence =
    key === undefined
      ? row?.state === "ok"
        ? `Forgot the key. ${info.label} still connects through ${row.via ?? "another sign-in"}.`
        : `Forgot the key for ${info.label}.`
      : row?.state === "ok"
        ? `${info.label} is connected. Choose its models below.`
        : `Kept the key, but ${info.label} could not use it.`;
  return { sentence, report };
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}
