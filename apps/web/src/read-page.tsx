import { Notice } from "@/cover-page";
import { Skeleton } from "@/components/ui/skeleton";
import { dateLine, useIssue } from "@/issue";
import { go } from "@/router";
import { TopBar } from "@/ui";

/** A whole issue as text, for reading without listening. Every story lists what it was written from. */
export function ReadPage({ day }: { readonly day?: string }) {
  const { issue, error } = useIssue(day);
  if (error && !issue) {
    return (
      <>
        <TopBar title="Read the issue" />
        <Notice title="The issue could not be loaded" text="Check that the app is still running, then try again." />
      </>
    );
  }
  if (!issue) {
    return (
      <>
        <TopBar title="Read the issue" />
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 pt-2 md:px-6">
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-40" />
        </div>
      </>
    );
  }
  const home = issue.today ? "/issue" : `/issue/${issue.day}`;
  return (
    <>
    <TopBar title={dateLine(issue.day)} />
    <article className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 pt-1 pb-8 md:px-6">
      <header className="flex flex-col gap-2">
        <span className="t-eyebrow">{issue.today ? "Today's issue, to read" : "An issue, to read"}</span>
        <h1 className="t-page">{dateLine(issue.day)}</h1>
        <p className="text-sm text-muted-foreground">
          Written by AI from the posts listed under each story. Press a source to open the original.{" "}
          <a className="text-foreground underline underline-offset-4" href={home} onClick={(event) => go(event, home)}>
            Listen instead
          </a>
        </p>
      </header>
      {issue.sections.map((section) => (
        <section key={section.id} className="flex flex-col gap-6 border-t border-rule pt-4">
          {issue.sections.length > 1 || !section.implicit ? <h2 className="t-eyebrow text-pen-ink">{section.name}</h2> : null}
          {section.stories.length === 0 ? <p className="text-sm text-muted-foreground">Nothing in this section.</p> : null}
          {section.stories.map((story) => (
            <div key={story.id} className="flex flex-col gap-2">
              <h3 className="t-section text-balance">{story.title}</h3>
              <p className="text-base leading-relaxed">{story.spoken}</p>
              <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
                {story.sources.map((source, index) => (
                  <li key={index}>
                    Source:{" "}
                    {source.url ? (
                      <a className="text-foreground underline underline-offset-4" href={source.url} target="_blank" rel="noreferrer">
                        {source.title}
                      </a>
                    ) : (
                      <span className="text-foreground">{source.title}</span>
                    )}{" "}
                    ·{" "}
                    <a className="underline-offset-4 hover:underline" href={`/feed/${source.feed}`} onClick={(event) => go(event, `/feed/${source.feed}`)}>
                      {source.feedName}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </article>
    </>
  );
}
