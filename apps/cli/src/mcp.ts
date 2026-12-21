import { addFromAddress, listWorks, progressOf, removeWork } from "./library.ts";
import { Client, InMemoryTransport, type CallToolResult } from "@modelcontextprotocol/client";
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  McpServer,
} from "@modelcontextprotocol/server";
import { defineExtension, defineTool, section, type ToolRegistration } from "@earendil-works/pi-durable";
import { z } from "zod";

import { useAppTools, openAgent, summarizeWith } from "./agent.ts";
import { search } from "./search.ts";
import { attempt, defined, ok } from "./mcp-result.ts";
import { registerControlTools } from "./mcp-control.ts";
import {
  continueChatIn,
  createChatIn,
  getChatIn,
  listChatsIn,
  listModelsIn,
} from "./chats.ts";
import {
  addFeed,
  listFeedSources,
  previewFeed,
  readFeed,
  readPost,
  removeFeed,
  syncFeeds,
  updateFeed,
} from "./feeds.ts";
import { briefVersion, listBands, readBook, removeSection, saveSection, startBand, undoEdges, updateBrief } from "./bands.ts";
import { dropCover, ensureCover, readIssue } from "./issue.ts";
import { addItems, createList, LIKED_ID, listLists, readList, removeList, setLiked, trackForItem, type ListItem } from "./lists.ts";
import { SPOKEN_LIMIT } from "./tts.ts";
import { publishPlaylist, readPlaylistPage, startPlaylist } from "./playlists.ts";
import { catalogOf, checkModels, modelsReport, saveModels, setProviderKey, tryModel } from "./models.ts";
import { EAR_BRIEF } from "./ear.ts";

const feedId = z
  .string()
  .trim()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(40);
const feedName = z.string().trim().min(1).max(80);
const feedDescription = z.string().trim().max(280);
const feedUrl = z.string().trim().min(1).max(2_000);
const itemIndex = z.number().int().nonnegative();
const chatId = z.number().int().nonnegative();
const chatMessage = z.string().trim().min(1).max(8_000);
const modelName = z.string().trim().min(1);

/**
 * One process, two faces of the same tools: HTTP at `/mcp` for other agents, and an
 * in-memory client the durable agent calls. Tool work talks to the library directly,
 * so a tool running inside a chat does not wait on that chat's own lock.
 */
const appMcp = createMcpHandler(() => createAppMcpServer());
/** The same tools, plus the ones that read this computer's files. Only for callers on this computer. */
const localMcp = createMcpHandler(() => createAppMcpServer({ localFiles: true }));

let connecting: Promise<void> | undefined;

export function connectAppMcp(): Promise<void> {
  connecting ??= connectAppMcpOnce();
  return connecting;
}

export function mcpHostnames(bindHost: string): string[] {
  const names = new Set<string>(localhostAllowedHostnames());
  if (bindHost !== "0.0.0.0" && bindHost !== "::") names.add(bindHost);
  return [...names];
}

export async function handleMcp(request: Request, allowedHostnames: readonly string[], local = false): Promise<Response> {
  const rejected = hostHeaderValidationResponse(request, [...allowedHostnames]);
  if (rejected) return rejected;
  // A web page in the reader's browser can reach this computer. It names itself in Origin, and is turned away.
  const origin = request.headers.get("origin");
  if (origin && !allowedHostnames.includes(hostnameOf(origin))) return new Response("Forbidden", { status: 403 });
  return (local ? localMcp : appMcp).fetch(request);
}

function hostnameOf(origin: string): string {
  try {
    return new URL(origin).hostname;
  } catch {
    return "";
  }
}

