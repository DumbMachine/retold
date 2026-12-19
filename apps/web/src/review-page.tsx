import { ChevronRight, GraduationCap, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { loadLibrary, loadWork, workTrack, type Question, type Work } from "@/library";
import { usePlayer } from "@/player/player";
import { go } from "@/router";
import { isDue, questionKey, readHeardAt, readResults, record, subscribeResults } from "@/study";
import { readHeard, subscribeHeard } from "@/triage";
import { ActionSheet, EmptyState, Section, TopBar, say } from "@/ui";
import { cn } from "cn";

/**
 * Remembering what was heard. A part of a book ends with questions; this page gathers, for every book
 * being listened to, the lines to remember from the last week, the questions that did not go well,
 * and the ideas the book turns on. Nothing here asks about the listener: it is all from the books.
 */

const DAY = 86_400_000;

export interface Card extends Question {
  readonly work: string;
  readonly workTitle: string;
  readonly storyTitle?: string;
}

/** The questions of a work, each with the title of the story its answer comes from. */
export function cardsOf(work: Work, questions: readonly Question[]): Card[] {
  return questions.map((item) => ({ ...item, work: work.id, workTitle: work.title, ...(work.stories[item.story] ? { storyTitle: work.stories[item.story]?.title } : {}) }));
}

/** Every question of a work whose stories have all been heard: its parts, or the whole of a short work. */
function askable(work: Work, heard: ReadonlySet<string>): Card[] {
  const is = (index: number) => heard.has(`|lib:${work.id}|${work.stories[index]?.title ?? ""}`);
  const parts = (work.parts ?? []).filter((part) => part.questions && part.questions.length > 0);
  const fromParts = parts.flatMap((part) => {
    const indexes = work.stories.map((_, index) => index).filter((index) => index >= part.first && index <= part.last);
    return indexes.length > 0 && indexes.every(is) ? cardsOf(work, part.questions ?? []) : [];
  });
  const whole = work.questions && work.stories.length > 0 && work.stories.every((_, index) => is(index)) ? cardsOf(work, work.questions) : [];
  return [...fromParts, ...whole];
}

/**
 * Flip cards: the question, a press, the answer, then "Got it" or "Again". A card answered "Again"
 * comes round once more at the end. It is the inside of a sheet; the caller supplies the sheet.
 */
export function Quiz({ cards, onHear, onDone }: { readonly cards: readonly Card[]; readonly onHear?: (card: Card) => void; readonly onDone: () => void }) {
  const [line, setLine] = useState<readonly number[]>(() => cards.map((_, index) => index));
  const [at, setAt] = useState(0);
  const [shown, setShown] = useState(false);
  const [known, setKnown] = useState(0);
  const [again, setAgain] = useState<ReadonlySet<number>>(new Set());
  const index = line[at];
  const card = index === undefined ? undefined : cards[index];

  if (!card || index === undefined) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 pt-4 pb-8 text-center">
        <GraduationCap className="size-8 text-pen-ink" aria-hidden="true" />
        <p className="t-section" data-ui="quiz-summary">
          {known} of {cards.length} known · {again.size > 0 ? "the rest come back today" : "back tomorrow"}
        </p>
        <p className="t-meta max-w-[32ch]">{again.size > 0 ? `${again.size} will come back in your review today. The rest return in a day or more.` : "They return in a day, then three, then seven."}</p>
        <button type="button" className="btn btn-pen lip mt-2 h-11" onClick={onDone}>
          Done
        </button>
      </div>
    );
  }

  function answer(got: boolean) {
    if (!card || index === undefined) return;
    // A card missed in this sitting stays due today, however its second showing goes.
    if (!(got && again.has(index))) record(card.work, card.q, got);
    if (got && !again.has(index)) setKnown((count) => count + 1);
    if (!got && !again.has(index)) {
      setAgain((current) => new Set(current).add(index));
      setLine((current) => [...current, index]);
    }
    setShown(false);
    setAt((current) => current + 1);
  }

  return (
    <div className="flex flex-col gap-4 px-5 pb-6">
      <div className="flex items-center gap-2" aria-hidden="true">
        {cards.map((_, step) => (
          <span key={step} className={cn("h-1 flex-1 rounded-full", step < at ? "bg-pen" : step === at ? "bg-foreground/60" : "bg-foreground/15")} />
        ))}
      </div>
      <p className="t-meta" role="status">
        {at < cards.length ? `Card ${at + 1} of ${cards.length}` : `Second look · ${line.length - at} left`}
        {card.workTitle ? ` · ${card.workTitle}` : ""}
      </p>
      <button
        type="button"
        aria-expanded={shown}
        className="flex min-h-56 flex-col justify-center gap-4 card-line px-5 py-6 text-left"
        onClick={() => setShown(true)}
      >
        <span className="font-serif text-[1.375rem] leading-snug">{card.q}</span>
        {shown ? (
          <span className="flex flex-col gap-2 border-t border-hairline pt-4">
            <span className="t-eyebrow">Answer</span>
            <span className="text-[1.0625rem] leading-relaxed">{card.a}</span>
          </span>
        ) : (
          <span className="t-meta">Say it to yourself, then tap to see the answer.</span>
        )}
      </button>
      {shown ? (
        <>
          <div className="flex gap-2">
            <button type="button" className="h-12 flex-1 rounded-full border border-rule text-sm font-semibold" onClick={() => answer(false)}>
              Again
            </button>
            <button type="button" className="btn btn-pen lip h-12 flex-1" onClick={() => answer(true)}>
              Got it
            </button>
          </div>
          {onHear && card.storyTitle ? (
            <button type="button" className="inline-flex items-center justify-center gap-2 self-center text-sm text-muted-foreground underline underline-offset-4" onClick={() => onHear(card)}>
              <RotateCcw className="size-3.5" aria-hidden="true" />
              Hear it again: {card.storyTitle}
            </button>
          ) : null}
        </>
      ) : (
        <button type="button" className="btn btn-pen lip h-12" onClick={() => setShown(true)}>
          Show the answer
        </button>
      )}
    </div>
  );
}

