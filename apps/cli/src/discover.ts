import path from "node:path";

import { resolveItemText } from "./article.ts";
import { addFeed, agentDirectory, listFeedSources, previewFeed, sampleFeed, type FeedDocument, type FeedPreview, type FeedSource } from "./feeds.ts";

/**
 * Publications offered on Discover. Append a record to add one.
 * `url` is the public feed. Saving runs the same subscribe path as any other feed.
 */
export const DISCOVER_CATEGORIES = [
  { id: "ai", label: "AI" },
  { id: "software", label: "Software" },
  { id: "product", label: "Product" },
  { id: "startups", label: "Startups" },
  { id: "business", label: "Business" },
  { id: "security", label: "Security" },
] as const;

export type DiscoverCategory = (typeof DISCOVER_CATEGORIES)[number]["id"];

export interface DiscoverSource {
  readonly id: string;
  readonly name: string;
  readonly author: string;
  readonly description: string;
  readonly site: string;
  readonly url: string;
  readonly category: DiscoverCategory;
}

export interface DiscoverListing extends DiscoverSource {
  readonly savedId: string | null;
}

export interface DiscoverCatalog {
  readonly categories: readonly { readonly id: DiscoverCategory; readonly label: string }[];
  readonly sources: readonly DiscoverListing[];
}

export interface DiscoverPreview extends FeedPreview {
  readonly author: string;
  readonly site: string;
  readonly category: DiscoverCategory;
  readonly savedId: string | null;
}

