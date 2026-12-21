/**
 * The rest of what a person can do in the app, and changing what is in it: the issue's
 * stories, the library's contents, playlists, feeds and settings.
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import { modelStatus } from "./agent.ts";
import { aheadProgress, pauseAhead, recordAhead } from "./ahead.ts";
import { addPicked, addWrittenStory, changeStory, findStory, listBands, moveEdges } from "./bands.ts";
import { listPublications, openPublication, savePublication } from "./discover.ts";
import { engineStatus, loadVoice } from "./engine.ts";
import { agentDirectory, feedSettingsView, listFeedSources, readPost, saveFeedSettings } from "./feeds.ts";
import { fileFollowed, followAddress, importOpml, toOpml } from "./follow.ts";
import { dropCover, ensureCover, leftOut, listIssues } from "./issue.ts";
import { addFile, detailOf, editStory, issuePost, readPassage, readPassageRange, readUnits, readWork, renameWork, resumeWork, retellEstimate, retellWork, setRetelling, summaryOf, wantStory, writeStories } from "./library.ts";
import { readList, secondsOf, updateList } from "./lists.ts";
import { attempt, defined, ok } from "./mcp-result.ts";
import { dropAlgorithm, listAlgorithms, listPlaylists, readPlaylist } from "./playlists.ts";
import { forgetDevice, newCode, phoneView, setPhone } from "./phone.ts";
import { askPage } from "./remote.ts";
import { readRetelling, RETELLING } from "./retelling.ts";
import { warmVoice } from "./speak.ts";
import { resolveVoice, speechLibrary, updateSpeechSettings } from "./speech.ts";
import { SPOKEN_LIMIT } from "./tts.ts";
import { forgetVisuals, requestVisuals } from "./visuals.ts";
import { EAR_BRIEF } from "./ear.ts";

const id = z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(60);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const storyId = z.string().trim().min(1).max(40);
const title = z.string().trim().min(1).max(160);
const spoken = z.string().trim().min(1).max(SPOKEN_LIMIT);
const number = z.number().int().positive();
const sources = z.array(z.object({ title: z.string().trim().min(1).max(200), url: z.string().trim().url().max(2_000).optional() })).max(12);

/** What add_file reads. A path to anything else is refused, so a key or a password file is never taken in. */
const FILE_KINDS = new Set([".pdf", ".epub", ".docx", ".html", ".htm", ".txt", ".md", ".markdown"]);

const read = { readOnlyHint: true };
const destructive = { destructiveHint: true };

const source = z.object({
  kind: z.enum(["issue", "work", "playlist", "feed"]).describe("issue: a day's issue. work: something in the library. playlist: a playlist. feed: a followed feed."),
  id: z.string().max(60).optional().describe("The id of the work, playlist or feed"),
  day: day.optional().describe("An earlier issue's day; leave out for today"),
});

/** The issue's cover is made from its stories, so a change to them makes it again. */
async function freshCover(of?: string): Promise<void> {
  await dropCover(of);
  void ensureCover().catch(() => undefined);
}

