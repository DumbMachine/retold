import { useEffect, useState } from "react";

import type { Story } from "@/bands";
import type { Track } from "@/player/player";
import { spokenText } from "@/player/speech";

export interface CoverLine {
  readonly figure: string;
  /** What the figure measures, in the story's own words. */
  readonly label: string;
  /** The story's title. */
  readonly text: string;
  readonly band: string;
  readonly story: string;
}

export interface Cover {
  readonly lead: CoverLine;
  readonly lines: readonly CoverLine[];
}

export interface IssueStory extends Story {
  readonly figure: string;
}

export interface IssueSection {
  readonly id: string;
  readonly name: string;
  readonly depth: "brief" | "deep";
  /** True for "From your feeds": the sources filed under no section of the reader's own. */
  readonly implicit?: true;
  readonly status: "running" | "ready" | "error" | "waiting";
  readonly error?: string;
  /** One plain sentence when the section has no stories because the model is not answering. Then there is no error. */
  readonly waiting?: string;
  readonly stories: readonly IssueStory[];
  readonly titles: number;
  readonly posts: number;
}

export interface Issue {
  readonly day: string;
  readonly number: number;
  readonly today: boolean;
  readonly status: "empty" | "running" | "ready";
  readonly cover: Cover | null;
  readonly sections: readonly IssueSection[];
  readonly seconds: number;
  readonly read: number;
  readonly leftOut: number | null;
  /** Whether the model is answering, the same object /api/status gives. */
  readonly model?: { readonly state: "ok" | "limited" | "signed-out" | "unknown"; readonly reason: string; readonly retryAt?: number; readonly using?: string; readonly preferred?: string };
  /** The most recent earlier issue that has stories, when this one has none. */
  readonly latest?: { readonly day: string; readonly stories: number; readonly seconds: number };
}

export interface BackIssue {
  readonly day: string;
  readonly number: number;
  readonly cover: Cover | null;
  readonly stories: number;
  readonly seconds: number;
}

export interface LeftOutPost {
  readonly title: string;
  readonly feed: string;
  readonly feedName: string;
  readonly url?: string;
}

export interface StandTitle {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly home: string;
  readonly sections: readonly string[];
  readonly fresh: number;
  readonly used: number;
  readonly error: string | null;
}

export interface Stand {
  readonly titles: readonly StandTitle[];
  readonly sections: readonly { readonly id: string; readonly name: string }[];
}

export async function loadIssue(day?: string): Promise<Issue> {
  const body = await getJson(day ? `/api/issue?day=${day}` : "/api/issue");
  if (!isRecord(body) || !Array.isArray(body.sections) || typeof body.day !== "string") throw new Error("Unexpected issue");
  return body as unknown as Issue;
}

export async function loadIssues(): Promise<readonly BackIssue[]> {
  const body = await getJson("/api/issues");
  if (!isRecord(body) || !Array.isArray(body.issues)) throw new Error("Unexpected issues");
  return body.issues as BackIssue[];
}

export async function loadLeftOut(day?: string): Promise<readonly LeftOutPost[]> {
  const body = await getJson(day ? `/api/issue/left-out?day=${day}` : "/api/issue/left-out");
  if (!isRecord(body) || !Array.isArray(body.posts)) throw new Error("Unexpected posts");
  return body.posts as LeftOutPost[];
}

export async function loadStand(): Promise<Stand> {
  const body = await getJson("/api/stand");
  if (!isRecord(body) || !Array.isArray(body.titles) || !Array.isArray(body.sections)) throw new Error("Unexpected stand");
  return body as unknown as Stand;
}

export async function dropTitle(id: string): Promise<{ id: string; name: string; description: string; url: string }> {
  const response = await fetch(`/api/feeds/${encodeURIComponent(id)}`, { method: "DELETE" });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok || !isRecord(body) || !isRecord(body.removed)) throw new Error(errorOf(body, "Could not drop that title"));
  return body.removed as { id: string; name: string; description: string; url: string };
}

/** Follow a site from its address. The app finds the feed. */
export interface Filed {
  readonly section: { readonly id: string; readonly name: string } | null;
  readonly why: string;
}

