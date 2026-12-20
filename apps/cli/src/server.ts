import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";

import { modelStatus, summarizePost } from "./agent.ts";
import {
  ChatRequestError,
  abortChat,
  continueChat,
  createChat,
  getChat,
  listChats,
  listModels,
  openChatWatch,
  type ChatStreamFrame,
} from "./chats.ts";
import { addPicked, BandRequestError, PICKED, startPicked, fillScenes, listBands, moveEdges, runDueBands, saveBook, startBand, sweepBands, undoEdges } from "./bands.ts";
import { fileFollowed, followAddress, importOpml, toOpml } from "./follow.ts";
import { addItems, appendTracks, createList, likedKeys, listLists, ListRequestError, readList, removeList, setLiked, summaryOf, updateList, type ListItem } from "./lists.ts";
import { addFile, addFromAddress, importLinks, issuePost, detailOf as workDetail, drawnKeys, LibraryRequestError, listWorks, readPassage, readPassageRange, readUnits, readWork, removeWork, renameWork, resumeLibrary, resumeWork, retellWork, setRetelling, summaryOf as workSummary, wantStory } from "./library.ts";
import { dropCover, ensureCover, leftOut, listIssues, readIssue, standTitles } from "./issue.ts";
import { listPublications, openPublication, publicationText, savePublication } from "./discover.ts";
import { engineStatus, loadVoice, type EngineStatus } from "./engine.ts";
import { FaviconError, loadFavicon } from "./favicon.ts";
import {
  addFeed,
  listFeedSources,
  removeFeed,
  agentDirectory,
  feedSettingsView,
  findFeed,
  listFeeds,
  openFeed,
  readPost,
  refreshDueFeeds,
  refreshFeed,
  refreshOnStartup,
  saveFeedSettings,
  syncFeeds,
} from "./feeds.ts";
import { connectAppMcp, handleMcp, mcpHostnames } from "./mcp.ts";
import { search } from "./search.ts";
import { clip, clipInput, ClipperRefused, clipperToken, clipStatus, isClipProblem, mayGreet, tokenMatches } from "./clipper.ts";
import { catalogOf, checkModels, ModelSettingsError, modelsReport, saveModels, setProviderKey, tryModel } from "./models.ts";
import { openRemote, pageAnswered, pageHere } from "./remote.ts";
import { handlePhone, phoneGate, startPhone, sync as syncPhone } from "./phone.ts";
import {
  PlaylistRequestError,
  dropAlgorithm,
  keepMorning,
  listAlgorithms,
  listPlaylists,
  readPlaylist,
  runDuePlaylists,
  saveAlgorithm,
  startPlaylist,
  sweepInterrupted,
} from "./playlists.ts";
import { runtimeKind, type RuntimeKind } from "./runtime.ts";
import { isRetelling, readRetelling } from "./retelling.ts";
import { resolveStaticDir } from "./staticDir.ts";
import { aheadProgress, pauseAhead, recordAhead } from "./ahead.ts";
import { openSpeech, speechState, warmVoice } from "./speak.ts";
import {
  SpeechError,
  dropSpeech,
  pruneSpeech,
  resolveVoice,
  speechLibrary,
  speechFile,
  updateSpeechSettings,
} from "./speech.ts";
import { TtsError, type Voice } from "./tts.ts";
import { faultsFrom, reportSet, reportsFrom, requestVisuals, VisualsRequestError, visualsState } from "./visuals.ts";

const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
};

export interface HelloPayload {
  readonly message: string;
  readonly runtime: RuntimeKind;
}

export function helloPayload(): HelloPayload {
  return { message: "Hello, world", runtime: runtimeKind() };
}

