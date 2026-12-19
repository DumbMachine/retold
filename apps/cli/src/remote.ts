/**
 * The player lives in the page, and so does what has been heard. A tool that plays or queues
 * sends the command to an open page, which does it the way its own buttons do and answers
 * with what is now playing.
 */
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

interface Page {
  readonly response: ServerResponse;
  playing: boolean;
  seen: number;
}

const pages = new Map<string, Page>();
const pending = new Map<string, (answer: { readonly ok: boolean; readonly data?: unknown; readonly error?: string }) => void>();
let order = 0;

export function openRemote(id: string, request: IncomingMessage, response: ServerResponse): void {
  request.socket.setTimeout(0);
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
  response.write(": open\n\n");
  pages.set(id, { response, playing: false, seen: (order += 1) });
  const beat = setInterval(() => response.write(": still here\n\n"), 25_000);
  beat.unref();
  response.on("close", () => {
    clearInterval(beat);
    if (pages.get(id)?.response === response) pages.delete(id);
  });
}

/** A page says it has been looked at, or that it started or stopped making sound. */
export function pageHere(id: string, playing: boolean, looked: boolean): void {
  const page = pages.get(id);
  if (!page) return;
  page.playing = playing;
  if (looked) page.seen = order += 1;
}

export function pageAnswered(id: string, answer: { readonly ok: boolean; readonly data?: unknown; readonly error?: string }): void {
  pending.get(id)?.(answer);
}

/** One page does it: the one that is playing, else the one looked at last. Two would talk over each other. */
export function askPage(command: Record<string, unknown>, timeoutMs = 20_000): Promise<Record<string, unknown>> {
  const page = [...pages.values()].sort((one, other) => Number(other.playing) - Number(one.playing) || other.seen - one.seen)[0];
  if (!page) return Promise.reject(new Error("No page of the app is open, so there is nothing to play through. Open the app in a browser and try again."));
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("The open page did not answer. Bring it to the front, or reload it, and try again."));
    }, timeoutMs);
    pending.set(id, (answer) => {
      clearTimeout(timer);
      pending.delete(id);
      if (answer.ok) resolve((answer.data ?? {}) as Record<string, unknown>);
      else reject(new Error(answer.error || "The page could not do that"));
    });
    page.response.write(`data: ${JSON.stringify({ id, ...command })}\n\n`);
  });
}