/** What to tell the reader after a follow: where the Editor put the source, in its own words. */
export function filedLine(name: string, filed: Filed | undefined): string {
  if (filed?.section) return `You now follow ${name}. The Editor will read it for ${filed.section.name}${filed.why ? `: ${filed.why}` : "."}`;
  return `You now follow ${name}. It is here to browse${filed?.why ? `: ${filed.why}` : "."} Tell the Editor if you want it in your issue.`;
}

export async function followAddress(address: string): Promise<{ id: string; name: string; filed?: Filed }> {
  const response = await fetch("/api/feeds/follow", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address }) });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok || !isRecord(body) || !isRecord(body.feed)) throw new Error(errorOf(body, "Could not follow that"));
  return { ...(body.feed as { id: string; name: string }), ...(isRecord(body.filed) ? { filed: body.filed as unknown as Filed } : {}) };
}

export async function importOpml(text: string): Promise<{ added: string[]; skipped: string[]; failed: string[] }> {
  const response = await fetch("/api/opml", { method: "POST", headers: { "content-type": "text/x-opml" }, body: text });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok || !isRecord(body)) throw new Error(errorOf(body, "Could not read that file"));
  return body as { added: string[]; skipped: string[]; failed: string[] };
}

export async function addTitle(input: { readonly id?: string; readonly name: string; readonly url: string; readonly description?: string }): Promise<void> {
  const response = await fetch("/api/feeds/add", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(errorOf(body, "Could not add that title"));
}

/**
 * The issue for a day, kept fresh. While it is still being written it is asked
 * for every few seconds, so stories appear as they are finished.
 */
export function useIssue(day: string | undefined, enabled = true): { readonly issue: Issue | null; readonly error: string | null; readonly reload: () => void } {
  const [issue, setIssue] = useState<Issue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const unsettled = issue === null || issue.status === "running" || issue.sections.some((section) => section.stories.some((story) => !story.scenes));

  useEffect(() => {
    setIssue(null);
    setError(null);
  }, [day]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const pull = () => {
      loadIssue(day)
        .then((next) => {
          if (cancelled) return;
          setIssue(next);
          setError(null);
        })
        .catch((caught: unknown) => {
          if (!cancelled) setError(caught instanceof Error ? caught.message : "Could not load the issue");
        });
    };
    pull();
    const timer = window.setInterval(pull, unsettled ? 4_000 : 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [day, enabled, unsettled, tick]);

  return { issue, error, reload: () => setTick((current) => current + 1) };
}

/** Every story of an issue as a queue, in the order of the contents page. */
export function issueTracks(issue: Issue): Track[] {
  return issue.sections.flatMap((section) =>
    section.stories.map((story, index) => ({
      feedId: `band:${section.id}`,
      index,
      title: story.title,
      spoken: spokenText(story.spoken),
      feedName: section.name,
      href: issue.today ? "/" : `/issue/${issue.day}`,
      day: issue.day,
      ...(story.figure ? { figure: story.figure } : {}),
    })),
  );
}

export function storyOf(issue: Issue, track: Track): { readonly section: IssueSection; readonly story: IssueStory } | undefined {
  const section = issue.sections.find((item) => `band:${item.id}` === track.feedId);
  const story = section?.stories.find((item, index) => index === track.index && item.title === track.title) ?? section?.stories.find((item) => item.title === track.title);
  return section && story ? { section, story } : undefined;
}

export function clockOf(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function minutesOf(seconds: number): string {
  if (seconds < 60) return "under a minute";
  const minutes = Math.round(seconds / 60);
  return `about ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

export function dateLine(day: string): string {
  const date = new Date(`${day}T12:00:00`);
  return Number.isNaN(date.getTime()) ? day : date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

async function getJson(path: string): Promise<unknown> {
  const response = await fetch(path);
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(errorOf(body, "Could not load that"));
  return body;
}

function errorOf(body: unknown, fallback: string): string {
  return isRecord(body) && typeof body.error === "string" ? body.error : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
