/**
 * SiteIcon: a site's own icon, fitted to the tile it sits in. It fills its parent (which gives the size,
 * the rounding and `position: relative`), and shows nothing until the icon has loaded and been read.
 *
 *   <span className="relative size-10 overflow-hidden rounded-[11px]"><SiteIcon src="/api/favicon?url=…" /></span>
 *
 * Props:
 *   src       the icon's address (same origin, so its pixels can be read).
 *   onFailed  the icon did not load, or has nothing drawn in it.
 *
 * Icons arrive in every shape: a full square with its own colour behind a mark, a picture, a bare mark on
 * nothing, a 16 px pixel square. Each is read once (`fitIcon`) and placed so all of them look the same size
 * and sit on a background that belongs to them:
 *   - a mark on a flat colour (most favicons): the tile takes that colour and the mark is sized again,
 *     so a small mark with a wide margin and a mark that touches its edges come out alike;
 *   - a picture, a gradient, or more than one colour behind: the icon fills the tile edge to edge;
 *   - a bare mark: it sits on a pale (or, on a dark page, deep) tint of its own colour, sized by what is
 *     drawn and not by the padding around it; a one-colour dark mark turns light on a dark page.
 */
import { useEffect, useState, type CSSProperties } from "react";

import { cn } from "cn";

export interface IconFit {
  /** What sits behind the icon, on a light page and on a dark one. */
  readonly plate: { readonly light: string; readonly dark: string };
  /** Where the icon's square goes, in fractions of the tile. */
  readonly box: { readonly left: number; readonly top: number; readonly size: number };
  /** A one-colour dark mark, drawn light on a dark page. */
  readonly invertOnDark: boolean;
  /** Fewer pixels than the tile shows: keep its edges crisp rather than blur them. */
  readonly pixelated: boolean;
}

/** The size icons are read at. */
export const READ_SIZE = 64;
const DRAWN = 24; // an alpha above this is drawn
const OPAQUE = 200;
/** How much of the tile a mark takes, by the square root of its area, and the most either side may take. */
const MARK = { area: 0.56, extent: 0.78 } as const;
const ON_COLOUR = { area: 0.58, extent: 0.8 } as const;
const PAGE_LIGHT = { r: 255, g: 255, b: 255 };
const PAGE_DARK = { r: 31, g: 35, b: 38 }; // --card in dark
const NEUTRAL = { light: "#f1f2f3", dark: "#2a2f33" };

