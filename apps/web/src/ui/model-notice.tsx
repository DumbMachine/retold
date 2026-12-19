/**
 * ModelNotice: the ONE way the app says that the model which writes for it cannot be reached just now.
 * Every page that shows something the model has not made yet uses this and no other wording.
 *
 *   <ModelNotice what="Today's issue" />                       // nothing when the model is answering
 *   <ModelNotice what="This book" onRetry={() => resumeWork(id)} />
 *
 * It reads `model` from GET /api/status: { state: "ok" | "limited" | "signed-out" | "unknown", reason?, retryAt? }.
 * The program's `reason` is one plain sentence and is shown as it is. "unknown", and a program that does not
 * send `model`, are taken to be answering.
 *
 * Props: what? (the thing waiting on it: "Today's issue", "This book"), said? (one plain sentence that takes the
 * place of the model's own reason, for a page where what the reader gets meanwhile matters more than why:
 * "Couldn't retell this yet, so it plays in the original words for now."; when to try again is still added),
 * onRetry? (called by Try again, after which the status is read again), short? (for a header's action row, just
 * before play: the napping Reader, `said` alone, and Try again as a button; the full sentence is its tooltip), className?.
 * useModel() gives { state, message?, retryAt?, ok } to a page that must choose what to promise.
 */
import { cn } from "cn";
import { useEffect, useId, useState, useSyncExternalStore } from "react";

import { RotateCw } from "lucide-react";

import { Agent } from "./cast";
import { IconButton } from "./menu";

export interface ModelState {
  readonly state: "ok" | "limited" | "signed-out" | "down";
  readonly message?: string;
  readonly retryAt?: number;
}

const OK: ModelState = { state: "ok" };
let current: ModelState = OK;
let watchers = 0;
let timer = 0;
const listeners = new Set<() => void>();

function modelFrom(value: unknown): ModelState {
  if (typeof value !== "object" || value === null) return OK;
  const record = value as Record<string, unknown>;
  const raw = record.state;
  const state = raw === "limited" || raw === "signed-out" || raw === "down" ? raw : raw === "signedOut" || raw === "none" ? "signed-out" : raw === "unavailable" || raw === "error" ? "down" : "ok";
  return {
    state,
    ...(typeof record.reason === "string" && record.reason ? { message: record.reason } : typeof record.message === "string" && record.message ? { message: record.message } : {}),
    ...(typeof record.retryAt === "number" && Number.isFinite(record.retryAt) ? { retryAt: record.retryAt } : {}),
  };
}

