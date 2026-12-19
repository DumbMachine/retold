import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";

import { PromptInput, type PromptModel } from "@/components/agents/prompt-input";
import { modelTitle, providerFromModel, ProviderIcon } from "@/components/chat/provider-icon";
import type { AgentModel } from "@/chats";

const MESSAGE_LIMIT = 8_000;
const HISTORY_LIMIT = 50;

export function ChatComposer({
  models,
  model,
  onModelChange,
  loading = false,
  streaming = false,
  onStop,
  disabled = false,
  autoFocus = false,
  placeholder = "Message…",
  historyKey,
  onSubmit,
}: {
  models: readonly AgentModel[];
  model: string | undefined;
  onModelChange: (model: string) => void;
  loading?: boolean;
  streaming?: boolean;
  onStop?: () => void;
  disabled?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  historyKey: string;
  onSubmit: (value: string, model: string | undefined) => void;
}) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const historyRef = useRef<string[]>([]);
  const savedRef = useRef("");
  const caretRef = useRef(false);
  const [draft, setDraft] = useState(takeDraft);
  const [recall, setRecall] = useState(0);
  // Listed by provider, in the order Settings keeps them, each under its provider's name once there is more than one.
  const groups = [...new Set(models.map((option) => option.providerLabel ?? providerFromModel(option.value)))];
  const promptModels: PromptModel[] = groups.flatMap((group) =>
    models
      .filter((option) => (option.providerLabel ?? providerFromModel(option.value)) === group)
      .map((option) => ({
        value: option.value,
        label: option.name ?? modelTitle(option.label),
        icon: <ProviderIcon provider={providerFromModel(option.value)} />,
        ...(groups.length > 1 ? { group } : {}),
      })),
  );
  const length = draft.trim().length;
  const tooLong = length > MESSAGE_LIMIT;
  const busy = loading || streaming;

  const firstKey = useRef(historyKey);
  useEffect(() => {
    historyRef.current = readHistory(historyKey);
    // Words another page left for this box are kept when it first opens. Moving to another conversation clears it.
    if (firstKey.current !== historyKey) setDraft("");
    firstKey.current = historyKey;
    setRecall(0);
  }, [historyKey]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input || !caretRef.current) return;
    caretRef.current = false;
    const offset = input.value.length;
    input.setSelectionRange(offset, offset);
  }, [draft]);

  function remembered(): string | undefined {
    if (recall === 0) return undefined;
    return historyRef.current[historyRef.current.length - recall];
  }

  function onValueChange(next: string) {
    if (recall !== 0 && next !== remembered()) setRecall(0);
    setDraft(next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    const input = event.currentTarget;
    const start = input.selectionStart ?? 0;
    const end = input.selectionEnd ?? 0;
    if (start !== end) return;
    const current = remembered();
    const browsing = current !== undefined && draft === current;
    if (draft !== "" && !browsing) return;

    if (event.key === "ArrowUp") {
      const insidePrompt = draft.slice(0, start).includes("\n") || (draft !== "" && start !== 0);
      if (insidePrompt && !(browsing && !draft.includes("\n"))) return;
      const next = historyRef.current[historyRef.current.length - (recall + 1)];
      if (next === undefined) return;
      event.preventDefault();
      if (recall === 0) savedRef.current = draft;
      caretRef.current = true;
      setRecall(recall + 1);
      setDraft(next);
      return;
    }

    if (!browsing) return;
    if (draft.includes("\n") && (draft.slice(start).includes("\n") || start !== draft.length)) return;
    event.preventDefault();
    const nextRecall = recall - 1;
    caretRef.current = true;
    setRecall(nextRecall);
    setDraft(nextRecall === 0 ? savedRef.current : (historyRef.current[historyRef.current.length - nextRecall] ?? ""));
  }

  return (
    <div>
      {tooLong ? <p className="mb-2 px-1 text-sm text-destructive">That message is too long. Shorten it before sending.</p> : null}
      {length > MESSAGE_LIMIT * 0.9 ? (
        <p className="mb-1 px-1 text-right text-xs text-muted-foreground tabular-nums">
          {length.toLocaleString()}/{MESSAGE_LIMIT.toLocaleString()}
        </p>
      ) : null}
      <PromptInput
        inputRef={inputRef}
        value={draft}
        onValueChange={onValueChange}
        onKeyDown={onKeyDown}
        models={promptModels}
        model={model}
        onModelChange={onModelChange}
        loading={busy}
        onStop={streaming ? onStop : undefined}
        submitDisabled={tooLong}
        disabled={disabled}
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label={placeholder}
        minRows={1}
        maxRows={8}
        className="rounded-2xl border-2 border-line bg-card shadow-[0_4px_0_var(--line)] focus-within:border-pen-line"
        onSubmit={(value, selected) => {
          if (value.length > MESSAGE_LIMIT) return;
          const history = historyRef.current;
          const next = history[history.length - 1] === value ? history : [...history, value].slice(-HISTORY_LIMIT);
          historyRef.current = next;
          writeHistory(historyKey, next);
          setRecall(0);
          setDraft("");
          onSubmit(value, selected);
        }}
      />
    </div>
  );
}

function readHistory(key: string): string[] {
  try {
    const raw = sessionStorage.getItem(storageKey(key));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === "string")) return [];
    return parsed.slice(-HISTORY_LIMIT);
  } catch {
    return [];
  }
}

function writeHistory(key: string, history: readonly string[]) {
  try {
    sessionStorage.setItem(storageKey(key), JSON.stringify(history));
  } catch {
    // A private window can refuse storage. Recall still works until the page closes.
  }
}

function storageKey(key: string): string {
  return `hello-prompt-history:${key}`;
}

export const EDITOR_DRAFT_KEY = "hello.editor.draft";

/** Words another page left for the agent's box. They are used once. */
function takeDraft(): string {
  try {
    const left = sessionStorage.getItem(EDITOR_DRAFT_KEY) ?? "";
    sessionStorage.removeItem(EDITOR_DRAFT_KEY);
    return left;
  } catch {
    return "";
  }
}
