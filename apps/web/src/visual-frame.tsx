import { useEffect, useMemo, useRef, useState } from "react";

import { sceneDocument, type VisualTheme } from "@/visual-document";
import type { LayoutFault } from "@/visuals";

export interface VisualFrameProps {
  /** One scene's HTML, as the model wrote it. */
  readonly html: string;
  readonly theme: VisualTheme;
  /** How far the voice is through this scene, from 0 to 1. A scene may move with it. */
  readonly progress?: number;
  /** Read out for the frame, since its contents are a drawing. */
  readonly title?: string;
  readonly className?: string;
  /** The scene threw, or drew nothing. The caller shows something else in its place. */
  readonly onError?: (message: string) => void;
  /** The scene's height in CSS pixels once it has laid out, and again when it changes. */
  readonly onHeight?: (height: number) => void;
  /**
   * The height there is to show it in. A scene a little taller is drawn smaller so it fits;
   * one much taller scrolls here, under a mark that says there is more. Without it the frame
   * is as tall as the scene.
   */
  readonly maxHeight?: number;
  /** What the frame measured in the scene as laid out, about two and a half seconds after it drew. Empty when nothing is wrong. */
  readonly onFaults?: (faults: readonly LayoutFault[]) => void;
}

/** A scene is drawn smaller to fit only this far. Past it the words get too small, and it scrolls. */
const FIT_MIN = 0.8;
/** The bar under a scene that scrolls. It sits below the scene, never on it. */
const MORE_BAR = 30;
const PAPER = { light: "#f4ecd9", dark: "#271f17" } as const;
const INK = { light: "#2b2219", dark: "#ecdfc6" } as const;

const HEIGHT_MIN = 120;
const HEIGHT_MAX = 2400;
/** A scene that has said nothing after this long has failed to draw. */
const SILENT_MS = 4000;

/**
 * One drawn scene, in a frame that can run its script and reach nothing: no network,
 * no storage, no access to this page, no way to send the reader anywhere. The frame is
 * as tall as what was drawn.
 */
export function VisualFrame({ html, theme, progress, title, className, onError, onHeight, maxHeight, onFaults }: VisualFrameProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [ready, setReady] = useState(false);
  const [broken, setBroken] = useState(false);
  const error = useRef(onError);
  const tall = useRef(onHeight);
  const found = useRef(onFaults);
  error.current = onError;
  tall.current = onHeight;
  found.current = onFaults;
  // The scene's height at the frame's own width, before any fitting. The fit is decided from it once.
  const [natural, setNatural] = useState<number | null>(null);
  const [atEnd, setAtEnd] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const fitted = useRef(false);
  // The theme the document is born with. Later changes are posted in, so the scene is not drawn again.
  const born = useRef(theme);
  const page = useMemo(() => sceneDocument(html, born.current), [html]);

  useEffect(() => {
    setHeight(null);
    setNatural(null);
    setAtEnd(false);
    fitted.current = false;
    setReady(false);
    setBroken(false);
    let heard = false;
    let last = 0;
    function fail(message: string): void {
      setBroken(true);
      error.current?.(message);
    }
    function onMessage(event: MessageEvent): void {
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as { readonly visual?: string; readonly height?: number; readonly message?: string; readonly squeezed?: boolean; readonly faults?: readonly LayoutFault[] } | null;
      if (!data || typeof data !== "object") return;
      heard = true;
      if (data.visual === "ready") setReady(true);
      if (data.visual === "size" && typeof data.height === "number") {
        if (data.height < 8) return;
        // A layout that collapsed, with its words set one letter to a line, is not shown at all.
        if (data.squeezed) {
          fail("The scene's layout collapsed");
          return;
        }
        const next = Math.min(HEIGHT_MAX, Math.max(HEIGHT_MIN, data.height));
        if (next === last) return;
        last = next;
        setHeight(next);
        if (!fitted.current) setNatural(next);
        tall.current?.(next);
      }
      // What the scene measured in itself. The caller gathers these for the whole set and sends them once.
      if (data.visual === "faults" && Array.isArray(data.faults)) found.current?.(data.faults);
      // A script error leaves the base drawing in place, which is complete without it. The caller is told and decides.
      if (data.visual === "error") error.current?.(data.message ?? "The scene's script failed");
    }
    window.addEventListener("message", onMessage);
    const silent = window.setTimeout(() => {
      if (!heard) fail("The scene did not draw");
    }, SILENT_MS);
    return () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(silent);
    };
    // The scene is the same for the same page, so html need not be listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  useEffect(() => {
    if (ready) frame.current?.contentWindow?.postMessage({ visual: "theme", theme }, "*");
  }, [theme, ready]);

  useEffect(() => {
    if (ready && progress !== undefined) frame.current?.contentWindow?.postMessage({ visual: "progress", value: progress }, "*");
  }, [progress, ready]);

  if (broken) return null;
  const room = maxHeight && maxHeight > HEIGHT_MIN ? maxHeight : undefined;
  const over = room !== undefined && natural !== null && natural > room;
  const scale = over && room / natural >= FIT_MIN ? room / natural : 1;
  fitted.current = scale < 1;
  const tallNow = height ?? HEIGHT_MIN;
  // Once drawn smaller the scene is laid out a little wider, so it is no taller than it was.
  const shownHeight = Math.round(tallNow * scale);
  const scrolls = room !== undefined && shownHeight > room + 2;
  const view = scrolls ? Math.max(HEIGHT_MIN, (room ?? 0) - MORE_BAR) : shownHeight;
  return (
    <div className={className} style={{ width: "100%" }}>
      <div
        ref={box}
        style={{ position: "relative", width: "100%", height: view, overflowX: "hidden", overflowY: scrolls ? "auto" : "hidden", overscrollBehavior: "contain" }}
        onScroll={(event) => {
          const el = event.currentTarget;
          setAtEnd(el.scrollTop + el.clientHeight >= el.scrollHeight - 12);
        }}
      >
        <iframe
          ref={frame}
          title={title ?? "Illustration"}
          // Scripts only. Without allow-same-origin the frame has no origin of its own, and without
          // allow-top-navigation or allow-popups it cannot move this page or open another.
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          loading="eager"
          srcDoc={page}
          style={{
            display: "block",
            border: 0,
            width: `${100 / scale}%`,
            height: tallNow,
            transform: scale < 1 ? `scale(${scale})` : undefined,
            transformOrigin: "0 0",
            opacity: height === null ? 0 : 1,
            transition: "opacity 200ms ease",
            colorScheme: theme,
          }}
        />
      </div>
      {scrolls ? (
        <button
          type="button"
          aria-label="More below"
          disabled={atEnd}
          onClick={() => box.current?.scrollBy({ top: Math.round(view * 0.7), behavior: "smooth" })}
          style={{
            display: "block",
            width: "100%",
            height: MORE_BAR,
            border: 0,
            borderTop: `1px solid ${INK[theme]}22`,
            cursor: atEnd ? "default" : "pointer",
            background: PAPER[theme],
            color: INK[theme],
            opacity: atEnd ? 0.35 : 1,
            font: "600 12px/1 system-ui, sans-serif",
            letterSpacing: "0.08em",
            textTransform: "uppercase",
          }}
        >
          {atEnd ? "End of this visual" : "More below ↓"}
        </button>
      ) : null}
    </div>
  );
}
