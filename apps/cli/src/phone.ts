/**
 * Listening on the phone: the program also answers on this Mac's addresses on the local network, so a phone on
 * the same Wi-Fi opens the same web app, and the voice, the library and the model stay on the Mac.
 *
 * On by default. A request from this computer passes as it always has. A request from anywhere else needs a
 * device token, given once in exchange for a pairing code: Settings shows the code as a QR of
 * `http://<address>:<port>/pair?code=…`, the phone opens it, and the program answers with a cookie and the app.
 * A code is good once and for five minutes. Without a token a page is told to scan the code, and anything else
 * gets 401. `/mcp` is never served to another device: the agent's tools stay on this computer.
 *
 * Tokens are kept hashed in HELLO_AGENT_DIR/phone.json with the devices' names; forgetting a device ends its token
 * and drops every connection from the network. Turning it off closes the listeners. Over plain HTTP the token can
 * be seen by anyone watching the same network, which Settings says.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";

import { agentDirectory } from "./feeds.ts";

const COOKIE = "retold_device";
const CODE_MS = 5 * 60 * 1000;
const TOUCH_MS = 5 * 60 * 1000;
const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;

export interface Device {
  readonly id: string;
  readonly name: string;
  readonly hash: string;
  readonly pairedAt: string;
  lastSeen: string;
}

interface Settings {
  on: boolean;
  devices: Device[];
}

export interface PhoneView {
  readonly on: boolean;
  /** Whether a listener on the network is open now. */
  readonly listening: boolean;
  /** The address a phone opens, when this Mac has one on a network. */
  readonly address: string | null;
  readonly pair: { readonly url: string; readonly expiresAt: number } | null;
  readonly devices: readonly { readonly id: string; readonly name: string; readonly pairedAt: string; readonly lastSeen: string }[];
  /** One plain sentence when it is on and cannot be reached. */
  readonly trouble?: string;
}

let settings: Settings | null = null;
let port = 0;
let handle: ((request: IncomingMessage, response: ServerResponse) => void) | null = null;
const listeners = new Map<string, Server>();
const sockets = new Set<Socket>();
let trouble: string | undefined;
let code: { readonly value: string; readonly expiresAt: number } | null = null;
let saving: Promise<void> = Promise.resolve();

function file(): string {
  return path.join(agentDirectory(), "phone.json");
}

async function load(): Promise<Settings> {
  if (settings) return settings;
  try {
    const raw = JSON.parse(await readFile(file(), "utf8")) as Partial<Settings>;
    settings = { on: raw.on !== false, devices: Array.isArray(raw.devices) ? raw.devices.filter((device) => typeof device?.hash === "string") : [] };
  } catch {
    settings = { on: true, devices: [] };
  }
  return settings;
}

function save(): Promise<void> {
  const body = `${JSON.stringify(settings, null, 2)}\n`;
  saving = saving.then(async () => {
    await mkdir(path.dirname(file()), { recursive: true });
    const temporary = `${file()}.${process.pid}.tmp`;
    await writeFile(temporary, body, { mode: 0o600 });
    await rename(temporary, file());
  });
  return saving.catch(() => undefined);
}

/** This Mac's IPv4 addresses on a network, Wi-Fi and Ethernet first. */
export function lanAddresses(): string[] {
  const found: { readonly name: string; readonly address: string }[] = [];
  for (const [name, entries] of Object.entries(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      // Link-local and the addresses VPNs and virtual machines hand out are no use to a phone on the Wi-Fi.
      if (entry.address.startsWith("169.254.") || /^(utun|bridge|vmnet|docker|llw|awdl)/.test(name)) continue;
      found.push({ name, address: entry.address });
    }
  }
  found.sort((one, other) => Number(other.name.startsWith("en")) - Number(one.name.startsWith("en")) || one.name.localeCompare(other.name));
  return found.map((entry) => entry.address);
}

/** Starts listening on the network if the setting is on. `onRequest` is the program's own handler. */
export async function startPhone(atPort: number, onRequest: (request: IncomingMessage, response: ServerResponse) => void): Promise<void> {
  port = atPort;
  handle = onRequest;
  await load();
  await sync();
}