export async function startServer(options: { readonly host: string; readonly port: number }): Promise<Server> {
  await connectAppMcp();
  void resolveVoice().then((voice) => warmVoice(voice));
  void pruneSpeech().catch(() => undefined);
  void refreshOnStartup().catch(() => undefined);
  void sweepInterrupted()
    .then(() => runDuePlaylists())
    .catch(() => undefined);
  void sweepBands()
    .then(() => runDueBands())
    .then(() => fillScenes())
    .then(() => ensureCover())
    .catch(() => undefined);
  void resumeLibrary().catch(() => undefined);
  recordAhead();
  const feedTimer = setInterval(() => {
    recordAhead();
    void refreshDueFeeds().catch(() => undefined);
    void runDuePlaylists().catch(() => undefined);
    void runDueBands()
      .then(() => ensureCover())
      .catch(() => undefined);
    // The Mac's address on the network can change; the phone listener follows it.
    void syncPhone().catch(() => undefined);
  }, 60_000);
  feedTimer.unref();
  const pruneTimer = setInterval(() => {
    void pruneSpeech().catch(() => undefined);
  }, 60 * 60 * 1000);
  pruneTimer.unref();
  const staticDir = resolveStaticDir();
  const mcpHosts = mcpHostnames(options.host);

  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      // A request from another device (a phone on the Wi-Fi) is let through only with a paired token.
      if (await phoneGate(request, response, url)) return;
      if (await handlePhone(request, response, url)) return;
      if (url.pathname === "/api/hello") {
        sendJson(response, 200, helloPayload());
        return;
      }

      if (url.pathname === "/api/status") {
        sendJson(response, 200, { ok: true, runtime: runtimeKind(), voice: voiceStatus(await resolveVoice()), model: modelStatus() });
        return;
      }

      // Try again on a voice that did not start. It answers at once; /api/status says how the start goes.
      if (url.pathname === "/api/voice/start") {
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Use POST" });
          return;
        }
        void loadVoice().catch(() => undefined);
        sendJson(response, 202, { voice: voiceStatus(await resolveVoice()) });
        return;
      }

      if (await handleSpeech(request, response, url)) return;
      if (await handleModels(request, response, url)) return;
      if (await handleRemote(request, response, url)) return;

      if (url.pathname === "/mcp" || url.pathname === "/mcp/") {
        try {
          const web = await toWebRequest(request);
          // Reading a file by its path is for a program on this computer, never for one reaching in over the network.
          const local = /^(127\.|::1$|::ffff:127\.)/.test(request.socket.remoteAddress ?? "");
          await sendWeb(response, await handleMcp(web, mcpHosts, local));
        } catch (error: unknown) {
          if (!response.headersSent) {
            sendJson(response, 500, { error: errorMessage(error, "Could not serve MCP") });
          } else if (!response.writableEnded) {
            response.end();
          }
        }
        return;
      }

      if (url.pathname === "/api/favicon") {
        if (request.method !== "GET") {
          sendJson(response, 405, { error: "Use GET" });
          return;
        }
        try {
          const icon = await loadFavicon(url.searchParams.get("url") ?? "");
          if (!icon) {
            // No icon is an answer, not a failure: the page draws its own cover and the console stays clean.
            response.writeHead(204, { "cache-control": "public, max-age=3600" });
            response.end();
            return;
          }
          response.writeHead(200, {
            "cache-control": "public, max-age=86400",
            "content-length": icon.bytes.length,
            "content-type": icon.type,
            "x-content-type-options": "nosniff",
          });
          response.end(icon.bytes);
        } catch (error: unknown) {
          const status = error instanceof FaviconError ? error.status : 502;
          // A site that is not followed, or one that did not answer, has no icon to show. Only a bad request is an error.
          if (status === 400) sendJson(response, status, { error: errorMessage(error, "Could not load that icon") });
          else {
            response.writeHead(204, { "cache-control": "public, max-age=300" });
            response.end();
          }
        }
        return;
      }

      if (url.pathname === "/api/feeds") {
        if (request.method === "GET") {
          try {
            sendJson(response, 200, { feeds: await listFeeds() });
          } catch (error: unknown) {
            sendJson(response, 502, { error: errorMessage(error, "Could not list feeds") });
          }
          return;
        }
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Use GET or POST" });
          return;
        }
        try {
          const body = await readBody(request);
          if (!isRecord(body) || typeof body.id !== "string") {
            sendJson(response, 400, { error: "Expected a publication id" });
            return;
          }
          request.socket.setTimeout(0);
          const feed = await savePublication(body.id);
          const filed = await fileFollowed(feed);
          if (!response.writableEnded) sendJson(response, 200, { feed, filed });
        } catch (error: unknown) {
          if (response.writableEnded) return;
          const message = errorMessage(error, "Could not save that publication");
          if (message === "Unknown publication") {
            sendJson(response, 404, { error: message });
            return;
          }
          if (message.includes("already in the library")) {
            sendJson(response, 409, { error: message });
            return;
          }
          sendJson(response, 502, { error: message });
        }
        return;
      }

      if (url.pathname === "/api/discover" || url.pathname === "/api/discover/") {
        if (request.method !== "GET") {
          sendJson(response, 405, { error: "Use GET" });
          return;
        }
        try {
          sendJson(response, 200, await listPublications());
        } catch (error: unknown) {
          sendJson(response, 502, { error: errorMessage(error, "Could not list publications") });
        }
        return;
      }

      const discoverText = /^\/api\/discover\/([a-z0-9-]+)\/items\/(\d+)\/text$/.exec(url.pathname);
      if (discoverText) {
        if (request.method !== "GET") {
          sendJson(response, 405, { error: "Use GET" });
          return;
        }
        request.socket.setTimeout(0);
        try {
          sendJson(response, 200, await publicationText(discoverText[1] ?? "", Number(discoverText[2])));
        } catch (error: unknown) {
          const message = errorMessage(error, "Could not read that post");
          sendJson(response, message.startsWith("Unknown") ? 404 : 502, { error: message });
        }
        return;
      }

      const discoverMatch = /^\/api\/discover\/([a-z0-9-]+)\/?$/.exec(url.pathname);
      if (discoverMatch) {
        if (request.method !== "GET") {
          sendJson(response, 405, { error: "Use GET" });
          return;
        }
        const id = discoverMatch[1] ?? "";
        request.socket.setTimeout(0);
        try {
          const publication = await openPublication(id);
          if (!response.writableEnded) sendJson(response, 200, publication);
        } catch (error: unknown) {
          if (response.writableEnded) return;
          const message = errorMessage(error, "Could not read that publication");
          sendJson(response, message === "Unknown publication" ? 404 : 502, { error: message });
        }
        return;
      }

      if (url.pathname === "/api/feed-settings") {
        try {
          if (request.method === "GET") {
            sendJson(response, 200, await feedSettingsView());
            return;
          }
          if (request.method === "PUT") {
            sendJson(response, 200, await saveFeedSettings(await readBody(request)));
            return;
          }
          sendJson(response, 405, { error: "Use GET or PUT" });
        } catch (error: unknown) {
          sendJson(response, 400, { error: errorMessage(error, "Could not save feed settings") });
        }
        return;
      }

      if (url.pathname === "/api/feeds/refresh") {
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Use POST" });
          return;
        }
        request.socket.setTimeout(0);
        try {
          const feeds = await syncFeeds();
          if (!response.writableEnded) sendJson(response, 200, { feeds });
        } catch (error: unknown) {
          if (!response.writableEnded) sendJson(response, 502, { error: errorMessage(error, "Could not refresh feeds") });
        }
        return;
      }

      if (url.pathname === "/api/models") {
        if (request.method !== "GET") {
          sendJson(response, 405, { error: "Use GET" });
          return;
        }
        try {
          sendJson(response, 200, await listModels());
        } catch (error: unknown) {
          sendJson(response, 502, { error: errorMessage(error, "Could not list models") });
        }
        return;
      }

      if (url.pathname === "/api/chats") {
        if (request.method === "GET") {
          try {
            sendJson(response, 200, { chats: await listChats() });
          } catch (error: unknown) {
            sendJson(response, 502, { error: errorMessage(error, "Could not list chats") });
          }
          return;
        }
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Use GET or POST" });
          return;
        }
        try {
          const body = await readBody(request);
          if (!isRecord(body) || typeof body.message !== "string") {
            sendJson(response, 400, { error: "Expected a message" });
            return;
          }
          const model = typeof body.model === "string" ? body.model : undefined;
          sendJson(response, 200, await createChat(body.message, model));
        } catch (error: unknown) {
          sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not start that chat") });
        }
        return;
      }

      const streamMatch = /^\/api\/chats\/(\d+)\/stream$/.exec(url.pathname);
      if (streamMatch) {
        if (request.method !== "GET") {
          sendJson(response, 405, { error: "Use GET" });
          return;
        }
        const id = Number(streamMatch[1]);
        try {
          await streamChat(request, response, id);
        } catch (error: unknown) {
          if (!response.headersSent) {
            sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not open that chat") });
          } else if (!response.writableEnded) {
            response.end();
          }
        }
        return;
      }

      const messageMatch = /^\/api\/chats\/(\d+)\/messages$/.exec(url.pathname);
      if (messageMatch) {
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Use POST" });
          return;
        }
        const id = Number(messageMatch[1]);
        try {
          const body = await readBody(request);
          if (!isRecord(body) || typeof body.message !== "string") {
            sendJson(response, 400, { error: "Expected a message" });
            return;
          }
          const model = typeof body.model === "string" ? body.model : undefined;
          sendJson(response, 200, await continueChat(id, body.message, model));
        } catch (error: unknown) {
          sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not send that message") });
        }
        return;
      }

      const abortMatch = /^\/api\/chats\/(\d+)\/abort$/.exec(url.pathname);
      if (abortMatch) {
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Use POST" });
          return;
        }
        const id = Number(abortMatch[1]);
        try {
          await abortChat(id);
          sendJson(response, 200, { ok: true });
        } catch (error: unknown) {
          sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not stop that chat") });
        }
        return;
      }

      const chatMatch = /^\/api\/chats\/(\d+)$/.exec(url.pathname);
      if (chatMatch) {
        if (request.method !== "GET") {
          sendJson(response, 405, { error: "Use GET" });
          return;
        }
        const id = Number(chatMatch[1]);
        try {
          const chat = await getChat(id);
          if (!chat) {
            sendJson(response, 404, { error: "Unknown chat" });
            return;
          }
          sendJson(response, 200, chat);
        } catch (error: unknown) {
          sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not read that chat") });
        }
        return;
      }

      if (await handlePlaylists(request, response, url)) return;

      if (await handleBands(request, response, url)) return;
      if (await handleLists(request, response, url)) return;

      if (await handleLibrary(request, response, url)) return;
      if (await handleVisuals(request, response, url)) return;

      const summaryMatch = /^\/api\/feeds\/([a-z0-9-]+)\/items\/(\d+)\/summary$/.exec(url.pathname);
      if (summaryMatch) {
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Use POST" });
          return;
        }
        const id = summaryMatch[1] ?? "";
        const index = Number(summaryMatch[2]);
        try {
          const post = await readPost(id, index);
          if (!post) {
            sendJson(response, 404, { error: "Unknown post" });
            return;
          }
          sendJson(response, 200, await summarizePost(post.source, index, post.item));
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : "Could not summarize that post";
          sendJson(response, 502, { error: message });
        }
        return;
      }

      const refreshMatch = /^\/api\/feeds\/([a-z0-9-]+)\/refresh$/.exec(url.pathname);
      if (refreshMatch) {
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Use POST" });
          return;
        }
        const id = refreshMatch[1] ?? "";
        if (!(await findFeed(id))) {
          sendJson(response, 404, { error: "Unknown feed" });
          return;
        }
        request.socket.setTimeout(0);
        try {
          await refreshFeed(id, { force: true });
          if (!response.writableEnded) sendJson(response, 200, await openFeed(id));
        } catch (error: unknown) {
          if (!response.writableEnded) sendJson(response, 502, { error: errorMessage(error, "Could not refresh that feed") });
        }
        return;
      }

      if (url.pathname === "/api/feeds/follow") {
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Use POST" });
          return;
        }
        try {
          const body = await readBody(request);
          if (!isRecord(body) || typeof body.address !== "string") {
            sendJson(response, 400, { error: "Expected an address" });
            return;
          }
          request.socket.setTimeout(0);
          const feed = await followAddress(body.address);
          sendJson(response, 200, { feed, filed: await fileFollowed(feed) });
        } catch (error: unknown) {
          sendJson(response, 400, { error: errorMessage(error, "Could not follow that") });
        }
        return;
      }

      if (url.pathname === "/api/opml") {
        try {
          if (request.method === "GET") {
            response.writeHead(200, { "content-type": "text/x-opml; charset=utf-8", "content-disposition": 'attachment; filename="reader-sources.opml"' });
            response.end(toOpml(await listFeedSources()));
            return;
          }
          if (request.method !== "POST") {
            sendJson(response, 405, { error: "Use GET or POST" });
            return;
          }
          request.socket.setTimeout(0);
          const raw = (await readRaw(request, 2_000_000, new ChatRequestError("That file is too large"))).toString("utf8");
          sendJson(response, 200, await importOpml(raw));
        } catch (error: unknown) {
          sendJson(response, 400, { error: errorMessage(error, "Could not read that file") });
        }
        return;
      }

      if (url.pathname === "/api/feeds/add") {
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Use POST" });
          return;
        }
        try {
          const body = await readBody(request);
          if (!isRecord(body) || typeof body.url !== "string" || typeof body.name !== "string") {
            sendJson(response, 400, { error: "Expected a name and an address" });
            return;
          }
          request.socket.setTimeout(0);
          const feed = await addFeed({
            name: body.name,
            url: body.url,
            ...(typeof body.id === "string" ? { id: body.id } : {}),
            ...(typeof body.description === "string" ? { description: body.description } : {}),
          });
          sendJson(response, 200, { feed });
        } catch (error: unknown) {
          sendJson(response, 400, { error: errorMessage(error, "Could not add that title") });
        }
        return;
      }

      const feedMatch = /^\/api\/feeds\/([a-z0-9-]+)$/.exec(url.pathname);
      if (feedMatch) {
        const id = feedMatch[1] ?? "";
        if (!(await findFeed(id))) {
          sendJson(response, 404, { error: "Unknown feed" });
          return;
        }
        if (request.method === "DELETE") {
          try {
            sendJson(response, 200, { removed: await removeFeed(id) });
          } catch (error: unknown) {
            sendJson(response, 502, { error: errorMessage(error, "Could not drop that title") });
          }
          return;
        }
        try {
          sendJson(response, 200, await openFeed(id));
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : "Could not read that feed";
          sendJson(response, 502, { error: message });
        }
        return;
      }

      const served = await serveStatic(staticDir, url.pathname);
      if (!served) {
        response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        response.end("Not found");
      } else {
        response.writeHead(served.status, { "content-type": served.contentType });
        createReadStream(served.file).pipe(response);
      }
    })().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "Internal error";
      response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      response.end(message);
    });
  });

  server.requestTimeout = 0;

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  // Listening on the network as well, for a paired phone, unless that is turned off. Only when this program is on
  // this computer's own address: one told to listen elsewhere (--host) was asked for something else.
  if (/^(127\.0\.0\.1|localhost)$/.test(options.host)) {
    const address = server.address();
    const bound = address && typeof address === "object" ? address.port : options.port;
    void startPhone(bound, (request, response) => server.emit("request", request, response)).catch(() => undefined);
  }

  return server;
}

