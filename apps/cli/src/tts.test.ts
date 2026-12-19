import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { useEngineAt } from "./engine.ts";
import { languageOf, speakPiece, TtsError, voiceFor } from "./tts.ts";

test("asks the engine for mp3 with the chosen model and voice", async () => {
  let body = "";
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    request.on("end", () => {
      body = Buffer.concat(chunks).toString("utf8");
      response.writeHead(200, { "content-type": "audio/mpeg" });
      response.end(Buffer.from("mp3"));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  try {
    useEngineAt(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`);
    const voice = { model: "mlx-community/Kokoro-82M-bf16", voice: "af_heart" };
    const response = await speakPiece("Hello there", AbortSignal.timeout(2_000), voice);
    const audio = Buffer.from(await response.arrayBuffer());
    if (audio.toString("utf8") !== "mp3") throw new Error("the audio body was dropped");
    const sent = JSON.parse(body) as { model?: string; voice?: string; input?: string; response_format?: string };
    if (sent.model !== voice.model || sent.voice !== "af_heart" || sent.input !== "Hello there" || sent.response_format !== "mp3") {
      throw new Error(`speech request was ${body}`);
    }
  } finally {
    useEngineAt(null);
    server.close();
  }
});

test("an engine that fails gives its reason", async () => {
  const server = createServer((_request, response) => {
    response.writeHead(500, { "content-type": "text/plain" });
    response.end("model exploded");
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  try {
    useEngineAt(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`);
    let caught: unknown;
    try {
      await speakPiece("Hello", AbortSignal.timeout(2_000), { model: "m", voice: "v" });
    } catch (error: unknown) {
      caught = error;
    }
    if (!(caught instanceof TtsError) || !caught.message.includes("model exploded")) throw new Error("the reason was lost");
  } finally {
    useEngineAt(null);
    server.close();
  }
});

test("a text in another language is read by the voice for it, and English keeps the chosen voice", () => {
  const chosen = { model: "mlx-community/Kokoro-82M-bf16", voice: "af_heart" };
  const french = "Le gouvernement a annoncé que les prix de l'énergie vont baisser dans les prochains mois, mais les syndicats ne sont pas convaincus et appellent à une grève pour la semaine prochaine dans tout le pays.";
  const spanish = "El gobierno anunció que los precios de la energía van a bajar en los próximos meses, pero los sindicatos no están convencidos y llaman a una huelga para la semana que viene en todo el país.";
  const english = "The government said that energy prices will fall in the coming months, but the unions are not convinced and have called a strike for next week across the whole country.";
  assert.equal(languageOf(french), "fr");
  assert.equal(languageOf(spanish), "es");
  assert.equal(languageOf(english), "en");
  assert.deepEqual(voiceFor(chosen, french), { ...chosen, voice: "ff_siwis", lang: "f" });
  assert.deepEqual(voiceFor(chosen, english), chosen);
  assert.deepEqual(voiceFor({ model: "some/other-tts", voice: "x" }, french), { model: "some/other-tts", voice: "x" });
});
