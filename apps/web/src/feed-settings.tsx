import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  formatWhen,
  isRefreshMinutes,
  loadFeedSettings,
  REFRESH_CHOICES,
  REFRESH_LABELS,
  refreshAllFeeds,
  refreshFeed,
  saveFeedSettings,
  type FeedInterval,
  type FeedSettings,
  type RefreshMinutes,
} from "@/reader";

const INTERVALS = REFRESH_CHOICES.map((value) => ({ value, label: REFRESH_LABELS[value] }));

export function FeedSettingsSection() {
  const [settings, setSettings] = useState<FeedSettings | null>(null);
  const [minutes, setMinutes] = useState<FeedSettings["refreshMinutes"]>(60);
  const [onStart, setOnStart] = useState(false);
  const [intervals, setIntervals] = useState<Record<string, FeedInterval>>({});
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadFeedSettings()
      .then((next) => {
        if (cancelled) return;
        apply(next, setSettings, setMinutes, setOnStart, setIntervals);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "Could not read feed settings.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onSave(): Promise<void> {
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      const saved = await saveFeedSettings({ refreshMinutes: minutes, refreshOnStart: onStart, intervals });
      apply(saved, setSettings, setMinutes, setOnStart, setIntervals);
      setNotice("Saved.");
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Could not save feed settings.");
    } finally {
      setSaving(false);
    }
  }

  async function onRefresh(id: string): Promise<void> {
    setRefreshing(id);
    setNotice(null);
    setError(null);
    try {
      await refreshFeed(id);
      apply(await loadFeedSettings(), setSettings, setMinutes, setOnStart, setIntervals);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Could not refresh that feed.");
    } finally {
      setRefreshing(null);
    }
  }

  async function onRefreshAll(): Promise<void> {
    setRefreshing("all");
    setNotice(null);
    setError(null);
    try {
      await refreshAllFeeds();
      apply(await loadFeedSettings(), setSettings, setMinutes, setOnStart, setIntervals);
      setNotice("Every source was checked.");
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Could not refresh feeds.");
    } finally {
      setRefreshing(null);
    }
  }

  if (!settings && !error) return <Skeleton className="h-40" />;
  if (!settings) return error ? <p className="text-sm text-destructive">{error}</p> : null;

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="t-section">How often feeds are checked</h2>
        <p className="text-sm text-muted-foreground">
          Opening a feed shows the saved items. A feed is checked again in the background, and no more often than the
          interval below. The last good list stays on the page when a check fails.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="feed-interval">Do not refresh more often than</Label>
        <Select
          value={String(minutes)}
          onValueChange={(value) => {
            const next = INTERVALS.find((choice) => String(choice.value) === value);
            if (!next) return;
            setMinutes(next.value);
            setNotice(null);
          }}
        >
          <SelectTrigger id="feed-interval" className="w-48">
            <span>{INTERVALS.find((choice) => choice.value === minutes)?.label ?? "1 hour"}</span>
          </SelectTrigger>
          <SelectContent>
            {INTERVALS.map((choice) => (
              <SelectItem key={choice.value} value={String(choice.value)}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <label htmlFor="feed-on-start" className="flex items-start gap-3">
        <Checkbox
          id="feed-on-start"
          className="mt-0.5"
          checked={onStart}
          onCheckedChange={(checked) => {
            setOnStart(checked);
            setNotice(null);
          }}
        />
        <span className="flex flex-col gap-1">
          <span className="text-sm font-medium">Refresh when the app opens</span>
          <span className="text-sm text-muted-foreground">
            Off until you turn it on. While the app is open, feeds still refresh on the interval above.
          </span>
        </span>
      </label>
      <ul className="flex flex-col gap-3">
        {settings.feeds.map((feed) => {
          const selected = intervals[feed.id] ?? "default";
          return (
            <li key={feed.id} className="flex flex-col gap-2 border-t border-border pt-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="text-sm font-medium">{feed.name}</span>
                  <span className="text-sm text-muted-foreground">{feedStatus(feed.succeededAt, feed.error)}</span>
                </div>
                <Button type="button" variant="outline" disabled={refreshing !== null} onClick={() => void onRefresh(feed.id)}>
                  {refreshing === feed.id ? "Checking..." : "Refresh"}
                </Button>
              </div>
              <Select
                value={String(selected)}
                onValueChange={(value) => {
                  if (value === null) return;
                  const next = intervalFrom(value, minutes);
                  if (next === undefined) return;
                  setIntervals((current) => ({ ...current, [feed.id]: next }));
                  setNotice(null);
                }}
              >
                <SelectTrigger className="w-56" aria-label={`${feed.name} refresh`}>
                  <span>{intervalLabel(selected)}</span>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">Same as the default</SelectItem>
                  <SelectItem value="never">Never</SelectItem>
                  {INTERVALS.filter((choice) => choice.value > minutes).map((choice) => (
                    <SelectItem key={choice.value} value={String(choice.value)}>
                      {choice.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={saving || refreshing !== null} onClick={() => void onSave()}>
          {saving ? "Saving..." : "Save"}
        </Button>
        <Button type="button" variant="outline" disabled={refreshing !== null} onClick={() => void onRefreshAll()}>
          {refreshing === "all" ? "Checking..." : "Refresh all"}
        </Button>
        {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </div>
    </section>
  );
}

function apply(
  next: FeedSettings,
  setSettings: (settings: FeedSettings) => void,
  setMinutes: (minutes: FeedSettings["refreshMinutes"]) => void,
  setOnStart: (onStart: boolean) => void,
  setIntervals: (intervals: Record<string, FeedInterval>) => void,
): void {
  setSettings(next);
  setMinutes(next.refreshMinutes);
  setOnStart(next.refreshOnStart);
  const intervals: Record<string, FeedInterval> = {};
  for (const feed of next.feeds) intervals[feed.id] = feed.interval;
  setIntervals(intervals);
}

function intervalFrom(value: string, floor: RefreshMinutes): FeedInterval | undefined {
  if (value === "default" || value === "never") return value;
  const minutes = Number(value);
  if (!isRefreshMinutes(minutes) || minutes <= floor) return undefined;
  return minutes;
}

function intervalLabel(interval: FeedInterval): string {
  switch (interval) {
    case "default":
      return "Same as the default";
    case "never":
      return "Never";
    case 20:
    case 60:
    case 120:
    case 360:
    case 720:
    case 1440:
      return REFRESH_LABELS[interval];
    default: {
      const unreachable: never = interval;
      return unreachable;
    }
  }
}

function feedStatus(succeededAt: number | null, error: string | null): string {
  const updated = succeededAt === null ? "Not saved yet" : `Updated ${formatWhen(new Date(succeededAt).toISOString()) ?? ""}`;
  return error ? `${updated}. ${error}` : updated;
}
