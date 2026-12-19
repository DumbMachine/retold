/**
 * The reader's choice of models, from Settings.
 *
 *   order        the processing models, first asked first: they write the issue, the books, the stories and the visuals
 *   off          processing models kept in the list but not asked
 *   chosen       true once the reader has arranged the list: then it is exactly `order`. Before that, the app's
 *                own models follow the ones `order` names, so a model signed in later still joins.
 *   chat         models offered in the Agent chat besides the processing ones
 *   chatDefault  the model a new chat starts on
 *
 * Kept in HELLO_AGENT_DIR/models.json, with each model named provider/model.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import { agentDirectory } from "./feeds.ts";

export interface ModelOrder {
  readonly order: readonly string[];
  readonly off: readonly string[];
  readonly chosen?: boolean;
  readonly chat?: readonly string[];
  readonly chatDefault?: string;
}

type Choice = { readonly provider: string; readonly modelId: string };
const nameOf = (choice: Choice) => `${choice.provider}/${choice.modelId}`;

function orderFile(): string {
  return path.join(agentDirectory(), "models.json");
}

export async function readModelOrder(): Promise<ModelOrder> {
  try {
    const parsed: unknown = JSON.parse(await readFile(orderFile(), "utf8"));
    if (typeof parsed !== "object" || parsed === null) return { order: [], off: [] };
    const record = parsed as Record<string, unknown>;
    const chatDefault = typeof record.chatDefault === "string" && isName(record.chatDefault) ? record.chatDefault : undefined;
    return {
      order: names(record.order),
      off: names(record.off),
      ...(record.chosen === true ? { chosen: true } : {}),
      chat: names(record.chat),
      ...(chatDefault ? { chatDefault } : {}),
    };
  } catch {
    return { order: [], off: [] };
  }
}

export async function writeModelOrder(next: ModelOrder): Promise<void> {
  const file = orderFile();
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  const body = {
    order: [...new Set(next.order)],
    off: [...new Set(next.off)],
    ...(next.chosen ? { chosen: true } : {}),
    chat: [...new Set(next.chat ?? [])],
    ...(next.chatDefault ? { chatDefault: next.chatDefault } : {}),
  };
  await writeFile(temporary, `${JSON.stringify(body, null, 2)}\n`);
  await rename(temporary, file);
}

/** provider/model as a choice. */
export function choiceOf(name: string): Choice | undefined {
  const slash = name.indexOf("/");
  if (slash <= 0 || slash === name.length - 1) return undefined;
  return { provider: name.slice(0, slash), modelId: name.slice(slash + 1) };
}

/** The processing list, on and off, in order: exactly what the reader chose, or the app's own models arranged by `order`. */
export function processingList<T extends Choice>(defaults: readonly T[], saved: ModelOrder): Choice[] {
  if (saved.chosen) return saved.order.map(choiceOf).filter((choice): choice is Choice => choice !== undefined);
  return arrange(defaults, saved);
}

/** Every model in the order to ask: the ones the file names first, in its order, then the rest as given. Off ones stay in, marked by `isOn`. */
export function arrange<T extends Choice>(choices: readonly T[], saved: ModelOrder, pinned?: Choice): T[] {
  const rank = new Map(saved.order.map((name, index) => [name, index]));
  const sorted = choices
    .map((choice, index) => ({ choice, index }))
    .sort((left, right) => (rank.get(nameOf(left.choice)) ?? saved.order.length + left.index) - (rank.get(nameOf(right.choice)) ?? saved.order.length + right.index))
    .map((entry) => entry.choice);
  if (!pinned) return sorted;
  const at = sorted.findIndex((choice) => nameOf(choice) === nameOf(pinned));
  if (at <= 0) return sorted;
  const [first] = sorted.splice(at, 1);
  return first ? [first, ...sorted] : sorted;
}

/** The models to ask, in order, leaving out the ones turned off. With every one off, the first is kept: something must answer. */
export function askable<T extends Choice>(choices: readonly T[], saved: ModelOrder, pinned?: Choice): T[] {
  const arranged = arrange(choices, saved, pinned);
  const off = new Set(saved.off);
  const on = arranged.filter((choice) => !off.has(nameOf(choice)) || (pinned !== undefined && nameOf(choice) === nameOf(pinned)));
  return on.length > 0 ? on : arranged.slice(0, 1);
}

function isName(value: string): boolean {
  return /^[^/\s]+\/\S+$/.test(value);
}

function names(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && isName(item)) : [];
}
