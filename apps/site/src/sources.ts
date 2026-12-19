/**
 * The real icons and images the demos show, in public/. As the app's SiteIcon does: an icon that is a full
 * square fills the tile; a bare mark sits on a pale tint of its own colour; a tiny icon is drawn pixel-sharp.
 */
export interface SourceIcon {
  readonly src: string;
  readonly fit: "fill" | "mark";
  readonly plate?: string;
  readonly pixelated?: boolean;
}

export const SOURCES: Record<string, SourceIcon> = {
  Stratechery: { src: "/icons/stratechery.png", fit: "fill" },
  "The Verge": { src: "/icons/theverge.png", fit: "mark", plate: "#efeaff" },
  Noahpinion: { src: "/icons/noahpinion.jpg", fit: "fill" },
  YouTube: { src: "/icons/youtube.png", fit: "mark", plate: "#fff0f0" },
  Podcasts: { src: "/icons/podcasts.png", fit: "fill" },
  "Paul Graham": { src: "/icons/paulgraham.png", fit: "mark", plate: "#f3efe9", pixelated: true },
};

/** The icon for a source, or for a story by the first of its sources ("Noahpinion · Stratechery"). */
export function iconFor(source: string | undefined): SourceIcon | undefined {
  if (!source) return undefined;
  return SOURCES[source.split(/\s*[·,]\s*/)[0] ?? source];
}

export const BOOK_COVER = "/books/polyester-prince.png";
export const TALK_THUMB = "/books/intro-to-llms.jpg";
