import { ArrowDown, ArrowUp, ListStart, ListX, SquareArrowOutUpRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useFeedHome } from "@/feed-cover";
import { useIsMobile } from "@/hooks/use-mobile";
import { trackCover, usePlaybackClock, usePlayer, type Track } from "@/player/player";
import { navigate } from "@/router";
import { closeUpNext, leaveScreen } from "@/screen";
import { dragDown } from "@/sheet-drag";
import { ConfirmSheet, IconButton, Section, Sortable, TrackRow, say, spanOf, trackWord, type MenuItem, type TrackState } from "@/ui";
import { cn } from "cn";

/**
 * The queue, as three runs and what is behind them:
 *   Now playing.
 *   Next in queue: what the listener put there, in their order. These can be dragged, moved and removed.
 *   Next from {playlist}: the rest of the playlist being played.
 *   Played before: what is behind the one playing, closed until asked for.
 * Every line is the same row as everywhere else. Pressing one plays it and leaves the order alone.
 * On a phone it is a sheet over Now Playing; on a wide screen a panel at the right, above the bar.
 */
export function UpNext() {
  const player = usePlayer();
  const phone = useIsMobile();
  const [asking, setAsking] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const current = player.track;
  // Something put in the queue while nothing played has not started. It is first in line, not playing.
  const clock = usePlaybackClock();
  // After a reload the track that was playing is still the one playing, paused where it was.
  const waiting = current !== null && !player.begun && clock.currentTime < 1;
  const first = waiting ? player.cursor : player.cursor + 1;
  const ahead = player.queue.slice(first).map((track, index) => ({ track, at: first + index }));
  const split = ahead.findIndex((item) => item.track.via !== "queue");
  const mine = split < 0 ? ahead : ahead.slice(0, split);
  const rest = split < 0 ? [] : ahead.slice(split);
  const behind = player.queue.slice(0, player.cursor).map((track, at) => ({ track, at }));
  const runName = rest[0]?.track.from?.name ?? rest[0]?.track.feedName ?? "";
  const total = mine.length + rest.length;
  const seconds = [...mine, ...rest].reduce((sum, item) => sum + lengthOf(item.track), 0);
  // A long book is handed to the queue a stretch at a time. The rest follows as it is heard.
  const more = rest.length >= 20 && /^lib(?:text)?:/.test(rest[0]?.track.feedId ?? "");
  const oneRun = rest.every((item) => (item.track.from?.name ?? item.track.feedName) === runName);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeUpNext();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  function actionsFor(track: Track, at: number, where: "now" | "mine" | "rest" | "behind"): MenuItem[] {
    const slot = mine.findIndex((item) => item.at === at);
    return [
      ...(where !== "now" && !(where === "mine" && slot === 0)
        ? [
            {
              label: "Play next",
              icon: ListStart,
              onSelect: () => {
                player.playNext(track);
                say("Will play next.");
              },
            },
          ]
        : []),
      ...(where === "mine" && slot > 0 ? [{ label: "Move up", icon: ArrowUp, onSelect: () => player.move(track, -1) }] : []),
      ...(where === "mine" && slot < mine.length - 1 ? [{ label: "Move down", icon: ArrowDown, onSelect: () => player.move(track, 1) }] : []),
      { label: "Remove from the queue", icon: ListX, onSelect: () => player.remove(track) },
      "-",
      { label: `Go to ${track.from?.name ?? track.feedName}`, icon: SquareArrowOutUpRight, onSelect: () => leaveTo(track.from?.href ?? homeOf(track)) },
    ];
  }

  const state: TrackState = player.preparing ? "preparing" : player.phase === "playing" ? "playing" : "paused";

  return (
    <div className={cn("fixed inset-0 z-[70] flex justify-end", phone ? "items-end bg-black/40 motion-safe:animate-[fade-in_140ms_ease-out]" : "pointer-events-none bottom-[calc(var(--player-height)+1rem)]")} onClick={closeUpNext}>
      <div
        ref={sheet}
        role="dialog"
        aria-label="Queue"
        className={cn(
          "pointer-events-auto flex w-full flex-col overflow-hidden bg-popover text-popover-foreground transition-transform duration-200 ease-out",
          phone
            ? "h-[88svh] rounded-t-2xl pb-[env(safe-area-inset-bottom)] shadow-2xl motion-safe:animate-[sheet-up_220ms_cubic-bezier(0.2,0.8,0.2,1)]"
            : "h-full max-w-sm border-l border-hairline shadow-xl motion-safe:animate-[fade-in_140ms_ease-out]",
        )}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 touch-none flex-col" onPointerDown={phone ? dragDown(sheet, closeUpNext, 90) : undefined}>
          {phone ? (
            <span className="grid h-5 place-items-center" aria-hidden="true">
              <span className="h-1 w-9 rounded-full bg-foreground/25" />
            </span>
          ) : null}
          <div className={cn("flex items-center justify-between gap-2 pr-2 pl-5", phone ? "pb-1" : "pt-3 pb-1")}>
            <div className="flex min-w-0 flex-col">
              <h2 className="t-section">Queue</h2>
              {total > 0 ? <p className="t-meta" data-ui="queue-count">{`${total} next · about ${spanOf(seconds)}`}</p> : null}
            </div>
            <IconButton label="Close the queue" onPress={closeUpNext}>
              <X />
            </IconButton>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-6">
          {!current ? <p className="px-3 py-6 text-sm text-muted-foreground">Nothing is playing. Press anything to play it. Play next and Add to queue are in a row's More menu.</p> : null}

          {current && !waiting ? (
            <>
              <Heading>Now playing</Heading>
              <QueueRow track={current} state={state} onPlay={player.toggle} actions={actionsFor(current, player.cursor, "now")} />
            </>
          ) : null}

          {current && (mine.length > 0 || rest.length === 0) ? (
            <>
              <div className="flex items-center justify-between gap-3 pr-2">
                <Heading>{waiting ? "First in line" : "Next in queue"}</Heading>
                {mine.length + rest.length > 0 && !waiting ? (
                  <button type="button" className="mt-3 h-9 rounded-full px-3 text-sm text-muted-foreground" onClick={() => setAsking(true)}>
                    Clear
                  </button>
                ) : null}
              </div>
              {mine.length === 0 ? (
                <p className="px-3 py-2 text-sm text-muted-foreground">Nothing after this. Play next and Add to queue are in a row's More menu.</p>
              ) : (
                <Sortable
                  items={mine}
                  keyOf={(item) => keyOf(item.track)}
                  nameOf={(item) => item.track.title}
                  onArrange={(item, slot) => player.arrange(item.track, slot)}
                  render={(item) => <QueueRow track={item.track} state="idle" onPlay={() => player.jump(item.at)} actions={actionsFor(item.track, item.at, "mine")} />}
                />
              )}
            </>
          ) : null}

          {rest.length > 0 ? (
            <>
              <div className="flex items-center justify-between gap-3 pr-2">
                <Heading>{oneRun && runName ? `Next from ${runName}` : "Next from what was playing"}</Heading>
                {mine.length === 0 ? (
                  <button type="button" className="mt-3 h-9 rounded-full px-3 text-sm text-muted-foreground" onClick={() => setAsking(true)}>
                    Clear
                  </button>
                ) : null}
              </div>
              <Sortable
                items={rest}
                keyOf={(item) => keyOf(item.track)}
                nameOf={(item) => item.track.title}
                onArrange={(item, slot) => player.arrange(item.track, slot)}
                render={(item) => <QueueRow track={item.track} state="idle" onPlay={() => player.jump(item.at)} actions={actionsFor(item.track, item.at, "rest")} />}
              />
              {more ? <p className="px-3 pt-2 text-sm text-muted-foreground">{`More of ${runName || "the book"} joins as you listen.`}</p> : null}
            </>
          ) : null}

          {behind.length > 0 ? (
            <div className="pt-3">
              <Section title="Played before" count={String(behind.length)} collapsible defaultOpen={false}>
                {[...behind].reverse().map((item) => (
                  <QueueRow key={keyOf(item.track)} track={item.track} state="idle" onPlay={() => player.jump(item.at)} actions={actionsFor(item.track, item.at, "behind")} />
                ))}
              </Section>
            </div>
          ) : null}
        </div>
      </div>

      <div onClick={(event) => event.stopPropagation()}>
        <ConfirmSheet
          open={asking}
          title="Clear the queue?"
          text={`${mine.length + rest.length} ${mine.length + rest.length === 1 ? "item is" : "items are"} waiting after the one playing. Nothing is deleted; they just leave the queue.`}
          confirm="Clear"
          onClose={() => setAsking(false)}
          onConfirm={() => {
            player.clearUpcoming();
            setAsking(false);
            say("Queue cleared.");
          }}
        />
      </div>
    </div>
  );
}

interface Line {
  readonly track: Track;
  readonly at: number;
}

function leaveTo(href: string): void {
  leaveScreen();
  navigate(href);
}

function Heading({ children }: { readonly children: React.ReactNode }) {
  return <h3 className="t-eyebrow truncate px-3 pt-4 pb-1 text-muted-foreground">{children}</h3>;
}

function QueueRow({ track, state, onPlay, actions }: { readonly track: Track; readonly state: TrackState; readonly onPlay: () => void; readonly actions: MenuItem[] }) {
  const home = useFeedHome(track.feedId);
  return <TrackRow title={track.title} subtitle={track.feedName} cover={trackCover(track, home)} state={state} onPlay={onPlay} actions={actions} menuTitle={trackWord(track)} />;
}

/** About how long a track takes to hear: its own length when it carries one, else from its text. */
function lengthOf(track: Track): number {
  const known = (track as { readonly seconds?: number }).seconds;
  return typeof known === "number" && known > 0 ? known : track.spoken.length / 15;
}

function keyOf(track: Track): string {
  return `${track.feedId}:${track.index}:${track.title}`;
}

/** The page of whatever a track belongs to. */
function homeOf(track: Track): string {
  if (track.feedId.startsWith("band:")) return track.href?.startsWith("/") ? track.href : "/issue";
  const work = /^lib(?:text)?:(.+)$/.exec(track.feedId)?.[1];
  if (work) return `/library/${work}`;
  const list = /^list:(.+)$/.exec(track.feedId)?.[1];
  if (list) return `/list/${list}`;
  if (track.playlistId) return `/playlist/${track.playlistId}`;
  if (/^[a-z0-9-]+$/.test(track.feedId)) return `/feed/${track.feedId}`;
  return track.href?.startsWith("/") ? track.href : "/";
}
