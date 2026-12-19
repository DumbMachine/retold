import { BookOpenText, ChevronRight, CircleCheck, History, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";

import { runBand } from "@/bands";
import { dateLine, issueTracks, loadLeftOut, useIssue, type Issue, type IssueSection, type LeftOutPost } from "@/issue";
import { itemTrack, usePlayer, type Track } from "@/player/player";
import { loadFeed, loadFeeds } from "@/reader";
import { go, navigate } from "@/router";
import { heardKey, setHeard } from "@/triage";
import { EmptyState, InlineNotice, ModelNotice, PlaylistHeader, Section, ShelfRow, TopBar, TrackRow, TrackRowSkeleton, spanOf, trackActions, useModel, usePlaylist, type Entry, type MenuItem, wholeActions } from "@/ui";

/**
 * A day's issue as a playlist: its stories are the tracks and its sections are the groups.
 * Today's is at /issue; a past day's at /issue/{day}.
 */
export function IssuePage({ day }: { readonly day?: string }) {
  const player = usePlayer();
  const { issue, error, reload } = useIssue(day);
  const [newest, setNewest] = useState<"idle" | "loading" | "none">("idle");

  const tracks = useMemo(() => (issue ? issueTracks(issue) : []), [issue]);
  const entries = useMemo<Entry[]>(() => tracks.map((track) => ({ key: heardKey(track), track })), [tracks]);
  const run = usePlaylist(entries, { name: `issue:${day ?? "today"}` });
  const model = useModel();

  if (error && !issue) {
    return (
      <>
        <TopBar title="Issue" />
        <div className="px-4 pt-6 md:px-6">
          <InlineNotice tone="problem" action={{ label: "Try again", onPress: reload }}>
            The issue could not be loaded.
          </InlineNotice>
        </div>
      </>
    );
  }
  if (!issue) {
    return (
      <>
        <TopBar />
        <div className="px-2 pt-28 md:px-4">
          <TrackRowSkeleton rows={8} />
        </div>
      </>
    );
  }

  const stories = issue.sections.flatMap((section) => section.stories);
  const name = issue.today ? "Today" : dateLine(issue.day);
  const here = issue.today ? "/issue" : `/issue/${issue.day}`;
  // The cover is the day of the month. A story's own figure ("370") on it was a number with no meaning.
  const lead = String(Number(issue.day.slice(8, 10)));
  const left = stories.reduce((sum, story, index) => (run.isHeard(index) ? sum : sum + story.seconds), 0);
  const total = stories.reduce((sum, story) => sum + story.seconds, 0);
  const writing = issue.sections.some((section) => section.status === "running" || section.status === "waiting");
  const failingAlone = (section: IssueSection) => section.status === "error" && !waitingOf(section) && model.ok && issue.sections.filter((other) => other.status === "error" || waitingOf(other)).length === 1;
  // A section is shown once it has stories, or when it alone needs a retry. Empty headings, and sections no feed is read for, are left out: the header says whether the issue is waiting or being written.
  const shown = issue.sections.filter((section) => section.stories.length > 0 || failingAlone(section));
  const sole = shown.length === 1 && shown[0]?.implicit === true;
  const readHref = issue.today ? "/read" : `/read/${issue.day}`;

  /** With no issue to hear, the newest posts of the feeds are the next best thing. */
  function playNewest() {
    setNewest("loading");
    loadFeeds()
      .then((feeds) => Promise.all(feeds.slice(0, 8).map((feed) => loadFeed(feed.id).catch(() => null))))
      .then((documents) => {
        const posts = documents
          .flatMap((feed) => (feed ? feed.items.map((item, index) => ({ at: item.publishedAt ? Date.parse(item.publishedAt) || 0 : 0, track: itemTrack(feed.id, feed.name, { ...item, index }) })) : []))
          .sort((one, other) => other.at - one.at)
          .slice(0, 20)
          .map((post) => post.track);
        if (posts.length === 0) {
          setNewest("none");
          return;
        }
        setNewest("idle");
        player.playTracks(posts, 0, { name: "the newest posts", href: "/library?kind=feeds" });
      })
      .catch(() => setNewest("none"));
  }

  const menu: MenuItem[] = [
    ...wholeActions(entries, player, "the issue"),
    ...(entries.length > 0 ? (["-"] as const) : []),
    { label: "Read it as text", icon: BookOpenText, onSelect: () => navigate(readHref) },
    { label: "Past issues", icon: History, onSelect: () => navigate("/stand/back") },
    ...(stories.length > 0
      ? ([
          "-",
          run.heardCount < stories.length
            ? { label: "Mark all as heard", icon: CircleCheck, onSelect: () => setHeard(entries.map((entry) => entry.key), true) }
            : { label: "Mark none as heard", icon: Undo2, onSelect: () => setHeard(entries.map((entry) => entry.key), false) },
        ] satisfies MenuItem[])
      : []),
  ];

  const empty = stories.length === 0;
  const failing = issue.sections.filter((section) => section.status === "error" || waitingOf(section));
  const latest = empty ? (issue as Issue & { readonly latest?: { readonly day: string; readonly stories: number; readonly seconds: number } }).latest : undefined;
  // With no stories written, the one play control plays the newest posts, and the meta line says so.
  const play = empty ? { state: newest === "loading" ? ("preparing" as const) : ("idle" as const), label: "Play the newest posts", onPress: playNewest, ...(newest === "none" ? { disabled: true } : {}) } : run.header;
  let at = 0;
  return (
    <>
      <TopBar title={issue.today ? `Today · ${dateLine(issue.day)}` : name} />
      <PlaylistHeader
        cover={{ title: dateLine(issue.day), kind: "issue", ...(lead ? { figure: lead } : {}) }}
        eyebrow={issue.today ? "Today's issue" : `Issue ${issue.number}`}
        title={dateLine(issue.day)}
        meta={!empty ? `${stories.length} ${stories.length === 1 ? "story" : "stories"} · ${spanOf(total)}` : newest === "none" ? "No stories, and no posts to play" : `${writing && model.ok ? "Being written" : "Not written yet"} · Play starts the newest posts`}
        description="Written by AI from the feeds you follow, one issue a day. Each story names the posts it came from."
        {...(run.heardCount > 0 && stories.length > 0 ? { progress: { value: run.heardCount / stories.length, label: `${run.heardCount} of ${stories.length} heard`, detail: left > 0 ? `${spanOf(left)} left` : "All heard" } } : {})}
        play={play}
        menu={menu}
      >
        {!model.ok && (failing.length > 0 || (empty && issue.today)) ? (
          <ModelNotice what={issue.today ? "Today's issue" : "This issue"} onRetry={() => Promise.all(failing.map((section) => runBand(section.id).catch(() => undefined))).then(reload)} />
        ) : failing.length > 1 ? (
          <InlineNotice tone="problem" action={{ label: "Try again", onPress: () => void Promise.all(failing.map((section) => runBand(section.id).catch(() => undefined))).then(reload) }}>
            {failing.length === issue.sections.length ? "This issue could not be written just now." : `${failing.length} sections could not be written just now.`}
          </InlineNotice>
        ) : writing && model.ok ? (
          <InlineNotice tone="working">{stories.length > 0 ? "Still being written. More stories join as they are finished." : "Today's issue is being written. The first stories appear in a minute or two."}</InlineNotice>
        ) : null}
        {run.problem ? <InlineNotice tone="problem">{run.problem}</InlineNotice> : null}
      </PlaylistHeader>

      <div className="flex flex-col gap-1 px-2 md:px-4">
        {issue.sections.length === 0 ? (
          <EmptyState title="No issue yet" text="An issue is written each day from the feeds you follow. Follow one from Add, and the first is written the next morning." action={{ label: "Go to your library", onPress: () => navigate("/library") }} />
        ) : null}
        {latest ? (
          <ShelfRow
            href={`/issue/${latest.day}`}
            cover={{ title: dateLine(latest.day), kind: "issue" }}
            title={`The last issue: ${dateLine(latest.day)}`}
            meta={[`${latest.stories} ${latest.stories === 1 ? "story" : "stories"}`, latest.seconds > 0 ? spanOf(latest.seconds) : null].filter(Boolean).join(" · ")}
          />
        ) : null}

        {shown.map((section) => {
          const first = at;
          at += section.stories.length;
          const rows = section.stories.map((story, offset) => {
            const index = first + offset;
            const track = tracks[index] as Track;
            const from = [...new Set(story.sources.map((source) => source.feedName))];
            const original = story.sources.find((source) => source.url)?.url;
            return (
              <TrackRow
                key={`${section.id}-${story.id}`}
                number={index + 1}
                title={story.title}
                subtitle={[spanOf(story.seconds), from.slice(0, 2).join(", ") + (from.length > 2 ? ` +${from.length - 2}` : "")].filter(Boolean).join(" · ")}
                state={run.stateOf(index)}
                heard={run.isHeard(index)}
                onPlay={() => run.play(index)}
                menuTitle="Story"
                actions={trackActions(track, { player, heard: run.isHeard(index), here, ...(original ? { original } : {}) })}
              />
            );
          });
          const body = (
            <>
              {failingAlone(section) ? (
                <div className="px-2 pb-1">
                  <InlineNotice tone="problem" action={{ label: "Try again", onPress: () => void runBand(section.id).then(reload).catch(() => undefined) }}>
                    This section could not be written just now.
                  </InlineNotice>
                </div>
              ) : null}
              {rows}
            </>
          );
          if (sole) return <div key={section.id}>{body}</div>;
          return (
            <Section key={section.id} title={section.name} count={section.stories.length > 0 ? `${section.stories.length} ${section.stories.length === 1 ? "story" : "stories"} · ${spanOf(section.stories.reduce((sum, story) => sum + story.seconds, 0))}` : ""}>
              {body}
            </Section>
          );
        })}

        <nav aria-label="More about this issue" className="mt-3 flex flex-col border-t border-hairline pt-1">
          <LinkRow href={readHref} icon={<BookOpenText className="size-5" strokeWidth={1.75} />} label="Read this issue as text" />
          <LinkRow href="/stand/back" icon={<History className="size-5" strokeWidth={1.75} />} label="Past issues" />
        </nav>
        {issue.read > 0 ? <LeftOut issue={issue} /> : null}
      </div>
    </>
  );
}

/** The old name. Home still asks for it until it has its own page. */
export const CoverPage = IssuePage;

function LinkRow({ href, icon, label }: { readonly href: string; readonly icon: React.ReactNode; readonly label: string }) {
  return (
    <a href={href} className="flex min-h-12 items-center gap-3 rounded-2xl px-2 text-[0.9375rem] transition-colors active:bg-muted [@media(hover:hover)]:hover:bg-muted/70" onClick={(event) => go(event, href)}>
      <span className="grid w-7 place-items-center text-muted-foreground">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
    </a>
  );
}

/** The sentence a section carries when it has no stories because the model is not answering. Older programs do not send it. */
function waitingOf(section: IssueSection): string | undefined {
  return (section as IssueSection & { readonly waiting?: string }).waiting;
}


/** What was read for the issue and not told, closed until asked for. */
function LeftOut({ issue }: { readonly issue: Issue }) {
  const [posts, setPosts] = useState<readonly LeftOutPost[] | null>(null);
  const [failed, setFailed] = useState(false);
  const count = issue.status === "running" ? null : issue.leftOut;
  const load = () => {
    setFailed(false);
    loadLeftOut(issue.today ? undefined : issue.day)
      .then(setPosts)
      .catch(() => setFailed(true));
  };
  return (
    <Section
      title="Left out"
      count={`${issue.read} posts read${count !== null ? ` · ${count} not told` : " so far"}`}
      collapsible
      defaultOpen={false}
      onOpenChange={(open) => {
        if (open && !posts) load();
      }}
    >
      {failed ? (
        <div className="px-2 pb-2">
          <InlineNotice tone="problem" action={{ label: "Try again", onPress: load }}>
            The list could not be loaded.
          </InlineNotice>
        </div>
      ) : null}
      {!posts && !failed ? <p className="t-meta px-2 pb-2">Loading…</p> : null}
      {posts ? (
        <ul className="flex flex-col px-2 pb-2">
          {posts.map((post, index) => (
            <li key={index} className="flex items-baseline justify-between gap-3 border-b border-hairline py-2 text-sm">
              {post.url ? (
                <a className="min-w-0 text-foreground underline-offset-4 hover:underline" href={post.url} target="_blank" rel="noreferrer">
                  {post.title}
                </a>
              ) : (
                <span className="min-w-0 text-foreground">{post.title}</span>
              )}
              <a className="t-meta shrink-0 underline-offset-4 hover:underline" href={`/feed/${post.feed}`} onClick={(event) => go(event, `/feed/${post.feed}`)}>
                {post.feedName}
              </a>
            </li>
          ))}
          {posts.length === 0 ? <li className="t-meta py-2">Nothing was left out.</li> : null}
        </ul>
      ) : null}
    </Section>
  );
}

/** A plain page that says one thing and offers one way on. Used for an address that leads nowhere. */
export function Notice({ title, text, action }: { readonly title: string; readonly text: string; readonly action?: { readonly href: string; readonly label: string } }) {
  return <EmptyState title={title} text={text} {...(action ? { action: { label: action.label, onPress: () => navigate(action.href) } } : {})} />;
}
