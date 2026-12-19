/**
 * Find feeds: publications picked out by subject. Each is a row like any other in the library, with one
 * extra control, Follow. Pressing the row opens the publication to hear its latest posts before following.
 */
import { Check, Search, X } from "lucide-react";
import { useEffect, useState } from "react";

import { loadDiscover, savePublication, type DiscoverCatalog, type DiscoverSource } from "@/discover";
import { Chip, EmptyState, IconButton, InlineNotice, Section, ShelfRow, ShelfRowSkeleton, TopBar } from "@/ui";
import { cn } from "cn";

/** The name of a publication, kept for its own page so that page can show it before the posts have loaded. */
export const DISCOVER_NAME_KEY = "hello.discover.name:";

export function DiscoverHome({ onSaved }: { readonly onSaved: () => void }) {
  const [catalog, setCatalog] = useState<DiscoverCatalog | null>(null);
  const [error, setError] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [saved, setSaved] = useState<Readonly<Record<string, string>>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  function pull(): void {
    setError(false);
    loadDiscover()
      .then(setCatalog)
      .catch(() => setError(true));
  }
  useEffect(pull, []);

  function follow(source: DiscoverSource): void {
    setSaving(source.id);
    setProblem(null);
    savePublication(source.id)
      .then((feed) => {
        setSaved((current) => ({ ...current, [source.id]: feed.id }));
        onSaved();
      })
      .catch(() => setProblem(`${source.name} could not be followed. Its feed may be down; try again in a moment.`))
      .finally(() => setSaving(null));
  }

  const needle = query.trim().toLowerCase();
  const categories = catalog?.categories ?? [];
  const sources = (catalog?.sources ?? []).filter((source) => (category === "all" || source.category === category) && (!needle || `${source.name} ${source.author} ${source.description}`.toLowerCase().includes(needle)));

  return (
    <div className="flex flex-col">
      <TopBar
        title="Find feeds"
        actions={
          <IconButton
            label={searching ? "Close search" : "Search publications"}
            pressed={searching}
            onPress={() => {
              setSearching(!searching);
              setQuery("");
            }}
          >
            {searching ? <X strokeWidth={1.75} /> : <Search strokeWidth={1.75} />}
          </IconButton>
        }
      />
      <div className="flex flex-col gap-3 px-4 pb-2 md:px-6">
        <div className="flex flex-col gap-1">
          <h1 className="t-page">Find feeds</h1>
          <p className="t-meta">Open one to hear its latest posts. Follow it and its new posts arrive in your library. A paid post usually comes as a title and a short preview.</p>
        </div>
        {searching ? (
          <input autoFocus type="search" value={query} placeholder="Search publications" aria-label="Search publications" className="h-11 w-full rounded-xl border border-rule bg-background px-3.5 text-base outline-none focus-visible:border-foreground" onChange={(event) => setQuery(event.target.value)} />
        ) : null}
        <div className="scrollbar-hide -mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0" role="group" aria-label="Subject">
          <Chip label="All" on={category === "all"} onPress={() => setCategory("all")} />
          {categories.map((item) => (
            <Chip key={item.id} label={item.label} on={category === item.id} onPress={() => setCategory(item.id)} />
          ))}
        </div>
        {problem ? (
          <InlineNotice tone="problem" action={{ label: "OK", onPress: () => setProblem(null) }}>
            {problem}
          </InlineNotice>
        ) : null}
        {error ? (
          <InlineNotice tone="problem" action={{ label: "Try again", onPress: pull }}>
            The list of publications could not be loaded.
          </InlineNotice>
        ) : null}
      </div>
      <div className="flex flex-col px-2 md:px-4">
        {catalog === null && !error ? <ShelfRowSkeleton rows={7} /> : null}
        {catalog && sources.length === 0 ? <EmptyState title="Nothing matches that" text="Try fewer letters, or another subject. Any site can also be followed by pasting its address under Add." /> : null}
        {categories.map((item) => {
          const rows = sources.filter((source) => source.category === item.id);
          if (rows.length === 0) return null;
          return (
            <Section key={item.id} title={item.label} count={`${rows.length} ${rows.length === 1 ? "publication" : "publications"}`}>
              {rows.map((source) => {
                const id = saved[source.id] ?? source.savedId;
                const href = id ? `/feed/${id}` : `/discover/${source.id}`;
                return (
                  <div
                    key={source.id}
                    onClickCapture={() => {
                      try {
                        sessionStorage.setItem(`${DISCOVER_NAME_KEY}${source.id}`, source.name);
                      } catch {
                        // The page shows the name when its posts have loaded.
                      }
                    }}
                  >
                    <ShelfRow
                      href={href}
                      cover={{ title: source.name, kind: "feed", home: source.site }}
                      title={source.name}
                      meta={source.author || "Publication"}
                      {...(source.description ? { detail: source.description } : {})}
                      trailing={
                        <button
                          type="button"
                          disabled={saving === source.id || id !== null}
                          aria-label={id ? `You follow ${source.name}` : `Follow ${source.name}`}
                          className={cn("mr-2 ml-1 inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3.5 text-[0.8125rem] font-semibold", id ? "text-muted-foreground" : "border border-rule [@media(hover:hover)]:hover:bg-muted")}
                          onClick={() => follow(source)}
                        >
                          {id ? (
                            <>
                              <Check className="size-3.5" aria-hidden="true" />
                              Following
                            </>
                          ) : saving === source.id ? (
                            "Following…"
                          ) : (
                            "Follow"
                          )}
                        </button>
                      }
                    />
                  </div>
                );
              })}
            </Section>
          );
        })}
      </div>
    </div>
  );
}