/** Opens a listener on each address the Mac has now and closes those it no longer has. Run on the minute tick. */
export async function sync(): Promise<void> {
  const current = settings?.on && handle ? new Set(lanAddresses()) : new Set<string>();
  for (const [address, server] of listeners) {
    if (current.has(address)) continue;
    listeners.delete(address);
    server.close();
  }
  if (!settings?.on) {
    trouble = undefined;
    for (const socket of sockets) socket.destroy();
    return;
  }
  if (current.size === 0) {
    trouble = "This Mac is not on a network, so a phone cannot reach it.";
    return;
  }
  trouble = undefined;
  for (const address of current) {
    if (listeners.has(address)) continue;
    const server = createServer((request, response) => handle?.(request, response));
    server.requestTimeout = 0;
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    const opened = await new Promise<boolean>((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(port, address, () => resolve(true));
    });
    if (opened) listeners.set(address, server);
    else trouble = `Something else is using port ${port} on ${address}, so a phone cannot reach this Mac.`;
  }
}

export function isLocal(request: IncomingMessage): boolean {
  return LOOPBACK.test(request.socket.remoteAddress ?? "");
}

function hash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function cookieOf(request: IncomingMessage): string | null {
  for (const part of (request.headers.cookie ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === COOKIE) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function deviceOf(request: IncomingMessage): Device | null {
  const token = cookieOf(request);
  if (!token || !settings) return null;
  const wanted = Buffer.from(hash(token), "hex");
  for (const device of settings.devices) {
    const have = Buffer.from(device.hash, "hex");
    if (have.length === wanted.length && timingSafeEqual(have, wanted)) return device;
  }
  return null;
}

function nameOf(agent: string): string {
  if (/iPhone/.test(agent)) return "iPhone";
  if (/iPad/.test(agent)) return "iPad";
  if (/Android/.test(agent)) return /Mobile/.test(agent) ? "Android phone" : "Android tablet";
  if (/Macintosh/.test(agent)) return "Mac";
  if (/Windows/.test(agent)) return "Windows computer";
  return "A browser";
}

/**
 * Stands in front of every request. Answers it and returns true when it is from another device and may not go
 * further (or is the pairing itself); returns false when the program should serve it as usual.
 */
export async function phoneGate(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
  if (isLocal(request)) return false;
  const known = await load();
  if (!known.on) {
    response.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    response.end("Listening on the phone is off in Retold on the Mac.");
    return true;
  }
  if (url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) {
    response.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    response.end("The agent's tools are only for programs on the Mac.");
    return true;
  }
  if (url.pathname === "/pair") {
    pair(request, response, url);
    return true;
  }
  const device = deviceOf(request);
  if (device) {
    if (Date.now() - Date.parse(device.lastSeen) > TOUCH_MS) {
      device.lastSeen = new Date().toISOString();
      void save();
    }
    return false;
  }
  if (url.pathname === "/favicon.svg") return false;
  if (url.pathname.startsWith("/api/")) {
    response.writeHead(401, { "content-type": "application/json; charset=utf-8" });
    response.end(JSON.stringify({ error: "Scan the code in Retold on your Mac to use it here." }));
    return true;
  }
  gatePage(response, 401, "Scan the code on your Mac", "Open Retold on your Mac, go to Settings, and scan the code under “Your phone” with this phone’s camera.");
  return true;
}

function pair(request: IncomingMessage, response: ServerResponse, url: URL): void {
  const given = url.searchParams.get("code") ?? "";
  const live = code && Date.now() < code.expiresAt ? code : null;
  const matches = live !== null && given.length === live.value.length && timingSafeEqual(Buffer.from(given), Buffer.from(live.value));
  if (!matches) {
    // A phone already paired that scans an old code is simply let in.
    if (deviceOf(request)) {
      response.writeHead(302, { location: "/" });
      response.end();
      return;
    }
    gatePage(response, 403, "That code has expired", "Codes last five minutes and work once. Make a new one in Retold on your Mac, under Settings, then scan it again.");
    return;
  }
  code = null;
  const token = randomBytes(32).toString("base64url");
  const now = new Date().toISOString();
  settings!.devices.push({ id: randomBytes(6).toString("hex"), name: nameOf(request.headers["user-agent"] ?? ""), hash: hash(token), pairedAt: now, lastSeen: now });
  void save();
  response.writeHead(302, {
    location: "/",
    "set-cookie": `${COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${60 * 60 * 24 * 400}; HttpOnly; SameSite=Lax`,
  });
  response.end();
}

function gatePage(response: ServerResponse, status: number, title: string, text: string): void {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Retold</title>
<style>:root{color-scheme:light dark;--room:#f6f2eb;--ink:#25233a;--soft:#6c6878}@media (prefers-color-scheme:dark){:root{--room:#1b1c22;--ink:#f3efe8;--soft:#a19dae}}
html,body{height:100%;margin:0}body{display:grid;place-items:center;background:var(--room);color:var(--ink);font:500 17px/1.45 -apple-system,system-ui,sans-serif}
main{max-width:22rem;padding:2rem;text-align:center}h1{font-size:1.5rem;margin:1.25rem 0 .5rem}p{color:var(--soft);margin:0}</style></head>
<body><main><svg width="72" height="72" viewBox="-2 0 68 64" aria-hidden="true"><path fill="#1c2a66" fill-rule="evenodd" transform="translate(3 2)" d="M12 8H34C46.5 8 54 14.8 54 24.5C54 31.6 50 36.6 43.5 38.8L56.5 56H42.5L31.5 40.8H25V56H12Z M25 19H33C38 19 41 21.3 41 24.9C41 28.5 38 30.8 33 30.8H25Z"/><path fill="#f0a531" fill-rule="evenodd" d="M12 8H34C46.5 8 54 14.8 54 24.5C54 31.6 50 36.6 43.5 38.8L56.5 56H42.5L31.5 40.8H25V56H12Z M25 19H33C38 19 41 21.3 41 24.9C41 28.5 38 30.8 33 30.8H25Z"/></svg>
<h1>${title}</h1><p>${text}</p></main></body></html>`);
}

/** What Settings shows. A code is made when there is none with a minute left, so the QR is always good to scan. */
export async function phoneView(): Promise<PhoneView> {
  const known = await load();
  const address = known.on ? (lanAddresses()[0] ?? null) : null;
  const base = address ? `http://${address}:${port}` : null;
  if (base && (!code || code.expiresAt - Date.now() < 60_000)) newCode();
  return {
    on: known.on,
    listening: listeners.size > 0,
    address: base,
    pair: base && code ? { url: `${base}/pair?code=${code.value}`, expiresAt: code.expiresAt } : null,
    devices: known.devices.map(({ id, name, pairedAt, lastSeen }) => ({ id, name, pairedAt, lastSeen })),
    ...(known.on && trouble ? { trouble } : {}),
  };
}

/** A fresh code; the one before it stops working. */
export function newCode(): void {
  code = { value: randomBytes(12).toString("base64url"), expiresAt: Date.now() + CODE_MS };
}

export async function setPhone(on: boolean): Promise<PhoneView> {
  const known = await load();
  known.on = on;
  if (!on) code = null;
  await save();
  await sync();
  return phoneView();
}

/** Ends a device's token. Every connection from the network is dropped, so its open streams end now too. */
export async function forgetDevice(id: string): Promise<PhoneView> {
  const known = await load();
  const before = known.devices.length;
  known.devices = known.devices.filter((device) => device.id !== id);
  if (known.devices.length === before) throw new Error("There is no such device");
  await save();
  for (const socket of sockets) socket.destroy();
  return phoneView();
}

/** `GET`, `PUT /api/phone`, `POST /api/phone/code`, `DELETE /api/phone/devices/{id}`. Only from this computer. */
export async function handlePhone(request: IncomingMessage, response: ServerResponse, url: URL): Promise<boolean> {
  if (url.pathname !== "/api/phone" && !url.pathname.startsWith("/api/phone/")) return false;
  const send = (status: number, body: unknown) => {
    response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    response.end(JSON.stringify(body));
  };
  // A paired phone may use the app, not let more phones in or put others out.
  if (!isLocal(request)) {
    send(403, { error: "Pairing is managed in Retold on the Mac." });
    return true;
  }
  try {
    if (url.pathname === "/api/phone" && request.method === "GET") return send(200, await phoneView()), true;
    if (url.pathname === "/api/phone" && request.method === "PUT") {
      const body = JSON.parse(await bodyOf(request)) as { on?: unknown };
      if (typeof body.on !== "boolean") return send(400, { error: "Send { on: true } or { on: false }." }), true;
      return send(200, await setPhone(body.on)), true;
    }
    if (url.pathname === "/api/phone/code" && request.method === "POST") {
      newCode();
      return send(200, await phoneView()), true;
    }
    const device = /^\/api\/phone\/devices\/([\w-]+)$/.exec(url.pathname);
    if (device && request.method === "DELETE") return send(200, await forgetDevice(device[1]!)), true;
    send(404, { error: "Not found" });
  } catch (error: unknown) {
    send(400, { error: error instanceof Error ? error.message : "That could not be done." });
  }
  return true;
}

function bodyOf(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      text += chunk;
      if (text.length > 10_000) reject(new Error("Too large"));
    });
    request.on("end", () => resolve(text));
    request.on("error", reject);
  });
}