export const DISCOVER_SOURCES: readonly DiscoverSource[] = [
  {
    id: "ai-as-normal-technology",
    name: "AI as Normal Technology",
    author: "Arvind Narayanan and Sayash Kapoor",
    description: "What current AI systems can and cannot do.",
    site: "https://www.normaltech.ai",
    url: "https://www.normaltech.ai/feed",
    category: "ai",
  },
  {
    id: "algorithmic-bridge",
    name: "The Algorithmic Bridge",
    author: "Alberto Romero",
    description: "Essays on AI research, products, and the industry around them.",
    site: "https://www.thealgorithmicbridge.com",
    url: "https://www.thealgorithmicbridge.com/feed",
    category: "ai",
  },
  {
    id: "chinai",
    name: "ChinAI",
    author: "Jeffrey Ding",
    description: "Translations and notes on China's AI and technology ecosystem.",
    site: "https://chinai.substack.com",
    url: "https://chinai.substack.com/feed",
    category: "ai",
  },
  {
    id: "import-ai",
    name: "Import AI",
    author: "Jack Clark",
    description: "A weekly briefing on AI research and policy.",
    site: "https://importai.substack.com",
    url: "https://importai.substack.com/feed",
    category: "ai",
  },
  {
    id: "interconnects",
    name: "Interconnects",
    author: "Nathan Lambert",
    description: "How language models are trained, post-trained, and released.",
    site: "https://www.interconnects.ai",
    url: "https://www.interconnects.ai/feed",
    category: "ai",
  },
  {
    id: "latent-space",
    name: "Latent Space",
    author: "swyx and Alessio Fanelli",
    description: "Interviews and notes on AI engineering.",
    site: "https://www.latent.space",
    url: "https://www.latent.space/feed",
    category: "ai",
  },
  {
    id: "marcus-on-ai",
    name: "Marcus on AI",
    author: "Gary Marcus",
    description: "Criticism of AI claims, benchmarks, and deployments.",
    site: "https://garymarcus.substack.com",
    url: "https://garymarcus.substack.com/feed",
    category: "ai",
  },
  {
    id: "one-useful-thing",
    name: "One Useful Thing",
    author: "Ethan Mollick",
    description: "Practical notes on using AI at work and in the classroom.",
    site: "https://www.oneusefulthing.org",
    url: "https://www.oneusefulthing.org/feed",
    category: "ai",
  },
  {
    id: "bytebytego",
    name: "ByteByteGo",
    author: "Alex Xu",
    description: "System design explained with diagrams.",
    site: "https://blog.bytebytego.com",
    url: "https://blog.bytebytego.com/feed",
    category: "software",
  },
  {
    id: "cloudflare-blog",
    name: "The Cloudflare Blog",
    author: "Cloudflare",
    description: "Engineering notes from Cloudflare.",
    site: "https://blog.cloudflare.com",
    url: "https://blog.cloudflare.com/rss/",
    category: "software",
  },
  {
    id: "elevate",
    name: "Elevate",
    author: "Addy Osmani",
    description: "Engineering leadership and how large web apps are built.",
    site: "https://addyo.substack.com",
    url: "https://addyo.substack.com/feed",
    category: "software",
  },
  {
    id: "github-blog",
    name: "The GitHub Blog",
    author: "GitHub",
    description: "Product and engineering posts from GitHub.",
    site: "https://github.blog",
    url: "https://github.blog/feed/",
    category: "software",
  },
  {
    id: "netflix-tech",
    name: "Netflix TechBlog",
    author: "Netflix",
    description: "How Netflix builds and runs its systems.",
    site: "https://netflixtechblog.com",
    url: "https://netflixtechblog.com/feed",
    category: "software",
  },
  {
    id: "pragmatic-engineer",
    name: "The Pragmatic Engineer",
    author: "Gergely Orosz",
    description: "How software engineering works inside large companies.",
    site: "https://newsletter.pragmaticengineer.com",
    url: "https://newsletter.pragmaticengineer.com/feed",
    category: "software",
  },
  {
    id: "simon-willison",
    name: "Simon Willison's Weblog",
    author: "Simon Willison",
    description: "Notes on LLMs, data, and the tools around them.",
    site: "https://simonwillison.net",
    url: "https://simonwillison.net/atom/everything/",
    category: "software",
  },
  {
    id: "system-design",
    name: "The System Design Newsletter",
    author: "Neo Kim",
    description: "System design walkthroughs for working engineers.",
    site: "https://newsletter.systemdesign.one",
    url: "https://newsletter.systemdesign.one/feed",
    category: "software",
  },
  {
    id: "lennys-newsletter",
    name: "Lenny's Newsletter",
    author: "Lenny Rachitsky",
    description: "Product management, growth, and how teams build.",
    site: "https://www.lennysnewsletter.com",
    url: "https://www.lennysnewsletter.com/feed",
    category: "product",
  },
  {
    id: "refactoring",
    name: "Refactoring",
    author: "Luca Rossi",
    description: "Product and engineering management for software teams.",
    site: "https://refactoring.fm",
    url: "https://refactoring.fm/feed",
    category: "product",
  },
  {
    id: "inc42",
    name: "Inc42",
    author: "Inc42",
    description: "Startups and venture news from India.",
    site: "https://inc42.com",
    url: "https://inc42.com/feed/",
    category: "startups",
  },
  {
    id: "newcomer",
    name: "Newcomer",
    author: "Eric Newcomer",
    description: "Reporting on venture capital and startup deals.",
    site: "https://www.newcomer.co",
    url: "https://www.newcomer.co/feed",
    category: "startups",
  },
  {
    id: "not-boring",
    name: "Not Boring",
    author: "Packy McCormick",
    description: "Essays on companies, strategy, and new technology.",
    site: "https://www.notboring.co",
    url: "https://www.notboring.co/feed",
    category: "startups",
  },
  {
    id: "y-combinator",
    name: "Y Combinator",
    author: "Y Combinator",
    description: "Posts from the Y Combinator blog.",
    site: "https://www.ycombinator.com/blog",
    url: "https://www.ycombinator.com/blog/rss/",
    category: "startups",
  },
  {
    id: "benedict-evans",
    name: "Benedict Evans",
    author: "Benedict Evans",
    description: "Essays on where the technology industry is going.",
    site: "https://www.ben-evans.com",
    url: "https://www.ben-evans.com/benedictevans/rss.xml",
    category: "business",
  },
  {
    id: "construction-physics",
    name: "Construction Physics",
    author: "Brian Potter",
    description: "How buildings, infrastructure, and industry actually get made.",
    site: "https://www.construction-physics.com",
    url: "https://www.construction-physics.com/feed",
    category: "business",
  },
  {
    id: "platformer",
    name: "Platformer",
    author: "Casey Newton",
    description: "Reporting on platforms, policy, and the people who run them.",
    site: "https://www.platformer.news",
    url: "https://www.platformer.news/feed",
    category: "business",
  },
  {
    id: "rest-of-world",
    name: "Rest of World",
    author: "Rest of World",
    description: "Technology reporting from outside the usual US news cycle.",
    site: "https://restofworld.org",
    url: "https://restofworld.org/feed/rss",
    category: "business",
  },
  {
    id: "semianalysis",
    name: "SemiAnalysis",
    author: "Dylan Patel",
    description: "Deep dives on semiconductors, data centers, and AI infrastructure.",
    site: "https://semianalysis.com",
    url: "https://semianalysis.com/feed/",
    category: "business",
  },
  {
    id: "stratechery",
    name: "Stratechery",
    author: "Ben Thompson",
    description: "Strategy and business analysis of technology companies.",
    site: "https://stratechery.com",
    url: "https://stratechery.com/feed",
    category: "business",
  },
  {
    id: "the-diff",
    name: "The Diff",
    author: "Byrne Hobart",
    description: "Notes on finance, strategy, and technology businesses.",
    site: "https://www.thediff.co",
    url: "https://www.thediff.co/feed",
    category: "business",
  },
  {
    id: "krebs",
    name: "Krebs on Security",
    author: "Brian Krebs",
    description: "Investigations of cybercrime and the companies behind it.",
    site: "https://krebsonsecurity.com",
    url: "https://krebsonsecurity.com/feed/",
    category: "security",
  },
  {
    id: "schneier",
    name: "Schneier on Security",
    author: "Bruce Schneier",
    description: "Security, privacy, and the policy that follows from them.",
    site: "https://www.schneier.com",
    url: "https://www.schneier.com/feed/atom/",
    category: "security",
  },
];

