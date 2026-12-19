import { Message, MessageContent, MessageFooter } from "@/components/agents/message";
import { MessageBubble, MessageBubbleCollapsible, MessageBubbleContent } from "@/components/agents/message-bubble";
import { StreamingResponse } from "@/components/agents/streaming-response";
import { CopyControl } from "@/components/chat/copy-control";
import { ChatMarkdown } from "@/components/chat/markdown";
import type { ChatToolCall, ChatTurn } from "@/chats";
import { Slips, SLIP_TOOLS } from "@/components/chat/slips";
import { Agent, type AgentMood } from "@/ui";

/** Who is speaking: the Editor, the one of the cast you talk to. It looks about while it works. */
function Speaker({ mood = "idle" }: { readonly mood?: AgentMood }) {
  return (
    <div className="flex items-center gap-2" data-ui="speaker">
      <Agent who="editor" mood={mood} size={30} />
      <span className="t-eyebrow">Editor</span>
    </div>
  );
}

const LONG_MESSAGE = 700;

export function ChatTurnView({ message, animateIn = false }: { message: ChatTurn; animateIn?: boolean }) {
  if (message.role === "user") {
    const long = message.text.length > LONG_MESSAGE || message.text.split("\n").length > 12;
    return (
      <Message from="user" animateIn={animateIn}>
        <MessageContent>
          <h3 className="sr-only">You</h3>
          <MessageBubble>
            <MessageBubbleContent className="max-w-[min(100%,36rem)]">
              {long ? (
                <MessageBubbleCollapsible collapsedLines={6}>
                  <ChatMarkdown text={message.text} tone="user" />
                </MessageBubbleCollapsible>
              ) : (
                <ChatMarkdown text={message.text} tone="user" />
              )}
            </MessageBubbleContent>
          </MessageBubble>
          <MessageFooter className="opacity-0 transition-opacity pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/message:opacity-100">
            <CopyControl label="Copy message" text={message.text} />
          </MessageFooter>
        </MessageContent>
      </Message>
    );
  }

  const tools = message.tools ?? [];
  const working = tools.some((tool) => tool.status === "running");
  if (!message.text && !working && !tools.some((tool) => tool.status === "done" && SLIP_TOOLS.has(tool.name))) return null;
  return (
    <Message from="assistant">
      <MessageContent>
        <h3 className="sr-only">Assistant</h3>
        <Speaker mood={working ? "working" : "idle"} />
        {working ? <Doing tools={tools} /> : null}
        <Slips tools={tools} />
        {message.text ? (
          <StreamingResponse status="complete" variant="plain" copyText={message.text} showFeedback={false} announce={false} actionsClassName="opacity-0 transition-opacity pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/message:opacity-100">
            <ChatMarkdown text={message.text} />
          </StreamingResponse>
        ) : null}
      </MessageContent>
    </Message>
  );
}

export function LiveTurn({
  partial,
  activity,
  streaming,
  settledWorking,
}: {
  partial: string;
  activity: readonly ChatToolCall[];
  streaming: boolean;
  settledWorking: boolean;
}) {
  const thinking = streaming && partial.length === 0 && activity.length === 0 && !settledWorking;
  if (!thinking && activity.length === 0 && partial.length === 0) return null;

  return (
    <Message from="assistant">
      <MessageContent>
        <h3 className="sr-only">Assistant</h3>
        <Speaker mood="working" />
        {thinking ? <p className="text-sm text-muted-foreground motion-safe:animate-pulse">Thinking…</p> : <Doing tools={activity} />}
        {partial ? (
          <StreamingResponse status="streaming" variant="plain" showActions={false} announce={false}>
            <ChatMarkdown text={partial} streaming />
          </StreamingResponse>
        ) : null}
      </MessageContent>
    </Message>
  );
}

/** What the agent is doing right now, in the reader's words. The machinery stays out of sight. */
function Doing({ tools }: { readonly tools: readonly ChatToolCall[] }) {
  const running = tools.filter((tool) => tool.status === "running");
  const current = running.at(-1) ?? tools.at(-1);
  if (!current) return null;
  return <p className="text-sm text-muted-foreground motion-safe:animate-pulse">{DOING[current.name] ?? "Working on it…"}</p>;
}

const DOING: Record<string, string> = {
  list_feeds: "Looking at your feeds…",
  add_feed: "Following a feed…",
  update_feed: "Changing a feed…",
  remove_feed: "Unfollowing a feed…",
  read_feed: "Reading a feed…",
  sync_feeds: "Checking every feed for new posts…",
  read_post: "Reading a post…",
  read_page: "Reading a page…",
  summarize_post: "Summarising a post…",
  read_brief: "Reading how stories are told…",
  update_brief: "Changing how stories are told…",
  save_section: "Setting up a section…",
  remove_section: "Removing a section…",
  undo_brief: "Undoing the last change…",
  read_issue: "Reading today's issue…",
  rewrite_section: "Starting a rewrite of that section…",
  add_to_library: "Adding to your library…",
  list_library: "Looking at your library…",
  remove_from_library: "Removing from your library…",
  list_playlists: "Looking at your playlists…",
  create_playlist: "Making a playlist…",
  add_to_playlist: "Adding to a playlist…",
  remove_playlist: "Deleting a playlist…",
};
