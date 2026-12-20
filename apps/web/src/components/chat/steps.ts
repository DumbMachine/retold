/**
 * The agent's work, as the reader sees it: which steps it took, in plain words, how long each ran and what came back.
 *
 * Everything the agent does between two messages of the reader is one round: its thoughts, what it says on the way and
 * its tool calls are the steps, and what it says once the work is done is the answer. Nothing here draws anything, and
 * nothing is imported, so the CLI's tests read it as it is (chat-words.test.ts).
 */

export interface StepTool {
  readonly id: string;
  readonly name: string;
  readonly status: "running" | "done" | "error";
  readonly input?: string;
  readonly result?: string;
  readonly at?: number;
  readonly ms?: number;
}

export interface StepTurn {
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly tools?: readonly StepTool[];
  readonly thinking?: string;
  readonly at?: number;
  readonly ms?: number;
}

export type StepState = "running" | "done" | "error" | "stopped";

export type Step =
  | { readonly kind: "thought"; readonly key: string; readonly text: string; readonly ms?: number; readonly live: boolean }
  | { readonly kind: "said"; readonly key: string; readonly text: string }
  | { readonly kind: "tool"; readonly key: string; readonly tool: StepTool; readonly state: StepState; readonly at?: number; readonly ms?: number };

export interface Round {
  readonly steps: readonly Step[];
  readonly tools: readonly StepTool[];
  readonly answer: string;
  readonly startedAt?: number;
  readonly endedAt?: number;
}

export interface Live {
  readonly partial: string;
  readonly thinking: string;
  readonly activity: readonly StepTool[];
}

/** One round from the agent's turns in it. `live` is the answer still arriving, for the round being worked on. */
export function roundFrom(turns: readonly StepTurn[], askedAt: number | undefined, live?: Live): Round {
  const steps: Step[] = [];
  const tools: StepTool[] = [];
  let answer = "";
  let startedAt = askedAt;
  let endedAt: number | undefined;
  const until = (at: number | undefined, ms: number | undefined) => {
    if (at !== undefined) endedAt = Math.max(endedAt ?? at, at + (ms ?? 0));
  };
  turns.forEach((turn, index) => {
    const calls = turn.tools ?? [];
    startedAt ??= turn.at;
    until(turn.at, turn.ms);
    // The model's time went into writing when it wrote something long, so that step carries it and not the thought.
    const writing = calls.length === 1 && writtenWords(calls[0]!) > 0;
    if (turn.thinking) {
      steps.push({ kind: "thought", key: `thought-${index}`, text: turn.thinking, live: false, ...(turn.ms !== undefined && !writing && !turn.text ? { ms: turn.ms } : {}) });
    }
    if (turn.text) {
      // Words before more work are said on the way. The last words are the answer.
      if (calls.length > 0 || index < turns.length - 1 || live?.activity.length) steps.push({ kind: "said", key: `said-${index}`, text: turn.text });
      else answer = turn.text;
    }
    for (const tool of calls) {
      tools.push(tool);
      until(tool.at, tool.ms);
      const ms = writing && turn.ms !== undefined && tool.ms !== undefined ? turn.ms + tool.ms : tool.ms;
      const at = writing && turn.at !== undefined ? turn.at : tool.at;
      steps.push({
        kind: "tool",
        key: tool.id,
        tool,
        state: tool.status === "running" && !live ? "stopped" : tool.status,
        ...(at === undefined ? {} : { at }),
        ...(ms === undefined ? {} : { ms }),
      });
    }
  });
  if (live) {
    const busy = live.activity.length > 0;
    if (live.thinking) steps.push({ kind: "thought", key: `thought-${turns.length}`, text: live.thinking, live: !busy && !live.partial });
    if (live.partial) {
      if (busy) steps.push({ kind: "said", key: `said-${turns.length}`, text: live.partial });
      else answer = live.partial;
    }
    for (const tool of live.activity) {
      tools.push(tool);
      steps.push({ kind: "tool", key: tool.id, tool, state: tool.status, ...(tool.at === undefined ? {} : { at: tool.at }), ...(tool.ms === undefined ? {} : { ms: tool.ms }) });
    }
  }
  // A round that ended on its last step still says something: its last words come out from among the steps.
  if (!answer && !live) {
    const last = steps.findLastIndex((step) => step.kind === "said");
    const said = steps[last];
    if (said?.kind === "said") {
      answer = said.text;
      steps.splice(last, 1);
    }
  }
  return { steps, tools, answer, ...(startedAt === undefined ? {} : { startedAt }), ...(endedAt === undefined ? {} : { endedAt }) };
}

