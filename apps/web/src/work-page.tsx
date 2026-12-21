import { CircleCheck, CornerDownRight, ExternalLink, GraduationCap, ListChecks, LocateFixed, Newspaper, Pencil, Trash2, Undo2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { KIND_WORD, ROUGH_BASE, bookPlace, loadPassage, loadRoughPassage, loadWork, passageTrack, removeWork, renameWork, resumeWork, retellCost, retellWork, roughTrack, storySeconds, useWork, wantStory, workHome, workTrack, type Work, type WorkPart } from "@/library";
import { usePlayer, type Track } from "@/player/player";
import { Quiz, cardsOf, type Card } from "@/review-page";
import { go, goBack, navigate } from "@/router";
import "@/study";
import { heardKey, readHeard, setHeard, subscribeHeard } from "@/triage";
import { ActionSheet, Chip, ConfirmSheet, EmptyState, InlineNotice, ModelNotice, PlaylistHeader, Section, TopBar, TrackRow, TrackRowSkeleton, addWorkToIssue, say, spanOf, trackActions, useModel, usePlaylist, wholeActions, type Entry, type MenuItem } from "@/ui";

const WORDS_KEY = "hello.library.words";

/**
 * One work of the library as a playlist: a book, an article, a video, a file. Its stories are the tracks,
 * its parts are the sections, and the head says how far the listener is. There is one bar, and it is for
 * listening; how far the preparing has got is one quiet line under it.
 */
export function WorkPage({ id }: { readonly id: string }) {
  const player = usePlayer();
  const model = useModel();
  const { work, error, reload } = useWork(id);
  // A work is named from its address until its page is read and gives the real title. The list in the rail
  // was made with the first name, so it is told when the name changes.
  const title = work?.title;
  const shownTitle = useRef<string | null>(null);
  useEffect(() => {
    if (title === undefined) return;
    if (shownTitle.current !== null && shownTitle.current !== title) window.dispatchEvent(new Event("hello:library"));
    shownTitle.current = title;
  }, [title]);
  const [original, setOriginal] = useState(() => readWords() === "original");
  const [asking, setAsking] = useState<"remove" | "over" | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [opened, setOpened] = useState<Record<number, boolean>>({});
  const [away, setAway] = useState(false);
  const [testing, setTesting] = useState<readonly Card[] | null>(null);
  const heardKeys = useSyncExternalStore(subscribeHeard, readHeard);
  const list = useRef<HTMLDivElement>(null);
  const placed = useRef(false);

  const storyCount = work?.stories.length ?? 0;
  const entries = useMemo<Entry[]>(() => {
    if (!work) return [];
    // What has not been arranged into stories yet can still be heard, in its own words, after the stories there are.
    const rough = (work.rough ?? []).map<Entry>((passage) => ({
      key: heardKey({ feedId: `lib:${work.id}`, title: passage.title }),
      load: async () => roughTrack(work, passage, await loadRoughPassage(work.id, passage.from, passage.to)),
    }));
    return [...work.stories.map((_, index) => storyEntry(work, index, original)), ...rough];
  }, [work, original]);
  // A book is kept topped up by LibraryFeeder, whatever page is open.
  const run = usePlaylist(entries, { feed: false, name: `lib:${id}`, ...(work ? { title: work.title } : {}), href: `/library/${id}` });

  const active = run.current >= 0 ? run.current : run.next;
  // Opening the page shows where the listener is, not the first story of a hundred.
  // Now Playing's "Test yourself on this part" lands here with the part named.
  useEffect(() => {
    if (!work) return;
    const flag = sessionStorage.getItem("hello.test-part");
    if (!flag?.startsWith(`${work.id}:`)) return;
    sessionStorage.removeItem("hello.test-part");
    const part = work.parts?.[Number(flag.slice(work.id.length + 1))];
    if (part?.questions && part.questions.length > 0) setTesting(cardsOf(work, part.questions));
  }, [work?.id, work?.parts?.length]);

  useEffect(() => {
    if (placed.current || !work || active <= 2) return;
    placed.current = true;
    window.setTimeout(() => list.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "center" }), 60);
  }, [work, active]);
  // A way back to that place when it has been scrolled off the screen.
  useEffect(() => {
    const node = list.current?.querySelector(`[data-row="${active}"]`);
    if (!node || active < 0) {
      setAway(false);
      return;
    }
    const watch = new IntersectionObserver(([entry]) => setAway(entry ? !entry.isIntersecting : false), { threshold: 0 });
    watch.observe(node);
    return () => watch.disconnect();
  }, [active, work, opened]);

  if (error && !work) {
    return (
      <>
        <TopBar title="Library" />
        <EmptyState title="That is not in your library" text={error} action={{ label: "Go back", onPress: goBack }} />
      </>
    );
  }
  if (!work) {
    return (
      <>
        <TopBar />
        <div className="px-2 pt-28 md:px-4">
          <TrackRowSkeleton rows={8} />
        </div>
      </>
    );
  }

  const stories = work.stories;
  const total = stories.length;
  const rough = work.rough ?? [];
  const secondsOf = (index: number, own = original) => storySeconds(work, index, own);
  const sum = (indexes: readonly number[], own = original) => indexes.reduce((all, index) => all + secondsOf(index, own), 0);
  const all = stories.map((_, index) => index);
  const left = all.filter((index) => !run.isHeard(index));
  // One number for one thing: the program's own total when it sends one, wherever it is shown.
  const retold = work.retoldSeconds ?? sum(all, false);
  const own = work.originalSeconds ?? sum(all, true) + rough.reduce((seconds, passage) => seconds + passage.seconds, 0);
  const site = /^https?:\/\//.test(work.origin) ? work.origin : null;
  const kind = KIND_WORD[work.kind];
  const making = work.status === "reading" || work.status === "cutting" || work.status === "writing";
  // Its text is here and nothing is asked of the model until Retell is pressed.
  const resting = work.status === "original";
  const waiting = work.status === "paused" || work.progress?.waiting === true;
  const here = `/library/${work.id}`;
  const keys = entries.map((entry) => entry.key);
  const heardStories = all.length - left.length;
  // Where the listener is: the story playing or left partway, else the one after the furthest heard.
  const place = bookPlace(work, heardKeys, { original, playing: player.track, ...(run.current >= 0 && run.current < total ? { current: run.current } : {}) });

  const parts: readonly WorkPart[] = (work.parts ?? []).filter((part) => part.first <= part.last && part.first < total);
  const activePart = parts.findIndex((part) => active >= part.first && active <= part.last);
  const covered = parts.length > 0 ? Math.min(total, (parts[parts.length - 1]?.last ?? -1) + 1) : 0;

  const menu: MenuItem[] = [
    ...wholeActions(entries, player, work?.title ?? "this"),
    ...(entries.length > 0 ? (["-"] as const) : []),
    ...(work.kind !== "book" && entries.length > 0 ? [{ label: "Add to today's issue", icon: Newspaper, hint: "As one story", onSelect: () => addWorkToIssue(work.id) }] : []),
    { label: "What you learned", icon: GraduationCap, onSelect: () => navigate("/review") },
    { label: "Rename", icon: Pencil, onSelect: () => setRenaming(true) },
    ...(run.heardCount > 0 ? [{ label: "Start over", icon: Undo2, hint: "Marks nothing as heard", onSelect: () => setAsking("over") }] : []),
    ...(left.length > 0 ? [{ label: "Mark all as heard", icon: CircleCheck, onSelect: () => setHeard(keys, true) }] : []),
    ...(site ? [{ label: "Open the original", icon: ExternalLink, onSelect: () => window.open(site, "_blank", "noopener") }] : []),
    "-",
    { label: "Remove from library", icon: Trash2, destructive: true, onSelect: () => setAsking("remove") },
  ];

  function choose(next: boolean) {
    setOriginal(next);
    writeWords(next ? "original" : "retold");
  }

  function again() {
    setResuming(true);
    return resumeWork(work!.id)
      .then(reload)
      .catch(() => setProblem("Could not start that again. Is the app still running?"))
      .finally(() => setResuming(false));
  }

  function retell() {
    setResuming(true);
    setProblem(null);
    return retellWork(work!.id)
      .then(reload)
      .catch((caught: unknown) => setProblem(caught instanceof Error ? caught.message : "Could not start retelling that."))
      .finally(() => setResuming(false));
  }

  function jump() {
    const part = parts.findIndex((item) => active >= item.first && active <= item.last);
    if (part >= 0) setOpened((current) => ({ ...current, [part]: true }));
    window.setTimeout(() => list.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 30);
  }

  function row(index: number) {
    const story = stories[index];
    if (!story) return null;
    const length = spanOf(secondsOf(index));
    const unwritten = !original && story.spoken === undefined;
    const track = entries[index]?.track;
    const heard = run.isHeard(index);
    return (
      <div key={story.id} data-row={index}>
        <TrackRow
          number={index + 1}
          title={story.title}
          // The summary is of the retelling. In its own words a story is only as long as it is.
          subtitle={original ? `${length} · in the ${kind.toLowerCase()}'s own words` : [length, story.about].filter(Boolean).join(" · ")}
          subtitleLines={original ? 1 : 2}
          state={run.stateOf(index)}
          heard={heard}
          progress={run.shareOf(index)}
          {...(unwritten ? { badge: "Not retold yet" } : {})}
          onPlay={() => run.play(index)}
          menuTitle="Story"
          actions={trackActions(track ?? { feedId: `lib:${work!.id}`, index, title: story.title, spoken: "", feedName: work!.title, href: here }, {
            player,
            heard,
            here,
            ...(track ? {} : { load: () => run.resolve(index) }),
            extra: index > 0 ? [{ label: "Mark heard up to here", icon: ListChecks, onSelect: () => run.markThrough(index) }] : [],
          })}
        />
      </div>
    );
  }

  const said = work.progress?.detail ?? (work.status === "reading" ? "Reading it" : "Being prepared");
  const prepared = /[.!?]$/.test(said.trim()) ? said.trim() : `${said.trim()}.`;
  const toGo = waiting ? "" : work.progress?.slow ? " This is taking longer than usual." : work.progress?.secondsLeft ? ` About ${spanOf(work.progress.secondsLeft)} to finish preparing.` : work.progress?.estimating ? " Working out how long is left." : "";
  const stages = work.progress?.stages ?? [];
  const share = own > 0 ? retold / own : 1;
  const ratio = share < 0.85 ? `About ${Math.max(5, Math.round((share * 100) / 5) * 5)}% of the original's length.` : "About as long as the original: little is left out.";
  const test = (questions: Parameters<typeof cardsOf>[1]) => setTesting(cardsOf(work, questions));
  const heardSet = new Set<string>(heardKeys);
  const listenable = total > 0 || rough.length > 0;

  return (
    <>
      <TopBar title={work.title} />
      <PlaylistHeader
        cover={{ title: work.title, kind: work.kind, ...(workHome(work) ? { home: workHome(work) } : {}) }}
        eyebrow={kind}
        title={work.title}
        meta={[work.author, total > 0 ? `${total} ${total === 1 ? "story" : "stories"}` : null, listenable ? (original || (resting && total === 0) ? spanOf(own) : work.retoldEstimated ? `about ${spanOf(retold)} retold` : spanOf(retold)) : null].filter(Boolean).join(" · ")}
        {...(work.overview?.summary ? { description: work.overview.summary } : {})}
        {...(total > 0 && place
          ? {
              progress: {
                value: place.share,
                label: !place.started ? "Not started" : place.finished ? (place.skipped > 0 ? `Finished · ${place.skipped} passed over` : "All heard") : [`Story ${place.at + 1} of ${total}`, place.part ? `Part ${place.part.n}` : null, `${Math.round(place.share * 100)}%`].filter(Boolean).join(" · "),
                detail: place.finished ? `${heardStories} heard` : `${spanOf(!place.started ? (original ? own : retold) : place.secondsLeft)} left`,
              },
            }
          : {})}
        // Continue goes on from the listener's place, not back to a story they passed over.
        play={run.current < 0 && place && place.started && !place.finished && place.at !== run.next ? { ...run.header, onPress: () => run.play(place.at) } : run.header}
        menu={menu}
        // In the action row, play at the right: what they hear meanwhile, why on hover or tap, and Try again.
        {...(waiting ? { actions: <ModelNotice short className="pl-2.5 pr-2" said={rough.length > 0 ? "Original words for now" : "Not retold yet"} onRetry={again} /> } : {})}
      >
        {making && !waiting ? (
          <p className="t-meta flex flex-wrap items-center gap-x-2" role="status">
            <span>
              {stages.length > 0
                ? stages.map((stage, at) => (
                    <span key={stage.name} className={stage.state === "doing" ? "font-semibold text-foreground" : stage.state === "todo" ? "opacity-60" : undefined}>
                      {at > 0 ? " · " : ""}
                      {at + 1} {stage.name}
                      {stage.state === "done" ? " ✓" : ""}
                    </span>
                  ))
                : prepared}
              {stages.length > 0 ? "." : ""}
              {toGo} {listenable ? "You can listen now." : "This carries on if you leave the page."}
            </span>
          </p>
        ) : null}
        {resting ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-ui="retell">
            <p className="t-meta min-w-0 flex-1 basis-64">
              {total > 0 ? `${work.stories.filter((story) => story.spoken !== undefined).length} of ${total} stories are retold, and the rest plays in its original words. ` : "It plays in its original words. "}
              {work.retelling === "none" ? (
                <>
                  Retelling is off in{" "}
                  <a href="/settings#retelling" className="font-semibold text-pen-ink underline-offset-2 hover:underline" onClick={(event) => go(event, "/settings#retelling")}>
                    Settings
                  </a>
                  .
                </>
              ) : (
                `Retelling tells all of ${total > 0 ? "what is left" : "it"} as stories, with visuals and questions.${work.retell ? ` ${retellCost(work.retell)}, or somewhat more.` : ""}`
              )}
            </p>
            {work.retelling === "none" ? null : (
              <button type="button" disabled={resuming} className="btn btn-line lip-sm mb-[3px] h-9 shrink-0 px-3.5 text-xs disabled:opacity-50" onClick={() => void retell()}>
                {resuming ? "Starting…" : total > 0 ? "Retell the rest" : "Retell"}
              </button>
            )}
          </div>
        ) : null}
        {work.status === "error" ? (
          <InlineNotice tone="problem" action={{ label: "Try again", busy: resuming, onPress: () => void again() }}>
            {plain(work.error) ?? "This could not be read."}
          </InlineNotice>
        ) : null}
        {problem || run.problem ? <InlineNotice tone="problem">{problem ?? run.problem}</InlineNotice> : null}
        {total > 0 ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Which words to hear">
              <Chip label={`Retold · ${spanOf(retold)}`} on={!original} onPress={() => choose(false)} />
              <Chip label={`Original · ${spanOf(own)}`} on={original} onPress={() => choose(true)} />
            </div>
            <p className="t-meta">
              {original ? `The ${kind.toLowerCase()}'s own words, read aloud in full.` : `Told for the ear by AI from the ${kind.toLowerCase()}'s own words, with visuals. ${ratio}`}
              {run.current >= 0 ? " The one playing carries on; the next one started is in the words chosen here." : ""}
            </p>
            {place && place.skipped > 0 && !place.finished ? <p className="t-meta">{`${heardStories} heard · ${place.skipped} passed over before here.`}</p> : null}
          </div>
        ) : null}
      </PlaylistHeader>

      <div ref={list} className="flex flex-col gap-1 px-2 md:px-4">
        {work.overview && (work.overview.people.length > 0 || work.overview.ideas.length > 0) ? (
          <Section
            title="About"
            count={[work.overview.people.length ? `${work.overview.people.length} people` : null, work.overview.ideas.length ? `${work.overview.ideas.length} key ideas` : null].filter(Boolean).join(" · ")}
            collapsible
            // Closed, so the parts are what the page opens on. The summary is in the head.
            defaultOpen={false}
          >
            <div className="flex flex-col gap-5 px-2 pt-1 pb-4">
              {work.overview.people.length > 0 ? <Glossary title="Who is who" items={work.overview.people.map((person) => ({ name: person.name, text: person.who }))} /> : null}
              {work.overview.ideas.length > 0 ? <Glossary title="Key ideas" items={work.overview.ideas.map((idea) => ({ name: idea.name, text: idea.what }))} /> : null}
            </div>
          </Section>
        ) : null}

        {!listenable && making ? <TrackRowSkeleton rows={5} /> : null}

        {parts.length > 0 ? (
          <>
            {parts.map((part, at) => {
              const indexes = all.filter((index) => index >= part.first && index <= part.last);
              const heard = indexes.filter((index) => run.isHeard(index)).length;
              return (
                <Section
                  key={`${part.first}-${part.title}`}
                  title={`${at + 1}. ${part.title}`}
                  count={`${indexes.length} ${indexes.length === 1 ? "story" : "stories"} · ${spanOf(sum(indexes))}${heard === indexes.length ? " · all heard ✓" : heard > 0 ? ` · ${heard} of ${indexes.length} heard` : ""}`}
                  progress={indexes.length > 0 ? heard / indexes.length : 0}
                  collapsible
                  open={opened[at] ?? (at === activePart || (activePart < 0 && at === 0))}
                  onOpenChange={(open) => setOpened((current) => ({ ...current, [at]: open }))}
                >
                  {part.about ? <p className="t-meta px-2 pb-1.5">{part.about}</p> : null}
                  {indexes.map(row)}
                  {(() => {
                    // What to keep: the part's own points, and the takeaway of each story heard so far.
                    const kept = indexes.filter((index) => heardSet.has(`|lib:${work.id}|${work.stories[index]?.title ?? ""}`)).map((index) => work.stories[index]?.takeaway).filter((line): line is string => Boolean(line));
                    const points = [...(part.remember ?? []), ...kept];
                    if (points.length === 0) return null;
                    return (
                      <details className="mx-2 mt-1 mb-3 rounded-xl bg-muted px-3.5 py-2.5 text-sm" {...(heard === indexes.length ? { open: true } : {})}>
                        <summary className="cursor-pointer font-semibold">
                          Remember from this part{heard < indexes.length ? <span className="font-normal text-muted-foreground"> · grows as you listen</span> : null}
                        </summary>
                        <ul className="flex flex-col gap-1.5 pt-2">
                          {points.map((point, index) => (
                            <li key={index} className="flex gap-2">
                              <CornerDownRight className="mt-0.5 size-3.5 shrink-0 text-pen-ink" aria-hidden="true" />
                              {point}
                            </li>
                          ))}
                        </ul>
                      </details>
                    );
                  })()}
                  {part.questions && part.questions.length > 0 ? <TestButton count={part.questions.length} ready={heard === indexes.length} heard={heard} of={indexes.length} onPress={() => test(part.questions ?? [])} /> : null}
                </Section>
              );
            })}
            {covered < total ? <Section title="Not yet sorted into parts">{all.filter((index) => index >= covered).map(row)}</Section> : null}
          </>
        ) : (
          all.map(row)
        )}
        {work.questions && work.questions.length > 0 ? <TestButton count={work.questions.length} ready={left.length === 0} onPress={() => test(work.questions ?? [])} /> : null}

        {rough.length > 0 ? (
          <Section title={total > 0 ? "Not retold yet" : "Original words"} count={`${rough.length} ${rough.length === 1 ? "passage" : "passages"} · ${spanOf(rough.reduce((seconds, passage) => seconds + passage.seconds, 0))}${total > 0 ? " · in the original words" : ""}`}>
            {rough.map((passage, at) => {
              const index = total + at;
              return (
                <div key={`rough-${passage.from}`} data-row={index}>
                  <TrackRow
                    number={index + 1}
                    title={passage.label ?? `Passage ${at + 1}`}
                    subtitle={`${spanOf(passage.seconds)} · begins “${passage.title}”`}
                    state={run.stateOf(index)}
                    heard={run.isHeard(index)}
                    progress={run.shareOf(index)}
                    onPlay={() => run.play(index)}
                    menuTitle="Passage"
                  />
                </div>
              );
            })}
          </Section>
        ) : null}

        {away && active >= 0 && total > 8 && (run.heardCount > 0 || run.current >= 0) ? (
          <div className="pointer-events-none sticky bottom-3 z-10 flex justify-center">
            <button type="button" className="pointer-events-auto inline-flex h-10 items-center gap-2 rounded-full border border-hairline bg-card px-4 text-sm font-semibold shadow-lg" onClick={jump}>
              <LocateFixed className="size-4" aria-hidden="true" />
              Jump to where I am
            </button>
          </div>
        ) : null}
      </div>

      <ConfirmSheet
        open={asking === "remove"}
        title={`Remove ${work.title}?`}
        text="Its stories and recordings of them go too. The file or link it came from is not touched."
        confirm="Remove"
        destructive
        onClose={() => setAsking(null)}
        onConfirm={() => {
          removeWork(work.id)
            .then(() => {
              setAsking(null);
              window.dispatchEvent(new Event("hello:library"));
              goBack();
            })
            .catch(() => {
              setAsking(null);
              setProblem("Could not remove that. Is the app still running?");
            });
        }}
      />
      <ConfirmSheet
        open={asking === "over"}
        title={`Start ${work.title} over?`}
        text={`${run.heardCount} ${run.heardCount === 1 ? "story is" : "stories are"} marked as heard. They will be marked as not heard, and Play will begin at the first.`}
        confirm="Start over"
        onClose={() => setAsking(null)}
        onConfirm={() => {
          run.startOver();
          setAsking(null);
          say("Started over.");
        }}
      />
      <ActionSheet open={testing !== null} onClose={() => setTesting(null)} title="Test yourself">
        {testing ? (
          <Quiz
            key={testing[0]?.q ?? ""}
            cards={testing}
            onDone={() => setTesting(null)}
            onHear={(card) => {
              setTesting(null);
              run.play(card.story);
            }}
          />
        ) : null}
      </ActionSheet>
      <ActionSheet open={renaming} onClose={() => setRenaming(false)} title="Rename">
        <RenameForm
          title={work.title}
          author={work.author ?? ""}
          onDone={(change) => {
            setRenaming(false);
            if (!change) return;
            renameWork(work.id, change)
              .then(() => {
                reload();
                window.dispatchEvent(new Event("hello:library"));
              })
              .catch(() => setProblem("Could not rename that. Is the app still running?"));
          }}
        />
      </ActionSheet>
    </>
  );
}