export function registerControlTools(server: McpServer, options: { readonly localFiles?: boolean }): void {
  server.registerTool(
    "status",
    { title: "App status", description: "Whether the voice and the model are ready, and how far recording ahead has got.", inputSchema: z.object({}), annotations: read },
    async () => attempt(async () => ok({ voice: { ...(await resolveVoice()), ...engineStatus() }, model: modelStatus(), recordingAhead: aheadProgress() })),
  );

  server.registerTool(
    "start_voice",
    { title: "Start the voice", description: "Start the voice again after it failed to start, or load the model chosen in Settings. Answers at once; status says how far the start has got.", inputSchema: z.object({}) },
    async () =>
      attempt(async () => {
        void loadVoice().catch(() => undefined);
        return ok({ voice: { ...(await resolveVoice()), ...engineStatus() } });
      }),
  );

  // The player, in the page the reader has open

  server.registerTool(
    "now_playing",
    { title: "What is playing", description: "What the open page is playing, how far in, its speed, and the queue with each track's number.", inputSchema: z.object({}), annotations: read },
    async () => attempt(async () => ok(await askPage({ action: "state" }))),
  );

  server.registerTool(
    "play",
    {
      title: "Play",
      description:
        "Play something aloud in the reader's open page: today's issue, a thing in the library, a playlist or a feed. Without number it starts at the first item not heard. number counts from 1 in the order listed (for a feed, read_feed's index plus one). If the answer says paused, the browser would not start sound by itself: tell the reader to press play once.",
      inputSchema: z.object({ source, number: number.optional() }),
    },
    async (args) => attempt(async () => ok(await askPage(defined({ action: "play", source: args.source, number: args.number })))),
  );

  server.registerTool(
    "player_control",
    {
      title: "Control the player",
      description: "pause, resume, next, previous; skip by value seconds (negative goes back); speed (value 0.75 to 3); sleep (value in minutes, 0 for the end of this item, -1 to turn off).",
      inputSchema: z.object({ action: z.enum(["pause", "resume", "next", "previous", "skip", "speed", "sleep"]), value: z.number().optional() }),
    },
    async (args) => attempt(async () => ok(await askPage(defined({ action: args.action, value: args.value })))),
  );

  server.registerTool(
    "queue",
    {
      title: "Change the queue",
      description: "add (to the end of what was queued) or next_up (straight after this one): pass source and number. remove or jump: pass number, the track's number from now_playing. clear empties what is coming; ask first unless told.",
      inputSchema: z.object({ action: z.enum(["add", "next_up", "remove", "jump", "clear"]), source: source.optional(), number: number.optional() }),
    },
    async (args) => attempt(async () => ok(await askPage(defined({ action: args.action, source: args.source, number: args.number })))),
  );

  server.registerTool(
    "mark_heard",
    {
      title: "Mark as heard",
      description: "Mark a whole source, or one item of it by number, as heard or not heard.",
      inputSchema: z.object({ source, number: number.optional(), heard: z.boolean() }),
    },
    async (args) => attempt(async () => ok(await askPage(defined({ action: args.heard ? "heard" : "unheard", source: args.source, number: args.number })))),
  );

  // Feeds

  server.registerTool(
    "follow_site",
    {
      title: "Follow a site",
      description: "Follow a site from its address alone: the feed is found on the page or in the usual places, then filed under the section it fits. Prefer this to add_feed.",
      inputSchema: z.object({ address: z.string().trim().min(1).max(2_000) }),
    },
    async (args) =>
      attempt(async () => {
        const feed = await followAddress(args.address);
        return ok({ feed, filed: await fileFollowed(feed) });
      }),
  );

  server.registerTool(
    "export_feeds",
    { title: "Export feeds", description: "Every followed feed as an OPML document.", inputSchema: z.object({}), annotations: read },
    async () => attempt(async () => ok({ opml: toOpml(await listFeedSources()) })),
  );

  server.registerTool(
    "import_feeds",
    { title: "Import feeds", description: "Follow every feed named in an OPML document.", inputSchema: z.object({ opml: z.string().min(1).max(2_000_000) }) },
    async (args) => attempt(async () => ok({ ...(await importOpml(args.opml)) })),
  );

  server.registerTool(
    "find_publications",
    {
      title: "Find publications",
      description: "Publications the app offers to follow, by subject. Pass id to see one's latest posts without following it.",
      inputSchema: z.object({ id: id.optional() }),
      annotations: read,
    },
    async (args) => attempt(async () => ok(args.id === undefined ? { ...(await listPublications()) } : { publication: await openPublication(args.id) })),
  );

  server.registerTool(
    "follow_publication",
    { title: "Follow a publication", description: "Follow one publication from find_publications.", inputSchema: z.object({ id }) },
    async (args) =>
      attempt(async () => {
        const feed = await savePublication(args.id);
        return ok({ feed, filed: await fileFollowed(feed) });
      }),
  );

  server.registerTool(
    "feed_settings",
    {
      title: "Feed settings",
      description:
        "Read how often feeds are checked and each feed's last success or error, and change it when a value is passed. intervals maps a feed id to its own interval. Values not passed stay as they are.",
      inputSchema: z.object({
        refreshMinutes: z.number().int().positive().optional(),
        refreshOnStart: z.boolean().optional(),
        intervals: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
      }),
    },
    async (args) =>
      attempt(async () => {
        const now = await feedSettingsView();
        if (args.refreshMinutes === undefined && args.refreshOnStart === undefined && args.intervals === undefined) return ok({ ...now });
        const saved = await saveFeedSettings({
          refreshMinutes: args.refreshMinutes ?? now.refreshMinutes,
          refreshOnStart: args.refreshOnStart ?? now.refreshOnStart,
          intervals: { ...Object.fromEntries(now.feeds.map((feed) => [feed.id, feed.interval])), ...args.intervals },
        });
        return ok({ ...saved });
      }),
  );

  // The issue

  server.registerTool(
    "read_story",
    { title: "Read a story", description: "The words and sources of one story of an issue, by the id from read_issue.", inputSchema: z.object({ id: storyId, day: day.optional() }), annotations: read },
    async (args) =>
      attempt(async () => {
        const found = await findStory(args.id, args.day);
        if (!found) throw new Error("There is no story with that id on that day");
        const { scenes: _scenes, ...story } = found.story;
        return ok({ section: found.section, story });
      }),
  );

  server.registerTool(
    "edit_story",
    {
      title: "Edit a story",
      description: `Change the title or the words of one story of an issue. Read it first and change only what was asked. ${EAR_BRIEF}`,
      inputSchema: z.object({ id: storyId, day: day.optional(), title: title.optional(), text: spoken.optional() }),
    },
    async (args) =>
      attempt(async () => {
        const story = await changeStory(args.id, defined({ title: args.title, spoken: args.text }), args.day);
        await freshCover(args.day);
        return ok({ id: story.id, title: story.title, seconds: story.seconds });
      }),
  );

  server.registerTool(
    "remove_story",
    { title: "Remove a story", description: "Take one story out of an issue. Ask first unless the reader named it.", inputSchema: z.object({ id: storyId, day: day.optional() }), annotations: destructive },
    async (args) =>
      attempt(async () => {
        const gone = await changeStory(args.id, { remove: true }, args.day);
        await freshCover(args.day);
        return ok({ removed: gone.title });
      }),
  );

  server.registerTool(
    "add_story",
    {
      title: "Add a story of your own",
      description: `Put a story you wrote into today's issue, under "Picked by you", exactly as given. Give the pages it took its facts from as sources. ${EAR_BRIEF}`,
      inputSchema: z.object({ title, text: spoken, sources: sources.optional() }),
    },
    async (args) =>
      attempt(async () => {
        const story = await addWrittenStory({ title: args.title, text: args.text, ...(args.sources ? { sources: args.sources.map((source) => ({ title: source.title, ...(source.url ? { url: source.url } : {}) })) } : {}) });
        await freshCover();
        return ok({ id: story.id, title: story.title, seconds: story.seconds, page: "/issue" });
      }),
  );

  server.registerTool(
    "add_to_issue",
    { title: "Add to today's issue", description: "Have something told as one story in today's issue: a followed feed's post, by feed id and the index from read_feed, or an article or video of the library, by work id. A book is too long for it.", inputSchema: z.object({ feed: id.optional(), index: z.number().int().nonnegative().optional(), work: id.optional() }) },
    async (args) =>
      attempt(async () => {
        if (args.work) {
          const piece = await issuePost(args.work);
          const added = await addPicked(piece);
          await freshCover();
          return ok({ title: piece.title, ...added });
        }
        if (!args.feed || args.index === undefined) throw new Error("Pass a feed and an index, or a work");
        const post = await readPost(args.feed, args.index);
        if (!post) throw new Error("Unknown post");
        const added = await addPicked({
          title: post.item.title,
          text: post.item.body?.trim() || post.item.summary?.trim() || post.item.title,
          feed: args.feed,
          feedName: post.source.name,
          ...(post.item.link ? { url: post.item.link } : {}),
        });
        await freshCover();
        return ok({ title: post.item.title, ...added });
      }),
  );

  server.registerTool(
    "give_feedback",
    {
      title: "Give feedback on the issue",
      description:
        "Pass on what the reader thought, in their words. A complaint about what was chosen changes a section, one about how it was told changes the style. Pass the section and the story title when it is about one story. undo_brief reverses it.",
      inputSchema: z.object({ text: z.string().trim().min(1).max(1_000), section: id.optional(), story: title.optional() }),
    },
    async (args) =>
      attempt(async () => {
        const moved = await moveEdges(args.text, defined({ band: args.section, story: args.story }));
        const { style } = await listBands();
        return ok({ reply: moved.reply, style });
      }),
  );

  server.registerTool(
    "list_issues",
    { title: "List past issues", description: "Every day that has an issue, newest first.", inputSchema: z.object({}), annotations: read },
    async () => attempt(async () => ok({ issues: await listIssues() })),
  );

  server.registerTool(
    "read_left_out",
    { title: "Read what was left out", description: "Posts read for an issue that are in no story of it.", inputSchema: z.object({ day: day.optional() }), annotations: read },
    async (args) => attempt(async () => ok({ posts: await leftOut(args.day) })),
  );

  // The library

  server.registerTool(
    "add_text",
    {
      title: "Add text to the library",
      description: "Bring text you have into the library: notes, a transcript, something you wrote or researched. It plays in its own words, or is retold like a book or an article when the reader's settings or retell_work ask for that. To play text exactly as written, make a playlist piece instead.",
      inputSchema: z.object({ title, text: z.string().trim().min(1).max(2_000_000) }),
    },
    async (args) =>
      attempt(async () => {
        const work = await addFile(`${args.title.replace(/[/\\]/g, " ")}.txt`, Buffer.from(args.text, "utf8"));
        await renameWork(work.id, { title: args.title });
        return ok({ id: work.id, title: args.title, page: `/library/${work.id}` });
      }),
  );

  if (options.localFiles) {
    // A pairing code lets a device in, so it is for a program on this computer, never the agent that reads web pages.
    server.registerTool(
      "phone",
      {
        title: "Listen on the phone",
        description:
          "Retold also answers on this Mac's local network so a paired phone can use the web app. With no action, says whether that is on, the address, a pairing link (show it as a QR or open it on the phone; it works once and for five minutes) and the paired devices. on and off turn it on or off; new_code makes a fresh link; forget ends a device's access.",
        inputSchema: z.object({ action: z.enum(["status", "on", "off", "new_code", "forget"]).optional(), device: z.string().max(40).optional() }),
      },
      async (args) =>
        attempt(async () => {
          if (args.action === "on" || args.action === "off") return ok({ ...(await setPhone(args.action === "on")) });
          if (args.action === "new_code") newCode();
          if (args.action === "forget") {
            if (!args.device) throw new Error("Pass the device's id from the status");
            return ok({ ...(await forgetDevice(args.device)) });
          }
          return ok({ ...(await phoneView()) });
        }),
    );

    server.registerTool(
      "add_file",
      {
        title: "Upload a file",
        description: "Bring a file on this computer into the library: PDF, EPUB, Word, HTML, Markdown or plain text, 80 MB at most. Pass its absolute path.",
        inputSchema: z.object({ path: z.string().min(1).max(4_000) }),
      },
      async (args) =>
        attempt(async () => {
          if (!path.isAbsolute(args.path)) throw new Error("Pass the file's absolute path");
          if (!FILE_KINDS.has(path.extname(args.path).toLowerCase())) throw new Error("That kind of file cannot be added. Use a PDF, EPUB, Word, HTML, Markdown or text file.");
          const info = await stat(args.path).catch(() => null);
          if (!info?.isFile()) throw new Error("There is no file at that path");
          if (info.size > 80_000_000) throw new Error("That file is too large. The limit is 80 MB.");
          const work = await addFile(path.basename(args.path), await readFile(args.path));
          return ok({ id: work.id, title: work.title, kind: work.kind, page: `/library/${work.id}` });
        }),
    );
  }

  server.registerTool(
    "read_work",
    {
      title: "Read one thing in the library",
      description: "Read one work: its progress, parts, overview and stories, numbered from 1. Pass story to get that story's retelling and the original passage. For text not yet cut into stories, pass from and to as the unit numbers of a rough passage.",
      inputSchema: z.object({ id, story: number.optional(), from: z.number().int().nonnegative().optional(), to: z.number().int().nonnegative().optional() }),
      annotations: read,
    },
    async (args) =>
      attempt(async () => {
        const work = await readWork(args.id);
        if (!work) throw new Error("That is not in your library");
        if (args.story !== undefined) {
          const story = work.stories[args.story - 1];
          if (!story) throw new Error("That story is not there");
          return ok({ number: args.story, title: story.title, about: story.about, retold: story.spoken ?? null, takeaway: story.takeaway ?? null, original: await readPassage(args.id, args.story - 1) });
        }
        if (args.from !== undefined && args.to !== undefined) return ok({ text: (await readPassageRange(args.id, args.from, args.to)) ?? null });
        const detail = detailOf(work, Date.now(), await readUnits(args.id)) as Record<string, unknown>;
        const stories = work.stories.map((story, index) => ({ number: index + 1, title: story.title, about: story.about, written: story.spoken !== undefined }));
        return ok({ ...detail, stories });
      }),
  );

  server.registerTool(
    "rename_work",
    { title: "Rename a work", description: "Change the title or author of something in the library.", inputSchema: z.object({ id, title: title.optional(), author: z.string().trim().max(120).optional() }) },
    async (args) =>
      attempt(async () => {
        const work = await renameWork(args.id, defined({ title: args.title, author: args.author }));
        return ok({ id: work.id, title: work.title, ...(work.author ? { author: work.author } : {}) });
      }),
  );

  server.registerTool(
    "edit_work_story",
    {
      title: "Edit a story of a work",
      description: `Change one story of a work: its title, its one-line description, its retelling, or its line to remember. The original passage is never changed. A retelling is heard: ${EAR_BRIEF}`,
      inputSchema: z.object({ id, story: number, title: title.optional(), about: z.string().trim().max(400).optional(), text: spoken.optional(), takeaway: z.string().trim().max(400).optional() }),
    },
    async (args) =>
      attempt(async () => {
        const story = await editStory(args.id, args.story - 1, defined({ title: args.title, about: args.about, spoken: args.text, takeaway: args.takeaway }));
        return ok({ number: args.story, title: story.title, about: story.about });
      }),
  );

  server.registerTool(
    "prepare_work",
    {
      title: "Carry on preparing a work",
      description: "Try a paused work again now, or one whose page, file or transcript could not be read. Pass story to have that story and the next few written first.",
      inputSchema: z.object({ id, story: number.optional() }),
    },
    async (args) =>
      attempt(async () => {
        const work = args.story === undefined ? await resumeWork(args.id) : await wantStory(args.id, args.story - 1);
        return ok({ work: summaryOf(work) });
      }),
  );

  server.registerTool(
    "retell_work",
    {
      title: "Retell a work",
      description:
        "Have something in the library cut into stories and retold whole for the ear by the app's model, from the start or from where it was left. It costs a call for every story, hundreds for a book: without confirm it only says about how many calls and tokens it would take. Tell the reader that and pass confirm only when they asked for this one to be retold. What is not retold plays in its original words.",
      inputSchema: z.object({ id, confirm: z.boolean().optional() }),
    },
    async (args) =>
      attempt(async () => {
        const work = await readWork(args.id);
        if (!work) throw new Error("That is not in your library");
        if (!args.confirm) return ok({ title: work.title, status: work.status, started: false, estimate: retellEstimate(work) });
        return ok({ started: true, work: summaryOf(await retellWork(args.id)) });
      }),
  );

  server.registerTool(
    "retelling_settings",
    {
      title: "What to retell",
      description:
        "Read what in the library is retold, and change it when mode is passed. all: everything added from now on is retold by itself. chosen: only what the reader presses Retell on. none: nothing. A change stops any work under way that it no longer covers; what was retold stays. The daily issue is not affected. Change it only when the reader asks.",
      inputSchema: z.object({ mode: z.enum(RETELLING).optional() }),
    },
    async (args) => attempt(async () => ok(args.mode ? { ...(await setRetelling(args.mode)) } : { mode: await readRetelling(agentDirectory()) })),
  );

  server.registerTool(
    "read_work_text",
    {
      title: "Read a work's text to retell it",
      description:
        "The text of something in the library as numbered units, up to 40 at a time, for writing its stories yourself with write_stories. Without from it starts at the first unit not yet in a story.",
      inputSchema: z.object({ id, from: z.number().int().nonnegative().optional() }),
      annotations: read,
    },
    async (args) =>
      attempt(async () => {
        const work = await readWork(args.id);
        if (!work) throw new Error("That is not in your library");
        const units = await readUnits(args.id);
        const from = args.from ?? work.cutTo ?? units.length;
        const to = Math.min(units.length, from + 40);
        return ok({
          title: work.title,
          units: units.length,
          firstNotInAStory: work.cutTo,
          text: units.slice(from, to).map((unit, index) => `[${from + index}] ${unit}`).join("\n\n"),
          next: to < units.length ? to : null,
        });
      }),
  );

  server.registerTool(
    "write_stories",
    {
      title: "Write a work's stories",
      description: [
        "Retell something in the library yourself. The app then asks no model of its own for it. Read the text with read_work_text, then add stories in the order of the text, a few per call.",
        "Cut by what the text is saying, not by chapters: one idea, one story, usually 8 to 30 units. Leave front matter, contents, references and indexes out of every story.",
        "Tell each from its own units only, and tell all of them: every thing that happened, every person, number, reason, example, step and doubt, hung on the thread of what the text is saying. It is not a summary and has no word count: it runs as long as the units take to tell. Teach a method with every step and the writer's example, never speak as I or we (say \"the author\"), and draw no lesson for the listener.",
        EAR_BRIEF,
        "takeaway is the work's own principle in one line. With the last stories pass done, parts (each with the number of its first story, counted from 1, and lines to remember) and an overview.",
      ].join(" "),
      inputSchema: z.object({
        id,
        stories: z.array(z.object({ from: z.number().int().nonnegative(), to: z.number().int().nonnegative(), title, about: z.string().trim().max(400).optional(), text: spoken, takeaway: z.string().trim().max(400).optional() })).max(20),
        done: z.boolean().optional(),
        parts: z.array(z.object({ first: number, title, about: z.string().trim().max(400).optional(), remember: z.array(z.string().trim().max(220)).max(4).optional() })).max(60).optional(),
        overview: z
          .object({
            summary: z.string().trim().min(1).max(900),
            people: z.array(z.object({ name: z.string(), who: z.string() })).max(10).optional(),
            ideas: z.array(z.object({ name: z.string(), what: z.string() })).max(10).optional(),
          })
          .optional(),
        model: z.string().trim().max(80).optional(),
      }),
    },
    async (args) =>
      attempt(async () => {
        const work = await writeStories(args.id, {
          stories: args.stories.map((story) => ({ from: story.from, to: story.to, title: story.title, spoken: story.text, ...(story.about ? { about: story.about } : {}), ...(story.takeaway ? { takeaway: story.takeaway } : {}) })),
          ...(args.done ? { done: true } : {}),
          ...(args.parts ? { parts: args.parts.map((part) => ({ first: part.first - 1, title: part.title, ...(part.about ? { about: part.about } : {}), ...(part.remember ? { remember: part.remember } : {}) })) } : {}),
          ...(args.overview ? { overview: args.overview } : {}),
          ...(args.model ? { by: args.model } : {}),
        });
        return ok({ id: work.id, stories: work.stories.length, nextUnit: work.cutTo, units: work.units, status: work.status });
      }),
  );

  // Playlists

  server.registerTool(
    "update_playlist",
    {
      title: "Change a playlist",
      description:
        "Rename or describe a playlist, reorder or remove its tracks, or rewrite one. keep lists the track numbers from list_playlists in the new order; a number left out is removed. edit changes one track's title or words, using its number before any reordering.",
      inputSchema: z.object({
        id,
        name: z.string().trim().min(1).max(80).optional(),
        description: z.string().trim().max(400).optional(),
        keep: z.array(number).max(500).optional(),
        edit: z.object({ number, title: title.optional(), text: spoken.optional() }).optional(),
      }),
      annotations: destructive,
    },
    async (args) =>
      attempt(async () => {
        const list = await readList(args.id);
        if (!list) throw new Error("Unknown playlist");
        let tracks = [...list.tracks];
        if (args.edit) {
          const at = args.edit.number - 1;
          const track = tracks[at];
          if (!track) throw new Error("That track is not there");
          tracks[at] = {
            ...track,
            ...(args.edit.title ? { title: args.edit.title } : {}),
            ...(args.edit.text ? { spoken: args.edit.text, seconds: secondsOf(args.edit.text) } : {}),
          };
        }
        if (args.keep) {
          if (new Set(args.keep).size !== args.keep.length) throw new Error("A track number is listed twice");
          tracks = args.keep.map((n) => {
            const track = tracks[n - 1];
            if (!track) throw new Error(`There is no track ${n}`);
            return track;
          });
        }
        const next = await updateList(args.id, defined({ name: args.name, description: args.description, tracks: args.edit || args.keep ? tracks : undefined }));
        return ok({ id: next.id, name: next.name, tracks: next.tracks.map((track, index) => ({ number: index + 1, title: track.title })) });
      }),
  );

  // Written articles and the prompts that repeat each morning

  server.registerTool(
    "list_articles",
    { title: "List articles", description: "The articles written from a prompt, and the prompts that repeat each morning. Pass id to read one article.", inputSchema: z.object({ id: id.optional() }), annotations: read },
    async (args) =>
      attempt(async () => {
        if (args.id === undefined) return ok({ articles: await listPlaylists(), everyMorning: await listAlgorithms() });
        const article = await readPlaylist(args.id);
        if (!article) throw new Error("Unknown article");
        return ok({ article });
      }),
  );

  server.registerTool(
    "stop_morning_prompt",
    { title: "Stop a morning prompt", description: "Stop a prompt from running each morning. Articles already written stay.", inputSchema: z.object({ id }), annotations: destructive },
    async (args) =>
      attempt(async () => {
        await dropAlgorithm(args.id);
        return ok({ stopped: args.id });
      }),
  );

  // Voice and visuals

  server.registerTool(
    "voice_settings",
    {
      title: "Voice settings",
      description:
        "Read the voice settings, and change them when a value is passed. ahead is what is recorded before play: off, today, or all. retentionDays deletes older recordings; 0 keeps them. model is any MLX Audio speech model on Hugging Face. pauseRecording stops or resumes recording ahead.",
      inputSchema: z.object({
        model: z.string().trim().min(1).max(200).optional(),
        voice: z.string().trim().min(1).max(80).optional(),
        ahead: z.enum(["off", "today", "all"]).optional(),
        retentionDays: z.number().int().nonnegative().optional(),
        directory: z.string().trim().min(1).max(1_000).optional(),
        pauseRecording: z.boolean().optional(),
      }),
    },
    async (args) =>
      attempt(async () => {
        const { pauseRecording, ...change } = args;
        if (pauseRecording !== undefined) pauseAhead(pauseRecording);
        const current = await speechLibrary();
        if (Object.keys(defined(change)).length === 0) return ok({ ...current });
        const saved = await updateSpeechSettings({ ...current, ...defined(change) });
        warmVoice(await resolveVoice());
        recordAhead();
        return ok({ ...saved });
      }),
  );

  server.registerTool(
    "redraw_visuals",
    {
      title: "Draw a story's visuals again",
      description: "Throw away the drawn scenes for a spoken text and draw new ones. Pass the exact words, from read_story or read_work.",
      inputSchema: z.object({ text: spoken, title: title.optional() }),
    },
    async (args) =>
      attempt(async () => {
        await forgetVisuals(args.text);
        const answer = await requestVisuals({ text: args.text, context: [], ...(args.title ? { title: args.title } : {}) });
        return ok({ state: answer.state });
      }),
  );
}