/** "0.8s", "12s", "2m 11s", "1h 4m". */
export function clock(ms: number): string {
  if (ms < 950) return `${Math.max(0.1, ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 === 0 ? `${minutes}m` : `${minutes}m ${seconds % 60}s`;
  return minutes % 60 === 0 ? `${minutes / 60}h` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** What a round came to, in a few words: "2 searches · 13 pages read · 9 could not be read". */
export function tally(steps: readonly Step[]): { readonly said: readonly string[]; readonly failed?: string } {
  let searches = 0;
  let pages = 0;
  let unread = 0;
  let others = 0;
  let failed = 0;
  for (const step of steps) {
    if (step.kind !== "tool") continue;
    const web = step.tool.name === "read_page";
    if (step.state === "error") {
      if (web && !searchOf(record(step.tool.input).url)) unread += 1;
      else failed += 1;
    } else if (web) {
      if (searchOf(record(step.tool.input).url)) searches += 1;
      else if (step.state === "done") pages += 1;
    } else others += 1;
  }
  const said = [
    searches > 0 ? counted(searches, "web search", "web searches") : "",
    pages > 0 ? `${counted(pages, "page")} read` : "",
    others > 0 ? counted(others, searches + pages + unread > 0 ? "other step" : "step") : "",
  ].filter((part) => part.length > 0);
  const trouble = [unread > 0 ? `${counted(unread, "page")} could not be read` : "", failed > 0 ? `${failed} failed` : ""].filter((part) => part.length > 0).join(" · ");
  return { said, ...(trouble ? { failed: trouble } : {}) };
}

export type StepIcon = "web" | "search" | "read" | "list" | "write" | "add" | "remove" | "change" | "play" | "follow" | "chat" | "check";

interface Words {
  readonly icon: StepIcon;
  /** Reading, Read, read: while it runs, once it is done, and after "Could not". */
  readonly verb: readonly [doing: string, did: string, plain: string];
  readonly what?: string | ((input: Fields, result: Fields) => string | undefined);
  readonly note?: (input: Fields, result: Fields) => string | undefined;
}

export interface StepWords {
  readonly icon: StepIcon;
  readonly verb: string;
  readonly what: string;
  readonly note?: string;
  readonly href?: string;
}

/** One step in words, as it stands: "Reading", "Read" or "Could not read", then what, then what came of it. */
export function wordsFor(tool: StepTool, state: StepState): StepWords {
  const input = record(tool.input);
  const result = state === "error" ? {} : record(tool.result);
  const words = tool.name === "read_page" ? pageWords(input) : (TOOLS[tool.name] ?? unknownTool(tool.name));
  const [doing, did, plain] = words.verb;
  const what = typeof words.what === "function" ? words.what(input, result) : words.what;
  const note = state === "error" ? plainText(tool.result) : state === "stopped" ? "Stopped before it finished" : words.note?.(input, result);
  const href = tool.name === "read_page" ? webAddress(input.url) : undefined;
  return {
    icon: words.icon,
    verb: state === "error" ? `Could not ${plain}` : state === "done" ? did : doing,
    what: what ?? "",
    ...(note ? { note } : {}),
    ...(href ? { href } : {}),
  };
}

function pageWords(input: Fields): Words {
  const query = searchOf(input.url);
  if (query) return { icon: "search", verb: ["Searching the web for", "Searched the web for", "search the web for"], what: `“${query}”`, note: (_, result) => lengthNote(result, "text") };
  return { icon: "web", verb: ["Reading", "Read", "read"], what: shortAddress(input.url), note: (_, result) => lengthNote(result, "text") };
}

/** The question in the address of a search engine's results, which is how the agent searches the web. */
export function searchOf(address: unknown): string | undefined {
  const url = parseUrl(address);
  if (!url || !/(?:^|\.)(?:duckduckgo\.com|google\.[a-z.]+|bing\.com|search\.brave\.com|startpage\.com|ecosia\.org|kagi\.com)$/.test(url.hostname)) return undefined;
  return (url.searchParams.get("q") ?? url.searchParams.get("query") ?? "").trim() || undefined;
}

const name = (key: string) => (input: Fields, result: Fields) => plainText(fields(result[key]).name) ?? plainText(input.name) ?? shortAddress(input.url ?? input.address) ?? plainText(input.id);
const title = (input: Fields, result: Fields) => quoted(plainText(result.title) ?? plainText(input.title));
const many = (key: string, one: string, more?: string) => (_: Fields, result: Fields) => {
  const count = countOf(result, key);
  return count === undefined ? undefined : counted(count, one, more);
};
const look = (what: string, note?: Words["note"]): Words => ({ icon: "list", verb: ["Looking at", "Looked at", "look at"], what, ...(note ? { note } : {}) });
const change = (what: Words["what"]): Words => ({ icon: "change", verb: ["Changing", "Changed", "change"], ...(what ? { what } : {}) });
const add = (what: Words["what"]): Words => ({ icon: "add", verb: ["Adding", "Added", "add"], ...(what ? { what } : {}) });
const remove = (what: Words["what"]): Words => ({ icon: "remove", verb: ["Removing", "Removed", "remove"], ...(what ? { what } : {}) });
const follow: Words = { icon: "follow", verb: ["Following", "Followed", "follow"], what: name("feed") };
const settings = (what: string, changes: readonly string[]): Words => ({ icon: "change", verb: ["Opening", "Opened", "open"], what, note: (input) => (changes.some((key) => input[key] !== undefined) ? "Changed" : undefined) });

/** Every tool of the app in the reader's words. chat-words.test.ts fails when one is missing. */
export const TOOLS: Readonly<Record<string, Words>> = {
  // The web and the feeds
  read_page: { icon: "web", verb: ["Reading", "Read", "read"] },
  list_feeds: look("the sites you follow", many("feeds", "site")),
  read_feed: { icon: "read", verb: ["Reading", "Read", "read"], what: name("feed"), note: (_, result) => { const count = countOf(fields(result.feed), "items"); return count === undefined ? undefined : counted(count, "post"); } },
  sync_feeds: { icon: "check", verb: ["Checking", "Checked", "check"], what: "every site for new posts", note: many("feeds", "site") },
  read_post: { icon: "read", verb: ["Reading", "Read", "read"], what: (_, result) => quoted(plainText(fields(result.post).title)) ?? "a post", note: (_, result) => lengthNote(fields(result.post), "body") },
  summarize_post: { icon: "write", verb: ["Summarising", "Summarised", "summarise"], what: "a post" },
  add_feed: follow,
  follow_site: follow,
  follow_publication: follow,
  update_feed: change(name("feed")),
  remove_feed: { icon: "remove", verb: ["Unfollowing", "Unfollowed", "unfollow"], what: name("feed") },
  find_publications: { icon: "search", verb: ["Looking through", "Looked through", "look through"], what: (_, result) => plainText(fields(result.publication).name) ?? "publications to follow" },
  import_feeds: { icon: "follow", verb: ["Importing", "Imported", "import"], what: "a list of sites" },
  export_feeds: { icon: "list", verb: ["Exporting", "Exported", "export"], what: "the sites you follow" },
  feed_settings: settings("how often sites are checked", ["refreshMinutes", "refreshOnStart", "intervals"]),
  search: { icon: "search", verb: ["Searching your library for", "Searched your library for", "search your library for"], what: (input) => quoted(plainText(input.query)), note: (_, result) => counted((countOf(result, "posts") ?? 0) + (countOf(result, "stories") ?? 0), "match", "matches") },

  // The issue and how it is told
  read_brief: look("how stories are told"),
  update_brief: change("how stories are told"),
  undo_brief: { icon: "change", verb: ["Undoing", "Undid", "undo"], what: "the last change" },
  save_section: { icon: "change", verb: ["Setting up", "Set up", "set up"], what: (input, result) => section(plainText(fields(result.section).name) ?? plainText(input.name)) },
  remove_section: remove((input, result) => section(plainText(fields(result.removed).name) ?? plainText(input.id))),
  rewrite_section: { icon: "write", verb: ["Starting to write", "Started writing", "write"], what: (input) => `${section(plainText(input.id))} again` },
  read_issue: { icon: "read", verb: ["Reading", "Read", "read"], what: (input) => (plainText(input.day) ? `the issue of ${plainText(input.day)}` : "today's issue") },
  list_issues: look("past issues", many("issues", "issue")),
  read_left_out: look("what the issue left out", many("posts", "post")),
  read_story: { icon: "read", verb: ["Reading", "Read", "read"], what: (_, result) => quoted(plainText(fields(result.story).title)) ?? "a story" },
  edit_story: change((input, result) => title(input, result) ?? "a story"),
  add_story: { icon: "write", verb: ["Writing", "Wrote", "write"], what: (input, result) => title(input, result) ?? "a story", note: (input) => lengthNote(input, "text") },
  remove_story: remove((_, result) => quoted(plainText(result.removed)) ?? "a story"),
  add_to_issue: { icon: "add", verb: ["Adding to today's issue:", "Added to today's issue:", "add to today's issue:"], what: (input, result) => title(input, result) ?? "a post" },
  give_feedback: { icon: "change", verb: ["Taking", "Took", "take"], what: "your feedback" },

  // The library
  list_library: look("your library", many("works", "item")),
  add_to_library: { icon: "add", verb: ["Adding to your library:", "Added to your library:", "add to your library:"], what: (input, result) => title(input, result) ?? shortAddress(input.url) },
  add_text: { icon: "write", verb: ["Writing", "Wrote", "write"], what: (input, result) => title(input, result) ?? "a text", note: (input) => lengthNote(input, "text") },
  add_file: add((input, result) => title(input, result) ?? "a file"),
  remove_from_library: remove((_, result) => quoted(plainText(result.removed)) ?? "something from your library"),
  read_work: { icon: "read", verb: ["Reading", "Read", "read"], what: (input, result) => title(input, result) ?? "something in your library", note: (_, result) => lengthNote(result, "original") ?? lengthNote(result, "text") },
  read_work_text: { icon: "read", verb: ["Reading", "Read", "read"], what: (input, result) => title(input, result) ?? "the text of something in your library" },
  write_stories: { icon: "write", verb: ["Writing", "Wrote", "write"], what: (input) => counted(countOf(input, "stories") ?? 0, "story", "stories") },
  rename_work: { icon: "change", verb: ["Renaming", "Renamed", "rename"], what: title },
  edit_work_story: change((input, result) => title(input, result) ?? "a story"),
  prepare_work: { icon: "check", verb: ["Preparing", "Prepared", "prepare"], what: (_, result) => quoted(plainText(fields(result.work).title)) ?? "something in your library" },
  retell_work: {
    icon: "write",
    verb: ["Asking for a retelling of", "Asked for a retelling of", "ask for a retelling of"],
    what: (_, result) => quoted(plainText(fields(result.work).title) ?? plainText(result.title)) ?? "something in your library",
    note: (_, result) => (result.started === false ? "Only worked out what it would take" : undefined),
  },
  retelling_settings: settings("what is retold", ["mode"]),

  // Playlists
  list_playlists: { icon: "list", verb: ["Looking at", "Looked at", "look at"], what: (_, result) => quoted(plainText(result.name)) ?? "your playlists", note: (_, result) => many("playlists", "playlist")({}, result) ?? many("tracks", "track")({}, result) },
  create_playlist: { icon: "add", verb: ["Making the playlist", "Made the playlist", "make the playlist"], what: (input, result) => quoted(plainText(result.name) ?? plainText(input.name)) },
  add_to_playlist: {
    icon: "write",
    verb: ["Writing and adding", "Added", "add"],
    what: (input, result) => {
      const items = records(input.items);
      const written = items.filter((item) => item.kind === "piece").length;
      const count = Array.isArray(result.added) ? result.added.length : items.length;
      const what = counted(count, written === items.length && written > 0 ? "part" : "track");
      const list = quoted(plainText(result.name));
      return list ? `${what} to ${list}` : what;
    },
    note: (input) => wordsNote(writtenIn(input)),
  },
  update_playlist: change((input, result) => quoted(plainText(result.name) ?? plainText(input.name)) ?? "a playlist"),
  remove_playlist: remove((_, result) => quoted(plainText(result.removed)) ?? "a playlist"),
  like: { icon: "add", verb: ["Liking", "Liked", "like"], what: title },
  list_articles: look("written articles", many("articles", "article")),
  start_playlist: { icon: "write", verb: ["Starting", "Started", "start"], what: "an article from a prompt" },
  publish_playlist: { icon: "write", verb: ["Writing", "Wrote", "write"], what: (input) => quoted(plainText(input.title)) ?? "an article", note: (input) => lengthNote(input, "markdown") },
  stop_morning_prompt: { icon: "remove", verb: ["Stopping", "Stopped", "stop"], what: "a morning prompt" },

  // The player and the app
  now_playing: look("what is playing"),
  play: { icon: "play", verb: ["Starting to play", "Started playing", "play"], what: "it in your open page" },
  player_control: { icon: "play", verb: ["Using", "Used", "use"], what: "the player", note: (input) => plainText(input.action) },
  queue: change("what plays next"),
  mark_heard: { icon: "check", verb: ["Marking", "Marked", "mark"], what: (input) => (input.heard === false ? "it as not heard" : "it as heard") },
  redraw_visuals: { icon: "write", verb: ["Drawing", "Drew", "draw"], what: "the visuals again" },
  voice_settings: settings("the voice's settings", ["model", "voice", "ahead", "folder", "keepDays"]),
  status: { icon: "check", verb: ["Checking", "Checked", "check"], what: "that the voice and the model are ready" },
  start_voice: { icon: "play", verb: ["Starting", "Started", "start"], what: "the voice" },
  phone: settings("listening on your phone", ["device"]),
  list_models: look("the models you can use", many("models", "model")),
  model_settings: { icon: "change", verb: ["Opening", "Opened", "open"], what: "the models' settings" },
  set_provider_key: { icon: "change", verb: ["Saving", "Saved", "save"], what: "a key" },
  list_chats: look("your other chats", many("chats", "chat")),
  read_chat: { icon: "chat", verb: ["Reading", "Read", "read"], what: "another chat" },
  start_chat: { icon: "chat", verb: ["Starting", "Started", "start"], what: "another chat" },
  send_message: { icon: "chat", verb: ["Writing in", "Wrote in", "write in"], what: "another chat" },
};

function unknownTool(tool: string): Words {
  return { icon: "check", verb: ["Using", "Used", "use"], what: tool.replaceAll("_", " ") };
}

/** How many words the agent itself wrote in this step, when what it wrote is for hearing. */
export function writtenWords(tool: StepTool): number {
  if (!["add_to_playlist", "add_text", "add_story", "publish_playlist", "write_stories"].includes(tool.name)) return 0;
  return writtenIn(record(tool.input));
}

function writtenIn(input: Fields): number {
  const whole = wordsIn(input, "text") + wordsIn(input, "markdown");
  return [...records(input.items), ...records(input.stories)].reduce((sum, item) => sum + wordsIn(item, "text"), whole);
}

/** The length of one field in words: counted by the program when it was cut, else counted here. */
export function wordsIn(value: Fields, key: string): number {
  const counted = value[`${key}Words`];
  if (typeof counted === "number") return counted;
  const text = value[key];
  return typeof text === "string" ? (text.match(/\S+/g)?.length ?? 0) : 0;
}

export function wordsNote(words: number): string | undefined {
  return words > 0 ? `${words.toLocaleString("en")} ${words === 1 ? "word" : "words"}` : undefined;
}

function lengthNote(value: Fields, key: string): string | undefined {
  return wordsNote(wordsIn(value, key));
}

/** How many a list had before it was cut. */
export function countOf(value: Fields, key: string): number | undefined {
  const counted = value[`${key}Count`];
  if (typeof counted === "number") return counted;
  const list = value[key];
  return Array.isArray(list) ? list.length : undefined;
}

export function counted(count: number, one: string, more = `${one}s`): string {
  return `${count.toLocaleString("en")} ${count === 1 ? one : more}`;
}

function quoted(text: string | undefined): string | undefined {
  return text ? `“${text}”` : undefined;
}

function section(text: string | undefined): string {
  return text ? `the ${text} section` : "a section";
}

export function webAddress(value: unknown): string | undefined {
  return parseUrl(value)?.toString();
}

/** An address as a person would say it: "cnbc.com/make-it/2023/08/14/whop-founders". */
export function shortAddress(value: unknown): string | undefined {
  const url = parseUrl(value);
  if (!url) return plainText(value);
  let path = url.pathname.replace(/\/+$/, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // An address with a stray % is shown as it was written.
  }
  return `${url.hostname.replace(/^www\./, "")}${path}`;
}

function parseUrl(value: unknown): URL | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : undefined;
  } catch {
    return undefined;
  }
}

export type Fields = Readonly<Record<string, unknown>>;

/** The fields of a value, or of the JSON in it. Anything else has none. */
export function record(value: unknown): Fields {
  if (typeof value !== "string") return fields(value);
  try {
    return fields(JSON.parse(value) as unknown);
  } catch {
    return {};
  }
}

export function fields(value: unknown): Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : {};
}

export function records(value: unknown): readonly Fields[] {
  return Array.isArray(value) ? value.map(fields) : [];
}

export function plainText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
