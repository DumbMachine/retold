import { Message, MessageContent, MessageFooter } from "@/components/agents/message";
import { MessageBubble, MessageBubbleCollapsible, MessageBubbleContent } from "@/components/agents/message-bubble";
import { StreamingResponse } from "@/components/agents/streaming-response";
import { CopyControl } from "@/components/chat/copy-control";
import { ChatMarkdown } from "@/components/chat/markdown";
import type { ChatTurn } from "@/chats";
import { Slips } from "@/components/chat/slips";
import type { Round } from "@/components/chat/steps";
import { Work } from "@/components/chat/work";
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

export function UserTurn({ message, animateIn = false }: { message: ChatTurn; animateIn?: boolean }) {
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

/** Everything the agent did and said between two messages of the reader, under one name: the work, what it changed, the answer. */
export function AgentRound({ round, working, skew, waiting }: { readonly round: Round; readonly working: boolean; readonly skew?: number; readonly waiting?: string }) {
  const answering = working && round.answer.length > 0;
  if (!working && round.steps.length === 0 && !round.answer) return null;
  return (
    <Message from="assistant">
      <MessageContent>
        <h3 className="sr-only">Assistant</h3>
        <Speaker mood={working ? "working" : "idle"} />
        <Work round={round} working={working} {...(skew === undefined ? {} : { skew })} {...(waiting ? { waiting } : {})} />
        <Slips tools={round.tools} />
        {round.answer ? (
          <StreamingResponse
            status={answering ? "streaming" : "complete"}
            variant="plain"
            copyText={round.answer}
            showActions={!answering}
            showFeedback={false}
            announce={false}
            actionsClassName="opacity-0 transition-opacity pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/message:opacity-100"
          >
            <ChatMarkdown text={round.answer} streaming={answering} />
          </StreamingResponse>
        ) : null}
      </MessageContent>
    </Message>
  );
}