async function serveStatic(
  staticDir: string,
  requestPath: string,
): Promise<{ readonly file: string; readonly contentType: string; readonly status: number } | undefined> {
  const relative = requestPath === "/" ? "index.html" : requestPath.replace(/^[/\\]+/, "");
  const normalized = path.normalize(relative);
  if (normalized.startsWith("..") || path.isAbsolute(normalized) || normalized.includes("\0")) {
    return undefined;
  }

  const direct = path.join(staticDir, normalized);
  const file = (await isFile(direct)) ? direct : path.join(staticDir, "index.html");
  if (!(await isFile(file))) return undefined;

  const extension = path.extname(file);
  return {
    file,
    contentType: CONTENT_TYPES[extension] ?? "application/octet-stream",
    status: 200,
  };
}

function readBody(request: IncomingMessage): Promise<unknown> {
  return readRaw(request, 64_000, new ChatRequestError("Message is too long")).then((buffer) => {
    const text = buffer.toString("utf8").trim();
    if (!text) return {};
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ChatRequestError("Expected JSON");
    }
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function errorStatus(error: unknown): number {
  if (
    error instanceof ChatRequestError ||
    error instanceof PlaylistRequestError ||
    error instanceof BandRequestError ||
    error instanceof ListRequestError ||
    error instanceof TtsError ||
    error instanceof SpeechError
  ) {
    return error.status;
  }
  return 502;
}

async function handlePlaylists(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
  if (url.pathname === "/api/algorithms") {
    try {
      if (request.method === "GET") {
        sendJson(response, 200, { algorithms: await listAlgorithms() });
        return true;
      }
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use GET or POST" });
        return true;
      }
      const body = await readBody(request);
      if (!isRecord(body) || typeof body.prompt !== "string") {
        sendJson(response, 400, { error: "Expected a prompt" });
        return true;
      }
      const id = typeof body.id === "string" ? body.id : undefined;
      sendJson(response, 200, await saveAlgorithm(body.prompt, id));
    } catch (error: unknown) {
      sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not save that algorithm") });
    }
    return true;
  }

  const algorithmMatch = /^\/api\/algorithms\/([a-z0-9-]+)$/.exec(url.pathname);
  if (algorithmMatch) {
    const id = algorithmMatch[1] ?? "";
    try {
      if (request.method === "DELETE") {
        await dropAlgorithm(id);
        sendJson(response, 200, { ok: true });
        return true;
      }
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use POST or DELETE" });
        return true;
      }
      const body = await readBody(request);
      const prompt = isRecord(body) && typeof body.prompt === "string" ? body.prompt : undefined;
      const algorithm = (await listAlgorithms()).find((item) => item.id === id);
      if (!algorithm) {
        sendJson(response, 404, { error: "Unknown algorithm" });
        return true;
      }
      sendJson(response, 200, await startPlaylist({ prompt: prompt ?? algorithm.prompt, everyMorning: true, algorithmId: id, force: true }));
    } catch (error: unknown) {
      sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not run that algorithm") });
    }
    return true;
  }

  if (url.pathname === "/api/playlists") {
    try {
      if (request.method === "GET") {
        sendJson(response, 200, { playlists: await listPlaylists() });
        return true;
      }
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use GET or POST" });
        return true;
      }
      const body = await readBody(request);
      if (!isRecord(body) || typeof body.prompt !== "string") {
        sendJson(response, 400, { error: "Expected a prompt" });
        return true;
      }
      const model = typeof body.model === "string" ? body.model : undefined;
      sendJson(
        response,
        200,
        await startPlaylist({
          prompt: body.prompt,
          everyMorning: body.everyMorning === true,
          ...(model ? { model } : {}),
        }),
      );
    } catch (error: unknown) {
      sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not start that playlist") });
    }
    return true;
  }

  const playlistMatch = /^\/api\/playlists\/([a-z0-9-]+)$/.exec(url.pathname);
  if (playlistMatch) {
    const id = playlistMatch[1] ?? "";
    if (request.method === "POST") {
      try {
        const body = await readBody(request);
        if (!isRecord(body) || typeof body.prompt !== "string") {
          sendJson(response, 400, { error: "Expected a prompt" });
          return true;
        }
        sendJson(response, 200, await keepMorning(id, body.prompt));
      } catch (error: unknown) {
        sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not save that algorithm") });
      }
      return true;
    }
    if (request.method !== "GET") {
      sendJson(response, 405, { error: "Use GET or POST" });
      return true;
    }
    const playlist = await readPlaylist(id);
    if (!playlist) {
      sendJson(response, 404, { error: "Unknown playlist" });
      return true;
    }
    sendJson(response, 200, playlist);
    return true;
  }

  return false;
}

