import { ChevronRight, SlidersHorizontal, Sparkles, SquarePen } from "lucide-react";
import { useEffect, useState } from "react";

import { ChatPage } from "@/chat-page";
import { ChatComposer } from "@/components/chat/composer";
import { createChat, loadChats, loadModels, type AgentModel } from "@/chats";
import { EDITOR_DRAFT_KEY } from "@/components/chat/composer";
import { go, navigate } from "@/router";
import { RootActions } from "@/root-actions";
import { InlineNotice, ModelNotice, TopBar } from "@/ui";

const CHAT_KEY = "hello.editor.chat";

const STARTERS: readonly { readonly label: string; readonly say: string }[] = [
  { label: "Make me a five-part playlist that teaches cold calling", say: "Make me a five-part playlist that teaches cold calling. Write each part for the ear and add it to a new playlist." },
  { label: "Follow the best sources on a subject", say: "Find and follow the best sources on " },
  { label: "Tell stories shorter", say: "Tell stories shorter: under a minute each, numbers first." },
  { label: "What's in today's issue?", say: "What is in today's issue, and why were those stories picked?" },
];

/**
 * The agent: one conversation. It follows and unfollows feeds, makes playlists and writes what goes in them,
 * adds links to the library, and changes how stories are told. A starter that ends mid-sentence is put in
 * the box for the reader to finish; a whole one is sent.
 */
export function EditorPage({ onLibrary }: { readonly onLibrary: () => void }) {
  const [id, setId] = useState<number | null>(() => readChat());
  const [checked, setChecked] = useState(false);
  const [models, setModels] = useState<readonly AgentModel[]>([]);
  const [model, setModel] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ readonly text: string; readonly tick: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadChats()
      .then((chats) => {
        if (cancelled) return;
        setId((current) => (current !== null && chats.some((chat) => chat.id === current) ? current : null));
        setChecked(true);
      })
      .catch(() => {
        if (!cancelled) setChecked(true);
      });
    loadModels()
      .then((next) => {
        if (cancelled) return;
        setModels(next.models);
        setModel((current) => current ?? next.defaultModel);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "The agent could not be reached. Check that the app is still running.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function start(text: string, chosen?: string) {
    if (sending) return;
    setSending(true);
    setError(null);
    createChat(text, chosen ?? model)
      .then((chat) => {
        writeChat(chat.id);
        setId(chat.id);
      })
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "The agent could not be reached. Check that the app is still running."))
      .finally(() => setSending(false));
  }

  function press(starter: { readonly say: string }) {
    if (!starter.say.endsWith(" ")) {
      start(starter.say);
      return;
    }
    draftForEditor(starter.say);
    setDraft({ text: starter.say, tick: Date.now() });
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <TopBar
        title="Agent"
        titleShown={id !== null ? "always" : "scrolled"}
        actions={<RootActions />}
      />
      {!checked ? (
        <p className="t-meta px-4 py-6 md:px-6">Opening…</p>
      ) : id !== null ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="flex shrink-0 items-center gap-2 px-4 pb-2 md:px-6">
            <button
              type="button"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-rule px-3 text-[0.8125rem] font-semibold active:bg-muted [@media(hover:hover)]:hover:bg-muted"
              onClick={() => {
                clearChat();
                setId(null);
              }}
            >
              <SquarePen className="size-3.5" aria-hidden="true" />
              New conversation
            </button>
            <a href="/brief" className="inline-flex h-8 items-center rounded-full px-2 text-[0.8125rem] font-semibold text-muted-foreground [@media(hover:hover)]:hover:text-foreground" onClick={(event) => go(event, "/brief")}>
              How stories are told
            </a>
          </div>
          <ModelNotice className="shrink-0 px-4 pb-2 md:px-6" what="The agent" />
          <ChatPage id={id} onSession={() => undefined} onLibrary={onLibrary} />
        </div>
      ) : (
        <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-4 overflow-y-auto px-4 pb-3 md:px-6">
          <div className="flex flex-col gap-1.5">
            <h1 className="t-page">Agent</h1>
            <p className="t-meta text-[0.875rem]">Say what you want to listen to. It can follow sites, write a series that teaches a subject, build playlists, add links and books to your library, and change how stories are told.</p>
          </div>
          <a href="/brief" className="flex min-h-14 items-center gap-3 card-line px-3 py-2 active:bg-muted [@media(hover:hover)]:hover:bg-muted" onClick={(event) => go(event, "/brief")}>
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted">
              <SlidersHorizontal className="size-5" strokeWidth={1.75} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="t-row">How stories are told</span>
              <span className="t-meta">The style it writes in, and the sections of your daily issue</span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-muted-foreground/60" strokeWidth={2.75} aria-hidden="true" />
          </a>
          <div className="flex flex-col gap-2 pt-2">
            <p className="t-eyebrow">Try</p>
            <div className="flex flex-col gap-2.5">
              {STARTERS.map((starter) => (
                <button key={starter.label} type="button" disabled={sending} className="lip-sm flex min-h-12 items-center gap-3 rounded-2xl border-2 border-line bg-card px-3.5 py-2 text-left text-[0.9375rem] font-bold disabled:opacity-50 [@media(hover:hover)]:hover:bg-muted" onClick={() => press(starter)}>
                  <Sparkles className="size-[1.125rem] shrink-0 text-pen-ink" strokeWidth={2.5} aria-hidden="true" />
                  {starter.label}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-auto" />
          <ModelNotice what="The agent" />
          {error ? <InlineNotice tone="problem">{error}</InlineNotice> : null}
          <ChatComposer
            key={draft?.tick ?? 0}
            autoFocus={draft !== null}
            models={models}
            model={model}
            onModelChange={setModel}
            loading={sending}
            historyKey="editor"
            placeholder="Ask for anything…"
            onSubmit={(value, selected) => start(value, selected)}
          />
        </div>
      )}
    </div>
  );
}

/** Starts a message to the agent from another page. Its box opens with these words in it, unsent. */
export function draftForEditor(text: string): void {
  try {
    sessionStorage.setItem(EDITOR_DRAFT_KEY, text);
  } catch {
    // The box opens empty and the reader types the whole message.
  }
}

function readChat(): number | null {
  try {
    const stored = Number(localStorage.getItem(CHAT_KEY));
    return Number.isInteger(stored) && stored > 0 ? stored : null;
  } catch {
    return null;
  }
}

function writeChat(id: number): void {
  try {
    localStorage.setItem(CHAT_KEY, String(id));
  } catch {
    // The conversation is kept by the app. Only the pointer to it is lost.
  }
}

function clearChat(): void {
  try {
    localStorage.removeItem(CHAT_KEY);
  } catch {
    // Nothing to clear.
  }
}
