/**
 * PlayButton: THE play control. Nothing else in the app draws its own.
 *
 *   <PlayButton size="lg" state={playing ? "playing" : "idle"} label="Continue The Polyester Prince" onPress={start} />
 *
 * Props (PlayButtonProps):
 *   state     "idle" shows play, "playing" shows pause, "preparing" shows a spinner (and still pauses when pressed).
 *   tone      "solid" (default: the filled accent circle) or "quiet" (an ink outline; the glyph on every track row).
 *   size      "lg" 56 px (a playlist's header), "md" 44 px (the player), "sm" 32 px (the mini player; its touch area is 44).
 *   label     what a screen reader hears: "Play", "Continue", "Pause", with the name of the thing.
 *   onPress   called on press. The press does not reach a row or link the button sits inside.
 *   disabled  nothing to play.
 */
import { Loader2, Pause, Play } from "lucide-react";

import { cn } from "cn";

export type PlayState = "idle" | "playing" | "preparing";

export interface PlayButtonProps {
  readonly state: PlayState;
  readonly size?: "sm" | "md" | "lg";
  readonly tone?: "solid" | "quiet";
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly className?: string;
}

const BOX = { sm: "size-9", md: "size-11", lg: "size-16" } as const;
const GLYPH = { sm: "size-3.5", md: "size-[1.125rem]", lg: "size-7" } as const;

export function PlayButton({ state, size = "md", tone = "solid", label, onPress, disabled, className }: PlayButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      data-state={state}
      data-ui="play-button"
      data-tone={tone}
      className={cn(
        "relative grid shrink-0 place-items-center rounded-full before:absolute before:-inset-1.5 disabled:opacity-40 motion-reduce:transition-none",
        // Solid is saffron with its echo behind it, which breathes while playing; quiet is a card disc with a line echo.
        tone === "quiet"
          ? cn("lip-sm border-2 bg-card [--lip-colour:var(--line)] [@media(hover:hover)]:hover:border-pen-line [@media(hover:hover)]:hover:text-pen-ink", state === "idle" ? "border-line text-foreground/75" : "border-pen-line text-pen-ink [--lip-colour:var(--pen-line)]")
          : cn("lip bg-pen text-on-pen [--lip-colour:var(--pen-lip)] [@media(hover:hover)]:hover:brightness-105", state === "playing" && "echo-breathe"),
        BOX[size],
        className,
      )}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onPress();
      }}
    >
      {state === "preparing" ? (
        <Loader2 className={cn(GLYPH[size], "animate-spin motion-reduce:animate-none")} strokeWidth={3} />
      ) : state === "playing" ? (
        <Pause className={cn(GLYPH[size], "fill-current [stroke-linejoin:round]")} strokeWidth={size === "lg" ? 2.5 : 2} />
      ) : (
        <Play className={cn(GLYPH[size], "translate-x-[1.5px] fill-current [stroke-linejoin:round]")} strokeWidth={size === "lg" ? 2.5 : 2} />
      )}
    </button>
  );
}
