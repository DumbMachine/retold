import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useDismiss } from "@/lib/hooks/use-dismiss";
import {
  idlePreparation,
  pausePreparation,
  pausedQueue,
  resumePreparation,
  subscribePreparation,
  type PreparationItem,
  type PreparationProgress,
} from "@/player/prepare";
import { go } from "@/router";
import { cn } from "cn";

type ActivityPhase = "off" | "looking" | "running" | "pausing" | "paused" | "error" | "ready";

export function GenerationActivity() {
  const [progress, setProgress] = useState<PreparationProgress>(idlePreparation);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const phase = activityPhase(progress);
  useEffect(() => subscribePreparation(setProgress), []);

  const close = useCallback(() => {
    setOpen(false);
  }, []);
  useDismiss(open, close, rootRef);

  const canPause = phase === "running" || phase === "looking";
  const canResume = phase === "paused" || phase === "pausing";
  const count = chipCount(phase, progress);

  // Recording ahead is a setting. When it is off there is nothing happening to show.
  if (phase === "off") return null;

  return (
    <div ref={rootRef} className="relative shrink-0">
      <div className="flex h-8 items-center rounded-full bg-foreground/10 text-foreground">
        <button
          type="button"
          className="flex h-8 min-w-0 items-center gap-2 rounded-full pr-2 pl-3 text-left outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((current) => !current)}
        >
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              dotClass(phase),
              phase === "running" || phase === "looking" ? "animate-pulse" : "",
            )}
          />
          <span className="max-w-32 truncate text-sm sm:max-w-52">{chipLabel(phase, progress)}</span>
          {count ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{count}</span> : null}
        </button>
        {canPause || canResume ? (
          <button
            type="button"
            className="mr-1 flex size-6 items-center justify-center rounded-full hover:bg-foreground/10"
            aria-label={canResume ? "Resume background audio" : "Pause background audio"}
            onClick={() => {
              if (canResume) resumePreparation();
              else pausePreparation();
            }}
          >
            {canResume ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
          </button>
        ) : null}
      </div>
      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label="Background Audio Generation"
          className="absolute top-full right-0 z-50 mt-2 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-xl bg-popover p-3 text-popover-foreground shadow-lg ring-1 ring-foreground/10"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold">Background Audio Generation</h2>
              <p className="text-xs text-muted-foreground">{statusLine(phase, progress)}</p>
            </div>
            {canPause || canResume ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  if (canResume) resumePreparation();
                  else pausePreparation();
                }}
              >
                {canResume ? "Resume" : "Pause"}
              </Button>
            ) : null}
          </div>
          <ActivityBody
            phase={phase}
            progress={progress}
            onSettings={() => setOpen(false)}
            onRetry={() => resumePreparation()}
          />
        </div>
      ) : null}
    </div>
  );
}

function ActivityBody({
  phase,
  progress,
  onSettings,
  onRetry,
}: {
  phase: ActivityPhase;
  progress: PreparationProgress;
  onSettings: () => void;
  onRetry: () => void;
}) {
  switch (phase) {
    case "off":
      return (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Off. When on, the app records each new article before you press play, so nothing waits. Turn it on under Record ahead in Settings.
          </p>
          <a href="/settings" className="text-sm font-medium text-primary" onClick={(event) => {
            onSettings();
            go(event, "/settings");
          }}>
            Open Settings
          </a>
        </div>
      );
    case "looking":
      return <p className="text-sm text-muted-foreground">Checking which articles still need a recording.</p>;
    case "running":
    case "pausing":
    case "paused":
      return (
        <div className="flex flex-col gap-3">
          {progress.current ? (
            <NowPlaying item={progress.current} finishing={phase === "pausing"} />
          ) : null}
          <Queue items={progress.queue} />
          {progress.error ? <p className="text-xs text-destructive">{progress.error}</p> : null}
          <a href="/settings" className="text-xs text-muted-foreground underline-offset-4 hover:underline" onClick={(event) => {
            onSettings();
            go(event, "/settings");
          }}>
            Settings
          </a>
        </div>
      );
    case "error":
      return (
        <div className="flex flex-col items-start gap-3">
          <p className="text-sm text-destructive">{progress.error ?? "Could not prepare audio."}</p>
          <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        </div>
      );
    case "ready":
      return <p className="text-sm text-muted-foreground">Every current article already has a recording.</p>;
    default: {
      const unreachable: never = phase;
      return unreachable;
    }
  }
}

