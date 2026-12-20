/** /ui: every shared part on one page, with made-up content. It is for whoever builds a page, to see the parts together. */
import { BookOpen, Download, ListPlus, Plus, Search, Share, Trash2 } from "lucide-react";
import { useState } from "react";

import { ActionSheet, Agent, Chip, Cover, EmptyState, LikeButton, Mark, IconButton, InlineNotice, PlayButton, PlaylistHeader, ProgressBar, Section, TopBar, TrackRow, TrackRowSkeleton, type MenuItem, type TrackState } from "@/ui";
import { openWelcome } from "@/welcome";

const ROWS = ["Why buyers go quiet after a good call", "The four questions that find the real problem", "Price is never the first objection", "A discovery call, minute by minute", "What a champion does when you are not in the room", "Closing is a calendar, not a speech"];

export function Gallery() {
  const [playing, setPlaying] = useState<number | null>(1);
  const [chip, setChip] = useState("All");
  const [sheet, setSheet] = useState(false);
  const actions: MenuItem[] = [
    { label: "Play next", icon: ListPlus, onSelect: () => undefined },
    { label: "Add to a playlist", icon: Plus, hint: "Choose one or make a new one", onSelect: () => undefined },
    { label: "Share", icon: Share, onSelect: () => undefined },
    "-",
    { label: "Remove", icon: Trash2, destructive: true, onSelect: () => undefined },
  ];
  const stateOf = (index: number): TrackState => (index === playing ? "playing" : index === 5 ? "unavailable" : "idle");
  return (
    <>
      <TopBar
        title="The Sales Book"
        tabTitle="UI parts"
        actions={
          <IconButton label="Search" onPress={() => undefined}>
            <Search strokeWidth={1.75} />
          </IconButton>
        }
        menu={actions}
      />
      <PlaylistHeader
        cover={{ title: "The Sales Book", kind: "book" }}
        eyebrow="Book"
        title="The Sales Book"
        meta="42 stories · 2 h 10 min · 12 heard"
        description="How a sale really moves: who decides, what they are afraid of, and what to ask so they tell you. Seven parts, from the first call to the signed order, with the author's own scripts and the numbers behind them."
        progress={{ value: 0.29, label: "12 of 42 heard", detail: "1 h 32 min left" }}
        play={{ state: playing === null ? "idle" : "playing", label: playing === null ? "Continue" : "Pause", onPress: () => setPlaying(playing === null ? 1 : null) }}
        actions={
          <>
            <IconButton label="Add to a playlist" onPress={() => setSheet(true)}>
              <Plus strokeWidth={1.75} />
            </IconButton>
            <IconButton label="Record ahead" onPress={() => undefined}>
              <Download strokeWidth={1.75} />
            </IconButton>
          </>
        }
        menu={actions}
      >
        <div className="scrollbar-hide -mx-4 flex gap-2 overflow-x-auto px-4">
          {["All", "Feeds", "Books", "Playlists", "Made for you"].map((label) => (
            <Chip key={label} label={label} on={chip === label} onPress={() => setChip(label)} {...(label === "Feeds" ? { count: 26 } : {})} />
          ))}
        </div>
      </PlaylistHeader>
      <div className="flex flex-col gap-3 px-2 md:px-4">
        <div className="flex flex-col gap-2 px-2">
          <InlineNotice tone="working">Writing the stories. You can start listening now.</InlineNotice>
          <InlineNotice tone="problem" action={{ label: "Try again", onPress: () => undefined }}>
            The model did not answer. 90 of 142 stories are ready.
          </InlineNotice>
          <ProgressBar value={0.63} label="Written 90 of 142 stories" detail="about 6 min left" />
          <ProgressBar label="Getting the transcript" />
        </div>
        <Section title="Part one: Before the call" count="6 stories · 18 min" progress={0.33} collapsible>
          {ROWS.map((title, index) => (
            <TrackRow key={title} number={index + 1} title={title} subtitle={index === 5 ? "Being written" : `${3 + (index % 3)} min`} state={stateOf(index)} heard={index === 0} {...(index === 2 ? { progress: 0.4 } : {})} onPlay={() => setPlaying(index)} actions={actions} />
          ))}
        </Section>
        <Section title="From your feeds" action={<IconButton label="Search" onPress={() => undefined}><Search strokeWidth={1.75} /></IconButton>}>
          <TrackRow cover={{ title: "Simon Willison", kind: "feed" }} title="A long headline that wraps onto a second line because headlines are never cut short here" subtitle="Simon Willison · 4 min" badge="New" onPlay={() => undefined} actions={actions} />
          <TrackRow cover={{ title: "Stratechery", kind: "feed" }} title="An interview about aggregation" subtitle="Stratechery · 12 min" heard onPlay={() => undefined} actions={actions} />
          <TrackRow cover={{ title: "Latent Space", kind: "feed" }} title="Getting ready to speak" subtitle="Latent Space · 9 min" state="preparing" onPlay={() => undefined} trailing="9:02" />
          <TrackRow figure="$90M" title="Runlayer raises $90 million for agent governance" subtitle="From 3 sources · 1 min" onPlay={() => undefined} actions={actions} />
          <TrackRow figure="95%" title="A story of the issue that is paused" subtitle="From 2 sources · 1 min" state="paused" onPlay={() => undefined} actions={actions} />
        </Section>
        <Section title="Loading">
          <TrackRowSkeleton rows={3} lead="cover" />
        </Section>
        <div className="flex flex-wrap items-center gap-4 px-2 py-2">
          <PlayButton size="lg" state="idle" label="Play" onPress={() => undefined} />
          <PlayButton size="md" state="playing" label="Pause" onPress={() => undefined} />
          <PlayButton size="sm" state="preparing" label="Pause" onPress={() => undefined} />
          <PlayButton size="md" state="idle" label="Play" onPress={() => undefined} disabled />
          {([28, 40, 56, 96] as const).map((size) => (
            <Cover key={size} title="Hacker News" kind="feed" size={size} />
          ))}
          <Cover title="Today" kind="issue" figure="$90M" size={96} />
          <Cover title="Liked" kind="liked" size={96} />
          <LikeButton track={{ feedId: "gallery", index: 0, title: "A gallery track", spoken: "A gallery track.", feedName: "Gallery" }} />
          <button type="button" className="btn btn-line lip-sm" onClick={() => openWelcome("tour")}>
            The tour
          </button>
          <button type="button" className="btn btn-line lip-sm" onClick={() => openWelcome("clipper")}>
            The clipper
          </button>
          <Mark size={64} wordmark breathe />
          {(["editor", "reader", "cutter", "teller", "quizzer", "scout"] as const).map((who) => <Agent key={who} who={who} size={56} />)}
          <Agent who="reader" mood="asleep" size={56} />
          <Cover title="Learn SPIN selling" kind="playlist" size={96} />
          <Cover title="A video about pricing" kind="video" size={56} />
        </div>
        <EmptyState icon={BookOpen} title="Nothing here yet" text="Follow a site, add a book, or ask the agent to make you something to listen to." action={{ label: "Add something", onPress: () => setSheet(true) }} />
      </div>
      <ActionSheet open={sheet} onClose={() => setSheet(false)} title="Add to a playlist">
        <div className="flex flex-col px-2 pb-3">
          <TrackRow cover={{ title: "Learn SPIN selling", kind: "playlist" }} title="Learn SPIN selling" subtitle="5 tracks" onPlay={() => setSheet(false)} />
          <TrackRow cover={{ title: "For the commute", kind: "playlist" }} title="For the commute" subtitle="12 tracks" onPlay={() => setSheet(false)} />
        </div>
      </ActionSheet>
    </>
  );
}
