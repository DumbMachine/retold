import type { BundledLanguage, Highlighter } from "shiki";

export interface HighlightToken {
  readonly content: string;
  readonly color?: string;
}

const HIGHLIGHT_LIMIT = 12_000;

const ALIASES: Record<string, BundledLanguage> = {
  bash: "bash",
  css: "css",
  diff: "diff",
  go: "go",
  html: "html",
  javascript: "javascript",
  js: "javascript",
  json: "json",
  jsx: "jsx",
  markdown: "markdown",
  md: "markdown",
  py: "python",
  python: "python",
  rust: "rust",
  sh: "bash",
  shell: "bash",
  sql: "sql",
  toml: "toml",
  ts: "typescript",
  tsx: "tsx",
  typescript: "typescript",
  yaml: "yaml",
  yml: "yaml",
  zsh: "bash",
};

let opening: Promise<Highlighter> | undefined;

function highlighter(): Promise<Highlighter> {
  opening ??= import("shiki").then(({ createHighlighter }) =>
    createHighlighter({
      themes: ["github-light", "github-dark"],
      langs: ["bash", "css", "diff", "go", "html", "javascript", "json", "jsx", "markdown", "python", "rust", "sql", "toml", "tsx", "typescript", "yaml"],
    }),
  );
  return opening;
}

export async function highlightCode(
  code: string,
  language: string,
  theme: "light" | "dark",
): Promise<readonly (readonly HighlightToken[])[] | undefined> {
  if (!language || code.length > HIGHLIGHT_LIMIT) return undefined;
  try {
    const engine = await highlighter();
    const lang = await resolveLanguage(engine, language);
    if (!lang) return undefined;
    const { tokens } = engine.codeToTokens(code, {
      lang,
      theme: theme === "dark" ? "github-dark" : "github-light",
    });
    return tokens.map((line) => line.map((token) => ({ content: token.content, ...(token.color ? { color: token.color } : {}) })));
  } catch {
    return undefined;
  }
}

async function resolveLanguage(engine: Highlighter, language: string): Promise<BundledLanguage | undefined> {
  const alias = ALIASES[language.toLowerCase()];
  if (alias) return alias;
  const candidate = language.toLowerCase() as BundledLanguage;
  try {
    await engine.loadLanguage(candidate);
    return candidate;
  } catch {
    return undefined;
  }
}
