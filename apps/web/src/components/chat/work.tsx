import { Check, ChevronDown, Globe2, Lightbulb, List, MessageSquare, PencilLine, Play, Plus, Rss, Search, SlidersHorizontal, Trash2, BookOpen, TriangleAlert } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { ThinkingShimmer } from "@/components/agents/loading-states/thinking-shimmer";
import { ChatMarkdown } from "@/components/chat/markdown";
import { clock, countOf, counted, plainText, record, records, searchOf, shortAddress, tally, webAddress, wordsFor, wordsIn, wordsNote, type Fields, type Round, type Step, type StepIcon } from "@/components/chat/steps";
import { cn } from "@/lib/utils";

const ICONS: Record<StepIcon, typeof Globe2> = {
  web: Globe2,
  search: Search,
  read: BookOpen,
  list: List,
  write: PencilLine,
  add: Plus,
  remove: Trash2,
  change: SlidersHorizontal,
  play: Play,
  follow: Rss,
  chat: MessageSquare,
  check: Check,
};

/** How many of the newest steps stay in sight while the agent works and the list is closed. */
const IN_SIGHT = 3;

/**
 * The agent's work in one round: how long it took, and every step with what it read, what came back and how long it ran.
 * While it works the newest steps are in sight and the time counts. Once it is done it closes to one line that opens.
 */
export function Work({ round, working, skew = 0, waiting }: { readonly round: Round; readonly working: boolean; readonly skew?: number; readonly waiting?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const listRef = useRef<HTMLOListElement>(null);
  const followRef = useRef(true);
  const now = useNow(working) - skew;
  const { steps } = round;
  const hasTools = round.tools.length > 0;
  const { said, failed } = tally(steps);
  const took = working ? (round.startedAt === undefined ? undefined : now - round.startedAt) : round.startedAt !== undefined && round.endedAt !== undefined ? round.endedAt - round.startedAt : undefined;
  const shown = open ? steps : working ? steps.slice(-IN_SIGHT) : [];

  // The open list keeps to the newest step until the reader scrolls back in it.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && open && working && followRef.current) list.scrollTop = list.scrollHeight;
  }, [steps.length, open, working]);

  if (steps.length === 0 && !working) return null;
  const time = took !== undefined && took >= 0 ? clock(working ? Math.max(1_000, took) : took) : undefined;
  const summary = hasTools ? (time ? `Worked for ${time}` : "Worked") : time ? `Thought for ${time}` : "Thought";

  return (
    <div data-ui="work" data-state={working ? "working" : open ? "open" : "closed"} aria-busy={working} className="flex w-full min-w-0 flex-col text-sm">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        disabled={steps.length === 0}
        onClick={() => {
          followRef.current = true;
          setOpen((current) => !current);
        }}
        className="flex min-h-8 w-fit max-w-full items-center gap-1.5 rounded-md text-left text-muted-foreground outline-none transition-colors enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="min-w-0">
          {working ? (
            <span role="status">
              <ThinkingShimmer>{waiting ?? (round.answer ? "Answering…" : headline(steps))}</ThinkingShimmer>
            </span>
          ) : (
            <span className="font-semibold">{summary}</span>
          )}
          <span className="tabular-nums">
            {[working ? time : undefined, ...said].flatMap((part) => (part ? [` · ${part}`] : [])).join("")}
            {failed ? <span className="text-destructive"> · {failed}</span> : null}
          </span>
        </span>
        {steps.length > 0 ? <ChevronDown aria-hidden="true" strokeWidth={2.5} className={cn("size-4 shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-180")} /> : null}
      </button>
      <ol
        id={id}
        ref={listRef}
        aria-label="What the agent did"
        onScroll={(event) => {
          const list = event.currentTarget;
          followRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 32;
        }}
        className={cn("flex min-w-0 flex-col", shown.length > 0 && "mt-1 border-l-2 border-line pl-2.5", open && "max-h-[min(28rem,55dvh)] overflow-y-auto [scrollbar-width:thin]")}
      >
        {shown.map((step) => (
          <StepRow key={step.key} step={step} now={now} />
        ))}
      </ol>
    </div>
  );
}

/** What is going on this moment, for the line that moves while the agent works. */
function headline(steps: readonly Step[]): string {
  const running = steps.filter((step) => step.kind === "tool" && step.state === "running");
  const current = running.at(-1);
  if (current?.kind !== "tool") return "Thinking…";
  if (running.length > 1 && running.every((step) => step.kind === "tool" && step.tool.name === "read_page")) return `Reading ${running.length} pages…`;
  const words = wordsFor(current.tool, "running");
  return `${[words.verb, words.what].filter(Boolean).join(" ")}…`;
}