async function handleLibrary(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
  if (!url.pathname.startsWith("/api/library")) return false;
  try {
    if (url.pathname === "/api/library") {
      if (request.method === "GET") {
        sendJson(response, 200, { works: (await listWorks()).map((work) => workSummary(work)), model: modelStatus() });
        return true;
      }
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use GET or POST" });
        return true;
      }
      // The answer comes as soon as the bytes are in. Reading the text out of them happens afterwards.
      request.socket.setTimeout(0);
      const name = headerValue(request.headers["x-file-name"]);
      if (name) {
        const bytes = await readRaw(request, 80_000_000, new LibraryRequestError("That file is too large. The limit is 80 MB."));
        sendJson(response, 200, { work: workSummary(await addFile(decodeURIComponent(name), bytes)) });
        return true;
      }
      const body = await readBody(request);
      if (!isRecord(body) || typeof body.url !== "string" || !body.url.trim()) {
        sendJson(response, 400, { error: "Expected an address or a file" });
        return true;
      }
      sendJson(response, 200, { work: workSummary(await addFromAddress(body.url)) });
      return true;
    }
    if (url.pathname === "/api/library/import" && request.method === "POST") {
      const text = (await readRaw(request, 20_000_000, new LibraryRequestError("That file is too large to import."))).toString("utf8");
      sendJson(response, 200, await importLinks(text));
      return true;
    }
    const passage = /^\/api\/library\/([a-z0-9-]+)\/stories\/(\d+)\/passage$/.exec(url.pathname);
    if (passage) {
      const text = await readPassage(passage[1] ?? "", Number(passage[2]));
      if (text === undefined) sendJson(response, 404, { error: "That story is not there" });
      else sendJson(response, 200, { text });
      return true;
    }
    // Text not yet cut into stories is heard by its run of units.
    const range = /^\/api\/library\/([a-z0-9-]+)\/passage$/.exec(url.pathname);
    if (range) {
      const text = await readPassageRange(range[1] ?? "", Number(url.searchParams.get("from")), Number(url.searchParams.get("to")));
      if (text === undefined) sendJson(response, 404, { error: "That passage is not there" });
      else sendJson(response, 200, { text });
      return true;
    }
    const want = /^\/api\/library\/([a-z0-9-]+)\/stories\/(\d+)\/want$/.exec(url.pathname);
    if (want) {
      if (request.method !== "POST") sendJson(response, 405, { error: "Use POST" });
      else sendJson(response, 200, { work: workSummary(await wantStory(want[1] ?? "", Number(want[2]))) });
      return true;
    }
    const resume = /^\/api\/library\/([a-z0-9-]+)\/resume$/.exec(url.pathname);
    if (resume) {
      if (request.method !== "POST") sendJson(response, 405, { error: "Use POST" });
      else sendJson(response, 200, { work: workSummary(await resumeWork(resume[1] ?? "")) });
      return true;
    }
    const retell = /^\/api\/library\/([a-z0-9-]+)\/retell$/.exec(url.pathname);
    if (retell) {
      if (request.method !== "POST") sendJson(response, 405, { error: "Use POST" });
      else sendJson(response, 200, { work: workSummary(await retellWork(retell[1] ?? "")) });
      return true;
    }
    const one = /^\/api\/library\/([a-z0-9-]+)$/.exec(url.pathname);
    if (one) {
      const id = one[1] ?? "";
      if (request.method === "DELETE") {
        const gone = await removeWork(id);
        sendJson(response, 200, { removed: { id: gone.id, title: gone.title } });
        return true;
      }
      if (request.method === "PATCH") {
        const body = await readBody(request);
        if (!isRecord(body) || (typeof body.title !== "string" && typeof body.author !== "string")) {
          sendJson(response, 400, { error: "Expected a title or an author" });
          return true;
        }
        const renamed = await renameWork(id, { ...(typeof body.title === "string" ? { title: body.title } : {}), ...(typeof body.author === "string" ? { author: body.author } : {}) });
        sendJson(response, 200, { work: { ...workDetail(renamed, Date.now(), await readUnits(id)), model: modelStatus() } });
        return true;
      }
      const work = await readWork(id);
      if (!work) sendJson(response, 404, { error: "That is not in your library" });
      else sendJson(response, 200, { ...workDetail(work, Date.now(), work.cutTo === null ? [] : await readUnits(id), await drawnKeys()), retelling: await readRetelling(agentDirectory()), model: modelStatus() });
      return true;
    }
    sendJson(response, 404, { error: "Not found" });
  } catch (error: unknown) {
    sendJson(response, error instanceof LibraryRequestError ? error.status : 500, { error: errorMessage(error, "Could not do that") });
  }
  return true;
}

