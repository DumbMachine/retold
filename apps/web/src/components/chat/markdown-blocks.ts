const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const CONTINUES = /^(?:[ \t]|(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$))/;
const LINK_DEFINITION = /^ {0,3}\[[^\]\n]+\]:/m;

/**
 * Splits Markdown on blank lines that close every open block, so a finished block can stay
 * mounted while a later block is still streaming. Syntax that reaches across blocks stays whole.
 */
export function markdownBlocks(text: string): readonly string[] {
  if (text.includes("\r") || text.includes("$$") || LINK_DEFINITION.test(text)) return [text];

  const blocks: string[] = [];
  let blockStart = 0;
  let lineStart = 0;
  let fence: { readonly char: string; readonly length: number } | null = null;
  let afterBlank = false;

  for (const line of text.split("\n")) {
    const marker = fenceMarker(line);
    if (fence) {
      if (marker && marker.char === fence.char && marker.length >= fence.length && line.trim() === marker.raw) {
        fence = null;
      }
    } else if (line.trim() === "") {
      afterBlank = true;
    } else {
      if (afterBlank && lineStart > blockStart && !CONTINUES.test(line)) {
        blocks.push(text.slice(blockStart, lineStart));
        blockStart = lineStart;
      }
      afterBlank = false;
      if (marker) fence = marker;
    }
    lineStart += line.length + 1;
  }

  blocks.push(text.slice(blockStart));
  return blocks;
}

/** Closes a fence the stream has not finished, so the open block renders as code instead of paragraphs. */
export function closeOpenFence(text: string): string {
  let open: { readonly char: string; readonly length: number; readonly raw: string } | null = null;
  for (const line of text.split("\n")) {
    const marker = fenceMarker(line);
    if (!marker) continue;
    if (!open) {
      open = marker;
      continue;
    }
    if (marker.char === open.char && marker.length >= open.length && line.trim() === marker.raw) open = null;
  }
  if (!open) return text;
  return text.endsWith("\n") ? `${text}${open.raw}` : `${text}\n${open.raw}`;
}

function fenceMarker(line: string): { readonly char: string; readonly length: number; readonly raw: string } | null {
  const match = FENCE.exec(line);
  const raw = match?.[2];
  const char = raw?.[0];
  if (!raw || !char) return null;
  return { char, length: raw.length, raw };
}
