/**
 * The small parts every page shares.
 *
 * Chip({ label, on, onPress, count? })
 *   A filter. `on` is the chosen one.
 * Toggle({ label, value, options, onChange })
 *   One control for one of two or three ways, drawn as Now Playing's visuals and words switch. Each option is
 *   { value, name, icon?, text? }: name is what a screen reader and a hover say, text is shown beside the icon.
 * ProgressBar({ value?, label?, detail?, size? })
 *   value 0..1; leave it out for work whose length is not known (it slides). label is said at the left
 *   ("Written 90 of 142 stories"), detail at the right ("about 6 min left"). size "sm" (2 px) | "md" (6 px).
 * Section({ title, count?, progress?, action?, collapsible?, defaultOpen?, open?, onOpenChange?, children })
 *   A titled group, such as a part of a book. progress 0..1 draws a small bar by the title.
 *   collapsible makes the title a button; `open` and `onOpenChange` control it from outside when wanted.
 * EmptyState({ icon?, title, text?, action? })
 *   For a list with nothing in it. action is { label, onPress }.
 * InlineNotice({ tone?, children, action? })
 *   One plain sentence and at most one action, such as Retry. tone "info" | "working" | "problem".
 *   Never put an error code in it. action is { label, onPress, busy? }.
 */
import { ChevronDown, CircleAlert, Info, Loader2, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { cn } from "cn";

export function Chip({ label, on, onPress, count }: { readonly label: string; readonly on: boolean; readonly onPress: () => void; readonly count?: number }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      className={cn("lip-sm mb-[3px] inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border-2 px-3.5 text-[0.875rem] font-extrabold", on ? "chosen [--lip-colour:var(--pen-line)]" : "border-line bg-card text-muted-foreground [@media(hover:hover)]:hover:bg-muted")}
      onClick={onPress}
    >
      {label}
      {count !== undefined ? <span className={cn("tabular-nums", on ? "opacity-75" : "text-muted-foreground/70")}>{count}</span> : null}
    </button>
  );
}

export interface ToggleOption<T extends string> {
  readonly value: T;
  readonly name: string;
  readonly icon?: ReactNode;
  readonly text?: string;
}

export function Toggle<T extends string>({ label, value, options, onChange, className }: { readonly label: string; readonly value: T; readonly options: readonly ToggleOption<T>[]; readonly onChange: (value: T) => void; readonly className?: string }) {
  return (
    <div role="group" aria-label={label} data-ui="toggle" className={cn("inline-flex shrink-0 items-center gap-0.5 self-start rounded-full border-2 border-line bg-muted p-0.5", className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          aria-label={option.name}
          title={option.name}
          className={cn("inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[0.875rem] font-bold tabular-nums transition-colors", value === option.value ? "bg-card text-pen-ink shadow-[0_1px_0_var(--line)]" : "text-muted-foreground")}
          onClick={() => onChange(option.value)}
        >
          {option.icon}
          {option.text}
        </button>
      ))}
    </div>
  );
}

