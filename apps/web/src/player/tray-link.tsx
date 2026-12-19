/**
 * The Mac app's menu-bar panel (`/tray`, tray-page.tsx) is another window of the same page, and the player lives
 * in this one. They talk over a BroadcastChannel: this side says what is playing whenever it changes, and once a
 * second while it plays, and does what the panel asks with the same calls the player's own buttons make.
 * In a browser nothing listens, and this costs one message a second while something plays.
 */
import { useEffect, useRef } from "react";

import { useFeedHome } from "@/feed-cover";
import { navigate } from "@/router";
import { openStage } from "@/screen";

import { trackCover, usePlaybackClock, usePlayer } from "./player";

export const TRAY_CHANNEL = "retold-player";

export interface TrayState {
  readonly type: "state";
  readonly track: {
    readonly title: string;
    readonly source: string;
    readonly cover: { readonly title: string; readonly kind: string; readonly figure?: string; readonly home?: string };
  } | null;
  readonly playing: boolean;
  readonly preparing: boolean;
  readonly position: number;
  readonly duration: number;
  readonly hasNext: boolean;
}

export type TrayCommand =
  | { readonly type: "hello" }
  | { readonly type: "toggle" | "next" | "previous" | "stage" }
  /** A page of the app to show, from the panel's own links. */
  | { readonly type: "go"; readonly path: "/settings#phone" }
  | { readonly type: "seek"; readonly ratio: number }
  | { readonly type: "skip"; readonly seconds: number };

export function TrayLink() {
  const player = usePlayer();
  const clock = usePlaybackClock();
  const home = useFeedHome(player.track?.feedId ?? "");
  const channel = useRef<BroadcastChannel | null>(null);
  // The handler reads the player as it is now, not as it was when the channel opened.
  const live = useRef(player);
  live.current = player;

  const track = player.track;
  const cover = track ? trackCover(track, home) : null;
  const state: TrayState = {
    type: "state",
    track: track && cover ? { title: track.title, source: track.from?.name ?? track.feedName, cover } : null,
    playing: player.phase === "playing",
    preparing: player.preparing,
    position: Math.floor(clock.currentTime),
    duration: Math.floor(clock.duration),
    hasNext: player.cursor < player.queue.length - 1,
  };
  const said = JSON.stringify(state);
  const last = useRef(said);
  last.current = said;

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const opened = new BroadcastChannel(TRAY_CHANNEL);
    channel.current = opened;
    opened.onmessage = (event: MessageEvent<TrayCommand>) => {
      const command = event.data;
      const now = live.current;
      switch (command.type) {
        case "hello":
          opened.postMessage(JSON.parse(last.current));
          return;
        case "toggle":
          now.toggle();
          return;
        case "next":
          now.next();
          return;
        case "previous":
          now.previous();
          return;
        case "seek":
          now.seek(Math.min(1, Math.max(0, command.ratio)));
          return;
        case "skip":
          now.skip(command.seconds);
          return;
        case "stage":
          if (now.track) openStage();
          return;
        case "go":
          navigate("/settings");
          // Settings is long: the phone's section is brought into view once it is drawn.
          window.setTimeout(() => document.getElementById("phone")?.scrollIntoView({ block: "start" }), 400);
          return;
      }
    };
    return () => {
      opened.close();
      channel.current = null;
    };
  }, []);

  // Whole seconds only, so a playing track says something once a second and a paused one not at all.
  useEffect(() => {
    channel.current?.postMessage(JSON.parse(said));
  }, [said]);

  return null;
}
