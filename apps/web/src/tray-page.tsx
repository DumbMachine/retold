/**
 * The Mac app's menu-bar panel: what is playing, where it has got to, and the transport, like the panel a music
 * app hangs from the menu bar. It is `/tray` in its own small window, drawn without the app's shell and without a
 * player of its own: the player is the main window's, reached through `TrayLink` (player/tray-link.tsx).
 * "Open Retold" and the cover go through `retold://open`, which the app catches to bring its window forward.
 */
import { ExternalLink, SkipBack, SkipForward, Smartphone } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { TRAY_CHANNEL, type TrayCommand, type TrayState } from "@/player/tray-link";
import { Cover, PlayButton, type CoverProps } from "@/ui";

function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const hours = Math.floor(minutes / 60);
  const ss = String(whole % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes % 60).padStart(2, "0")}:${ss}` : `${minutes}:${ss}`;
}

function openApp(): void {
  window.location.href = "retold://open";
}

export function TrayPage() {
  const [state, setState] = useState<TrayState | null>(null);
  const [heard, setHeard] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    // The window is see-through so the card's corners are round; the page must not paint the room behind it.
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
    const opened = new BroadcastChannel(TRAY_CHANNEL);
    channel.current = opened;
    opened.onmessage = (event: MessageEvent<TrayState | TrayCommand>) => {
      if (event.data.type !== "state") return;
      setState(event.data);
      setHeard(true);
    };
    const hello = () => opened.postMessage({ type: "hello" } satisfies TrayCommand);
    hello();
    // The panel is hidden, not closed, between openings: ask again whenever it is shown.
    const shown = () => {
      if (document.visibilityState === "visible") hello();
    };
    document.addEventListener("visibilitychange", shown);
    window.addEventListener("focus", hello);
    return () => {
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("focus", hello);
      opened.close();
    };
  }, []);

  const send = (command: TrayCommand) => channel.current?.postMessage(command);
  const track = state?.track ?? null;
  const ratio = state && state.duration > 0 ? Math.min(1, state.position / state.duration) : 0;

  return (
    <div data-ui="tray" className="flex h-svh w-full flex-col gap-3 overflow-hidden rounded-[14px] border-2 border-line bg-card p-3.5 text-foreground select-none">
      {track ? (
        <>
          <button
            type="button"
            className="-m-1 flex min-w-0 items-center gap-3 rounded-xl p-1 text-left transition-colors [@media(hover:hover)]:hover:bg-muted/70"
            onClick={() => {
              send({ type: "stage" });
              openApp();
            }}
          >
            <Cover {...(track.cover as Omit<CoverProps, "size">)} size={56} />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="t-row line-clamp-2 text-[0.9375rem] leading-snug">{track.title}</span>
              <span className="t-meta truncate">{track.source}</span>
            </span>
          </button>
          <div className="flex flex-col gap-1">
            <button
              type="button"
              aria-label="Seek"
              className="group relative h-3 w-full"
              disabled={!state || state.duration <= 0}
              onClick={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                send({ type: "seek", ratio: (event.clientX - box.left) / box.width });
              }}
            >
              <span className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-line">
                <span className="block h-full rounded-full bg-pen" style={{ width: `${ratio * 100}%` }} />
              </span>
            </button>
            <div className="t-meta flex justify-between text-[0.75rem] tabular-nums">
              <span>{clock(state?.position ?? 0)}</span>
              <span>{state && state.duration > 0 ? clock(state.duration) : "–:––"}</span>
            </div>
          </div>
          <div className="flex items-center justify-center gap-5">
            <button type="button" aria-label="Previous" className="grid size-10 place-items-center rounded-full text-foreground/80 active:bg-foreground/12 [@media(hover:hover)]:hover:bg-foreground/8" onClick={() => send({ type: "previous" })}>
              <SkipBack className="size-5 fill-current" />
            </button>
            <PlayButton size="md" state={state?.preparing ? "preparing" : state?.playing ? "playing" : "idle"} label={state?.playing ? "Pause" : "Play"} onPress={() => send({ type: "toggle" })} />
            <button type="button" aria-label="Next" disabled={!state?.hasNext} className="grid size-10 place-items-center rounded-full text-foreground/80 active:bg-foreground/12 disabled:opacity-35 [@media(hover:hover)]:hover:bg-foreground/8" onClick={() => send({ type: "next" })}>
              <SkipForward className="size-5 fill-current" />
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-1 text-center">
          <span className="t-row">{heard ? "Nothing is playing" : "Retold"}</span>
          <span className="t-meta">{heard ? "Press play on anything in Retold." : "Open Retold to start listening."}</span>
        </div>
      )}
      <div className="mt-auto flex items-center justify-between">
        <button
          type="button"
          className="t-meta flex items-center gap-1.5 text-[0.75rem] font-bold tracking-wide uppercase [@media(hover:hover)]:hover:text-foreground"
          onClick={() => {
            send({ type: "go", path: "/settings#phone" });
            openApp();
          }}
        >
          <Smartphone className="size-3.5" /> On your phone
        </button>
        <button type="button" className="t-meta flex items-center gap-1.5 text-[0.75rem] font-bold tracking-wide uppercase [@media(hover:hover)]:hover:text-foreground" onClick={openApp}>
          Open Retold <ExternalLink className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