export function createAppMcpServer(options: { readonly localFiles?: boolean } = {}): McpServer {
  const server = new McpServer({ name: "hello", version: "0.2.0" });

  server.registerTool(
    "list_feeds",
    {
      title: "List feeds",
      description: "List the feeds in the library, including each feed's address.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => attempt(async () => ok({ feeds: await listFeedSources() })),
  );

  server.registerTool(
    "add_feed",
    {
      title: "Add feed",
      description: "Subscribe to an RSS or Atom feed. The address is fetched before it is saved. Omit id to derive one from the name.",
      inputSchema: z.object({
        url: feedUrl,
        name: feedName,
        description: feedDescription.optional(),
        id: feedId.optional(),
      }),
    },
    async (args) => attempt(async () => ok({ feed: await addFeed(args) })),
  );

  server.registerTool(
    "update_feed",
    {
      title: "Update feed",
      description: "Change a feed's name, description, or address. A new address is fetched before it is saved.",
      inputSchema: z.object({
        id: feedId,
        name: feedName.optional(),
        description: feedDescription.optional(),
        url: feedUrl.optional(),
      }),
    },
    async (args) => attempt(async () => ok({ feed: await updateFeed(args.id, args) })),
  );

  server.registerTool(
    "remove_feed",
    {
      title: "Remove feed",
      description: "Unsubscribe from a feed. The posts already fetched are not kept.",
      inputSchema: z.object({ id: feedId }),
      annotations: { destructiveHint: true },
    },
    async (args) => attempt(async () => ok({ feed: await removeFeed(args.id) })),
  );

  server.registerTool(
    "read_feed",
    {
      title: "Read feed",
      description: "Fetch a feed and return its latest items. This is the refresh for one subscription. Item bodies are omitted; use read_post for one post.",
      inputSchema: z.object({ id: feedId }),
      annotations: { readOnlyHint: true },
    },
    async (args) => attempt(async () => ok({ feed: previewFeed(await readFeed(args.id)) })),
  );

  server.registerTool(
    "sync_feeds",
    {
      title: "Sync feeds",
      description: "Refresh every feed in the library. Each result is a title and item count, or an error for that feed.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => attempt(async () => ok({ feeds: await syncFeeds() })),
  );

  server.registerTool(
    "read_post",
    {
      title: "Read post",
      description: "Fetch one post by feed id and the index from read_feed. Includes the article text.",
      inputSchema: z.object({ id: feedId, index: itemIndex }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      attempt(async () => {
        const post = await readPost(args.id, args.index);
        if (!post) throw new Error("Unknown post");
        return ok({
          post: defined({
            id: post.source.id,
            name: post.source.name,
            index: args.index,
            title: post.item.title,
            link: post.item.link,
            publishedAt: post.item.publishedAt,
            summary: post.item.summary,
            body: post.item.body,
          }),
        });
      }),
  );

  server.registerTool(
    "summarize_post",
    {
      title: "Summarize post",
      description: "Summarize one post and store the summary, the same action as the Summarize button. Returns the stored summary.",
      inputSchema: z.object({ id: feedId, index: itemIndex }),
    },
    async (args) =>
      attempt(async () => {
        const post = await readPost(args.id, args.index);
        if (!post) throw new Error("Unknown post");
        const summary = await summarizeWith(await openAgent(), post.source, args.index, post.item);
        return ok({ summary });
      }),
  );

  server.registerTool(
    "read_page",
    {
      title: "Read page",
      description: "Read the whole text of a public http or https page. Use this for a source that is not already a post in the library.",
      inputSchema: z.object({ url: feedUrl }),
      annotations: { readOnlyHint: true },
    },
    async (args) => attempt(async () => ok({ text: await readPlaylistPage(args.url) })),
  );

  server.registerTool(
    "start_playlist",
    {
      title: "Start playlist",
      description:
        "Start a playlist from a prompt. The app researches, writes one article, and saves it. Set everyMorning to repeat the prompt each day.",
      inputSchema: z.object({
        prompt: z.string().trim().min(1).max(4_000),
        everyMorning: z.boolean().optional(),
      }),
    },
    async (args) =>
      attempt(async () => ok({ playlist: await startPlaylist({ prompt: args.prompt, everyMorning: args.everyMorning === true }) })),
  );

  server.registerTool(
    "publish_playlist",
    {
      title: "Publish playlist",
      description: "Save the article for a playlist that is already running. sources are the pages and posts the article uses.",
      inputSchema: z.object({
        id: feedId,
        title: z.string().trim().min(1).max(80).optional(),
        markdown: z.string().trim().min(1).max(20_000),
        sources: z
          .array(
            z.object({
              title: z.string().trim().min(1).max(200),
              url: z.string().trim().url().max(2_000).optional(),
              feed: feedId.optional(),
              index: itemIndex.optional(),
            }),
          )
          .max(12)
          .optional(),
      }),
    },
    async (args) =>
      attempt(async () =>
        ok({
          playlist: await publishPlaylist(args.id, {
            markdown: args.markdown,
            ...(args.title ? { title: args.title } : {}),
            ...(args.sources ? { sources: args.sources } : {}),
          }),
        }),
      ),
  );

  server.registerTool(
    "read_brief",
    {
      title: "Read the brief",
      description:
        "Read the brief: how stories are told (style), and every section of the daily issue with what it is, what it is not, its depth, and the feeds filed under it. Sections are optional. `everything` is the section the app keeps by itself for every followed feed filed under no section, so every feed is read for the issue; it cannot be changed or removed.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () =>
      attempt(async () => {
        const book = await listBands();
        return ok({
          version: briefVersion(await readBook()),
          style: book.style,
          sections: book.bands.map((band) => ({ id: band.id, name: band.name, is: band.is, isNot: band.isNot, depth: band.depth, feeds: band.feeds })),
          everything: book.everything ? { id: book.everything.id, name: book.everything.name, feeds: book.everything.feeds } : null,
        });
      }),
  );

  server.registerTool(
    "update_brief",
    {
      title: "Update the brief",
      description:
        "Change how stories are told (style: length, tone, order, wording). Call read_brief first and pass its version. Pass the whole paragraph: start from the text read_brief returned, which may hold the reader's own edits, and change only what was asked. It applies from the next issue. The app keeps nothing about who the reader is: never write their job, company or interests into the style.",
      inputSchema: z.object({ version: z.string().trim().min(1).max(20), about: z.string().trim().max(1_200).optional(), style: z.string().trim().max(1_200).optional() }),
    },
    async (args) =>
      attempt(async () => {
        const book = await updateBrief(defined({ version: args.version, about: args.about, style: args.style }));
        return ok({ style: book.style });
      }),
  );

  server.registerTool(
    "save_section",
    {
      title: "Save a section",
      description:
        "Add a section to the daily issue, or change one. Omit id to add. A section has a name, a paragraph for what it is, a paragraph for what it is not, a depth (brief: up to six stories a day; deep: up to three), and the ids of feeds that mostly belong to it. A new section is written for today straight away, which takes a few minutes. There can be six sections at most. To change a section, call read_brief first and pass its version, and start from the text it returned. Only titles filed under some section are read for the issue. Save sections one at a time.",
      inputSchema: z.object({
        id: feedId.optional(),
        version: z.string().trim().min(1).max(20).optional(),
        name: z.string().trim().min(1).max(40).optional(),
        is: z.string().trim().max(1_200).optional(),
        isNot: z.string().trim().max(1_200).optional(),
        depth: z.enum(["brief", "deep"]).optional(),
        feeds: z.array(feedId).max(60).optional(),
      }),
    },
    async (args) =>
      attempt(async () => {
        const section = await saveSection(defined({ id: args.id, version: args.version, name: args.name, is: args.is, isNot: args.isNot, depth: args.depth, feeds: args.feeds }));
        if (args.id === undefined) {
          await dropCover();
          void ensureCover().catch(() => undefined);
        }
        return ok({ section });
      }),
  );

  server.registerTool(
    "remove_section",
    {
      title: "Remove a section",
      description: "Remove a section from the daily issue. Its feeds stay in the library.",
      inputSchema: z.object({ id: feedId }),
      annotations: { destructiveHint: true },
    },
    async (args) => attempt(async () => ok({ removed: await removeSection(args.id) })),
  );

  server.registerTool(
    "undo_brief",
    {
      title: "Undo the last brief change",
      description: "Put the brief back to how it was before the last change to it. One step is kept.",
      inputSchema: z.object({}),
    },
    async () =>
      attempt(async () => {
        await undoEdges();
        return ok({ ok: true });
      }),
  );

  server.registerTool(
    "read_issue",
    {
      title: "Read an issue",
      description:
        "Read today's issue, or an earlier day's: each section's stories with their ids, titles, lengths, sources and why they were picked, and how many posts were read and left out. read_story gives one story's words.",
      inputSchema: z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      attempt(async () => {
        const issue = await readIssue(args.day);
        return ok({
          day: issue.day,
          status: issue.status,
          read: issue.read,
          leftOut: issue.leftOut,
          sections: issue.sections.map((section) => ({
            id: section.id,
            name: section.name,
            ...(section.implicit ? { implicit: true } : {}),
            status: section.status,
            stories: section.stories.map((story) => ({ id: story.id, title: story.title, seconds: story.seconds, why: story.why, sources: story.sources.map((source) => source.feedName) })),
          })),
        });
      }),
  );

  server.registerTool(
    "rewrite_section",
    {
      title: "Write a section again",
      description: "Write one section of today's issue again, after its brief or its feeds changed. It takes a few minutes and replaces that section's stories for today.",
      inputSchema: z.object({ id: feedId }),
    },
    async (args) =>
      attempt(async () => {
        const book = await listBands();
        if (!book.bands.some((band) => band.id === args.id) && book.everything?.id !== args.id) throw new Error("Unknown section");
        await dropCover();
        startBand(args.id);
        void ensureCover().catch(() => undefined);
        return ok({ started: args.id });
      }),
  );

  server.registerTool(
    "add_to_library",
    {
      title: "Add to the library",
      description:
        "Bring a web page, a YouTube video, or a PDF or EPUB at an address into the reader's library. The app reads it and it can be heard in its own words; whether it is also retold as stories is the reader's setting (retelling_settings, retell_work). Use this when the reader gives a link to something they want to hear, as opposed to a site they want to follow. For text you have in hand use add_text. A file on the reader's computer is added with add_file where that tool is offered; otherwise tell them to drop it on the Library page.",
      inputSchema: z.object({ url: z.string().describe("The address of the page, video, or file") }),
    },
    async (args) =>
      attempt(async () => {
        const work = await addFromAddress(args.url);
        return ok({ id: work.id, title: work.title, kind: work.kind, page: `/library/${work.id}`, status: work.status, detail: progressOf(work).detail, ...(work.status === "reading" ? { note: "Its text is being fetched now, and that can fail: list_library says how it went. It can be heard as soon as it is here." } : {}) });
      }),
  );

  server.registerTool(
    "list_library",
    {
      title: "List the library",
      description: "List what the reader has brought into their library, with how many stories each was cut into, how far it has got, and why when its text could not be read.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () =>
      attempt(async () =>
        ok({
          works: (await listWorks()).map((work) => ({ id: work.id, title: work.title, kind: work.kind, status: work.status, detail: progressOf(work).detail, stories: work.stories.map((story) => story.title) })),
        }),
      ),
  );

  server.registerTool(
    "remove_from_library",
    {
      title: "Remove from the library",
      description: "Remove one thing from the reader's library, with its stories. Ask first unless the reader named it.",
      inputSchema: z.object({ id: z.string().describe("The id from list_library") }),
      annotations: { destructiveHint: true },
    },
    async (args) =>
      attempt(async () => {
        const gone = await removeWork(args.id);
        return ok({ removed: gone.title });
      }),
  );

  server.registerTool(
    "list_playlists",
    {
      title: "List playlists",
      description: "List the playlists the reader has: ones they built and ones you built for them. Each has an id, a name, how many tracks, about how long it runs, and its first few titles. Pass id to see every track of one.",
      inputSchema: z.object({ id: feedId.optional() }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      attempt(async () => {
        if (args.id === undefined) return ok({ playlists: await listLists() });
        const list = await readList(args.id);
        if (!list) throw new Error("Unknown playlist");
        return ok({ id: list.id, name: list.name, description: list.description ?? "", page: `/list/${list.id}`, tracks: list.tracks.map((track, index) => ({ number: index + 1, title: track.title, from: track.feedName, seconds: track.seconds })) });
      }),
  );

  server.registerTool(
    "create_playlist",
    {
      title: "Create a playlist",
      description: "Make a new, empty playlist with a name and one line on what it is. Returns its id. Then fill it with add_to_playlist.",
      inputSchema: z.object({ name: z.string().trim().min(1).max(80), description: z.string().trim().max(400).optional() }),
    },
    async (args) =>
      attempt(async () => {
        const list = await createList(defined({ name: args.name, description: args.description }));
        return ok({ id: list.id, name: list.name, page: `/list/${list.id}` });
      }),
  );

  server.registerTool(
    "search",
    {
      title: "Search",
      description:
        "Search the words of every post of the followed feeds and every story of the library, in its retelling and in the text it was cut from. Every word must be found; a quoted phrase stays whole. Answers with posts (feed id and index, for read_post or add_to_playlist) and stories (work id and story number from 0; add 1 for the story number other tools take), each with the words around the match.",
      inputSchema: z.object({ query: z.string().trim().min(2).max(200) }),
      annotations: { readOnlyHint: true },
    },
    async (args) => attempt(async () => ok({ ...(await search(args.query)) })),
  );

  server.registerTool(
    "like",
    {
      title: "Like or unlike",
      description:
        "Press the heart on a post of a followed feed or a story of something in the library, or take it off with liked: false. Liked things gather in the Liked playlist, newest first, as the reader's own hearts do. To like what is playing now, read now_playing for where it is from first.",
      inputSchema: z.object({
        item: z.union([
          z.object({ kind: z.literal("post"), feed: feedId, index: itemIndex.optional(), url: feedUrl.optional() }),
          z.object({ kind: z.literal("story"), work: feedId, story: z.number().int().positive() }),
        ]),
        liked: z.boolean().default(true),
      }),
    },
    async (args) =>
      attempt(async () => {
        const track = await trackForItem(LIKED_ID, args.item as ListItem);
        const result = await setLiked(track, args.liked);
        return ok({ title: track.title, liked: result.liked, inLiked: result.count, page: `/list/${LIKED_ID}` });
      }),
  );

  server.registerTool(
    "add_to_playlist",
    {
      title: "Add to a playlist",
      description:
        `Add tracks to the end of a playlist, in the order given. Each item is one of three kinds. post: a post from a followed feed, by feed id and the index from read_feed (or its url). story: one story of something in the library, by the work's id from list_library and the story's number, counted from 1. piece: something you wrote yourself, with a title and the text to be read aloud. A piece is written for the ear. ${EAR_BRIEF} It runs 300 to 900 words, complete in itself, and when it is one part of a series it says where it picks up. Give a piece the pages it took its facts from as sources. Add at most eight items in one call. The result names what was added and what could not be.`,
      inputSchema: z.object({
        id: feedId,
        items: z
          .array(
            z.union([
              z.object({ kind: z.literal("post"), feed: feedId, index: itemIndex.optional(), url: feedUrl.optional() }),
              z.object({ kind: z.literal("story"), work: feedId, story: z.number().int().positive() }),
              z.object({
                kind: z.literal("piece"),
                title: z.string().trim().min(1).max(160),
                text: z.string().trim().min(1).max(SPOKEN_LIMIT),
                sources: z.array(z.object({ title: z.string().trim().min(1).max(200), url: z.string().trim().url().max(2_000).optional() })).max(12).optional(),
              }),
            ]),
          )
          .min(1)
          .max(8),
      }),
    },
    async (args) =>
      attempt(async () => {
        const result = await addItems(args.id, args.items as readonly ListItem[]);
        return ok({ id: result.list.id, name: result.list.name, page: `/list/${result.list.id}`, tracks: result.list.tracks.length, added: result.added, problems: result.problems });
      }),
  );

  server.registerTool(
    "remove_playlist",
    {
      title: "Remove a playlist",
      description: "Delete one playlist. What its tracks came from (feeds, the library) is untouched. Ask first unless the reader named it.",
      inputSchema: z.object({ id: feedId }),
      annotations: { destructiveHint: true },
    },
    async (args) =>
      attempt(async () => {
        const gone = await removeList(args.id);
        return ok({ removed: gone.name });
      }),
  );

  server.registerTool(
    "list_models",
    {
      title: "List models",
      description: "List the models this app can talk to, and which one new chats use by default.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => attempt(async () => ok(await listModelsIn(await openAgent()))),
  );

  server.registerTool(
    "model_settings",
    {
      title: "Model settings",
      description:
        "Read or change the models, as Settings shows them. providers: every provider the app can connect to, whether it is signed in and from where. models: the processing models (role processing) that write the issue, books, stories and visuals, in the order they are asked, each on or off, then the models offered only in the chat (role chat), each with how it stands and its calls since the program started. chatDefault: the model a new chat starts on. To change: order (provider/model, the whole processing list, first asked first), off (processing models not to ask), chat (the whole list of chat-only models), chatDefault (provider/model, or null to follow the processing model). One connected processing model stays on. check: true reads the sign-ins again and forgets past failures. test: provider/model asks that model one short question and says whether it answered. catalog: a provider id lists every model it offers, to choose from.",
      inputSchema: z.object({
        order: z.array(z.string()).optional(),
        off: z.array(z.string()).optional(),
        chat: z.array(z.string()).optional(),
        chatDefault: z.string().nullable().optional(),
        check: z.boolean().optional(),
        test: z.string().optional(),
        catalog: z.string().optional(),
      }),
    },
    async (args) =>
      attempt(async () => {
        if (args.catalog) return ok({ ...(await catalogOf(args.catalog)) });
        if (args.check) await checkModels();
        if (args.test) {
          const tried = await tryModel(args.test);
          return ok({ answered: tried.ok, sentence: tried.sentence });
        }
        if (args.order || args.off || args.chat || args.chatDefault !== undefined) {
          return ok({
            ...(await saveModels({
              ...(args.order ? { order: args.order } : {}),
              ...(args.off ? { off: args.off } : {}),
              ...(args.chat ? { chat: args.chat } : {}),
              ...(args.chatDefault !== undefined ? { chatDefault: args.chatDefault } : {}),
            })),
          });
        }
        return ok({ ...(await modelsReport()) });
      }),
  );

  // A key is a secret of the reader's: only a caller on this computer may set one, never the built-in agent,
  // which reads web pages and must not be talked into sending the reader's reading to someone else's account.
  if (options.localFiles) {
    server.registerTool(
      "set_provider_key",
      {
        title: "Set a provider key",
        description: "Keep an API key for a model provider (for example openai, google, openrouter), or forget it with an empty key. The key is kept in the app's data folder, readable by this user only. Then choose its models with model_settings.",
        inputSchema: z.object({ provider: z.string(), key: z.string() }),
      },
      async (args) =>
        attempt(async () => {
          const result = await setProviderKey(args.provider, args.key.trim() ? args.key : undefined);
          return ok({ sentence: result.sentence, provider: result.report.providers.find((row) => row.id === args.provider) });
        }),
    );
  }

  server.registerTool(
    "list_chats",
    {
      title: "List chats",
      description: "List chats in the app.",
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => attempt(async () => ok({ chats: await listChatsIn(await openAgent()) })),
  );

  server.registerTool(
    "read_chat",
    {
      title: "Read chat",
      description: "Read the messages stored for one chat. A reply that is still streaming is not included yet.",
      inputSchema: z.object({ id: chatId }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      attempt(async () => {
        const chat = await getChatIn(await openAgent(), args.id);
        if (!chat) throw new Error("Unknown chat");
        return ok({ chat });
      }),
  );

  server.registerTool(
    "start_chat",
    {
      title: "Start chat",
      description: "Open a new chat and queue the first message. Returns when the message is queued, before the reply is written. Pass model as provider/model to choose one from list_models.",
      inputSchema: z.object({ message: chatMessage, model: modelName.optional() }),
    },
    async (args) =>
      attempt(async () => {
        const chat = await createChatIn(await openAgent(), args.message, args.model);
        return ok({ chat, pending: true });
      }),
  );

  server.registerTool(
    "send_message",
    {
      title: "Send message",
      description: "Queue a message in an existing chat. Returns before the reply is written. Pass model as provider/model to switch the model for that chat.",
      inputSchema: z.object({ id: chatId, message: chatMessage, model: modelName.optional() }),
    },
    async (args) =>
      attempt(async () => {
        const chat = await continueChatIn(await openAgent(), args.id, args.message, args.model);
        return ok({ chat, pending: true });
      }),
  );

  registerControlTools(server, options);

  return server;
}

async function connectAppMcpOnce(): Promise<void> {
  const server = createAppMcpServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "hello-agent", version: "0.2.0" });
  await client.connect(clientTransport);
  const listed = await client.listTools();
  if (listed.tools.length === 0) throw new Error("The app MCP published no tools");
  const tools = listed.tools.map((tool) => bridgeTool(client, tool));
  useAppTools(
    defineExtension({
      name: "app",
      tools,
      sections: [
        section(
          "app",
          () =>
            "You can read and change this app through the app tools: feeds, posts, pages, the issue and its stories, playlists, the library of books and links, settings, and chats. Prefer a tool over guessing what a feed or a page contains.",
        ),
      ],
    }),
  );
}

function bridgeTool(client: Client, tool: { name: string; description?: string; inputSchema?: object }): ToolRegistration {
  return defineTool({
    name: tool.name,
    description: tool.description ?? tool.name,
    parameters: tool.inputSchema ?? { type: "object", properties: {} },
    execute: async (args, api) => {
      const record = isRecord(args) ? args : {};
      if (tool.name === "send_message" && record.id === Number(api.conversationId)) {
        throw new Error("This chat is the one you are in. Reply to the user directly.");
      }
      const result = await client.callTool({ name: tool.name, arguments: record });
      const text = toolText(result);
      if (result.isError) throw new Error(text || "The app tool failed");
      return { output: [{ type: "text", text }] };
    },
  });
}

function toolText(result: CallToolResult): string {
  if (result.structuredContent !== undefined) return JSON.stringify(result.structuredContent);
  return result.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .filter((text) => text.length > 0)
    .join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
