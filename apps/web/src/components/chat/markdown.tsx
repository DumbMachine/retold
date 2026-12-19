import { Info, Lightbulb, MessageSquareWarning, OctagonAlert, TriangleAlert, WrapText } from "lucide-react";
import { memo, type ComponentProps, type ReactNode, useContext, useEffect, useMemo, useRef, useState, createContext } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

import { CopyControl } from "@/components/chat/copy-control";
import { highlightCode, type HighlightToken } from "@/components/chat/highlight";
import { closeOpenFence, markdownBlocks } from "@/components/chat/markdown-blocks";
import { cn } from "@/lib/utils";

const ALERTS = {
  note: { label: "Note", icon: Info, className: "border-sky-500/30 bg-sky-500/8" },
  tip: { label: "Tip", icon: Lightbulb, className: "border-emerald-500/30 bg-emerald-500/8" },
  important: { label: "Important", icon: MessageSquareWarning, className: "border-violet-500/30 bg-violet-500/8" },
  warning: { label: "Warning", icon: TriangleAlert, className: "border-amber-500/40 bg-amber-500/10" },
  caution: { label: "Caution", icon: OctagonAlert, className: "border-rose-500/30 bg-rose-500/8" },
} as const;

type AlertKind = keyof typeof ALERTS;

const MarkdownStreaming = createContext(false);

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: { hProperties?: Record<string, string> };
}

function remarkAlerts() {
  return (tree: MdNode) => {
    for (const node of tree.children ?? []) {
      if (node.type !== "blockquote") continue;
      const paragraph = node.children?.[0];
      const text = paragraph?.children?.[0];
      if (paragraph?.type !== "paragraph" || text?.type !== "text" || typeof text.value !== "string") continue;
      const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\n?/.exec(text.value);
      const kind = match?.[1]?.toLowerCase();
      if (!match || !kind) continue;
      text.value = text.value.slice(match[0].length);
      node.data = { hProperties: { "data-alert": kind } };
      if (text.value.length === 0) {
        paragraph.children?.shift();
        if ((paragraph.children?.length ?? 0) === 0) node.children?.shift();
      }
    }
  };
}

const ASSISTANT_PLUGINS = [remarkGfm, remarkAlerts];
const USER_PLUGINS = [remarkGfm, remarkBreaks, remarkAlerts];

export function ChatMarkdown({
  text,
  streaming = false,
  tone = "assistant",
}: {
  text: string;
  streaming?: boolean;
  tone?: "assistant" | "user";
}) {
  const blocks = useMemo(() => markdownBlocks(text), [text]);
  const last = blocks.length - 1;

  return (
    <div className={cn("chat-markdown min-w-0 text-sm leading-6 wrap-break-word", tone === "user" && "[&_p]:my-1")}>
      {blocks.map((block, index) => (
        <MarkdownBlock
          key={index}
          text={streaming && index === last ? closeOpenFence(block) : block}
          streaming={streaming && index === last}
          tone={tone}
        />
      ))}
      {streaming ? <span aria-hidden="true" className="ml-0.5 inline-block h-4 w-px translate-y-0.5 animate-pulse bg-foreground align-text-bottom" /> : null}
    </div>
  );
}

const MarkdownBlock = memo(function MarkdownBlock({
  text,
  streaming,
  tone,
}: {
  text: string;
  streaming: boolean;
  tone: "assistant" | "user";
}) {
  return (
    <MarkdownStreaming.Provider value={streaming}>
      <ReactMarkdown remarkPlugins={tone === "user" ? USER_PLUGINS : ASSISTANT_PLUGINS} components={COMPONENTS} urlTransform={urlTransform}>
        {text}
      </ReactMarkdown>
    </MarkdownStreaming.Provider>
  );
});

function urlTransform(url: string): string {
  return safeHref(url) ?? "";
}

