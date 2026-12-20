import { useState } from "react";

import type { ChatToolCall } from "@/chats";
import { undoEdges } from "@/bands";
import { counted, plainText as text, record, wordsNote, writtenWords } from "@/components/chat/steps";
import { addTitle, dropTitle } from "@/issue";
import { removeList } from "@/lists";
import { go } from "@/router";
import { Agent, type AgentName } from "@/ui";

interface Slip {
  readonly id: string;
  readonly text: string;
  /** How much of it there is: "8 parts · 5,214 words". */
  readonly detail?: string;
  readonly undo?: () => Promise<void>;
  readonly link?: { readonly href: string; readonly label: string };
  readonly who?: AgentName;
}

/** Which of the cast did it: Scout follows, Cutter brings things into the library, Teller writes, Editor arranges. */
function agentFor(tool: string): AgentName {
  if (/feed|follow/.test(tool)) return "scout";
  if (tool === "add_to_library") return "cutter";
  if (/story|text|rename_work/.test(tool)) return "teller";
  return "editor";
}

/**
 * What the agent did, one line per change, each with the way to reverse it.
 * A reply can say anything; a slip is only shown for a tool call that succeeded.
 */
export function Slips({ tools }: { readonly tools: readonly ChatToolCall[] }) {
  const slips = slipsFrom(tools);
  if (slips.length === 0) return null;
  return (
    <ul className="flex flex-col card-line overflow-hidden">
      {slips.map((slip) => (
        <SlipRow key={slip.id} slip={slip} />
      ))}
    </ul>
  );
}

function SlipRow({ slip }: { readonly slip: Slip }) {
  const [state, setState] = useState<"idle" | "busy" | "undone">("idle");
  const [error, setError] = useState<string | null>(null);
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border px-3 py-2 text-sm last:border-b-0">
      <span className="flex min-w-0 items-center gap-2.5">
        {slip.who ? <Agent who={slip.who} mood={state === "undone" ? "idle" : "happy"} size={28} /> : null}
        <span className={state === "undone" ? "text-muted-foreground line-through" : "font-semibold"}>{slip.text}</span>
        {slip.detail ? <span className="shrink-0 tabular-nums text-muted-foreground">{slip.detail}</span> : null}
      </span>
      <span className="flex items-center gap-2">
        {error ? <span className="text-xs text-destructive">{error}</span> : null}
        {slip.link ? (
          <a className="text-xs underline underline-offset-4" href={slip.link.href} onClick={(event) => go(event, slip.link?.href ?? "/")}>
            {slip.link.label}
          </a>
        ) : null}
        {slip.undo && state !== "undone" ? (
          <button
            type="button"
            disabled={state === "busy"}
            className="h-8 rounded-full border border-rule px-3 text-xs disabled:opacity-50"
            onClick={() => {
              setState("busy");
              setError(null);
              slip
                .undo?.()
                .then(() => setState("undone"))
                .catch((caught: unknown) => {
                  setState("idle");
                  setError(caught instanceof Error ? caught.message : "Could not undo that");
                });
            }}
          >
            {state === "busy" ? "Undoing" : "Undo"}
          </button>
        ) : null}
        {state === "undone" ? <span className="text-xs text-muted-foreground">Undone</span> : null}
      </span>
    </li>
  );
}

/** One slip for each change. A playlist filled in several goes is one change, and so is one made and then filled. */
function slipsFrom(tools: readonly ChatToolCall[]): readonly Slip[] {
  const slips: Slip[] = [];
  const lists = new Map<string, { at: number; made: boolean; name: string; added: number; words: number }>();
  for (const tool of tools) {
    if (tool.status !== "done") continue;
    const slip = slipFor(tool);
    if (!slip) continue;
    const result = record(tool.result);
    const id = text(result.id);
    const adding = tool.name === "add_to_playlist";
    if (id && (adding || tool.name === "create_playlist")) {
      const list = lists.get(id) ?? { at: slips.length, made: !adding, name: text(result.name) ?? "a playlist", added: 0, words: 0 };
      if (!lists.has(id)) slips.push({ ...slip, who: agentFor(tool.name) });
      lists.set(id, list);
      if (adding) {
        list.added += Array.isArray(result.added) ? result.added.length : 0;
        list.words += writtenWords(tool);
        const first = slips[list.at];
        const detail = [counted(list.added, list.words > 0 ? "part" : "track"), wordsNote(list.words)].filter(Boolean).join(" · ");
        if (first) slips[list.at] = { ...first, text: list.made ? `+ New playlist: ${list.name}` : `+ Added to ${list.name}`, detail };
      }
      continue;
    }
    slips.push({ ...slip, who: agentFor(tool.name) });
  }
  return slips;
}

