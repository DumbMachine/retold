/**
 * LikeButton: the heart. On whatever is playing (Now Playing, the player bar, the mini player) and, as a menu
 * item, on every track's More. A liked track is first in the Liked playlist; the line above the player says so
 * and leads there.
 *
 *   <LikeButton track={track} size="sm" />
 */
import { Heart } from "lucide-react";
import { useState } from "react";

import { canLike, LIKED_LIST, toggleLike, useLiked } from "@/likes";
import type { Track } from "@/player/player";
import { cn } from "cn";

import { say } from "./track-actions";

export function LikeButton({ track, size = "md", className }: { readonly track: Track | null | undefined; readonly size?: "sm" | "md"; readonly className?: string }) {
  const liked = useLiked(track);
  const [pop, setPop] = useState(0);
  if (!canLike(track)) return null;
  const label = liked ? `Remove ${track.title} from Liked` : `Like ${track.title}`;
  return (
    <button
      type="button"
      data-ui="like"
      aria-label={label}
      aria-pressed={liked}
      title={liked ? "Remove from Liked" : "Like"}
      className={cn("grid shrink-0 place-items-center rounded-full active:scale-90 [@media(hover:hover)]:hover:bg-muted", size === "sm" ? "size-9" : "size-11", className)}
      onClick={(event) => {
        event.stopPropagation();
        if (!liked) setPop((value) => value + 1);
        likeOrUnlike(track);
      }}
    >
      <Heart
        key={pop}
        className={cn(size === "sm" ? "size-[1.125rem]" : "size-6", liked ? "fill-pen text-pen-ink motion-safe:animate-[heart-pop_320ms_cubic-bezier(0.3,1.6,0.5,1)]" : "text-muted-foreground")}
        strokeWidth={2.25}
        aria-hidden
      />
    </button>
  );
}

/** Likes or unlikes, and says what happened on the line above the player. */
export function likeOrUnlike(track: Track): void {
  void toggleLike(track)
    .then((liked) => say(liked ? "Added to Liked." : "Removed from Liked.", liked ? `/list/${LIKED_LIST}` : undefined))
    .catch((caught: unknown) => say(caught instanceof Error ? caught.message : "Could not like that."));
}