/** Playlists the reader builds. A track is sent whole, so the body may be large. */
async function handleLists(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
  if (url.pathname === "/api/clipper/hello") {
    if (!mayGreet({ origin: request.headers.origin, host: request.headers.host })) {
      sendJson(response, 403, { error: "Only the Retold clipper may ask for this." });
      return true;
    }
    sendJson(response, 200, { app: "Retold", token: await clipperToken() });
    return true;
  }
  const saved = /^\/api\/clip\/([a-z0-9-]+)$/.exec(url.pathname);
  if (url.pathname === "/api/clip" || saved) {
    const method = saved ? "GET" : "POST";
    if (request.method !== method) {
      sendJson(response, 405, { error: `Use ${method}` });
      return true;
    }
    const sent = request.headers["x-retold-token"];
    if (!(await tokenMatches(typeof sent === "string" ? sent : undefined))) {
      sendJson(response, 401, { error: "The clipper is not connected to this app. Open its menu to connect it again." });
      return true;
    }
    if (saved) {
      const status = await clipStatus(saved[1] ?? "");
      sendJson(response, status ? 200 : 404, status ?? { error: "That is not in your library" });
      return true;
    }
    request.socket.setTimeout(0);
    try {
      const raw = (await readRaw(request, 24_000_000, new ClipperRefused("That page is too large to save."))).toString("utf8");
      sendJson(response, 200, await clip(clipInput(JSON.parse(raw) as unknown)));
    } catch (error: unknown) {
      sendJson(response, isClipProblem(error) || error instanceof SyntaxError ? 400 : 502, { error: errorMessage(error, "Could not save that") });
    }
    return true;
  }
  if (url.pathname === "/api/search") {
    if (request.method !== "GET") {
      sendJson(response, 405, { error: "Use GET" });
      return true;
    }
    try {
      sendJson(response, 200, await search(url.searchParams.get("q") ?? ""));
    } catch (error: unknown) {
      sendJson(response, 502, { error: errorMessage(error, "Could not search") });
    }
    return true;
  }
  if (url.pathname === "/api/likes") {
    try {
      if (request.method === "GET") {
        sendJson(response, 200, { keys: await likedKeys() });
        return true;
      }
      if (request.method !== "PUT") {
        sendJson(response, 405, { error: "Use GET or PUT" });
        return true;
      }
      const sent = await readBody(request);
      if (!isRecord(sent) || typeof sent.liked !== "boolean") {
        sendJson(response, 400, { error: "Expected a track and liked" });
        return true;
      }
      sendJson(response, 200, await setLiked(sent.track, sent.liked));
    } catch (error: unknown) {
      sendJson(response, error instanceof ListRequestError ? error.status : 502, { error: errorMessage(error, "Could not like that") });
    }
    return true;
  }
  if (url.pathname !== "/api/lists" && !url.pathname.startsWith("/api/lists/")) return false;
  const body = async (): Promise<Record<string, unknown>> => {
    const text = (await readRaw(request, 16_000_000, new ListRequestError("That is too much for one playlist", 413))).toString("utf8").trim();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      throw new ListRequestError("Expected JSON");
    }
    if (!isRecord(parsed)) throw new ListRequestError("Expected an object");
    return parsed;
  };
  try {
    if (url.pathname === "/api/lists") {
      if (request.method === "GET") sendJson(response, 200, { lists: await listLists() });
      else if (request.method === "POST") sendJson(response, 200, { list: await createList(await body()) });
      else sendJson(response, 405, { error: "Use GET or POST" });
      return true;
    }
    const tracks = /^\/api\/lists\/([a-z0-9-]+)\/tracks$/.exec(url.pathname);
    if (tracks) {
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use POST" });
        return true;
      }
      const sent = await body();
      const id = tracks[1] ?? "";
      // Whole tracks from the page, or things named for the server to build: a post, a story of a work, a written piece.
      if (Array.isArray(sent.items)) {
        const result = await addItems(id, sent.items as ListItem[]);
        sendJson(response, 200, { list: result.list, added: result.added.length, problems: result.problems });
        return true;
      }
      const result = await appendTracks(id, sent.tracks ?? sent.track);
      sendJson(response, 200, { list: result.list, added: result.added });
      return true;
    }
    const one = /^\/api\/lists\/([a-z0-9-]+)$/.exec(url.pathname);
    if (!one) {
      sendJson(response, 404, { error: "Not found" });
      return true;
    }
    const id = one[1] ?? "";
    if (request.method === "GET") {
      const list = await readList(id);
      if (list) sendJson(response, 200, { list, summary: summaryOf(list) });
      else sendJson(response, 404, { error: "Unknown playlist" });
    } else if (request.method === "PATCH") sendJson(response, 200, { list: await updateList(id, await body()) });
    else if (request.method === "DELETE") sendJson(response, 200, { removed: summaryOf(await removeList(id)) });
    else sendJson(response, 405, { error: "Use GET, PATCH or DELETE" });
  } catch (error: unknown) {
    sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not change that playlist") });
  }
  return true;
}

