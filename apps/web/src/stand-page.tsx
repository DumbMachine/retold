/**
 * Two pages that used to be a place of their own. Feeds are now a kind of thing in the Library, and a past
 * issue is a playlist like any other, so both are lists made of the shared parts.
 */
import { useEffect, useState } from "react";

import { replacePage } from "@/router";

import { loadIssues, type BackIssue } from "@/issue";
import { EmptyState, InlineNotice, ShelfRow, ShelfRowSkeleton, spanOf, TopBar } from "@/ui";

/** The old address of the feeds. It is the Library, showing feeds: the address is put right and nothing else is drawn. */
export function StandPage() {
  useEffect(() => {
    replacePage("/library?kind=feeds");
  }, []);
  return null;
}

/** Every past issue, newest first. Each opens as a playlist. */
export function BackIssuesPage() {
  const [issues, setIssues] = useState<readonly BackIssue[] | null>(null);
  const [error, setError] = useState(false);

  function pull(): void {
    setError(false);
    loadIssues()
      .then(setIssues)
      .catch(() => setError(true));
  }
  useEffect(pull, []);

  return (
    <div className="flex flex-col">
      <TopBar title="Past issues" />
      <div className="flex flex-col gap-1 px-4 pb-3 md:px-6">
        <h1 className="t-page">Past issues</h1>
        <p className="t-meta">One issue is written each day from your feeds. Every one is kept, and still plays.</p>
      </div>
      <div className="flex flex-col px-2 md:px-4">
        {error ? (
          <div className="px-2">
            <InlineNotice tone="problem" action={{ label: "Try again", onPress: pull }}>
              Past issues could not be loaded.
            </InlineNotice>
          </div>
        ) : issues === null ? (
          <ShelfRowSkeleton rows={6} />
        ) : issues.length === 0 ? (
          <EmptyState title="No issues yet" text="The first one is written the morning after you follow a feed." />
        ) : (
          issues.map((issue) => {
            const date = new Date(`${issue.day}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
            return (
              <ShelfRow
                key={issue.day}
                href={`/issue/${issue.day}`}
                cover={{ title: date, kind: "issue", figure: String(Number(issue.day.slice(8, 10))) }}
                title={date}
                menuTitle="Issue"
                meta={[`${issue.stories} ${issue.stories === 1 ? "story" : "stories"}`, issue.seconds > 0 ? spanOf(issue.seconds) : null, issue.cover?.lead.text].filter(Boolean).join(" · ")}
              />
            );
          })
        )}
      </div>
    </div>
  );
}