interface Learned {
  readonly works: readonly Work[];
  readonly loading: boolean;
}

/** Every work that has a story heard, with its stories. */
function useLearned(): Learned {
  const heard = useSyncExternalStore(subscribeHeard, readHeard);
  const ids = useMemo(() => [...new Set(heard.flatMap((key) => (/^\|lib:([^|]+)\|/.exec(key)?.[1] ? [/^\|lib:([^|]+)\|/.exec(key)?.[1] as string] : [])))].sort().join(","), [heard]);
  const [state, setState] = useState<Learned>({ works: [], loading: true });
  useEffect(() => {
    let cancelled = false;
    const wanted = ids ? ids.split(",") : [];
    if (wanted.length === 0) {
      setState({ works: [], loading: false });
      return;
    }
    loadLibrary()
      .then((all) => Promise.all(all.filter((work) => wanted.includes(work.id)).map((work) => loadWork(work.id).catch(() => null))))
      .then((works) => {
        if (!cancelled) setState({ works: works.filter((work): work is Work => work !== null), loading: false });
      })
      .catch(() => {
        if (!cancelled) setState({ works: [], loading: false });
      });
    return () => {
      cancelled = true;
    };
  }, [ids]);
  return state;
}

function useReview() {
  const learned = useLearned();
  const heardList = useSyncExternalStore(subscribeHeard, readHeard);
  const results = useSyncExternalStore(subscribeResults, readResults);
  return useMemo(() => {
    const heard = new Set(heardList);
    const now = Date.now();
    const at = readHeardAt();
    const books = learned.works.map((work) => {
      const cards = askable(work, heard);
      const mine = results[work.id] ?? {};
      const due = cards.filter((card) => isDue(mine[questionKey(card.q)], now));
      const fresh = cards.filter((card) => mine[questionKey(card.q)] === undefined);
      const lines = work.stories
        .flatMap((story, index) => {
          const when = at[`|lib:${work.id}|${story.title}`];
          return story.takeaway && when !== undefined && now - when < 7 * DAY ? [{ index, title: story.title, line: story.takeaway, when }] : [];
        })
        .sort((left, right) => right.when - left.when || left.index - right.index);
      return { work, cards, due, fresh, lines };
    });
    return {
      loading: learned.loading,
      books,
      due: books.flatMap((book) => book.due),
      fresh: books.flatMap((book) => book.fresh),
      lines: books.reduce((sum, book) => sum + book.lines.length, 0),
    };
  }, [learned, heardList, results]);
}

/** One row for Home: what there is to go over. Nothing when nothing has been learned yet. */
export function ReviewCard() {
  const review = useReview();
  const asks = review.due.length + review.fresh.length;
  if (review.loading || (review.lines === 0 && asks === 0)) return null;
  const said = [review.due.length > 0 ? `${review.due.length} ${review.due.length === 1 ? "question" : "questions"} due` : review.fresh.length > 0 ? `${review.fresh.length} new ${review.fresh.length === 1 ? "question" : "questions"}` : null, review.lines > 0 ? `${review.lines} ${review.lines === 1 ? "takeaway" : "takeaways"} this week` : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <a href="/review" data-ui="review-card" className="flex min-h-16 items-center gap-3 card-line px-4 py-3" onClick={(event) => go(event, "/review")}>
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted">
        <GraduationCap className="size-5 text-pen-ink" aria-hidden="true" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="t-row">Review</span>
        <span className="t-meta truncate">{said}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </a>
  );
}

