/**
 * Search: every word of every post of the followed feeds, and every story of the library, in its retelling and in
 * the text it was cut from. A hit names where it is and shows the words around what matched.
 *
 *   GET /api/search?q=   { posts, stories }
 */
import { agentDirectory, listFeedSources } from "./feeds.ts";
import { readStoredFeed } from "./feed-store.ts";
import { listWorks, readUnits } from "./library.ts";

export interface PostHit {
  readonly feed: string;
  readonly feedName: string;
  readonly index: number;
  readonly title: string;
  readonly link?: string;
  readonly publishedAt?: string;
  readonly snippet: string;
}

export interface StoryHit {
  readonly work: string;
  readonly workTitle: string;
  readonly kind: string;
  /** The story's place in its work, from 0. */
  readonly index: number;
  readonly title: string;
  readonly snippet: string;
}

export interface SearchResult {
  readonly query: string;
  readonly posts: readonly PostHit[];
  readonly stories: readonly StoryHit[];
}

const LIMIT = 30;

/** The words of a query, each to be found somewhere in what matches, in any order. A quoted phrase stays whole. */
export function termsOf(query: string): string[] {
  const terms: string[] = [];
  for (const match of query.toLowerCase().matchAll(/"([^"]+)"|(\S+)/g)) {
    const term = (match[1] ?? match[2] ?? "").trim();
    if (term.length > 0) terms.push(term);
  }
  return terms;
}

/** How well a thing matches: nothing unless every term is in it, more when the terms are in its title. */
export function scoreOf(terms: readonly string[], title: string, text: string): number {
  if (terms.length === 0) return 0;
  const head = title.toLowerCase();
  const body = text.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (head.includes(term)) score += 3;
    else if (body.includes(term)) score += 1;
    else return 0;
  }
  return score;
}

/** The words around the first term found, about a line and a half of them. */
export function snippetOf(terms: readonly string[], text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const lower = flat.toLowerCase();
  const at = Math.min(...terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0), Number.MAX_SAFE_INTEGER);
  if (at === Number.MAX_SAFE_INTEGER) return flat.slice(0, 160);
  const start = Math.max(0, flat.lastIndexOf(" ", Math.max(0, at - 60)) + 1);
  const piece = flat.slice(start, start + 170);
  const end = piece.length === 170 ? piece.lastIndexOf(" ") : piece.length;
  return `${start > 0 ? "…" : ""}${piece.slice(0, end > 100 ? end : piece.length)}${start + 170 < flat.length ? "…" : ""}`;
}

export async function search(query: string, root = agentDirectory()): Promise<SearchResult> {
  const terms = termsOf(query);
  if (terms.length === 0 || terms.every((term) => term.length < 2)) return { query, posts: [], stories: [] };

  const posts: (PostHit & { score: number })[] = [];
  for (const feed of await listFeedSources()) {
    const stored = await readStoredFeed(feed.id, root).catch(() => undefined);
    for (const [index, item] of (stored?.document?.items ?? []).entries()) {
      const text = `${item.summary ?? ""} ${item.body ?? ""}`;
      const score = scoreOf(terms, item.title, text);
      if (score === 0) continue;
      posts.push({
        feed: feed.id,
        feedName: feed.name,
        index,
        title: item.title,
        ...(item.link ? { link: item.link } : {}),
        ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
        snippet: snippetOf(terms, item.body || item.summary || item.title),
        score,
      });
    }
  }

  const stories: (StoryHit & { score: number })[] = [];
  for (const work of await listWorks(root)) {
    if (work.stories.length === 0) continue;
    const units = await readUnits(work.id, root);
    for (const [index, story] of work.stories.entries()) {
      const passage = units.slice(story.from, story.to + 1).join(" ");
      const told = `${story.about} ${story.takeaway ?? ""} ${story.spoken ?? ""}`;
      const score = scoreOf(terms, `${story.title} ${work.title}`, `${told} ${passage}`);
      if (score === 0) continue;
      const inTold = scoreOf(terms, "", told) > 0;
      stories.push({ work: work.id, workTitle: work.title, kind: work.kind, index, title: story.title, snippet: snippetOf(terms, inTold ? told : passage), score });
    }
  }

  const when = (value: string | undefined) => (value ? Date.parse(value) || 0 : 0);
  posts.sort((left, right) => right.score - left.score || when(right.publishedAt) - when(left.publishedAt));
  stories.sort((left, right) => right.score - left.score || left.workTitle.localeCompare(right.workTitle) || left.index - right.index);
  return {
    query,
    posts: posts.slice(0, LIMIT).map(({ score: _score, ...hit }) => hit),
    stories: stories.slice(0, LIMIT).map(({ score: _score, ...hit }) => hit),
  };
}