async function pull(): Promise<void> {
  try {
    const response = await fetch("/api/status", { cache: "no-store" });
    const body = (await response.json()) as { model?: unknown };
    const next = modelFrom(body.model);
    if (next.state !== current.state || next.retryAt !== current.retryAt || next.message !== current.message) {
      current = next;
      for (const listener of listeners) listener();
    }
  } catch {
    // The shell already says when the program itself is not running.
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  watchers += 1;
  if (watchers === 1) {
    void pull();
    timer = window.setInterval(() => void pull(), 15_000);
  }
  return () => {
    listeners.delete(listener);
    watchers -= 1;
    if (watchers === 0) window.clearInterval(timer);
  };
}

export function useModel(): ModelState & { readonly ok: boolean } {
  const model = useSyncExternalStore(subscribe, () => current);
  return { ...model, ok: model.state === "ok" };
}

/** The one sentence. Exported so a row that has no room for the notice can still say the same words. */
export function modelSentence(model: ModelState, what?: string): string {
  const subject = what ? `${what} is waiting: ` : "";
  if (model.message) {
    const said = /again|minute/.test(model.message) || !model.retryAt ? model.message : `${model.message.replace(/\s+$/, "")} ${retryWords(model.retryAt)}`;
    return what ? `${what} is waiting. ${said}` : said;
  }
  if (model.state === "signed-out") return `${subject}no model is signed in, so nothing new can be written.`;
  const why = model.state === "limited" ? "the model has reached its usage limit" : "the model is not answering";
  return `${subject}${why}. ${retryWords(model.retryAt)}`;
}

function retryWords(retryAt: number | undefined): string {
  if (!retryAt) return "It is tried again by itself.";
  const minutes = Math.max(1, Math.round((retryAt - Date.now()) / 60_000));
  return `It is tried again by itself in about ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

export function ModelNotice({ what, said, short, onRetry, className }: { readonly what?: string; readonly said?: string; readonly short?: boolean; readonly onRetry?: () => void | Promise<unknown>; readonly className?: string }) {
  const model = useModel();
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(0);
  const [why, setWhy] = useState(false);
  const tipId = useId();
  // The countdown is said in minutes, so a minute is often enough to say it again.
  const [, tick] = useState(0);
  useEffect(() => {
    if (model.ok) return;
    const id = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(id);
  }, [model.ok]);
  // The short form is shown whenever its page says something waits, even while the status says the model answers.
  if (model.ok && !short) return null;
  const sentence = said ? `${said} ${model.state === "signed-out" ? "Sign in a model in Settings to have it retold." : retryWords(model.retryAt).replace("It is tried again by itself", "It tries again by itself")}` : modelSentence(model, what);
  const text = sentence.charAt(0).toUpperCase() + sentence.slice(1);
  const can = Boolean(onRetry) && model.state !== "signed-out";
  // A press always answers: "Trying…", then either the notice goes (the model answered) or it says it was just tried.
  const justTried = tried > 0 && Date.now() - tried < 60_000;
  function press(): void {
    if (!onRetry || busy) return;
    setBusy(true);
    void Promise.resolve(onRetry())
      .catch(() => undefined)
      .then(() => pull())
      .finally(() => {
        setBusy(false);
        setTried(Date.now());
      });
  }
  if (short) {
    // Why, in two sentences: what happened, and when it is tried again. The model's own reason stays out of it.
    const full = `${said && /original/i.test(said) ? "Couldn't retell this yet, so you're hearing the original words." : "Couldn't retell this yet."} ${model.state === "signed-out" ? "Sign in a model in Settings to have it retold." : retryWords(model.retryAt)}`;
    return (
      <span data-ui="model-notice" role="status" className={cn("t-meta flex w-full min-w-0 items-center gap-2.5 text-[0.875rem]", className)}>
        <Agent who="reader" mood={busy ? "working" : "asleep"} size={30} />
        {/* Hover, focus or a tap opens why: nothing appears only on hover. */}
        <span className="group relative min-w-0">
          <button type="button" aria-expanded={why} aria-describedby={`${tipId}`} className="flex min-w-0 items-center gap-1.5 font-semibold" onClick={() => setWhy(!why)} onBlur={() => setWhy(false)}>
            <span aria-hidden className="grid size-[1.125rem] shrink-0 place-items-center rounded-full bg-destructive text-[0.75rem] leading-none font-black text-white">!</span>
            <span className="min-w-0 truncate">{busy ? "Trying…" : justTried ? "Tried just now" : (said ?? "Waiting for the model")}</span>
          </button>
          <span
            id={tipId}
            role="tooltip"
            className={cn(
              "card-line pointer-events-none absolute top-full left-0 z-30 mt-2 w-72 max-w-[80vw] rounded-xl bg-card p-3 text-[0.8125rem] leading-snug font-semibold text-foreground opacity-0 transition-opacity group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100",
              why && "opacity-100",
            )}
          >
            {full}
          </span>
        </span>
        {can ? (
          // Icon only, at the far right beside play: Try again is its name for a screen reader and its tooltip.
          <IconButton label="Try again" disabled={busy} className="ml-auto" onPress={press}>
            <RotateCw className={cn("size-5", busy && "animate-spin")} />
          </IconButton>
        ) : null}
      </span>
    );
  }
  // One quiet line, never a block: the page it sits on is about something else.
  return (
    <p data-ui="model-notice" role="status" className={cn("t-meta flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.8125rem]", className)}>
      {/* The voice naps while the model is away. */}
      <Agent who="reader" mood={busy ? "working" : "asleep"} size={26} />
      <span>{busy ? "Trying…" : justTried ? `Tried just now. ${text}` : text}</span>
      {can && !busy ? (
        <button type="button" className="font-extrabold tracking-wide text-pen-ink uppercase" onClick={press}>
          Try again
        </button>
      ) : null}
    </p>
  );
}
