export interface SourceRef {
  readonly title: string;
  readonly url?: string;
  readonly feed?: string;
  readonly index?: number;
}

export interface Algorithm {
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly lastRunOn?: string;
}

export interface PlaylistSummary {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly algorithmId?: string;
  readonly chatId?: number;
  readonly status: "running" | "ready" | "error";
  readonly error?: string;
  readonly createdAt: string;
}

export interface Playlist extends PlaylistSummary {
  readonly markdown: string;
  readonly spoken: string;
  readonly sources: readonly SourceRef[];
}

export async function loadAlgorithms(): Promise<readonly Algorithm[]> {
  const body = await readJson("/api/algorithms");
  if (!isRecord(body) || !Array.isArray(body.algorithms) || !body.algorithms.every(isAlgorithm)) {
    throw new Error("Unexpected algorithms");
  }
  return body.algorithms;
}

export async function loadPlaylists(): Promise<readonly PlaylistSummary[]> {
  const body = await readJson("/api/playlists");
  if (!isRecord(body) || !Array.isArray(body.playlists) || !body.playlists.every(isPlaylistSummary)) {
    throw new Error("Unexpected playlists");
  }
  return body.playlists;
}

export async function loadPlaylist(id: string): Promise<Playlist> {
  const response = await fetch(`/api/playlists/${encodeURIComponent(id)}`);
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not open that playlist";
    throw new Error(message);
  }
  if (!isPlaylist(body)) throw new Error("Unexpected playlist");
  return body;
}

export async function startPlaylist(input: {
  readonly prompt: string;
  readonly everyMorning?: boolean;
  readonly model?: string;
  readonly algorithmId?: string;
}): Promise<PlaylistSummary> {
  const response = await fetch(input.algorithmId ? `/api/algorithms/${encodeURIComponent(input.algorithmId)}` : "/api/playlists", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      prompt: input.prompt,
      ...(input.everyMorning ? { everyMorning: true } : {}),
      ...(input.model ? { model: input.model } : {}),
    }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not start that playlist";
    throw new Error(message);
  }
  if (!isPlaylistSummary(body)) throw new Error("Unexpected playlist");
  return body;
}

export async function keepMorning(id: string, prompt: string): Promise<Algorithm> {
  const response = await fetch(`/api/playlists/${encodeURIComponent(id)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not save that algorithm";
    throw new Error(message);
  }
  if (!isAlgorithm(body)) throw new Error("Unexpected algorithm");
  return body;
}

export async function saveAlgorithm(prompt: string, id?: string): Promise<Algorithm> {
  const response = await fetch("/api/algorithms", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt, ...(id ? { id } : {}) }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not save that algorithm";
    throw new Error(message);
  }
  if (!isAlgorithm(body)) throw new Error("Unexpected algorithm");
  return body;
}

export async function dropAlgorithm(id: string): Promise<void> {
  const response = await fetch(`/api/algorithms/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not stop that algorithm";
    throw new Error(message);
  }
}

function isAlgorithm(value: unknown): value is Algorithm {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.name !== "string" || typeof value.prompt !== "string") {
    return false;
  }
  return value.lastRunOn === undefined || typeof value.lastRunOn === "string";
}

function isPlaylistSummary(value: unknown): value is PlaylistSummary {
  if (!isRecord(value)) return false;
  if (typeof value.id !== "string" || typeof value.title !== "string" || typeof value.prompt !== "string") return false;
  if (typeof value.createdAt !== "string") return false;
  if (value.status !== "running" && value.status !== "ready" && value.status !== "error") return false;
  return (
    (value.algorithmId === undefined || typeof value.algorithmId === "string") &&
    (value.chatId === undefined || typeof value.chatId === "number") &&
    (value.error === undefined || typeof value.error === "string")
  );
}

function isPlaylist(value: unknown): value is Playlist {
  if (!isPlaylistSummary(value) || !isRecord(value)) return false;
  return typeof value.markdown === "string" && typeof value.spoken === "string" && Array.isArray(value.sources) && value.sources.every(isSource);
}

function isSource(value: unknown): value is SourceRef {
  if (!isRecord(value) || typeof value.title !== "string") return false;
  return (
    (value.url === undefined || typeof value.url === "string") &&
    (value.feed === undefined || typeof value.feed === "string") &&
    (value.index === undefined || typeof value.index === "number")
  );
}

async function readJson(path: string): Promise<unknown> {
  const response = await fetch(path);
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = isRecord(body) && typeof body.error === "string" ? body.error : "Could not load that";
    throw new Error(message);
  }
  return body;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