function StepRow({ step, now }: { readonly step: Step; readonly now: number }) {
  switch (step.kind) {
    case "said":
      return (
        <li className="py-1 pl-[1.625rem] pr-1 text-muted-foreground">
          <ChatMarkdown text={step.text} />
        </li>
      );
    case "thought":
      return (
        <Row
          icon={<Lightbulb className="size-4" />}
          time={step.ms === undefined ? undefined : clock(step.ms)}
          line={
            <>
              <span className="text-muted-foreground">{step.live ? "Thinking" : "Thought"}</span> <span className="text-muted-foreground/80">{(step.live ? lastLine(step.text) : firstLine(step.text))}</span>
            </>
          }
          body={
            <div className="text-muted-foreground">
              <ChatMarkdown text={step.text} />
            </div>
          }
        />
      );
    case "tool": {
      const words = wordsFor(step.tool, step.state);
      const Icon = step.state === "error" ? TriangleAlert : ICONS[words.icon];
      const running = step.state === "running";
      const ms = running ? (step.at === undefined ? undefined : Math.max(0, now - step.at)) : step.ms;
      return (
        <Row
          state={step.state}
          icon={running ? <span className="size-3.5 rounded-full border-2 border-pen-line border-t-pen motion-safe:animate-spin" /> : <Icon className="size-4" />}
          time={ms === undefined || (running && ms < 1_000) ? undefined : clock(ms)}
          line={
            <>
              <span className="text-muted-foreground">{words.verb}</span> <span className="font-medium text-foreground">{words.what}</span>
            </>
          }
          note={words.note}
          body={<StepDetail step={step} />}
        />
      );
    }
    default: {
      const unreachable: never = step;
      return unreachable;
    }
  }
}

function Row({ icon, line, note, time, state, body }: { readonly icon: ReactNode; readonly line: ReactNode; readonly note?: string | undefined; readonly time?: string | undefined; readonly state?: string; readonly body: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const failed = state === "error";
  return (
    <li data-ui="step" data-state={state} className="flex min-w-0 flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((current) => !current)}
        className="flex min-h-8 w-full min-w-0 items-start gap-2.5 rounded-md py-1.5 pr-1 text-left leading-5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [@media(hover:hover)]:hover:bg-muted"
      >
        <span aria-hidden="true" className={cn("grid h-5 w-4 shrink-0 place-items-center", failed ? "text-destructive" : "text-muted-foreground")}>
          {icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:gap-2">
          <span className="min-w-0 truncate">{line}</span>
          {note ? <span className={cn("min-w-0 text-[0.8125rem] sm:truncate", failed ? "text-destructive sm:shrink-0 sm:max-w-[55%]" : "shrink-0 tabular-nums text-muted-foreground")}>{note}</span> : null}
        </span>
        {time ? <span className="shrink-0 text-[0.8125rem] tabular-nums text-muted-foreground">{time}</span> : null}
      </button>
      {open ? (
        <div id={id} className="mb-2 ml-[1.625rem] mr-1 min-w-0 rounded-xl bg-muted px-3 py-2.5 text-[0.8125rem] leading-5 wrap-break-word">
          {body}
        </div>
      ) : null}
    </li>
  );
}

/** What went into a step and what came out, laid out by what kind of step it is. */
function StepDetail({ step }: { readonly step: Extract<Step, { kind: "tool" }> }) {
  const { tool, state } = step;
  const input = record(tool.input);
  if (state === "error") {
    return (
      <div className="flex flex-col gap-1.5">
        <p>{plainText(tool.result) ?? "It failed and did not say why."}</p>
        {tool.name === "read_page" ? <PageLink address={input.url} /> : <Facts value={input} />}
        {tool.name === "read_page" ? <p className="text-muted-foreground">Nothing from this page was used.</p> : null}
      </div>
    );
  }
  const result = record(tool.result);
  if (tool.name === "read_page") {
    const search = searchOf(input.url) !== undefined;
    const text = plainText(result.text);
    return (
      <div className="flex flex-col gap-1.5">
        <PageLink address={input.url} />
        {text ? (
          <>
            <p className="text-muted-foreground">{search ? "What the search found begins:" : `${wordsNote(wordsIn(result, "text")) ?? "This"} went to the agent. It begins:`}</p>
            <p className="whitespace-pre-line">{text.replace(/\n{2,}/g, "\n")}</p>
          </>
        ) : (
          <p className="text-muted-foreground">{state === "running" ? "Waiting for the page." : "Nothing came back."}</p>
        )}
      </div>
    );
  }
  if (tool.name === "add_to_playlist") return <Tracks input={input} result={result} />;
  const text = plainText(input.text) ?? plainText(input.markdown) ?? plainText(fields(result.post).body) ?? plainText(result.text) ?? plainText(result.original);
  return (
    <div className="flex flex-col gap-1.5">
      <Facts value={input} />
      {text ? <p className="whitespace-pre-line">{text}</p> : null}
      <Listed result={result} />
      {Object.keys(input).length === 0 && !text && !listIn(result) ? <p className="text-muted-foreground">{state === "done" ? "Done. There is nothing more to show." : "Waiting for the answer."}</p> : null}
    </div>
  );
}

const fields = (value: unknown): Fields => record(value);

function PageLink({ address }: { readonly address: unknown }) {
  const href = webAddress(address);
  if (!href) return <p>{plainText(address)}</p>;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="w-fit max-w-full break-all font-medium underline underline-offset-4">
      {href}
    </a>
  );
}

/** The parts written for a playlist, or the posts and stories put in it, with how long each is and where its facts are from. */
function Tracks({ input, result }: { readonly input: Fields; readonly result: Fields }) {
  const problems = Array.isArray(result.problems) ? result.problems.flatMap((problem) => plainText(problem) ?? []) : [];
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2">
        {records(input.items).map((item, index) => {
          const sources = records(item.sources);
          const note = [wordsNote(wordsIn(item, "text")), item.kind === "piece" ? (sources.length > 0 ? `from ${counted(countOf(item, "sources") ?? sources.length, "source")}` : "no sources given") : undefined].filter(Boolean).join(" · ");
          return (
            <li key={index} className="flex min-w-0 flex-col">
              <span className="font-medium">{plainText(item.title) ?? (item.kind === "story" ? `Story ${String(item.story ?? "")}` : `A post from ${plainText(item.feed) ?? "a site"}`)}</span>
              {note ? <span className="tabular-nums text-muted-foreground">{note}</span> : null}
              {sources.map((source, place) => {
                const href = webAddress(source.url);
                const label = plainText(source.title) ?? shortAddress(source.url);
                return href ? (
                  <a key={place} href={href} target="_blank" rel="noreferrer" className="w-fit max-w-full truncate underline underline-offset-4">
                    {label}
                  </a>
                ) : (
                  <span key={place}>{label}</span>
                );
              })}
            </li>
          );
        })}
      </ul>
      {problems.map((problem, index) => (
        <p key={index} className="text-destructive">
          {problem}
        </p>
      ))}
    </div>
  );
}

