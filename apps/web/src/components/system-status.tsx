import { useEffect, useState } from "react";

import { cn } from "cn";

type VoiceState = "ready" | "starting" | "off" | "failed";

interface SystemStatus {
  readonly connected: boolean;
  readonly voice: { readonly label: string; readonly state: VoiceState; readonly detail: string | null } | null;
}

const unknown: SystemStatus = { connected: true, voice: null };

// Asks the program whether it is there and whether its voice can speak. A
// request that fails means the program is not running, and the page says so
// until it answers again.
export function useSystemStatus(): SystemStatus {
  const [status, setStatus] = useState<SystemStatus>(unknown);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    let misses = 0;
    async function pull(): Promise<void> {
      let next: SystemStatus | null;
      try {
        const response = await fetch("/api/status", { cache: "no-store" });
        const body = (await response.json()) as unknown;
        if (!response.ok || !isRecord(body) || body.ok !== true) throw new Error("No status");
        next = { connected: true, voice: voiceFrom(body.voice) };
        misses = 0;
      } catch {
        misses += 1;
        // One dropped request is not an outage.
        next = misses >= 2 ? { connected: false, voice: null } : null;
      }
      if (cancelled) return;
      if (next) setStatus(next);
      const quick = !next || !next.connected || next.voice?.state === "starting";
      timer = window.setTimeout(() => void pull(), quick ? 1_500 : 5_000);
    }
    void pull();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  return status;
}

export function SystemStatusPill({ status }: { readonly status: SystemStatus }) {
  const view = pillView(status);
  if (!view) return null;
  return (
    <span
      role="status"
      title={view.title}
      className="inline-flex h-8 items-center gap-2 rounded-full bg-foreground/10 px-3 text-xs font-medium text-foreground"
    >
      <span className={cn("size-2 rounded-full", view.dot)} />
      {view.text}
    </span>
  );
}

export function SystemStatusNote({ status }: { readonly status: SystemStatus }) {
  const note = noteFor(status);
  if (!note) return null;
  return (
    <p role="status" aria-live="polite" className="px-5 py-2 text-sm text-muted-foreground sm:px-0">
      {note}
    </p>
  );
}

function pillView(status: SystemStatus): { readonly text: string; readonly dot: string; readonly title: string } | null {
  if (!status.connected) return { text: "Not running", dot: "bg-destructive", title: "hello is not running." };
  const voice = status.voice;
  if (!voice) return null;
  switch (voice.state) {
    case "ready":
      // Working is the ordinary state and takes no room on the page.
      return null;
    case "starting":
      return { text: "Starting voice", dot: "animate-pulse bg-foreground/60", title: voice.detail ?? voice.label };
    case "off":
      return { text: "Voice off", dot: "bg-foreground/40", title: "The voice starts when you press play." };
    case "failed":
      return { text: "Voice starts on play", dot: "bg-foreground/40", title: voice.detail ?? voice.label };
    default: {
      const unreachable: never = voice.state;
      return unreachable;
    }
  }
}

function noteFor(status: SystemStatus): string | null {
  if (!status.connected) return "hello is not running. Start it again and this page reconnects by itself.";
  const voice = status.voice;
  if (!voice) return null;
  // The engine's last log line is for whoever is fixing it, not for the reader.
  // A stopped engine starts again on the next play, so there is nothing for the reader to do or to read.
  if (voice.state === "failed") return null;
  if (voice.state === "starting") return voice.detail ?? "Starting the voice.";
  return null;
}

function voiceFrom(value: unknown): SystemStatus["voice"] {
  if (!isRecord(value) || typeof value.label !== "string") return null;
  const state = value.state;
  if (state !== "ready" && state !== "starting" && state !== "off" && state !== "failed") return null;
  return { label: value.label, state, detail: typeof value.detail === "string" ? value.detail : null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
