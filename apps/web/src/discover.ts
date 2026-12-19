export interface DiscoverCategory {
  readonly id: string;
  readonly label: string;
}

export interface DiscoverSource {
  readonly id: string;
  readonly name: string;
  readonly author: string;
  readonly description: string;
  readonly site: string;
  readonly url: string;
  readonly category: string;
  readonly savedId: string | null;
}

export interface DiscoverCatalog {
  readonly categories: readonly DiscoverCategory[];
  readonly sources: readonly DiscoverSource[];
}

export interface DiscoverItem {
  readonly index: number;
  readonly title: string;
  readonly link?: string;
  readonly publishedAt?: string;
  readonly summary?: string;
  readonly audio?: string;
}

export interface DiscoverPreview {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly title: string;
  readonly siteUrl?: string;
  readonly author: string;
  readonly site: string;
  readonly category: string;
  readonly savedId: string | null;
  readonly items: readonly DiscoverItem[];
}

export interface SavedPublication {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly url: string;
  readonly filed?: { readonly section: { readonly id: string; readonly name: string } | null; readonly why: string };
}

export async function loadDiscover(): Promise<DiscoverCatalog> {
  const body = await readJson("/api/discover");
  if (!isCatalog(body)) throw new Error("Unexpected publication list");
  return body;
}

// The text to speak for one post on a publication page.
export async function loadPublicationText(id: string, index: number): Promise<string> {
  const response = await fetch(`/api/discover/${encodeURIComponent(id)}/items/${index}/text`);
  const body = await responseJson(response);
  if (!response.ok || !isRecord(body) || typeof body.text !== "string") {
    throw new Error(isRecord(body) && typeof body.error === "string" ? body.error : "Could not read that post");
  }
  return body.text;
}

export async function loadPublication(id: string): Promise<DiscoverPreview> {
  const response = await fetch(`/api/discover/${encodeURIComponent(id)}`);
  const body = await responseJson(response);
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not read that publication";
    throw new Error(message);
  }
  if (!isPreview(body)) throw new Error("Unexpected publication");
  return body;
}

export async function savePublication(id: string): Promise<SavedPublication> {
  const response = await fetch("/api/feeds", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id }),
  });
  const body = await responseJson(response);
  if (response.status === 409) {
    return { id, name: "", description: "", url: "" };
  }
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not save that publication";
    throw new Error(message);
  }
  if (!isSaved(body)) throw new Error("Unexpected publication");
  const filed = (body as { filed?: SavedPublication["filed"] }).filed;
  return { ...body.feed, ...(filed ? { filed } : {}) };
}

function isCatalog(value: unknown): value is DiscoverCatalog {
  if (!isRecord(value) || !Array.isArray(value.categories) || !Array.isArray(value.sources)) return false;
  return value.categories.every(isCategory) && value.sources.every(isSource);
}

function isCategory(value: unknown): value is DiscoverCategory {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" && typeof value.label === "string";
}

function isSource(value: unknown): value is DiscoverSource {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.author === "string" &&
    typeof value.description === "string" &&
    typeof value.site === "string" &&
    typeof value.url === "string" &&
    typeof value.category === "string" &&
    (value.savedId === null || typeof value.savedId === "string")
  );
}

function isPreview(value: unknown): value is DiscoverPreview {
  if (!isRecord(value) || !Array.isArray(value.items)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.description === "string" &&
    typeof value.title === "string" &&
    optionalString(value.siteUrl) &&
    typeof value.author === "string" &&
    typeof value.site === "string" &&
    typeof value.category === "string" &&
    (value.savedId === null || typeof value.savedId === "string") &&
    value.items.every(isItem)
  );
}

function isItem(value: unknown): value is DiscoverItem {
  if (!isRecord(value) || typeof value.title !== "string" || typeof value.index !== "number") return false;
  return optionalString(value.link) && optionalString(value.publishedAt) && optionalString(value.summary);
}

function isSaved(value: unknown): value is { feed: SavedPublication } {
  if (!isRecord(value) || !isRecord(value.feed)) return false;
  const feed = value.feed;
  return (
    typeof feed.id === "string" &&
    typeof feed.name === "string" &&
    typeof feed.description === "string" &&
    typeof feed.url === "string"
  );
}

function optionalString(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function readJson(path: string): Promise<unknown> {
  const response = await fetch(path);
  const body = await responseJson(response);
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return body;
}

async function responseJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("The feed API did not return JSON.");
  }
}
