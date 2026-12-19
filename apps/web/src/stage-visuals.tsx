import { useEffect, useMemo, useRef, type ReactNode } from "react";

import { splitSentences } from "@/sentences";
import { VisualFrame } from "@/visual-frame";
import { noteMeasured, reportScenes, type LayoutFault, type SceneReport, type VisualScene } from "@/visuals";

/**
 * The Visuals side of Now Playing: one drawn scene in its frame, the card that stands in
 * while nothing is drawn, and the check that measures every scene of a set once.
 *
 * SceneCard({ html, id?, rev?, title, theme, through, room, progress, onBroken })
 * KeyLine({ line, eyebrow, note?, children? })
 * SceneChecker({ setKey, scenes })
 * keyLineOf(text, takeaway?) -> { line, eyebrow }
 */

/** One drawn scene, as a card that fits the canvas. `room` is the height there is for it. */
export function SceneCard({
  html,
  title,
  theme,
  through,
  room,
  progress,
  onBroken,
}: {
  readonly html: string;
  readonly title: string;
  readonly theme: "light" | "dark";
  /** How far the voice is through this scene, from 0 to 1. */
  readonly through: number;
  readonly room: number;
  /** "2 of 5 drawn", while more scenes are on their way. */
  readonly progress: string | null;
  readonly onBroken: (html: string) => void;
}) {
  return (
    <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center px-3 pt-1 pb-3 md:px-6">
      <div data-ui="scene-card" className="overflow-hidden card-line select-none motion-safe:animate-[fade-in_220ms_ease-out]">
        <VisualFrame html={html} theme={theme} progress={through} title={title} onError={() => onBroken(html)} {...(room > 0 ? { maxHeight: room } : {})} />
      </div>
      {progress ? (
        <p className="t-meta pt-2 text-center" data-ui="visuals-progress">
          {progress}
        </p>
      ) : null}
    </div>
  );
}

/** The story's one line: its takeaway when it has one, else how it opens. Built here, with no model. */
export function keyLineOf(text: string, takeaway?: string): { readonly line: string; readonly eyebrow: string } {
  const kept = takeaway?.trim();
  if (kept) return { line: kept, eyebrow: "The takeaway" };
  const first = splitSentences(text)[0]?.text.trim() ?? "";
  const line = first.length <= 190 ? first : `${first.slice(0, first.lastIndexOf(" ", 180))}…`;
  return { line, eyebrow: "How it opens" };
}

/**
 * What the Visuals canvas shows when no scene is drawn yet, or none can be: the story's
 * key line in large type, and under it one quiet line saying where the drawing stands.
 * It is never a blank tile.
 */
export function KeyLine({ line, eyebrow, note, busy, children }: { readonly line: string; readonly eyebrow: string; readonly note?: string | null; readonly busy?: boolean; readonly children?: ReactNode }) {
  return (
    <div data-ui="key-line" className="mx-auto flex min-h-full w-full max-w-xl flex-col justify-center gap-4 px-4 py-6 motion-safe:animate-[fade-in_220ms_ease-out]">
      <div className="card-line px-6 py-7 shadow-[0_1px_10px_rgb(0_0_0/0.06)]">
        <p className="t-eyebrow pb-3 text-pen-ink">{eyebrow}</p>
        <p className="font-serif text-[1.625rem] leading-[1.2] text-balance md:text-[2rem]">{line}</p>
      </div>
      {note ? (
        <p className="flex items-center justify-center gap-2 text-center text-sm text-balance text-muted-foreground" data-ui="visuals-progress">
          {busy ? <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-pen motion-safe:animate-pulse" /> : null}
          {note}
        </p>
      ) : null}
      {children ? <div className="flex justify-center">{children}</div> : null}
    </div>
  );
}

/** How long a scene is given to say what it measured before the report goes without it. */
const CHECK_MS = 9000;

/**
 * Measures every scene of a whole set that has not been checked yet. Each is laid out in
 * a frame nobody sees, at a phone's width, and says what it found; the set's findings go
 * to the server in one report, which draws the faulty scenes again together, once.
 */
export function SceneChecker({ setKey, scenes }: { readonly setKey: string; readonly scenes: readonly VisualScene[] }) {
  const todo = useMemo(() => scenes.filter((scene) => !scene.checked).slice(0, 8), [scenes]);
  const name = todo.map((scene) => `${scene.id}:${scene.rev}`).join(",");
  const found = useRef(new Map<string, SceneReport>());
  const sent = useRef("");

  useEffect(() => {
    found.current = new Map();
    if (!name) return;
    const send = () => {
      if (sent.current === `${setKey}|${name}` || found.current.size === 0) return;
      sent.current = `${setKey}|${name}`;
      reportScenes(setKey, [...found.current.values()]);
    };
    const late = window.setTimeout(send, CHECK_MS);
    return () => window.clearTimeout(late);
  }, [setKey, name]);

  if (todo.length === 0) return null;
  const heard = (scene: VisualScene, faults: readonly LayoutFault[]) => {
    found.current.set(scene.id, { scene: scene.id, rev: scene.rev, faults });
    // Known here at once: a scene that can be read is shown, one that cannot is held back.
    noteMeasured(setKey, scene.id, scene.rev, !faults.some((fault) => fault.blocking));
    if (found.current.size < todo.length || sent.current === `${setKey}|${name}`) return;
    sent.current = `${setKey}|${name}`;
    reportScenes(setKey, [...found.current.values()]);
  };
  const theme = document.documentElement.classList.contains("dark") ? "dark" : "light";
  return (
    <div aria-hidden="true" data-ui="scene-checker" style={{ position: "fixed", left: -10000, top: 0, width: 360, height: 640, overflow: "hidden", visibility: "hidden", pointerEvents: "none" }}>
      {todo.map((scene) => (
        <VisualFrame
          key={`${scene.id}:${scene.rev}`}
          html={scene.html}
          theme={theme}
          title=""
          onFaults={(faults) => heard(scene, faults)}
          // A scene that will not draw at all is reported as one that cannot be read.
          onError={(message) => {
            if (/did not draw|collapsed/.test(message)) heard(scene, [{ kind: "wide", blocking: true }]);
          }}
        />
      ))}
    </div>
  );
}