async function handleBands(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
  if (url.pathname === "/api/issue/add") {
    try {
      const body = request.method === "POST" ? await readBody(request) : null;
      if (isRecord(body) && typeof body.work === "string") {
        const added = await addPicked(await issuePost(body.work));
        await dropCover();
        void ensureCover().catch(() => undefined);
        sendJson(response, 200, added);
        return true;
      }
      if (!isRecord(body) || typeof body.title !== "string" || typeof body.text !== "string" || !body.text.trim()) {
        sendJson(response, 400, { error: "Expected a post with a title and text" });
        return true;
      }
      const added = await addPicked({
        title: body.title,
        text: body.text,
        feed: typeof body.feed === "string" ? body.feed : "",
        feedName: typeof body.feedName === "string" ? body.feedName : "",
        ...(typeof body.url === "string" ? { url: body.url } : {}),
      });
      await dropCover();
      void ensureCover().catch(() => undefined);
      sendJson(response, 200, added);
    } catch (error: unknown) {
      sendJson(response, error instanceof LibraryRequestError ? error.status : errorStatus(error), { error: errorMessage(error, "Could not add that") });
    }
    return true;
  }
  if (url.pathname === "/api/issue" || url.pathname === "/api/issues" || url.pathname === "/api/issue/left-out" || url.pathname === "/api/stand") {
    try {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "Use GET" });
        return true;
      }
      const asked = url.searchParams.get("day");
      const day = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : undefined;
      if (url.pathname === "/api/issue") sendJson(response, 200, await readIssue(day));
      else if (url.pathname === "/api/issues") sendJson(response, 200, { issues: await listIssues() });
      else if (url.pathname === "/api/stand") sendJson(response, 200, await standTitles());
      else sendJson(response, 200, { posts: await leftOut(day) });
    } catch (error: unknown) {
      sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not read the issue") });
    }
    return true;
  }
  if (!url.pathname.startsWith("/api/bands")) return false;
  try {
    if (url.pathname === "/api/bands") {
      if (request.method === "PUT") await saveBook(await readBody(request));
      else if (request.method !== "GET") {
        sendJson(response, 405, { error: "Use GET or PUT" });
        return true;
      }
      sendJson(response, 200, await listBands());
      return true;
    }
    if (request.method !== "POST") {
      sendJson(response, 405, { error: "Use POST" });
      return true;
    }
    if (url.pathname === "/api/bands/undo") {
      await undoEdges();
      sendJson(response, 200, await listBands());
      return true;
    }
    if (url.pathname === "/api/bands/feedback") {
      const body = await readBody(request);
      if (!isRecord(body) || typeof body.text !== "string") {
        sendJson(response, 400, { error: "Expected text" });
        return true;
      }
      const moved = await moveEdges(body.text, {
        ...(typeof body.band === "string" ? { band: body.band } : {}),
        ...(typeof body.story === "string" ? { story: body.story } : {}),
      });
      sendJson(response, 200, { reply: moved.reply, ...(await listBands()) });
      return true;
    }
    const runMatch = /^\/api\/bands\/([a-z0-9-]+)\/run$/.exec(url.pathname);
    if (runMatch) {
      const id = runMatch[1] ?? "";
      if (id === PICKED) {
        startPicked();
        sendJson(response, 200, { ok: true });
        return true;
      }
      const current = await listBands();
      if (!current.bands.some((band) => band.id === id) && current.everything?.id !== id) {
        sendJson(response, 404, { error: "Unknown band" });
        return true;
      }
      await dropCover();
      startBand(id);
      void ensureCover().catch(() => undefined);
      sendJson(response, 200, { ok: true });
      return true;
    }
    sendJson(response, 404, { error: "Not found" });
  } catch (error: unknown) {
    sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not do that") });
  }
  return true;
}

export interface VoiceStatus {
  readonly label: string;
  readonly state: "ready" | "starting" | "resting" | "off" | "failed";
  readonly detail: string | null;
  readonly stage: EngineStatus["stage"];
  readonly done: number | null;
  readonly total: number | null;
  readonly fraction: number | null;
  readonly retryable: boolean;
  readonly waking: boolean;
  readonly needs: EngineStatus["needs"];
  readonly log: string | null;
}

// Where the voice is: while it starts, the stage and how much of it has arrived, so the page can show a bar.
function voiceStatus(voice: Voice): VoiceStatus {
  const engine = engineStatus();
  const state = engine.state === "unavailable" ? "failed" : engine.state;
  return { label: voice.model, state, detail: engine.detail, stage: engine.stage, done: engine.done, total: engine.total, fraction: engine.fraction, retryable: engine.retryable, waking: engine.waking, needs: engine.needs, log: engine.log };
}

/** The line between the player in an open page and the tools that drive it. */
async function handleRemote(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
  if (url.pathname === "/api/remote" && request.method === "GET") {
    openRemote(url.searchParams.get("page") ?? "", request, response);
    return true;
  }
  if (url.pathname !== "/api/remote/here" && url.pathname !== "/api/remote/result") return false;
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Use POST" });
    return true;
  }
  const raw = await readRaw(request, 1_000_000, new ChatRequestError("That is too long"));
  let body: unknown = null;
  try {
    body = JSON.parse(raw.toString("utf8")) as unknown;
  } catch {
    body = null;
  }
  if (isRecord(body) && url.pathname === "/api/remote/here" && typeof body.page === "string") pageHere(body.page, body.playing === true, body.looked === true);
  if (isRecord(body) && url.pathname === "/api/remote/result" && typeof body.id === "string") {
    pageAnswered(body.id, { ok: body.ok === true, data: body.data, ...(typeof body.error === "string" ? { error: body.error } : {}) });
  }
  sendJson(response, 200, { ok: true });
  return true;
}