function safeHref(href: string | undefined): string | undefined {
  if (!href) return undefined;
  const trimmed = href.trim();
  if (trimmed.startsWith("#") || trimmed.startsWith("/") || trimmed.startsWith("./") || trimmed.startsWith("../")) return trimmed;
  try {
    const url = new URL(trimmed, "https://example.invalid");
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") return trimmed;
  } catch {
    return undefined;
  }
  return undefined;
}

function MarkdownLink({ href, children }: ComponentProps<"a">) {
  const safe = safeHref(href);
  if (!safe) return <span>{children}</span>;
  const external = /^https?:/i.test(safe);
  return (
    <a href={safe} className="font-medium underline underline-offset-4" {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>
      {children}
    </a>
  );
}

function MarkdownImage({ src, alt }: ComponentProps<"img">) {
  const safe = safeHref(typeof src === "string" ? src : undefined);
  if (!safe || !/^https?:/i.test(safe)) return null;
  return <img src={safe} alt={alt ?? ""} className="my-3 max-h-80 max-w-full rounded-lg" />;
}

function MarkdownCode({ className, children }: ComponentProps<"code">) {
  const streaming = useContext(MarkdownStreaming);
  const raw = String(children ?? "");
  const language = /language-([\w+-]+)/.exec(className ?? "")?.[1] ?? "";
  const block = Boolean(language) || raw.endsWith("\n");
  if (!block) {
    return <code className="!rounded !bg-muted px-1 py-0.5 font-mono text-[0.9em]">{children}</code>;
  }
  return <CodeBlock code={raw.replace(/\n$/, "")} language={language} streaming={streaming} />;
}

function MarkdownPre({ children }: ComponentProps<"pre">) {
  return <>{children}</>;
}

function MarkdownQuote({ children, ...props }: ComponentProps<"blockquote">) {
  const kind = alertKind((props as Record<string, unknown>)["data-alert"]);
  if (!kind) {
    return <blockquote className="my-3 border-l-2 border-border pl-3 text-muted-foreground">{children}</blockquote>;
  }
  const alert = ALERTS[kind];
  const Icon = alert.icon;
  return (
    <blockquote className={cn("my-3 rounded-lg border px-3 py-2", alert.className)}>
      <p className="mb-1 flex items-center gap-1.5 text-xs font-medium">
        <Icon className="size-3.5" aria-hidden="true" />
        {alert.label}
      </p>
      {children}
    </blockquote>
  );
}

function alertKind(value: unknown): AlertKind | undefined {
  if (value === "note" || value === "tip" || value === "important" || value === "warning" || value === "caution") return value;
  return undefined;
}

function MarkdownTable({ children }: ComponentProps<"table">) {
  const ref = useRef<HTMLTableElement>(null);
  return (
    <div className="my-3">
      <div className="overflow-x-auto rounded-lg border border-border">
        <table ref={ref} className="w-full border-collapse text-left text-[13px] leading-5">
          {children}
        </table>
      </div>
      <div className="mt-1 flex justify-end">
        <CopyControl label="Copy table" text={() => tableToMarkdown(ref.current)} />
      </div>
    </div>
  );
}

function tableToMarkdown(table: HTMLTableElement | null): string {
  if (!table) return "";
  const rows = [...table.rows].map((row) => [...row.cells].map((cell) => cell.innerText.replace(/\|/g, "\\|").replace(/\n/g, " ").trim()));
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (width === 0) return "";
  const padded = rows.map((row) => [...row, ...Array<string>(width - row.length).fill("")]);
  const header = padded[0] ?? [];
  const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
  return [line(header), `| ${header.map(() => "---").join(" | ")} |`, ...padded.slice(1).map(line)].join("\n");
}

function MarkdownHeading({ level, children }: { level: 1 | 2 | 3 | 4 | 5 | 6; children?: ReactNode }) {
  const Tag = `h${level}` as const;
  return (
    <Tag className={level <= 2 ? "mt-4 mb-2 text-sm font-semibold" : "mt-3 mb-1.5 text-sm font-medium"}>{children}</Tag>
  );
}

const COMPONENTS: Components = {
  a: MarkdownLink,
  img: MarkdownImage,
  code: MarkdownCode,
  pre: MarkdownPre,
  blockquote: MarkdownQuote,
  table: MarkdownTable,
  thead: ({ children }) => <thead>{children}</thead>,
  th: ({ children }) => <th className="border-b border-border px-3 py-1.5 text-left font-medium text-muted-foreground">{children}</th>,
  td: ({ children }) => <td className="border-b border-border px-3 py-1.5 align-top">{children}</td>,
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ className, children }) => (
    <ul className={cn("my-2 space-y-1 pl-5", className?.includes("contains-task-list") ? "list-none pl-0" : "list-disc")}>{children}</ul>
  ),
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
  li: ({ children }) => <li className="[&:has(input)]:list-none">{children}</li>,
  input: ({ type, ...props }) => (type === "checkbox" ? <input {...props} type="checkbox" disabled className="mr-2 align-middle" /> : <input {...props} type={type} />),
  hr: () => <hr className="my-4 border-border" />,
  h1: ({ children }) => <MarkdownHeading level={1}>{children}</MarkdownHeading>,
  h2: ({ children }) => <MarkdownHeading level={2}>{children}</MarkdownHeading>,
  h3: ({ children }) => <MarkdownHeading level={3}>{children}</MarkdownHeading>,
  h4: ({ children }) => <MarkdownHeading level={4}>{children}</MarkdownHeading>,
  h5: ({ children }) => <MarkdownHeading level={5}>{children}</MarkdownHeading>,
  h6: ({ children }) => <MarkdownHeading level={6}>{children}</MarkdownHeading>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
};

