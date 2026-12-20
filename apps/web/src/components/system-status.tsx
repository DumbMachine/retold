import { useEffect, useState } from "react";

import { cn } from "cn";

import { CopyControl } from "@/components/chat/copy-control";
import { ProgressBar } from "@/ui/bits";

type VoiceState = "ready" | "starting" | "resting" | "off" | "failed";
type VoiceStage = "install" | "model" | "load";

interface VoiceView {
  readonly label: string;
  readonly state: VoiceState;
  /** One plain sentence from the program: how far the start has got ("Downloading the voice: 120 of 330 MB."), or why it failed. */
  readonly detail: string | null;
  readonly stage: VoiceStage | null;
  /** 0 to 1 for the stage, or null when it cannot be told. */
  readonly fraction: number | null;
  readonly retryable: boolean;
  /** Starting again after a rest, which takes a few seconds and sets nothing up. */
  readonly waking: boolean;
  /** A program the reader has to install first. */
  readonly needs: "ffmpeg" | null;
  readonly log: string | null;
}

interface SystemStatus {
  readonly connected: boolean;
  readonly voice: VoiceView | null;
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

/**
 * The voice's first start, said where the reader is looking: which step, how many megabytes of how many, and a bar.
 * A start that failed says why in one sentence with Try again. With the voice ready it is not there.
 */
export function SystemStatusNote({ status, className }: { readonly status: SystemStatus; readonly className?: string }) {
  if (!status.connected) {
    return (
      <p role="status" aria-live="polite" className={cn("px-5 py-2 text-sm text-muted-foreground sm:px-0", className)}>
        hello is not running. Start it again and this page reconnects by itself.
      </p>
    );
  }
  const voice = status.voice;
  // Waking from a rest is a few seconds, and the player already says it is getting the voice ready.
  if (voice?.state === "starting" && !voice.waking) return <VoiceSetup voice={voice} className={className} />;
  if (voice?.state === "failed" && voice.needs === "ffmpeg") return <VoiceNeedsFfmpeg className={className} />;
  if (voice?.state === "failed") return <VoiceFailed voice={voice} className={className} />;
  return null;
}

function VoiceSetup({ voice, className }: { readonly voice: VoiceView; readonly className?: string | undefined }) {
  const step = voice.stage === "install" ? "Step 1 of 2" : voice.stage ? "Step 2 of 2" : undefined;
  const value = voice.stage === "load" || voice.fraction === null ? undefined : voice.fraction;
  return (
    <div role="status" aria-live="polite" data-ui="voice-setup" className={cn("card-line mx-3 mt-3 mb-1 flex flex-col gap-2 bg-background px-4 py-3", className)}>
      <ProgressBar value={value} label="Getting the voice ready" {...(step ? { detail: step } : {})} size="sm" />
      <p className="text-sm text-foreground">{voice.detail ?? "Starting the voice."}</p>
      <p className="t-meta">This happens once. The voice runs on this Mac, so what you listen to stays here.</p>
    </div>
  );
}

const INSTALL_FFMPEG = "brew install ffmpeg";

/** The one thing the app cannot bring itself: what it is for, the command to copy, and Try again. */
function VoiceNeedsFfmpeg({ className }: { readonly className?: string | undefined }) {
  return (
    <div role="status" aria-live="polite" data-ui="voice-needs-ffmpeg" className={cn("card-line mx-3 mt-3 mb-1 flex flex-col gap-2.5 bg-background px-4 py-3", className)}>
      <p className="text-sm text-foreground">
        <strong className="font-semibold">One thing to install: ffmpeg.</strong> It is a free tool that turns the voice into sound your Mac can play. Open Terminal on this Mac and run:
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="inline-flex min-w-0 items-center gap-1 rounded-lg bg-foreground/10 py-1 pr-1 pl-3">
          <code className="min-w-0 font-mono text-sm break-words text-foreground select-all">{INSTALL_FFMPEG}</code>
          <CopyControl label="Copy the command" text={INSTALL_FFMPEG} />
        </span>
        <RetryVoice />
      </div>
      <p className="t-meta">
        The command uses Homebrew. If Terminal says it cannot find brew, get it from{" "}
        <a href="https://brew.sh" target="_blank" rel="noreferrer" className="underline underline-offset-2">
          brew.sh
        </a>{" "}
        first.
      </p>
    </div>
  );
}

function RetryVoice() {
  const [trying, setTrying] = useState(false);
  const retry = () => {
    setTrying(true);
    void fetch("/api/voice/start", { method: "POST" })
      .catch(() => undefined)
      .finally(() => window.setTimeout(() => setTrying(false), 3_000));
  };
  return (
    <button type="button" disabled={trying} className="btn btn-line lip-sm h-9 shrink-0 px-3.5 text-xs disabled:opacity-60" onClick={retry}>
      {trying ? "Trying…" : "Try again"}
    </button>
  );
}

function VoiceFailed({ voice, className }: { readonly voice: VoiceView; readonly className?: string | undefined }) {
  return (
    <div role="status" aria-live="polite" data-ui="voice-failed" title={voice.log ?? undefined} className={cn("card-line mx-3 mt-3 mb-1 flex flex-wrap items-center gap-x-4 gap-y-2 bg-background px-4 py-3", className)}>
      <p className="min-w-0 flex-1 text-sm text-foreground">{voice.detail ?? "The voice did not start."}</p>
      {voice.retryable ? <RetryVoice /> : null}
    </div>
  );
}

function pillView(status: SystemStatus): { readonly text: string; readonly dot: string; readonly title: string } | null {
  if (!status.connected) return { text: "Not running", dot: "bg-destructive", title: "hello is not running." };
  const voice = status.voice;
  if (!voice) return null;
  switch (voice.state) {
    case "ready":
    case "resting":
      // Working is the ordinary state and takes no room on the page. A resting voice starts by itself.
      return null;
    case "starting":
      if (voice.waking) return null;
      return { text: voice.fraction !== null && voice.stage !== "load" ? `Getting voice ready · ${Math.round(voice.fraction * 100)}%` : "Getting voice ready", dot: "animate-pulse bg-pen", title: voice.detail ?? voice.label };
    case "off":
      return { text: "Voice off", dot: "bg-foreground/40", title: "The voice starts when you press play." };
    case "failed":
      return { text: voice.needs ? `Voice needs ${voice.needs}` : "Voice not running", dot: "bg-salmon", title: voice.detail ?? voice.label };
    default: {
      const unreachable: never = voice.state;
      return unreachable;
    }
  }
}

function voiceFrom(value: unknown): SystemStatus["voice"] {
  if (!isRecord(value) || typeof value.label !== "string") return null;
  const state = value.state;
  if (state !== "ready" && state !== "starting" && state !== "resting" && state !== "off" && state !== "failed") return null;
  const stage = value.stage === "install" || value.stage === "model" || value.stage === "load" ? value.stage : null;
  return {
    label: value.label,
    state,
    detail: typeof value.detail === "string" ? value.detail : null,
    stage,
    fraction: typeof value.fraction === "number" && Number.isFinite(value.fraction) ? value.fraction : null,
    retryable: value.retryable !== false,
    waking: value.waking === true,
    needs: value.needs === "ffmpeg" ? "ffmpeg" : null,
    log: typeof value.log === "string" ? value.log : null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