/** The models Settings lists: providers and their keys, the processing models in order, the chat's models, and what each has done. */
async function handleModels(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
  const fail = (error: unknown, fallback: string) => sendJson(response, error instanceof ModelSettingsError ? 400 : 502, { error: errorMessage(error, fallback) });
  const list = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : undefined);
  if (url.pathname === "/api/agent/models") {
    try {
      if (request.method === "GET") {
        sendJson(response, 200, await modelsReport());
        return true;
      }
      if (request.method !== "PUT") {
        sendJson(response, 405, { error: "Use GET or PUT" });
        return true;
      }
      const body = await readBody(request);
      const record = isRecord(body) ? body : {};
      const order = list(record.order);
      const off = list(record.off);
      const chat = list(record.chat);
      const chatDefault = record.chatDefault === null ? null : typeof record.chatDefault === "string" ? record.chatDefault : undefined;
      sendJson(response, 200, await saveModels({ ...(order ? { order } : {}), ...(off ? { off } : {}), ...(chat ? { chat } : {}), ...(chatDefault !== undefined ? { chatDefault } : {}) }));
    } catch (error: unknown) {
      fail(error, "Could not read the models");
    }
    return true;
  }
  if (url.pathname === "/api/agent/models/check") {
    if (request.method !== "POST") {
      sendJson(response, 405, { error: "Use POST" });
      return true;
    }
    try {
      sendJson(response, 200, await checkModels());
    } catch (error: unknown) {
      fail(error, "Could not check the sign-ins");
    }
    return true;
  }
  if (url.pathname === "/api/agent/models/test") {
    if (request.method !== "POST") {
      sendJson(response, 405, { error: "Use POST" });
      return true;
    }
    request.socket.setTimeout(0);
    try {
      const body = await readBody(request);
      if (!isRecord(body) || typeof body.model !== "string") {
        sendJson(response, 400, { error: "Name a model" });
        return true;
      }
      sendJson(response, 200, await tryModel(body.model));
    } catch (error: unknown) {
      fail(error, "Could not try the model");
    }
    return true;
  }
  if (url.pathname === "/api/agent/catalog") {
    if (request.method !== "GET") {
      sendJson(response, 405, { error: "Use GET" });
      return true;
    }
    try {
      sendJson(response, 200, await catalogOf(url.searchParams.get("provider") ?? ""));
    } catch (error: unknown) {
      fail(error, "Could not list the models");
    }
    return true;
  }
  const key = /^\/api\/agent\/providers\/([a-z0-9-]+)\/key$/.exec(url.pathname);
  if (key?.[1]) {
    try {
      if (request.method === "DELETE") {
        sendJson(response, 200, await setProviderKey(key[1], undefined));
        return true;
      }
      if (request.method !== "PUT") {
        sendJson(response, 405, { error: "Use PUT or DELETE" });
        return true;
      }
      // A JSON body cannot be sent here by another site's page without a preflight this server never grants,
      // so no page can swap in a key of its own and read what the models are sent.
      if (!(request.headers["content-type"] ?? "").startsWith("application/json")) {
        sendJson(response, 415, { error: "Send the key as JSON" });
        return true;
      }
      const body = await readBody(request);
      if (!isRecord(body) || typeof body.key !== "string") {
        sendJson(response, 400, { error: "Paste a key" });
        return true;
      }
      sendJson(response, 200, await setProviderKey(key[1], body.key));
    } catch (error: unknown) {
      fail(error, "Could not keep the key");
    }
    return true;
  }
  return false;
}

async function handleSpeech(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
  if (url.pathname === "/api/retelling") {
    try {
      if (request.method === "GET") sendJson(response, 200, { mode: await readRetelling(agentDirectory()) });
      else if (request.method !== "PUT") sendJson(response, 405, { error: "Use GET or PUT" });
      else {
        const body = await readBody(request);
        if (!isRecord(body) || !isRetelling(body.mode)) sendJson(response, 400, { error: "Expected all, chosen or none" });
        else sendJson(response, 200, await setRetelling(body.mode));
      }
    } catch (error: unknown) {
      sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not save that") });
    }
    return true;
  }

  if (url.pathname === "/api/speech/settings") {
    if (request.method === "GET") {
      sendJson(response, 200, await speechLibrary());
      return true;
    }
    if (request.method !== "PUT") {
      sendJson(response, 405, { error: "Use GET or PUT" });
      return true;
    }
    try {
      const saved = await updateSpeechSettings(await readBody(request));
      warmVoice(await resolveVoice());
      recordAhead();
      sendJson(response, 200, saved);
    } catch (error: unknown) {
      sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not save speech settings") });
    }
    return true;
  }

  const fileMatch = /^\/api\/speech\/file\/([a-f0-9]{64}\.(?:wav|mp3))$/.exec(url.pathname);
  if (fileMatch) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendJson(response, 405, { error: "Use GET" });
      return true;
    }
    const found = await speechFile(fileMatch[1] ?? "");
    if (!found) {
      sendJson(response, 404, { error: "That recording is gone." });
      return true;
    }
    const info = await stat(found.file);
    streamFile(request, response, found.file, found.type, info.size);
    return true;
  }

  if (url.pathname === "/api/speech/ahead") {
    if (request.method === "GET") {
      sendJson(response, 200, aheadProgress());
      return true;
    }
    if (request.method !== "POST") {
      sendJson(response, 405, { error: "Use GET or POST" });
      return true;
    }
    const body = await readBody(request).catch(() => null);
    pauseAhead(isRecord(body) && body.paused === true);
    sendJson(response, 200, aheadProgress());
    return true;
  }

  if (url.pathname.startsWith("/api/speech/live/") && request.method === "GET") {
    const wanted = liveTexts.get(url.pathname.slice("/api/speech/live/".length));
    if (wanted === undefined) {
      sendJson(response, 404, { error: "Press play again." });
      return true;
    }
    try {
      await sendSpeech(request, response, wanted, true);
    } catch (error: unknown) {
      if (!response.headersSent) sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not speak that item") });
      else if (!response.writableEnded) response.end();
    }
    return true;
  }

  if (url.pathname === "/api/speech/play") {
    if (request.method !== "GET" && request.method !== "POST") {
      sendJson(response, 405, { error: "Use GET or POST" });
      return true;
    }
    try {
      // An article is too long for an address, so the page posts it. The address form is for short text.
      let wanted = url.searchParams.get("text") ?? "";
      let probe = url.searchParams.get("probe") === "1";
      let background = url.searchParams.get("bg") === "1";
      let address = false;
      if (request.method === "POST") {
        const raw = await readRaw(request, 1_000_000, new SpeechError("That text is too long to speak.", 413));
        let body: unknown = null;
        try {
          body = JSON.parse(raw.toString("utf8")) as unknown;
        } catch {
          body = null;
        }
        if (!isRecord(body) || typeof body.text !== "string") throw new SpeechError("Send the text to speak.", 400);
        wanted = body.text;
        probe = body.probe === true;
        background = body.bg === true;
        address = body.address === true;
        if (body.drop === true) {
          await dropSpeech(wanted);
          sendJson(response, 200, { ok: true });
          return true;
        }
      }
      if (request.method === "POST" && address) {
        const state = await speechState(wanted);
        sendJson(response, 200, { file: state.file ?? liveAddress(wanted) });
        return true;
      }
      if (probe) {
        sendJson(response, 200, await speechState(wanted));
        return true;
      }
      await sendSpeech(request, response, wanted, !background);
    } catch (error: unknown) {
      if (!response.headersSent) sendJson(response, errorStatus(error), { error: errorMessage(error, "Could not speak that item") });
      else if (!response.writableEnded) response.end();
    }
    return true;
  }

  return false;
}

// An audio element can only be given an address, and an article is too long for one. So the text is kept here under a short name.
const liveTexts = new Map<string, string>();

function liveAddress(text: string): string {
  const name = createHash("sha256").update(text).digest("hex");
  liveTexts.delete(name);
  liveTexts.set(name, text);
  for (const old of liveTexts.keys()) {
    if (liveTexts.size <= 50) break;
    liveTexts.delete(old);
  }
  return `/api/speech/live/${name}`;
}