interface Rgb { readonly r: number; readonly g: number; readonly b: number }
interface Box { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

const hex = ({ r, g, b }: Rgb) => `#${[r, g, b].map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
const mix = (a: Rgb, b: Rgb, share: number): Rgb => ({ r: a.r * share + b.r * (1 - share), g: a.g * share + b.g * (1 - share), b: a.b * share + b.b * (1 - share) });
function luminance({ r, g, b }: Rgb): number {
  const channel = (value: number) => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
const contrast = (a: Rgb, b: Rgb) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number]; return (x + 0.05) / (y + 0.05); };
function chroma({ r, g, b }: Rgb): number { return (Math.max(r, g, b) - Math.min(r, g, b)) / 255; }
const distance = (a: Rgb, b: Rgb) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);

/** Scales the drawn part of an `n`-pixel icon so it takes `area` of the tile, centred on what is drawn. */
function place(box: Box, n: number, size: { readonly area: number; readonly extent: number }): IconFit["box"] {
  const width = (box.x1 - box.x0) / n;
  const height = (box.y1 - box.y0) / n;
  const scale = Math.min(size.area / Math.sqrt(width * height), size.extent / Math.max(width, height));
  return { size: scale, left: 0.5 - (box.x0 / n + width / 2) * scale, top: 0.5 - (box.y0 / n + height / 2) * scale };
}

/** Scales the icon so what is drawn covers the whole tile. */
function cover(box: Box, n: number): IconFit["box"] {
  const width = (box.x1 - box.x0) / n;
  const height = (box.y1 - box.y0) / n;
  const scale = 1 / Math.min(width, height);
  return { size: scale, left: 0.5 - (box.x0 / n + width / 2) * scale, top: 0.5 - (box.y0 / n + height / 2) * scale };
}

/**
 * Reads an icon drawn into an `n`×`n` RGBA square (`pixels`, as `getImageData` gives) and says how to
 * show it. `natural` is the icon's own width in pixels. Null when nothing is drawn.
 */
export function fitIcon(pixels: ArrayLike<number>, n: number, natural: number): IconFit | null {
  const at = (x: number, y: number): Rgb & { readonly a: number } => {
    const index = (y * n + x) * 4;
    return { r: pixels[index] ?? 0, g: pixels[index + 1] ?? 0, b: pixels[index + 2] ?? 0, a: pixels[index + 3] ?? 0 };
  };
  let x0 = n, y0 = n, x1 = 0, y1 = 0, drawn = 0;
  // The solid part too: a soft, see-through edge a pixel or two wide is not where the icon ends.
  let sx0 = n, sy0 = n, sx1 = 0, sy1 = 0;
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) {
    const alpha = at(x, y).a;
    if (alpha <= DRAWN) continue;
    drawn += 1;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1);
    if (alpha <= OPAQUE) continue;
    sx0 = Math.min(sx0, x); sy0 = Math.min(sy0, y); sx1 = Math.max(sx1, x + 1); sy1 = Math.max(sy1, y + 1);
  }
  if (!drawn) return null;
  const content: Box = { x0, y0, x1, y1 };
  const solid: Box = sx1 > sx0 ? { x0: sx0, y0: sy0, x1: sx1, y1: sy1 } : content;
  const pixelated = natural > 0 && natural <= 24;

  // The middle of each edge of the solid part, leaving the corners out, since a rounded square's
  // corners are see-through. All of it solid means the icon brings its own background; a circle
  // or a bare mark leaves gaps there.
  const band = Math.max(2, Math.round(n * 0.05));
  const cornerX = (solid.x1 - solid.x0) * 0.3;
  const cornerY = (solid.y1 - solid.y0) * 0.3;
  const ring: Rgb[] = [];
  let ringCount = 0;
  for (let y = solid.y0; y < solid.y1; y += 1) for (let x = solid.x0; x < solid.x1; x += 1) {
    const nearSide = x - solid.x0 < band || solid.x1 - 1 - x < band;
    const nearEnd = y - solid.y0 < band || solid.y1 - 1 - y < band;
    const sideMiddle = nearSide && y >= solid.y0 + cornerY && y < solid.y1 - cornerY;
    const endMiddle = nearEnd && x >= solid.x0 + cornerX && x < solid.x1 - cornerX;
    if (!sideMiddle && !endMiddle) continue;
    ringCount += 1;
    const pixel = at(x, y);
    if (pixel.a > OPAQUE) ring.push(pixel);
  }
  const covers = solid.x1 - solid.x0 >= n * 0.85 && solid.y1 - solid.y0 >= n * 0.85;
  if (covers && ring.length >= ringCount * 0.95) {
    const mean = { r: avg(ring, "r"), g: avg(ring, "g"), b: avg(ring, "b") };
    const spread = Math.max(...(["r", "g", "b"] as const).map((key) => Math.sqrt(avg(ring.map((pixel) => ({ v: (pixel[key] - mean[key]) ** 2 })), "v"))));
    const plate = { light: hex(mean), dark: hex(mean) };
    if (spread > 14) return { plate, box: cover(solid, n), invertOnDark: false, pixelated };
    // A mark on a flat colour: find the mark, and size it as any other.
    let mx0 = n, my0 = n, mx1 = 0, my1 = 0;
    for (let y = solid.y0; y < solid.y1; y += 1) for (let x = solid.x0; x < solid.x1; x += 1) {
      const pixel = at(x, y);
      if (pixel.a <= OPAQUE || distance(pixel, mean) < 56) continue;
      mx0 = Math.min(mx0, x); my0 = Math.min(my0, y); mx1 = Math.max(mx1, x + 1); my1 = Math.max(my1, y + 1);
    }
    if (mx1 <= mx0) return { plate, box: cover(solid, n), invertOnDark: false, pixelated };
    return { plate, box: place({ x0: mx0, y0: my0, x1: mx1, y1: my1 }, n, ON_COLOUR), invertOnDark: false, pixelated };
  }

  // A mark on nothing: its colour decides what it sits on.
  const inked: Rgb[] = [];
  const coloured: Rgb[] = [];
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
    const pixel = at(x, y);
    if (pixel.a <= OPAQUE) continue;
    inked.push(pixel);
    if (chroma(pixel) > 0.2) coloured.push(pixel);
  }
  const box = place(content, n, MARK);
  if (!inked.length) return { plate: NEUTRAL, box, invertOnDark: false, pixelated };
  const ink = { r: avg(inked, "r"), g: avg(inked, "g"), b: avg(inked, "b") };
  if (coloured.length >= inked.length * 0.2) {
    const hue = { r: avg(coloured, "r"), g: avg(coloured, "g"), b: avg(coloured, "b") };
    const light = mix(hue, PAGE_LIGHT, 0.14);
    const dark = mix(hue, PAGE_DARK, 0.22);
    if (contrast(hue, light) >= 1.8 && contrast(hue, dark) >= 1.8) return { plate: { light: hex(light), dark: hex(dark) }, box, invertOnDark: false, pixelated };
  }
  // Dark ink: one colour and nothing else turns light on a dark page; a dark badge with a touch of
  // colour keeps its colours and sits on a light plate on both. A light mark sits on a dark plate.
  if (luminance(ink) < 0.4) {
    return coloured.length < inked.length * 0.03
      ? { plate: NEUTRAL, box, invertOnDark: true, pixelated }
      : { plate: { light: NEUTRAL.light, dark: "#e6e8e9" }, box, invertOnDark: false, pixelated };
  }
  const thin = drawn < n * n * 0.4;
  return { plate: thin ? { light: "#3c3c3c", dark: NEUTRAL.dark } : NEUTRAL, box, invertOnDark: false, pixelated };
}

function avg<K extends string>(list: readonly Record<K, number>[], key: K): number {
  let total = 0;
  for (const item of list) total += item[key];
  return list.length ? total / list.length : 0;
}

const fits = new Map<string, IconFit | null>();

/** For an icon whose pixels cannot be read: shown whole, on a quiet plate. */
const UNREAD: IconFit = { plate: NEUTRAL, box: { left: 0.14, top: 0.14, size: 0.72 }, invertOnDark: false, pixelated: false };

/** Reads a loaded icon. Null when nothing is drawn in it. */
export function readIcon(img: HTMLImageElement): IconFit | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = READ_SIZE;
    canvas.height = READ_SIZE;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return UNREAD;
    const width = img.naturalWidth || READ_SIZE;
    const height = img.naturalHeight || READ_SIZE;
    const scale = Math.min(READ_SIZE / width, READ_SIZE / height);
    context.imageSmoothingQuality = "high";
    context.drawImage(img, (READ_SIZE - width * scale) / 2, (READ_SIZE - height * scale) / 2, width * scale, height * scale);
    return fitIcon(context.getImageData(0, 0, READ_SIZE, READ_SIZE).data, READ_SIZE, Math.max(width, height));
  } catch {
    return UNREAD;
  }
}

export function SiteIcon({ src, onFailed }: { readonly src: string; readonly onFailed?: () => void }) {
  // An icon read once is placed at once everywhere else, without a fade.
  // A failed load is not remembered past this tile: the next tile asks again.
  const [read, setRead] = useState<{ readonly src: string; readonly fit: IconFit | null } | null>(() => (fits.has(src) ? { src, fit: fits.get(src) ?? null } : null));
  const fit = read?.src === src ? read.fit : fits.get(src);
  const known = read?.src === src || fits.has(src);
  useEffect(() => {
    if (known && fit === null) onFailed?.();
  }, [known, fit, onFailed]);
  if (known && !fit) return null;
  const style = fit ? ({ "--plate-light": fit.plate.light, "--plate-dark": fit.plate.dark } as CSSProperties) : undefined;
  return (
    <span aria-hidden="true" style={style} className={cn("absolute inset-0 overflow-hidden rounded-[inherit] bg-(--plate-light) transition-opacity duration-150 dark:bg-(--plate-dark)", fit ? "opacity-100" : "opacity-0")}>
      <img
        src={src}
        alt=""
        draggable={false}
        className={cn("absolute max-w-none object-contain", fit?.invertOnDark && "dark:invert")}
        style={fit ? { left: `${fit.box.left * 100}%`, top: `${fit.box.top * 100}%`, width: `${fit.box.size * 100}%`, height: `${fit.box.size * 100}%`, ...(fit.pixelated ? { imageRendering: "pixelated" } : {}) } : { inset: 0, width: "100%", height: "100%" }}
        onLoad={(event) => {
          if (fits.has(src)) return;
          const next = readIcon(event.currentTarget);
          fits.set(src, next);
          setRead({ src, fit: next });
        }}
        onError={() => setRead({ src, fit: null })}
      />
      {/* A hairline, so a white icon on a white page, or a dark one on a dark page, keeps its edge. */}
      <i className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.07)] dark:shadow-[inset_0_0_0_1px_rgb(255_255_255/0.07)]" />
    </span>
  );
}
