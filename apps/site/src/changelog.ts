/**
 * CHANGELOG.md, read into versions for the site. The file is the one place a release is written; this only
 * takes it apart. Its shape, which a new version keeps:
 *
 *   ## 0.3.0 · December 21, 2026      (or "· Coming next" before it ships)
 *
 *   Told the way *you'd say it*.      (the line under it: the cover's headline; *words* go on the marker)
 *
 *   - **A lead.** What changed, in a sentence or two.
 *
 * COVERS gives each version its picture. A version not listed there gets its number, large.
 */
import raw from "../../../CHANGELOG.md?raw";

export interface Change {
  readonly html: string;
}

export interface Version {
  readonly version: string;
  readonly date: string;
  readonly headline: string;
  readonly changes: readonly Change[];
}

export const COVERS: Record<string, { readonly visual: string; readonly tone: string }> = {
  "0.3.0": { visual: "ear", tone: "var(--salmon)" },
  "0.2.2": { visual: "start", tone: "var(--sage)" },
  "0.2.1": { visual: "whole", tone: "var(--lavender)" },
  "0.2.0": { visual: "stories", tone: "var(--butter)" },
  "0.1.0": { visual: "first", tone: "var(--sage)" },
};

function escape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The little markdown a change uses: bold, italic, code and links. */
export function inline(text: string): string {
  return escape(text)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
}

export function versionsOf(markdown: string): readonly Version[] {
  const sections = markdown.split(/^## /m).slice(1);
  return sections.map((section) => {
    const lines = section.split("\n");
    const [version = "", date = ""] = (lines[0] ?? "").split(" · ").map((part) => part.trim());
    const rest = lines.slice(1);
    const headline = rest.find((line) => line.trim() && !line.trim().startsWith("- "))?.trim() ?? "";
    const changes: Change[] = [];
    for (const line of rest) {
      if (line.startsWith("- ")) changes.push({ html: inline(line.slice(2).trim()) });
      else if (/^\s{2,}\S/.test(line) && changes.length > 0) {
        const last = changes.pop()!;
        changes.push({ html: `${last.html} ${inline(line.trim())}` });
      }
    }
    return { version, date, headline, changes };
  });
}

export const VERSIONS = versionsOf(raw);