function slipFor(tool: ChatToolCall): Slip | undefined {
  const input = record(tool.input);
  const result = record(tool.result);
  switch (tool.name) {
    case "follow_site":
    case "follow_publication":
    case "add_feed": {
      const feed = record(result.feed);
      const id = text(feed.id) ?? text(input.id);
      const name = text(feed.name) ?? text(input.name) ?? "a title";
      return {
        id: tool.id,
        text: `+ Now following ${name}`,
        ...(id ? { undo: () => dropTitle(id).then(() => undefined), link: { href: `/feed/${id}`, label: "See its posts" } } : {}),
      };
    }
    case "remove_feed": {
      const feed = record(result.feed);
      const name = text(feed.name) ?? text(input.id) ?? "a title";
      const url = text(feed.url);
      const id = text(feed.id);
      return {
        id: tool.id,
        text: `− Dropped ${name}`,
        ...(url ? { undo: () => addTitle({ name, url, ...(id ? { id } : {}), ...(text(feed.description) ? { description: text(feed.description) ?? "" } : {}) }) } : {}),
      };
    }
    case "update_feed":
      return { id: tool.id, text: `Changed ${text(record(result.feed).name) ?? "a title"}` };
    case "save_section": {
      const name = text(record(result.section).name) ?? text(input.name) ?? "a section";
      return { id: tool.id, text: input.id ? `Changed the ${name} section` : `+ New section: ${name}`, undo: () => undoEdges().then(() => undefined), link: { href: "/brief", label: "See the section" } };
    }
    case "remove_section":
      return { id: tool.id, text: `− Removed the ${text(record(result.removed).name) ?? "section"} section`, undo: () => undoEdges().then(() => undefined) };
    case "update_brief":
      return { id: tool.id, text: "Changed how stories are told", undo: () => undoEdges().then(() => undefined), link: { href: "/brief", label: "See it" } };
    case "rewrite_section":
      return { id: tool.id, text: "Writing that section again. It takes a few minutes.", link: { href: "/issue", label: "Open today's issue" } };
    case "create_playlist": {
      const id = text(result.id);
      const name = text(result.name) ?? text(input.name) ?? "a playlist";
      return { id: tool.id, text: `+ New playlist: ${name}`, ...(id ? { undo: () => removeList(id), link: { href: `/list/${id}`, label: "Open it" } } : {}) };
    }
    case "add_to_playlist": {
      const id = text(result.id);
      return { id: tool.id, text: `+ Added to ${text(result.name) ?? "a playlist"}`, ...(id ? { link: { href: `/list/${id}`, label: "Open it" } } : {}) };
    }
    case "remove_playlist":
      return { id: tool.id, text: `− Deleted the playlist ${text(result.removed) ?? ""}`.trim() };
    case "add_text":
    case "add_to_library": {
      const id = text(result.id);
      return { id: tool.id, text: `+ Added ${text(result.title) ?? "it"} to your library`, ...(id ? { link: { href: `/library/${id}`, label: "Open it" } } : {}) };
    }
    case "retell_work": {
      // Without confirm it only says what it would take, and nothing was changed.
      const work = typeof result.work === "object" && result.work !== null ? (result.work as { id?: unknown; title?: unknown }) : undefined;
      if (result.started !== true || !work) return undefined;
      const id = text(work.id);
      return { id: tool.id, text: `Retelling ${text(work.title) ?? "it"}`, ...(id ? { link: { href: `/library/${id}`, label: "Open it" } } : {}) };
    }
    case "edit_story":
      return { id: tool.id, text: `Changed the story ${text(result.title) ?? ""}`.trim(), link: { href: "/issue", label: "Open the issue" } };
    case "add_story":
    case "add_to_issue":
      return { id: tool.id, text: `+ Added ${text(result.title) ?? "a story"} to today's issue`, link: { href: "/issue", label: "Open today's issue" } };
    case "remove_story":
      return { id: tool.id, text: `− Removed the story ${text(result.removed) ?? ""}`.trim() };
    case "give_feedback":
      return { id: tool.id, text: "Took your feedback", undo: () => undoEdges().then(() => undefined), link: { href: "/brief", label: "See the brief" } };
    case "update_playlist": {
      const id = text(result.id);
      return { id: tool.id, text: `Changed the playlist ${text(result.name) ?? ""}`.trim(), ...(id ? { link: { href: `/list/${id}`, label: "Open it" } } : {}) };
    }
    case "rename_work":
      return { id: tool.id, text: `Renamed to ${text(result.title) ?? "a new title"}` };
    case "edit_work_story":
      return { id: tool.id, text: `Changed the story ${text(result.title) ?? ""}`.trim() };
    default:
      return undefined;
  }
}