/** The way into a part's questions. It stands out once the part has been heard. */
function TestButton({ count, ready, heard, of, onPress }: { readonly count: number; readonly ready: boolean; readonly heard?: number; readonly of?: number; readonly onPress: () => void }) {
  return (
    <div className="mx-2 mt-1 mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
      <button
        type="button"
        data-ui="test-yourself"
        className={ready ? "btn btn-pen lip h-11" : "btn btn-line lip h-11"}
        onClick={onPress}
      >
        <GraduationCap className="size-4" aria-hidden="true" />
        Test yourself · {count} {count === 1 ? "question" : "questions"}
      </button>
      {ready ? null : <span className="t-meta">{heard !== undefined && of ? `You have heard ${heard} of its ${of} stories so far.` : "Best after hearing it."}</span>}
    </div>
  );
}

function RenameForm({ title, author, onDone }: { readonly title: string; readonly author: string; readonly onDone: (change: { title: string; author: string } | null) => void }) {
  const [name, setName] = useState(title);
  const [by, setBy] = useState(author);
  const field = "h-11 w-full rounded-xl border border-input bg-transparent px-3.5 text-[0.9375rem] outline-none focus-visible:ring-3 focus-visible:ring-ring/40";
  return (
    <form
      className="flex flex-col gap-3 px-5 pb-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) onDone({ title: name.trim(), author: by.trim() });
      }}
    >
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">Title</span>
        <input className={field} value={name} autoFocus onFocus={(event) => event.currentTarget.select()} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">Author</span>
        <input className={field} value={by} placeholder="Who wrote it" onChange={(event) => setBy(event.target.value)} />
      </label>
      <div className="flex gap-2 pt-1">
        <button type="submit" disabled={!name.trim()} className="btn btn-pen lip h-11 flex-1 disabled:opacity-50">
          Save
        </button>
        <button type="button" className="h-11 rounded-full border border-rule px-5 text-sm" onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Glossary({ title, items }: { readonly title: string; readonly items: readonly { readonly name: string; readonly text: string }[] }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="t-eyebrow">{title}</h3>
      <dl className="grid gap-x-6 gap-y-2.5 md:grid-cols-2">
        {items.map((item) => (
          <div key={item.name} className="flex flex-col gap-0.5">
            <dt className="text-sm font-semibold">{item.name}</dt>
            <dd className="text-sm text-muted-foreground">{item.text}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** One story as an entry: retold when it has been written, otherwise (or when asked) the passage itself, fetched on play. */
function storyEntry(work: Work, index: number, original: boolean): Entry {
  const story = work.stories[index];
  const key = heardKey({ feedId: `lib:${work.id}`, title: story?.title ?? "" });
  const retold = original ? undefined : workTrack(work, index);
  if (retold) return { key, track: retold };
  return {
    key,
    load: async () => {
      // Hearing it in the original words is also a sign it is wanted retold, sooner than the rest.
      if (!original) wantStory(work.id, index);
      return passageTrack(work, index, await loadPassage(work.id, index));
    },
  };
}

/**
 * Keeps a book playing past what the queue holds. Whatever page is open, when few of its stories are left in line,
 * the next ones not yet heard join the end. Mounted once by the shell.
 */
export function LibraryFeeder() {
  const player = usePlayer();
  const busy = useRef(false);
  const track = player.track;
  const id = track && /^lib(text)?:/.test(track.feedId) ? track.feedId.replace(/^lib(text)?:/, "") : null;
  const ahead = id ? player.queue.slice(player.cursor + 1).filter((item) => item.feedId.replace(/^lib(text)?:/, "") === id && /^lib(text)?:/.test(item.feedId)) : [];
  const lastIndex = ahead.length > 0 ? (ahead[ahead.length - 1]?.index ?? -1) : (track?.index ?? -1);
  const short = id !== null && ahead.length < 4 && player.queue.length < 38;
  const own = track?.feedId.startsWith("libtext:") === true && readWords() === "original";

  useEffect(() => {
    if (!id || !short || busy.current || !track) return;
    // A story of this book playing from some other playlist is that playlist's business, not the book's.
    if (track.via === "queue" || (track.from?.href !== undefined && track.from.href !== `/library/${id}`)) return;
    busy.current = true;
    void (async () => {
      const work = await loadWork(id);
      const heard = new Set(readHeard());
      const order = work.stories.flatMap((story, index) => (index > lastIndex && !heard.has(heardKey({ feedId: `lib:${id}`, title: story.title })) ? [index] : [])).slice(0, 8);
      const tracks: Track[] = [];
      for (const index of order) {
        const entry = storyEntry(work, index, own);
        const next = entry.track ?? (await entry.load?.().catch(() => undefined));
        if (next?.spoken) tracks.push(next);
      }
      // After the stories there are, the text that is in none, when that is what is being listened to.
      if (work.status === "original" || lastIndex >= ROUGH_BASE) {
        for (const run of work.rough ?? []) {
          if (tracks.length >= 8) break;
          if (ROUGH_BASE + run.from <= lastIndex || heard.has(heardKey({ feedId: `lib:${id}`, title: run.title }))) continue;
          const next = await loadRoughPassage(id, run.from, run.to)
            .then((text) => roughTrack(work, run, text))
            .catch(() => undefined);
          if (next?.spoken) tracks.push(next);
        }
      }
      if (tracks.length > 0) {
        player.extend(tracks, track.from ?? { name: work.title, href: `/library/${id}` });
      }
    })()
      .catch(() => undefined)
      .finally(() => {
        // A pause before the next look, so a book with nothing left to add is not asked for over and over.
        window.setTimeout(() => {
          busy.current = false;
        }, 8_000);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, short, lastIndex, own]);

  return null;
}

/** A failure in words a person can act on. Codes and stack-like text never reach the page. */
function plain(message: string | undefined): string | undefined {
  if (!message) return undefined;
  // An address that did not answer is its own failure, and not the model's.
  if (/model_error|model did not answer|rate.?limit|429/i.test(message)) return "The model did not answer, so this could not be prepared.";
  return message.replace(/\s*\([a-z_]+\)\s*/g, " ").trim();
}

function readWords(): string {
  try {
    return localStorage.getItem(WORDS_KEY) ?? "retold";
  } catch {
    return "retold";
  }
}

function writeWords(value: string): void {
  try {
    localStorage.setItem(WORDS_KEY, value);
  } catch {
    // The choice lasts for this visit.
  }
}
