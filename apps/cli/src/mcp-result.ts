/** How every app tool answers: the value as text and as data, or one sentence saying what went wrong. */
type Answer = { content: [{ type: "text"; text: string }]; structuredContent: Record<string, unknown> };

export function attempt(run: () => Promise<Answer>): Promise<Answer | { content: [{ type: "text"; text: string }]; isError: true }> {
  return run().catch((error: unknown) => ({
    content: [{ type: "text" as const, text: error instanceof Error && error.message ? error.message : "The tool failed" }],
    isError: true as const,
  }));
}

export function defined(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter((entry) => entry[1] !== undefined));
}

export function ok(value: Record<string, unknown>): Answer {
  return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
}
