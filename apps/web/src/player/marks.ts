import { useSyncExternalStore } from "react";

/**
 * Where the scenes of what is playing begin, for every scrubber to show. Now Playing knows the
 * scenes and sets them; the bar under every page and the phone's scrubber read them.
 */
export interface Mark {
  /** Where it begins, as a share of the whole, from 0 to 1. */
  readonly at: number;
  readonly title: string;
}

const NONE: readonly Mark[] = [];
let marks: readonly Mark[] = NONE;
const listeners = new Set<() => void>();

export function setMarks(next: readonly Mark[]): void {
  if (next.length === marks.length && next.every((mark, index) => mark.at === marks[index]?.at && mark.title === marks[index]?.title)) return;
  marks = next.length > 0 ? next : NONE;
  for (const listener of listeners) listener();
}

export function useMarks(): readonly Mark[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => marks,
  );
}
