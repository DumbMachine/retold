import { Undo2 } from "lucide-react";
import { useEffect, useState } from "react";

import { loadTuner, saveTuner, undoEdges, type Tuner } from "@/bands";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { go } from "@/router";
import { InlineNotice, TopBar } from "@/ui";

type Field = { readonly kind: "style" } | { readonly kind: "is" | "isNot"; readonly band: string };

/**
 * How stories are told, and the sections of the daily issue. Nothing here is about who the reader is.
 * A line changed by the last change is in the accent, with what it replaced under it.
 */
export function BriefPage() {
  const [brief, setBrief] = useState<Tuner | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ readonly field: Field; readonly text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    loadTuner()
      .then(setBrief)
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Could not load the brief"));
  }, []);

  if (error || !brief) {
    return (
      <div className="flex flex-col">
        <TopBar title="How stories are told" />
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 md:px-6">
          <h1 className="t-page">How stories are told</h1>
          {error ? (
            <InlineNotice tone="problem">This page could not be loaded. Check that the app is still running.</InlineNotice>
          ) : (
            <>
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
            </>
          )}
        </div>
      </div>
    );
  }

  const before = brief.previous;

  function act(run: () => Promise<Tuner>) {
    setBusy(true);
    setProblem(null);
    run()
      .then((next) => {
        setBrief(next);
        setEditing(null);
      })
      .catch((caught: unknown) => setProblem(caught instanceof Error ? caught.message : "That did not work"))
      .finally(() => setBusy(false));
  }

  function save() {
    if (!editing || !brief) return;
    const { field, text } = editing;
    const next: Tuner =
      field.kind === "style"
          ? { ...brief, style: text }
          : { ...brief, bands: brief.bands.map((band) => (band.id === field.band ? { ...band, [field.kind]: text } : band)) };
    act(() => saveTuner(next));
  }

  function row(label: string, field: Field, text: string, was: string | undefined, empty: string) {
    const open = editing !== null && sameField(editing.field, field);
    const changed = was !== undefined && was !== text;
    const id = `brief-${field.kind}-${"band" in field ? field.band : "all"}`;
    return (
      <div className="group flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor={id} className="t-eyebrow">
            {label}
            {changed ? <span className="ml-2 text-pen-ink normal-case tracking-normal">changed</span> : null}
          </label>
          {open ? null : (
            <button type="button" aria-label={`Edit ${label}`} className="-my-2 inline-flex h-9 items-center rounded-full px-2 text-[0.8125rem] font-semibold text-foreground" onClick={() => setEditing({ field, text })}>
              Edit
            </button>
          )}
        </div>
        {open ? (
          <>
            <textarea
              id={id}
              rows={6}
              autoFocus
              onFocus={(event) => {
                const box = event.currentTarget;
                box.setSelectionRange(box.value.length, box.value.length);
                box.scrollIntoView({ block: "center" });
              }}
              value={editing.text}
              className="rounded-xl border border-rule bg-background p-3 text-base leading-relaxed outline-none focus-visible:border-foreground"
              onChange={(event) => setEditing({ field, text: event.target.value })}
            />
            <div className="flex gap-2">
              <Button size="sm" disabled={busy} onClick={save}>
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <>
            <p id={id} className={changed ? "text-base leading-relaxed font-medium text-pen-ink" : "text-base leading-relaxed"}>
              {text || <span className="text-muted-foreground">{empty}</span>}
            </p>
            {changed && was ? <p className="text-sm text-muted-foreground line-through">{was}</p> : null}
          </>
        )}
      </div>
    );
  }

  const implicit = brief.everything ?? null;

  return (
    <div className="flex flex-col">
      <TopBar title="How stories are told" {...(brief.canUndo ? { menu: [{ label: "Undo the last change", icon: Undo2, disabled: busy, onSelect: () => act(undoEdges) }] } : {})} />
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-7 px-4 pb-6 md:px-6">
        <div className="flex flex-col gap-1.5">
          <h1 className="t-page">How stories are told</h1>
          <p className="t-meta text-[0.875rem]">The style the agent writes in, and the sections of your daily issue. Edit a line here, or tell the agent in your own words. A change shapes what is written next; nothing already written is rewritten.</p>
          {problem ? <InlineNotice tone="problem">{problem}</InlineNotice> : null}
        </div>

        <section className="flex flex-col gap-4">
          {row("Style", { kind: "style" }, brief.style, before?.style, "Nothing set, so each story runs as long as there is something to tell. For example: numbers first, a dry sense of humour, under a minute.")}
        </section>

        <section className="flex flex-col gap-3 border-t border-hairline pt-5">
          <div className="flex flex-col gap-1">
            <h2 className="t-section">Sections of the daily issue</h2>
            <p className="t-meta">Sections are optional. Every feed you follow is read for the issue whether or not it is filed under one. To add, rename or remove a section, ask the agent.</p>
          </div>
          {implicit ? (
            <div className="flex flex-col gap-1 card-line p-3.5">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="t-row text-base">{implicit.name}</h3>
                <span className="t-meta shrink-0">
                  {implicit.feeds.length} {implicit.feeds.length === 1 ? "feed" : "feeds"} · kept by the app
                </span>
              </div>
              <p className="t-meta text-[0.875rem]">Every feed filed under no section of your own. It is always there and cannot be edited.</p>
            </div>
          ) : null}
          {brief.bands.map((band) => {
            const was = before?.bands.find((item) => item.id === band.id);
            return (
              <div key={band.id} className="flex flex-col gap-4 card-line p-3.5">
                <div className="flex items-baseline justify-between gap-3">
                  <h3 className="t-row text-base">{band.name}</h3>
                  <span className="t-meta shrink-0">
                    {band.depth === "deep" ? "A few long stories" : "Many short stories"} · {band.feeds.length} {band.feeds.length === 1 ? "feed" : "feeds"}
                    {before && !was ? <span className="ml-2 font-semibold text-pen-ink">new</span> : null}
                  </span>
                </div>
                {row("It is", { kind: "is", band: band.id }, band.is, was?.is, "Nothing yet.")}
                {row("It is not", { kind: "isNot", band: band.id }, band.isNot, was?.isNot, "Nothing excluded.")}
              </div>
            );
          })}
          {brief.bands.length === 0 ? <p className="t-meta text-[0.875rem]">You have made no sections of your own. The issue is written from all your feeds together.</p> : null}
          <a className="inline-flex h-10 items-center self-start rounded-full border border-rule px-4 text-sm font-semibold" href="/editor" onClick={(event) => go(event, "/editor")}>
            Ask the agent
          </a>
        </section>
      </div>
    </div>
  );
}

function sameField(left: Field, right: Field): boolean {
  if (left.kind !== right.kind) return false;
  return "band" in left && "band" in right ? left.band === right.band : true;
}
