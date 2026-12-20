import { ChevronDown } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { MessageScroller } from "@/components/agents/message-scroller";
import { ChatComposer } from "@/components/chat/composer";
import { roundFrom, type Live, type Round } from "@/components/chat/steps";
import { AgentRound, UserTurn } from "@/components/chat/turn";
import {
  abortChat,
  loadChat,
  loadModels,
  openChatStream,
  sendChatMessage,
  type AgentModel,
  type ChatSession,
  type ChatStreamFrame,
  type ChatStreamTurn,
  type ChatToolCall,
  type ChatTurn,
} from "@/chats";
import { cn } from "@/lib/utils";

const LIBRARY_TOOLS = new Set(["add_feed", "update_feed", "remove_feed", "sync_feeds", "save_section", "remove_section", "update_brief"]);

const NO_TURNS: readonly ChatTurn[] = [];

type Row = { readonly kind: "user"; readonly key: string; readonly message: ChatTurn } | { readonly kind: "agent"; readonly key: string; readonly round: Round; readonly working: boolean };

/** The transcript as it is drawn: each message of the reader, and after it one round of the agent. The last round carries what is arriving. */
function rowsFrom(messages: readonly ChatTurn[], live: Live | undefined): readonly Row[] {
  const rows: Row[] = [];
  let asked: number | undefined;
  let ended: number | undefined;
  let rounds = 0;
  let turns: ChatTurn[] = [];
  const close = (arriving?: Live) => {
    if (turns.length === 0 && !arriving) return;
    // A message sent while the agent was still busy is not waited for until the round before it ended.
    const round = roundFrom(turns, asked === undefined ? undefined : Math.max(asked, ended ?? asked), arriving);
    ended = round.endedAt ?? ended;
    rows.push({ kind: "agent", key: `round-${rounds++}`, round, working: arriving !== undefined });
    turns = [];
  };
  messages.forEach((message, index) => {
    if (message.role === "assistant") {
      turns.push(message);
      return;
    }
    close();
    asked = message.at;
    rows.push({ kind: "user", key: turnKey(message, index), message });
  });
  close(live);
  return rows;
}