const LABELS: Record<string, string> = { url: "Address", address: "Address", query: "Looked for", name: "Name", title: "Title", description: "About", style: "Style", is: "Is", isNot: "Is not", depth: "Depth", day: "Day", prompt: "Prompt", message: "Message", action: "Action", value: "Value", feedback: "Feedback", author: "Author", mode: "Choice", voice: "Voice", model: "Model" };

/** What a step was asked to do, for the parts a person would recognise. Ids and the like are left out. */
function Facts({ value }: { readonly value: Fields }) {
  const rows = Object.entries(value).flatMap(([key, item]) => {
    const label = LABELS[key];
    return label && (typeof item === "string" || typeof item === "number") && String(item).trim() ? [{ label, text: String(item) }] : [];
  });
  if (rows.length === 0) return null;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd>{row.text}</dd>
        </div>
      ))}
    </dl>
  );
}

const LIST_SHOWN = 12;

/** The list in an answer, wherever it is: a feed's posts, the library's works, what a search found. */
function listIn(result: Fields): { readonly names: readonly string[]; readonly count: number } | undefined {
  const names: string[] = [];
  let count = 0;
  const gather = (holder: Fields) => {
    for (const [key, item] of Object.entries(holder)) {
      if (!Array.isArray(item)) continue;
      const found = records(item).flatMap((entry) => plainText(entry.title) ?? plainText(entry.name) ?? plainText(entry.day) ?? []);
      if (found.length === 0) continue;
      names.push(...found);
      count += countOf(holder, key) ?? found.length;
    }
  };
  gather(result);
  if (names.length === 0) for (const item of Object.values(result)) gather(fields(item));
  return names.length > 0 ? { names, count } : undefined;
}

function Listed({ result }: { readonly result: Fields }) {
  const list = listIn(result);
  if (!list) return null;
  const shown = list.names.slice(0, LIST_SHOWN);
  return (
    <ul className="flex flex-col gap-0.5">
      {shown.map((name, index) => (
        <li key={index} className="truncate">
          {name}
        </li>
      ))}
      {list.count > shown.length ? <li className="text-muted-foreground">and {(list.count - shown.length).toLocaleString("en")} more</li> : null}
    </ul>
  );
}

function firstLine(text: string): string {
  return (text.split("\n").find((line) => line.trim()) ?? "").replace(/[*_#`]/g, "").trim();
}

function lastLine(text: string): string {
  return (text.split("\n").findLast((line) => line.trim()) ?? "").replace(/[*_#`]/g, "").trim();
}

function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [on]);
  return now;
}