async function sendSpeech(request: IncomingMessage, response: ServerResponse, text: string, urgent: boolean): Promise<void> {
  const opened = await openSpeech(text, urgent);
  if (opened.kind === "file") {
    const info = await stat(opened.file);
    streamFile(request, response, opened.file, opened.type, info.size);
  } else {
    opened.job.attach(request, response);
  }
}

function streamFile(request: IncomingMessage, response: ServerResponse, file: string, type: string, size: number): void {
  const range = headerValue(request.headers.range);
  const common = {
    "accept-ranges": "bytes",
    "cache-control": "no-store",
    "content-type": type,
  };
  if (!range) {
    response.writeHead(200, { ...common, "content-length": size });
    if (request.method === "HEAD") response.end();
    else createReadStream(file).pipe(response);
    return;
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  const start = match?.[1] ? Number(match[1]) : 0;
  const end = match?.[2] ? Number(match[2]) : size - 1;
  if (!match || start > end || start >= size || end < 0) {
    response.writeHead(416, { ...common, "content-range": `bytes */${size}` });
    response.end();
    return;
  }
  const last = Math.min(end, size - 1);
  response.writeHead(206, {
    ...common,
    "content-length": last - start + 1,
    "content-range": `bytes ${start}-${last}/${size}`,
  });
  if (request.method === "HEAD") response.end();
  else createReadStream(file, { start, end: last }).pipe(response);
}

async function streamChat(request: IncomingMessage, response: ServerResponse, id: number): Promise<void> {
  const header = request.headers["last-event-id"];
  const raw = Array.isArray(header) ? header[0] : header;
  const after = raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : undefined;
  const opened = await openChatWatch(id, after !== undefined && Number.isSafeInteger(after) ? after : undefined);

  request.socket.setTimeout(0);
  request.socket.setNoDelay(true);
  response.writeHead(200, {
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "content-type": "text/event-stream; charset=utf-8",
    "x-accel-buffering": "no",
  });
  response.write("retry: 1000\n\n");
  writeFrame(response, opened.frame);
  opened.listen((frame) => writeFrame(response, frame));

  const heartbeat = setInterval(() => {
    if (!response.writableEnded) response.write(": ping\n\n");
  }, 15_000);
  heartbeat.unref();

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(heartbeat);
    void opened.close();
    if (!response.writableEnded) response.end();
  };
  response.on("close", stop);
  request.on("close", stop);
}

/** A source followed from the page is filed by the Editor, so the reader is not asked which section it feeds. */
function writeFrame(response: ServerResponse, frame: ChatStreamFrame): void {
  if (response.writableEnded) return;
  const lines = ["event: chat"];
  if (frame.newest !== undefined) lines.push(`id: ${frame.newest}`);
  lines.push(`data: ${JSON.stringify(frame)}`);
  response.write(`${lines.join("\n")}\n\n`);
}

async function toWebRequest(request: IncomingMessage): Promise<Request> {
  const host = headerValue(request.headers.host) ?? "127.0.0.1";
  const url = new URL(request.url ?? "/", `http://${host}`);
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    }
  }
  const method = request.method ?? "GET";
  const body = method === "GET" || method === "HEAD" ? undefined : await readRaw(request, 1_000_000, new Error("Request is too large"));
  return new Request(url, { method, headers, ...(body && body.length > 0 ? { body } : {}) });
}

function headerValue(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string" && value.length > 0) return value;
  if (Array.isArray(value) && typeof value[0] === "string" && value[0].length > 0) return value[0];
  return undefined;
}

/** The drawn scenes for a spoken text. POST asks for them and starts the drawing; GET by key only looks. */
async function handleVisuals(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
  if (!url.pathname.startsWith("/api/visuals")) return false;
  try {
    if (url.pathname === "/api/visuals") {
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use POST" });
        return true;
      }
      const raw = await readRaw(request, 1_000_000, new VisualsRequestError("That text is too long", 413));
      let body: unknown;
      try {
        body = JSON.parse(raw.toString("utf8"));
      } catch {
        throw new VisualsRequestError("Expected JSON");
      }
      if (!isRecord(body) || typeof body.text !== "string") throw new VisualsRequestError("Expected the text");
      const context = Array.isArray(body.context) ? body.context.filter((item): item is string => typeof item === "string").slice(0, 12) : [];
      const answer = await requestVisuals({
        text: body.text,
        context,
        ...(typeof body.title === "string" ? { title: body.title.slice(0, 200) } : {}),
        wait: body.wait === true,
      });
      if (!response.writableEnded) sendJson(response, 200, answer);
      return true;
    }
    // The page measured a scene as laid out and says what it found. The answer is the set as it is afterwards.
    const checked = /^\/api\/visuals\/([a-f0-9]{64})\/faults$/.exec(url.pathname)?.[1];
    if (checked) {
      if (request.method !== "POST") {
        sendJson(response, 405, { error: "Use POST" });
        return true;
      }
      const raw = await readRaw(request, 60_000, new VisualsRequestError("That report is too long", 413));
      let body: unknown;
      try {
        body = JSON.parse(raw.toString("utf8"));
      } catch {
        throw new VisualsRequestError("Expected JSON");
      }
      // Either every scene of the set at once, or one scene by itself.
      const reports = isRecord(body) && Array.isArray(body.reports) ? reportsFrom(body.reports) : isRecord(body) && typeof body.scene === "string" && typeof body.rev === "number" ? [{ id: body.scene.slice(0, 40), rev: body.rev, faults: faultsFrom(body.faults) }] : undefined;
      if (!reports) throw new VisualsRequestError("Expected the scenes and what was measured in them");
      const answer = await reportSet(checked, reports);
      if (!response.writableEnded) sendJson(response, 200, answer);
      return true;
    }
    const key = /^\/api\/visuals\/([a-f0-9]{64})$/.exec(url.pathname)?.[1];
    if (!key || request.method !== "GET") {
      sendJson(response, key ? 405 : 404, { error: key ? "Use GET" : "No such visuals" });
      return true;
    }
    sendJson(response, 200, await visualsState(key));
  } catch (error) {
    if (!response.writableEnded) sendJson(response, error instanceof VisualsRequestError ? error.status : 500, { error: errorMessage(error, "Could not make the visuals") });
  }
  return true;
}

function readRaw(request: IncomingMessage, limit: number, tooLarge: Error): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer | string) => {
      const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      size += buffer.length;
      if (size > limit) {
        reject(tooLarge);
        request.destroy();
        return;
      }
      chunks.push(buffer);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

async function sendWeb(response: ServerResponse, web: Response): Promise<void> {
  const headers: Record<string, string> = {};
  web.headers.forEach((value, key) => {
    headers[key] = value;
  });
  response.writeHead(web.status, headers);
  if (!web.body) {
    response.end();
    return;
  }
  const reader = web.body.getReader();
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    response.write(Buffer.from(next.value));
  }
  response.end();
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}