function CodeBlock({ code, language, streaming }: { code: string; language: string; streaming: boolean }) {
  const [wrapped, setWrapped] = useState(true);
  const [tokens, setTokens] = useState<readonly (readonly HighlightToken[])[] | null>(null);
  const dark = useDarkTheme();

  useEffect(() => {
    if (streaming) return;
    let cancelled = false;
    void highlightCode(code, language, dark ? "dark" : "light").then((next) => {
      if (!cancelled) setTokens(next ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [code, dark, language, streaming]);

  const shown = !streaming && tokens ? tokens : null;

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-border bg-muted/40">
      <div className="flex items-center justify-between gap-2 py-1 pr-1 pl-3">
        <span className="truncate font-mono text-xs text-muted-foreground">{language || "text"}</span>
        <span className="flex items-center">
          <button
            type="button"
            aria-pressed={wrapped}
            aria-label={wrapped ? "Disable line wrap" : "Wrap lines"}
            title={wrapped ? "Disable line wrap" : "Wrap lines"}
            onClick={() => setWrapped((current) => !current)}
            className={cn(
              "grid size-7 place-items-center rounded-md outline-none hover:bg-background/70 focus-visible:ring-2 focus-visible:ring-ring",
              wrapped ? "text-foreground" : "text-muted-foreground",
            )}
          >
            <WrapText className="size-3.5" />
          </button>
          <CopyControl label="Copy code" text={code} />
        </span>
      </div>
      <div className={cn("px-3 pb-2.5", wrapped ? "overflow-x-hidden" : "overflow-x-auto")}>
        <pre className={cn("!m-0 !rounded-none !border-0 !bg-transparent !p-0 font-mono text-[13px] leading-5", wrapped ? "whitespace-pre-wrap break-words" : "whitespace-pre")}>
          {shown ? (
            shown.map((line, index) => (
              <span key={index} className="block min-h-[1.25rem]">
                {line.length === 0 ? "\u00a0" : line.map((token, tokenIndex) => (
                  <span key={tokenIndex} style={token.color ? { color: token.color } : undefined}>
                    {token.content}
                  </span>
                ))}
              </span>
            ))
          ) : (
            <code>{code}</code>
          )}
        </pre>
      </div>
    </div>
  );
}

function useDarkTheme(): boolean {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setDark(root.classList.contains("dark"));
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}
