const covers: Record<string, string> = {
  hn: "bg-orange-500",
  bbc: "bg-rose-600",
  nasa: "bg-sky-700",
};

export function coverClass(id: string): string {
  return covers[id] ?? "bg-primary";
}
