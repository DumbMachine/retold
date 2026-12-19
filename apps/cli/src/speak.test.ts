import { readFile, mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { useEngineAt } from "./engine.ts";
import { audioFrames, openSpeech, speechChunks, speechState } from "./speak.ts";
import { findSpeech, updateSpeechSettings } from "./speech.ts";

const ARTICLE = [
  "The first sentence is short.",
  "The second sentence follows it and says a little more than the first one did.",
  "A third sentence keeps going so that the article needs more than one piece of audio to say all of it aloud.",
  "The fourth sentence is here to make the text long enough for several requests to the voice.",
  "And the last sentence ends the article.",
].join(" ");

function tagged(body: string): Buffer {
  const tag = Buffer.from("tagbytes");
  const header = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, tag.length]);
  return Buffer.concat([header, tag, Buffer.from(body)]);
}

async function voice(answer: (input: string, response: ServerResponse) => void): Promise<{ readonly server: Server; readonly base: string; readonly inputs: string[] }> {
  const inputs: string[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const sent = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { input: string };
      inputs.push(sent.input);
      answer(sent.input, response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, inputs };
}

async function useServer(root: string, base: string): Promise<void> {
  useEngineAt(base);
  await updateSpeechSettings({ auto: false, retentionDays: 30, directory: path.join(root, "audio"), model: "test-model", voice: "test-voice" }, root);
}

// Stands in for the page: collects what one listener is sent.
function listen(): { readonly request: IncomingMessage; readonly response: ServerResponse; readonly finished: Promise<{ status: number; body: Buffer }> } {
  let status = 0;
  const parts: Buffer[] = [];
  let finish: (value: { status: number; body: Buffer }) => void = () => undefined;
  const finished = new Promise<{ status: number; body: Buffer }>((resolve) => {
    finish = resolve;
  });
  const response = {
    writableEnded: false,
    destroyed: false,
    writeHead(code: number) {
      status = code;
    },
    write(bytes: Buffer) {
      parts.push(bytes);
    },
    end(bytes?: string) {
      if (bytes) parts.push(Buffer.from(bytes));
      this.writableEnded = true;
      finish({ status, body: Buffer.concat(parts) });
    },
    destroy() {
      this.destroyed = true;
      finish({ status, body: Buffer.concat(parts) });
    },
    on() {
      return this;
    },
  };
  const request = { socket: { setTimeout: () => undefined } };
  return { request: request as unknown as IncomingMessage, response: response as unknown as ServerResponse, finished };
}

test("pieces are short, the first shortest, and together they say the whole text", () => {
  const chunks = speechChunks(ARTICLE);
  const first = chunks[0] ?? "";
  if (first.length > 80 || !ARTICLE.startsWith(first)) throw new Error(`first piece was ${first}`);
  if (chunks.length < 2) throw new Error(`only ${chunks.length} pieces`);
  if (chunks.some((chunk) => chunk.length > 200)) throw new Error("a piece was longer than the engine should be given");
  if (chunks.join(" ") !== ARTICLE) throw new Error("the pieces lost text");
});

test("a long opening sentence is divided at a comma so sound starts soon", () => {
  const opening = "When the committee finally met on Tuesday, after three postponements and a walkout, it took less than an hour to agree on a plan that nobody had expected.";
  const chunks = speechChunks(`${opening} Then it adjourned.`);
  if (chunks[0] !== "When the committee finally met on Tuesday,") throw new Error(`first piece was ${chunks[0]}`);
  if (chunks.join(" ") !== `${opening} Then it adjourned.`) throw new Error("the pieces lost text");
});

test("removes the tag in front of the audio frames", () => {
  if (audioFrames(tagged("frames")).toString("utf8") !== "frames") throw new Error("the tag was kept");
  if (audioFrames(Buffer.from("plainframes")).toString("utf8") !== "plainframes") throw new Error("untagged audio was changed");
});

test("sends each piece as it is spoken, then saves one recording", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-speak-"));
  const spoken = await voice((input, response) => {
    response.writeHead(200, { "content-type": "audio/mpeg" });
    response.end(tagged(`<${input}>`));
  });
  try {
    await useServer(root, spoken.base);
    const first = await openSpeech(ARTICLE, true, root);
    if (first.kind !== "live") throw new Error("a recording existed before anything was spoken");
    const second = await openSpeech(ARTICLE, false, root);
    if (second.kind !== "live") throw new Error("the second listener did not join");
    const one = listen();
    const two = listen();
    first.job.attach(one.request, one.response);
    second.job.attach(two.request, two.response);
    const heard = await one.finished;
    const also = await two.finished;
    const expected = speechChunks(ARTICLE)
      .map((chunk) => `<${chunk}>`)
      .join("");
    if (heard.status !== 200 || heard.body.toString("utf8") !== expected) throw new Error(`heard ${heard.body.toString("utf8")}`);
    if (also.body.toString("utf8") !== expected) throw new Error("the second listener heard something else");
    if (spoken.inputs.length !== speechChunks(ARTICLE).length) throw new Error("the article was spoken more than once");
    const saved = await findSpeech(ARTICLE, root);
    if (!saved) throw new Error("the recording was not saved");
    if ((await readFile(saved.file)).toString("utf8") !== expected) throw new Error("the saved recording differs");
    const later = await openSpeech(ARTICLE, true, root);
    if (later.kind !== "file") throw new Error("the saved recording was not used");
    if ((await speechState(ARTICLE, root)).state !== "saved") throw new Error("the state was not saved");
  } finally {
    useEngineAt(null);
    spoken.server.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("a voice that fails answers with the reason and saves nothing", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-speak-"));
  const broken = await voice((_input, response) => {
    response.writeHead(500, { "content-type": "text/plain" });
    response.end("model exploded");
  });
  try {
    await useServer(root, broken.base);
    const opened = await openSpeech(ARTICLE, true, root);
    if (opened.kind !== "live") throw new Error("expected a live recording");
    const one = listen();
    opened.job.attach(one.request, one.response);
    const heard = await one.finished;
    if (heard.status !== 502) throw new Error(`status was ${heard.status}`);
    if (!heard.body.toString("utf8").includes("model exploded")) throw new Error(`body was ${heard.body.toString("utf8")}`);
    if (await findSpeech(ARTICLE, root)) throw new Error("a failed recording was saved");
    const state = await speechState(ARTICLE, root);
    if (state.state !== "none" || !state.error?.includes("model exploded")) throw new Error("the reason was not kept");
  } finally {
    useEngineAt(null);
    broken.server.close();
    await rm(root, { recursive: true, force: true });
  }
});
