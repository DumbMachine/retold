/**
 * Cover: the art for anything that can be listened to. It is never an empty square: a Stages colour, and the
 * initials in their ink with the echo behind them.
 *
 *   <Cover title="The Polyester Prince" kind="book" size={56} />
 *   <Cover title="Simon Willison" kind="feed" home="https://simonwillison.net" size={40} />
 *   <Cover title="Runlayer raises $90M" kind="issue" figure="$90M" size={96} />
 *
 * Props (CoverProps):
 *   title   what it is the cover of. Its colour and initials come from this, so the same thing always looks the same.
 *   kind    "feed" | "book" | "video" | "article" | "file" | "playlist" | "issue" | "agent". Chooses the small glyph.
 *   size    28 | 40 | 56 | 96 | 160 (CSS px). Default 56.
 *   src     an image address, when the thing has its own picture.
 *   home    a site address. Its icon is shown on the tile when it loads.
 *   figure  a short figure ("$90M") shown in place of the initials.
 */
import { BookOpen, FileText, ListMusic, Newspaper, Rss, Sparkles, Video, type LucideIcon, Heart } from "lucide-react";
import { useState } from "react";

import { Emblem } from "./emblem";
import { SiteIcon } from "./site-icon";
import { cn } from "cn";

export type CoverKind = "feed" | "book" | "video" | "article" | "file" | "playlist" | "issue" | "agent" | "liked";
export type CoverSize = 28 | 40 | 56 | 96 | 160;

export interface CoverProps {
  readonly title: string;
  readonly kind?: CoverKind;
  readonly size?: CoverSize;
  readonly src?: string;
  readonly home?: string;
  readonly figure?: string;
  readonly className?: string;
}

const GLYPH: Record<CoverKind, LucideIcon> = { feed: Rss, book: BookOpen, video: Video, article: FileText, file: FileText, playlist: ListMusic, issue: Newspaper, agent: Sparkles, liked: Heart };

// The Stages colours, each with the ink its initials are set in and the echo behind them.
const TILES = [
  { bg: "#1c2a66", ink: "#f0a531", echo: "#b7a6dc" },
  { bg: "#f2a9a0", ink: "#1c2a66", echo: "#ffffff" },
  { bg: "#b7a6dc", ink: "#1c2a66", echo: "#f0a531" },
  { bg: "#8fc4a8", ink: "#1c2a66", echo: "#ffffff" },
  { bg: "#f0a531", ink: "#1c2a66", echo: "#fbe6a8" },
] as const;

function tileOf(title: string) {
  let hash = 0;
  for (let index = 0; index < title.length; index += 1) hash = (hash * 31 + title.charCodeAt(index)) >>> 0;
  return TILES[hash % TILES.length] ?? TILES[0];
}

const BOX: Record<CoverSize, string> = { 28: "size-7 rounded-[8px]", 40: "size-10 rounded-[11px]", 56: "size-14 rounded-[14px]", 96: "size-24 rounded-[22px]", 160: "size-40 rounded-[32px]" };
const LETTERS: Record<CoverSize, string> = { 28: "text-[0.6875rem]", 40: "text-[0.9375rem]", 56: "text-xl", 96: "text-4xl", 160: "text-6xl" };

export function coverColour(title: string): string {
  return tileOf(title).bg;
}

export function initialsOf(title: string): string {
  const words = title
    .replace(/^(the|a|an)\s+/i, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const first = words[0]?.[0] ?? "?";
  const second = words[1]?.[0] ?? "";
  return (first + second).toUpperCase();
}

export function Cover({ title, kind, size = 56, src, home, figure, className }: CoverProps) {
  const [failed, setFailed] = useState<string | null>(null);
  const icon = !src && home && failed !== home ? `/api/favicon?url=${encodeURIComponent(home)}` : null;
  const Glyph = kind ? GLYPH[kind] : null;
  const words = figure?.trim() || initialsOf(title);
  // An issue whose figure is its day of the month is drawn as a calendar page.
  if (kind === "issue" && /^\d{1,2}$/.test(words)) {
    const month = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/i.exec(title)?.[1];
    return <Emblem kind="calendar" size={size} day={words} {...(month ? { month: month.toUpperCase() } : {})} {...(className ? { className } : {})} />;
  }
  // Liked is the one playlist with a picture: a saffron heart on night blue, with its echo behind it.
  if (kind === "liked") {
    const heart = size >= 96 ? "size-1/2" : "size-[55%]";
    return (
      <span aria-hidden="true" className={cn("relative grid shrink-0 place-items-center overflow-hidden", BOX[size], className)} style={{ backgroundColor: "#1c2a66" }}>
        <Heart className={cn("absolute translate-x-[6%] translate-y-[6%] fill-[#b7a6dc] text-[#b7a6dc]", heart)} strokeWidth={0} />
        <Heart className={cn("relative fill-[#f0a531] text-[#f0a531]", heart)} strokeWidth={0} />
      </span>
    );
  }
  const long = words.length > 3;
  const tile = tileOf(title);
  // The initials carry the echo, as the R does: the same letters, behind, down and to the right.
  const echo = size >= 56 ? (size >= 96 ? "0.05em 0.035em" : "0.06em 0.045em") : "0.07em 0.05em";
  return (
    <span aria-hidden="true" className={cn("relative grid shrink-0 place-items-center overflow-hidden leading-none font-heading font-extrabold select-none", BOX[size], className)} style={{ backgroundColor: tile.bg, color: tile.ink, textShadow: `${echo} 0 ${tile.echo}` }}>
      {src && failed !== src ? (
        <img src={src} alt="" className="absolute inset-0 size-full object-cover" onError={() => setFailed(src)} />
      ) : (
        <>
          <span className={cn(LETTERS[size], long && size <= 56 && "text-[0.6875rem]", long && size > 56 && "text-[1.75rem]", "px-0.5 tracking-tight")}>{words}</span>
          {Glyph && size >= 56 ? <Glyph className={cn("absolute opacity-60", size >= 96 ? "right-3 bottom-3.5 size-5" : "right-1.5 bottom-2 size-3")} strokeWidth={2.5} /> : null}
          {icon ? <SiteIcon src={icon} onFailed={() => setFailed(home ?? null)} /> : null}
        </>
      )}
    </span>
  );
}