export function findPublication(id: string): DiscoverSource | undefined {
  return DISCOVER_SOURCES.find((source) => source.id === id);
}

export function libraryMatch(
  source: Pick<DiscoverSource, "id" | "url">,
  feeds: readonly Pick<FeedSource, "id" | "url">[],
): string | null {
  const sameId = feeds.find((feed) => feed.id === source.id);
  if (sameId) return sameId.id;
  const address = canonicalUrl(source.url);
  const sameUrl = feeds.find((feed) => canonicalUrl(feed.url) === address);
  return sameUrl?.id ?? null;
}

export async function listPublications(): Promise<DiscoverCatalog> {
  const feeds = await listFeedSources();
  return {
    categories: DISCOVER_CATEGORIES,
    sources: DISCOVER_SOURCES.map((source) => ({
      ...source,
      savedId: libraryMatch(source, feeds),
    })),
  };
}

// The copy a publication page was painted from. Play asks for a post by its
// place in that list, so the same copy has to answer.
const SAMPLE_TTL_MS = 15 * 60 * 1000;
const samples = new Map<string, { readonly document: FeedDocument; readonly at: number }>();

async function sample(source: DiscoverSource, fresh: boolean): Promise<FeedDocument> {
  const kept = samples.get(source.id);
  if (!fresh && kept && Date.now() - kept.at < SAMPLE_TTL_MS) return kept.document;
  const document = await sampleFeed({
    id: source.id,
    name: source.name,
    description: source.description,
    url: source.url,
  });
  samples.set(source.id, { document, at: Date.now() });
  return document;
}

// The text to speak for one post of a publication that is not in the library:
// the feed's own full text, or the post's page, or the preview the feed gave.
export async function publicationText(id: string, index: number): Promise<{ readonly title: string; readonly text: string; readonly link?: string }> {
  const source = findPublication(id);
  if (!source) throw new Error("Unknown publication");
  const document = await sample(source, false);
  const item = Number.isInteger(index) ? document.items[index] : undefined;
  if (!item) throw new Error("Unknown post");
  const filled = item.body
    ? { body: item.body }
    : await resolveItemText(undefined, item.summary, item.link, { cacheDir: path.join(agentDirectory(), "articles") });
  return {
    title: item.title,
    text: filled.body ?? item.summary ?? item.title,
    ...(item.link ? { link: item.link } : {}),
  };
}

export async function openPublication(id: string): Promise<DiscoverPreview> {
  const source = findPublication(id);
  if (!source) throw new Error("Unknown publication");
  const document = await sample(source, true);
  const savedId = libraryMatch(source, await listFeedSources());
  return {
    ...previewFeed(document),
    author: source.author,
    site: source.site,
    category: source.category,
    savedId,
  };
}

export async function savePublication(id: string): Promise<FeedSource> {
  const source = findPublication(id);
  if (!source) throw new Error("Unknown publication");
  return addFeed({
    id: source.id,
    name: source.name,
    description: source.description,
    url: source.url,
  });
}

function canonicalUrl(value: string): string {
  try {
    const url = new URL(value);
    url.hash = "";
    return url.href;
  } catch {
    return value.trim();
  }
}