function NowPlaying({
  item,
  finishing,
}: {
  item: PreparationItem;
  finishing: boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{finishing ? "Finishing" : "Now"}</p>
      <div className="flex items-start gap-2 rounded-lg bg-foreground/5 px-2 py-1.5">
        <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />
        <ItemLines item={item} />
      </div>
    </div>
  );
}

function Queue({ items }: { items: readonly PreparationItem[] }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Queue{items.length > 0 ? ` · ${items.length}` : ""}
      </p>
      {items.length === 0 ? (
        <p className="px-2 text-sm text-muted-foreground">Nothing waiting.</p>
      ) : (
        <ol className="max-h-72 overflow-y-auto">
          {items.map((item, index) => (
            <li key={`${item.feed}\n${item.title}`} className="flex gap-3 px-2 py-1.5">
              <span className="w-5 shrink-0 pt-0.5 text-right text-xs text-muted-foreground tabular-nums">{index + 1}</span>
              <ItemLines item={item} />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function ItemLines({ item }: { item: PreparationItem }) {
  return (
    <span className="min-w-0">
      <span className="block truncate text-sm">{item.title}</span>
      {item.feed ? <span className="block truncate text-xs text-muted-foreground">{item.feed}</span> : null}
    </span>
  );
}

function activityPhase(progress: PreparationProgress): ActivityPhase {
  if (!progress.enabled) return "off";
  if (progress.paused && progress.running && progress.current) return "pausing";
  if (progress.paused) return "paused";
  if (progress.running && !progress.current) return "looking";
  if (progress.running) return "running";
  if (progress.error) return "error";
  return "ready";
}

function chipLabel(phase: ActivityPhase, progress: PreparationProgress): string {
  switch (phase) {
    case "off":
      return "Recording ahead: off";
    case "looking":
      return "Looking through feeds";
    case "running":
    case "pausing":
      return progress.current?.title ?? "Preparing speech";
    case "paused":
      return "Paused";
    case "error":
      return "Needs attention";
    case "ready":
      return "Up to date";
    default: {
      const unreachable: never = phase;
      return unreachable;
    }
  }
}

function chipCount(phase: ActivityPhase, progress: PreparationProgress): string | null {
  switch (phase) {
    case "running":
    case "pausing":
      return progress.total > 0 ? `${progress.done + 1}/${progress.total}` : null;
    case "paused":
      return progress.queue.length > 0 ? `${progress.queue.length} left` : null;
    case "off":
    case "looking":
    case "error":
    case "ready":
      return null;
    default: {
      const unreachable: never = phase;
      return unreachable;
    }
  }
}

function statusLine(phase: ActivityPhase, progress: PreparationProgress): string {
  switch (phase) {
    case "off":
      return "Off until you turn it on in Settings.";
    case "looking":
      return "Looking through your feeds.";
    case "running":
      return progress.total > 0 ? `${progress.done + 1} of ${progress.total}` : "Preparing speech.";
    case "pausing":
      return "Stopping.";
    case "paused":
      return pausedQueue(progress.queue.length);
    case "error":
      return progress.error ?? "Could not prepare audio.";
    case "ready":
      return "Every current article has a recording.";
    default: {
      const unreachable: never = phase;
      return unreachable;
    }
  }
}

function dotClass(phase: ActivityPhase): string {
  switch (phase) {
    case "running":
    case "looking":
    case "pausing":
    case "ready":
      return "bg-primary";
    case "paused":
    case "off":
      return "bg-muted-foreground";
    case "error":
      return "bg-destructive";
    default: {
      const unreachable: never = phase;
      return unreachable;
    }
  }
}