export function ProgressBar({ value, label, detail, size = "md", className }: { readonly value?: number; readonly label?: string; readonly detail?: string; readonly size?: "sm" | "md"; readonly className?: string }) {
  const known = value !== undefined && Number.isFinite(value);
  const percent = known ? Math.round(Math.min(1, Math.max(0, value)) * 100) : undefined;
  return (
    <div className={cn("flex w-full flex-col gap-1.5", className)}>
      {label || detail ? (
        <div className="t-meta flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate text-foreground">{label}</span>
          {detail ? <span className="shrink-0 tabular-nums">{detail}</span> : null}
        </div>
      ) : null}
      <div role="progressbar" aria-label={label ?? "Progress"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className={cn("w-full overflow-hidden rounded-full bg-line", size === "sm" ? "h-1.5" : "h-4")}>
        {known ? (
          <div className="relative h-full min-w-[var(--pill)] rounded-full bg-pen transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${percent}%`, ["--pill" as string]: percent && percent > 0 ? (size === "sm" ? "0.375rem" : "1rem") : "0" }}>
            {size === "md" && percent ? <span className="absolute inset-x-2 top-1 h-1 rounded-full bg-white/30" /> : null}
          </div>
        ) : (
          <div className="h-full w-1/3 rounded-full bg-pen motion-safe:animate-[progress-slide_1.4s_ease-in-out_infinite]" />
        )}
      </div>
    </div>
  );
}

export function Section({
  title,
  count,
  progress,
  action,
  collapsible,
  defaultOpen = true,
  open,
  onOpenChange,
  children,
}: {
  readonly title: string;
  readonly count?: string;
  readonly progress?: number;
  readonly action?: ReactNode;
  readonly collapsible?: boolean;
  readonly defaultOpen?: boolean;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly children: ReactNode;
}) {
  const [own, setOwn] = useState(defaultOpen);
  const shown = !collapsible || (open ?? own);
  const head = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
        <span className="t-section truncate">{title}</span>
        {count || progress !== undefined ? (
          <span className="t-meta flex items-center gap-2">
            {count}
            {progress !== undefined && progress > 0 ? (
              <span className="h-2 w-16 overflow-hidden rounded-full bg-line" aria-hidden="true">
                <span className="block h-full rounded-full bg-pen" style={{ width: `${Math.round(Math.min(1, progress) * 100)}%` }} />
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
      {collapsible ? <ChevronDown className={cn("size-5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", shown ? "rotate-180" : "")} aria-hidden="true" /> : null}
    </>
  );
  return (
    <section className="flex flex-col">
      <div className="flex min-h-12 items-center gap-2 px-2">
        {collapsible ? (
          <button
            type="button"
            aria-expanded={shown}
            className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-lg py-1.5"
            onClick={() => {
              setOwn(!shown);
              onOpenChange?.(!shown);
            }}
          >
            {head}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2 py-1.5">{head}</div>
        )}
        {action}
      </div>
      {shown ? children : null}
    </section>
  );
}

export function EmptyState({ icon: Icon, title, text, action }: { readonly icon?: LucideIcon; readonly title: string; readonly text?: string; readonly action?: { readonly label: string; readonly onPress: () => void } }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-3 px-6 py-14 text-center">
      {Icon ? (
        <span className="grid size-16 place-items-center rounded-2xl border-2 border-line bg-muted text-muted-foreground">
          <Icon className="size-7" strokeWidth={2.25} />
        </span>
      ) : null}
      <h2 className="t-section">{title}</h2>
      {text ? <p className="t-meta text-[0.875rem]">{text}</p> : null}
      {action ? (
        <button type="button" className="btn btn-pen lip mt-2" onClick={action.onPress}>
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

export function InlineNotice({
  tone = "info",
  children,
  action,
}: {
  readonly tone?: "info" | "working" | "problem";
  readonly children: ReactNode;
  readonly action?: { readonly label: string; readonly onPress: () => void; readonly busy?: boolean };
}) {
  const Icon = tone === "problem" ? CircleAlert : tone === "working" ? Loader2 : Info;
  return (
    <div role={tone === "problem" ? "alert" : "status"} className={cn("flex items-center gap-3 rounded-2xl border-2 px-3.5 py-3 text-sm font-semibold", tone === "problem" ? "border-destructive/25 bg-destructive/5" : "border-line bg-muted/60")}>
      <Icon className={cn("size-5 shrink-0", tone === "problem" ? "text-destructive" : tone === "working" ? "text-pen-ink" : "text-muted-foreground", tone === "working" && "animate-spin motion-reduce:animate-none")} strokeWidth={2.5} />
      <p className="min-w-0 flex-1 text-foreground">{children}</p>
      {action ? (
        <button type="button" disabled={action.busy} className="btn btn-line lip-sm mb-[3px] h-9 shrink-0 px-3.5 text-xs disabled:opacity-50" onClick={action.onPress}>
          {action.busy ? "Working…" : action.label}
        </button>
      ) : null}
    </div>
  );
}