export function ChatPage({
  id,
  onSession,
  onLibrary,
}: {
  id: number;
  onSession: (chat: ChatSession) => void;
  onLibrary: () => void;
}) {
  const [chat, setChat] = useState<ChatSession | null>(null);
  const [models, setModels] = useState<readonly AgentModel[]>([]);
  const [model, setModel] = useState<string | undefined>();
  const [turns, setTurns] = useState<readonly ChatStreamTurn[]>([]);
  const [synced, setSynced] = useState(false);
  const [partial, setPartial] = useState("");
  const [thinking, setThinking] = useState("");
  const [waiting, setWaiting] = useState<string | undefined>();
  /** How far this device's clock is ahead of the program's. */
  const [skew, setSkew] = useState(0);
  const [activity, setActivity] = useState<readonly ChatToolCall[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [following, setFollowing] = useState(true);
  const [resumeFollow, setResumeFollow] = useState(0);
  const syncedRef = useRef(false);
  const onLibraryRef = useRef(onLibrary);
  const pendingRef = useRef<string | null>(null);
  const pendingAfter = useRef<number | undefined>(undefined);
  const newestRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    setChat(null);
    setTurns([]);
    setSynced(false);
    syncedRef.current = false;
    setPartial("");
    setThinking("");
    setWaiting(undefined);
    setActivity([]);
    setStreaming(false);
    setStreamError(null);
    setPending(null);
    pendingRef.current = null;
    pendingAfter.current = undefined;
    newestRef.current = undefined;
    setError(null);
    setModel(undefined);
    setFollowing(true);
    loadChat(id)
      .then((next) => {
        if (cancelled) return;
        setChat(next);
        setModel(`${next.provider}/${next.model}`);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "Could not read that chat");
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    return openChatStream(id, (frame) => {
      if (frame.newest !== undefined) newestRef.current = frame.newest;
      setTurns((current) => mergeTurns(current, frame, syncedRef.current));
      syncedRef.current = true;
      setSynced(true);
      setPartial(frame.partial);
      setThinking(frame.thinking);
      setWaiting(frame.waiting);
      // A frame is a few milliseconds old when it gets here. Only a clock that is really off is corrected.
      const ahead = frame.now === undefined ? 0 : Date.now() - frame.now;
      setSkew(Math.abs(ahead) > 1_500 ? Math.round(ahead / 1_000) * 1_000 : 0);
      setActivity(frame.activity);
      setStreaming(frame.streaming);
      setStreamError(frame.error ?? null);
      const waiting = pendingRef.current;
      if (waiting && frame.turns.some((turn) => turn.role === "user" && turn.text === waiting && (pendingAfter.current === undefined || turn.id > pendingAfter.current))) {
        pendingRef.current = null;
        setPending(null);
      }
    });
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    loadModels()
      .then((next) => {
        if (!cancelled) setModels(next.models);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "Could not load models");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const settled = synced ? turns : (chat?.messages ?? NO_TURNS);
  const echoed = pending !== null && turns.some((turn) => turn.role === "user" && turn.text === pending && (pendingAfter.current === undefined || turn.id > pendingAfter.current));
  const messages = useMemo(() => (pending && !echoed ? [...settled, { role: "user" as const, text: pending }] : settled), [settled, pending, echoed]);
  const rows = useMemo(() => rowsFrom(messages, streaming || posting ? { partial, thinking, activity } : undefined), [messages, streaming, posting, partial, thinking, activity]);
  const libraryKey = libraryMutationKey(turns, activity);
  const quiet = messages.length === 0 && partial.length === 0;
  onLibraryRef.current = onLibrary;

  useEffect(() => {
    if (libraryKey.length === 0) return;
    onLibraryRef.current();
  }, [libraryKey]);

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <MessageScroller
        key={id}
        followOutput
        smooth={false}
        busy={streaming}
        label="Chat"
        resumeFollow={resumeFollow}
        onFollowChange={setFollowing}
        className="min-h-0 flex-1"
        contentClassName={cn(
          "mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6",
          quiet ? "min-h-full items-center justify-center" : "min-h-full justify-end",
        )}
      >
        {chat === null && error === null ? <p className="text-sm text-muted-foreground">Opening chat…</p> : null}
        {synced && quiet && !streaming ? <p className="text-center text-sm text-muted-foreground">Ask for anything: follow a site, make a playlist that teaches a subject, or change how stories are told.</p> : null}
        {rows.map((row) =>
          row.kind === "user" ? (
            <UserTurn key={row.key} message={row.message} animateIn={!("id" in row.message)} />
          ) : (
            <AgentRound key={row.key} round={row.round} working={row.working} skew={skew} {...(waiting ? { waiting } : {})} />
          ),
        )}
        {streamError && partial.length === 0 ? (
          <p role="alert" className="text-sm leading-6 text-destructive">
            {streamError}
          </p>
        ) : null}
      </MessageScroller>
      <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3">
        <div className="relative">
          {following ? null : (
            <button
              type="button"
              onClick={() => setResumeFollow((current) => current + 1)}
              className="absolute -top-10 left-1/2 z-10 inline-flex h-8 -translate-x-1/2 items-center gap-1 rounded-full border border-border bg-card px-3 text-xs text-muted-foreground shadow-sm hover:text-foreground"
            >
              <ChevronDown className="size-3.5" />
              Latest
            </button>
          )}
          {error ? <p className="mb-2 px-1 text-sm text-destructive">{error}</p> : null}
          <ChatComposer
            historyKey={String(id)}
            models={models}
            model={model}
            onModelChange={setModel}
            loading={posting}
            streaming={streaming}
            disabled={chat === null}
            autoFocus={chat !== null}
            placeholder={messages.length > 0 ? "Ask a follow-up…" : "Message…"}
            onStop={() => {
              void abortChat(id).catch((caught: unknown) => {
                setError(caught instanceof Error ? caught.message : "Could not stop that reply");
              });
            }}
            onSubmit={(value, selected) => {
              if (!chat || posting) return;
              setPosting(true);
              pendingRef.current = value;
              pendingAfter.current = newestRef.current;
              setPending(value);
              setError(null);
              setResumeFollow((current) => current + 1);
              void sendChatMessage(chat.id, value, selected)
                .then((next) => {
                  setChat(next);
                  setModel(`${next.provider}/${next.model}`);
                  onSession(next);
                })
                .catch((caught: unknown) => {
                  pendingRef.current = null;
                  setPending(null);
                  setError(caught instanceof Error ? caught.message : "Could not send that message");
                })
                .finally(() => {
                  setPosting(false);
                });
            }}
          />
        </div>
      </div>
    </div>
  );
}

function mergeTurns(current: readonly ChatStreamTurn[], frame: ChatStreamFrame, synced: boolean): readonly ChatStreamTurn[] {
  if (!synced) return frame.turns;
  const incoming = new Map(frame.turns.map((turn) => [turn.id, turn]));
  let changed = false;
  const seen = new Set<number>();
  const merged = current.map((turn) => {
    const next = incoming.get(turn.id);
    if (!next) return turn;
    seen.add(turn.id);
    if (sameTurn(turn, next)) return turn;
    changed = true;
    return next;
  });
  for (const turn of frame.turns) {
    if (seen.has(turn.id)) continue;
    changed = true;
    merged.push(turn);
  }
  return changed ? merged : current;
}

function sameTurn(left: ChatStreamTurn, right: ChatStreamTurn): boolean {
  if (left.role !== right.role || left.text !== right.text || left.at !== right.at) return false;
  if (left.role === "assistant" && right.role === "assistant" && (left.ms !== right.ms || left.thinking !== right.thinking)) return false;
  const leftTools = left.role === "assistant" ? (left.tools ?? []) : [];
  const rightTools = right.role === "assistant" ? (right.tools ?? []) : [];
  if (leftTools.length !== rightTools.length) return false;
  return leftTools.every((tool, index) => {
    const other = rightTools[index];
    return (
      other !== undefined &&
      tool.id === other.id &&
      tool.name === other.name &&
      tool.status === other.status &&
      tool.input === other.input &&
      tool.result === other.result &&
      tool.at === other.at &&
      tool.ms === other.ms
    );
  });
}

function libraryMutationKey(turns: readonly ChatStreamTurn[], activity: readonly ChatToolCall[]): string {
  const ids: string[] = [];
  for (const turn of turns) {
    if (turn.role !== "assistant" || !turn.tools) continue;
    for (const tool of turn.tools) {
      if (tool.status !== "running" && LIBRARY_TOOLS.has(tool.name)) ids.push(tool.id);
    }
  }
  for (const tool of activity) {
    if (tool.status !== "running" && LIBRARY_TOOLS.has(tool.name)) ids.push(tool.id);
  }
  return ids.join("\n");
}

function turnKey(message: ChatTurn, index: number): string {
  return "id" in message && typeof message.id === "number" ? `${message.role}-${message.id}` : `${message.role}-${index}`;
}