export function ReviewPage() {
  const review = useReview();
  const player = usePlayer();
  const [asking, setAsking] = useState<readonly Card[] | null>(null);

  function hear(card: Card) {
    const work = review.books.find((book) => book.work.id === card.work)?.work;
    const track = work ? workTrack(work, card.story) : undefined;
    if (!track) return;
    player.playNow(track);
    say(`Playing ${track.title}.`);
    setAsking(null);
  }

  const due = review.due;
  const pool = due.length > 0 ? due : review.fresh.length > 0 ? review.fresh : review.books.flatMap((book) => book.cards);
  const label = due.length > 0 ? `Test me on what is due · ${due.length}` : review.fresh.length > 0 ? `Test me · ${Math.min(10, review.fresh.length)} new ${review.fresh.length === 1 ? "question" : "questions"}` : "Test me anyway";
  const nothing = !review.loading && review.books.every((book) => book.lines.length === 0 && book.cards.length === 0);

  return (
    <>
      <TopBar title="What you learned" />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pt-1 pb-10 md:px-6">
        <header className="flex flex-col gap-2">
          <h1 className="t-page">What you learned</h1>
          <p className="t-meta max-w-[60ch]">The line to remember from each story you heard this week, and questions on the parts you have finished. Questions you know come back in a day, then three, then seven.</p>
        </header>
        {review.loading ? <p className="t-meta" role="status">Gathering what you have heard…</p> : null}
        {nothing ? <EmptyState icon={GraduationCap} title="Nothing to go over yet" text="Hear a story from a book and its line to remember appears here. Finish a part and its questions join it." /> : null}
        {!review.loading && pool.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <button type="button" className="btn btn-pen lip h-12 self-start" onClick={() => setAsking(pool.slice(0, 10))}>
              {label}
            </button>
            {due.length === 0 ? <p className="t-meta">{review.fresh.length > 0 ? "Nothing is due. These have not been asked yet." : "Nothing is due today."}</p> : null}
          </div>
        ) : null}

        {review.books.map((book) => {
          const days = groupByDay(book.lines);
          const stuck = book.due.filter((card) => readResults()[book.work.id]?.[questionKey(card.q)]?.r === "again");
          if (days.length === 0 && book.cards.length === 0) return null;
          return (
            <Section key={book.work.id} title={book.work.title} count={[book.lines.length > 0 ? `${book.lines.length} this week` : null, book.cards.length > 0 ? `${book.cards.length} ${book.cards.length === 1 ? "question" : "questions"}` : null].filter(Boolean).join(" · ")} action={<a href={`/library/${book.work.id}`} className="text-sm text-muted-foreground underline underline-offset-4" onClick={(event) => go(event, `/library/${book.work.id}`)}>Open</a>}>
              <div className="flex flex-col gap-5 px-2 pb-2">
                {days.map((day) => (
                  <div key={day.label} className="flex flex-col gap-2">
                    <h3 className="t-eyebrow">{day.label}</h3>
                    <ul className="flex flex-col gap-3">
                      {day.items.map((item) => (
                        <li key={item.index} className="flex flex-col gap-0.5 border-l-2 border-pen/50 pl-3">
                          <span className="text-[1.0625rem] leading-snug">{item.line}</span>
                          <span className="t-meta">
                            Story {item.index + 1} · {item.title}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {stuck.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    <h3 className="t-eyebrow">To go over again</h3>
                    <ul className="flex flex-col gap-2">
                      {stuck.map((card) => (
                        <li key={card.q}>
                          <details className="rounded-xl bg-muted px-3.5 py-2.5">
                            <summary className="cursor-pointer text-[0.9375rem] font-semibold">{card.q}</summary>
                            <p className="pt-2 text-[0.9375rem] leading-relaxed">{card.a}</p>
                          </details>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {book.cards.length > 0 ? (
                  <button type="button" className="h-10 self-start rounded-full border border-rule px-4 text-sm font-semibold" onClick={() => setAsking(book.cards.slice(0, 12))}>
                    Test me on this {book.work.kind === "book" ? "book" : "one"}
                  </button>
                ) : null}
                {book.work.overview && book.work.overview.ideas.length > 0 ? (
                  <details>
                    <summary className="t-eyebrow cursor-pointer">Key ideas · {book.work.overview.ideas.length}</summary>
                    <dl className="grid gap-x-6 gap-y-2.5 pt-2.5 md:grid-cols-2">
                      {book.work.overview.ideas.map((idea) => (
                        <div key={idea.name} className="flex flex-col gap-0.5">
                          <dt className="text-sm font-semibold">{idea.name}</dt>
                          <dd className="text-sm text-muted-foreground">{idea.what}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                ) : null}
              </div>
            </Section>
          );
        })}
      </div>
      <ActionSheet open={asking !== null} onClose={() => setAsking(null)} title="Test yourself">
        {asking ? <Quiz key={asking.map((card) => card.q).join("|").slice(0, 200)} cards={asking} onHear={hear} onDone={() => setAsking(null)} /> : null}
      </ActionSheet>
    </>
  );
}

function groupByDay<T extends { readonly when: number }>(items: readonly T[]): { readonly label: string; readonly items: T[] }[] {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const back = Math.max(0, Math.ceil((start.getTime() - item.when) / DAY));
    const label = back === 0 ? "Today" : back === 1 ? "Yesterday" : new Date(item.when).toLocaleDateString(undefined, { weekday: "long" });
    groups.set(label, [...(groups.get(label) ?? []), item]);
  }
  return [...groups].map(([label, list]) => ({ label, items: list }));
}
