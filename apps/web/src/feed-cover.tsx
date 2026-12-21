import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

import { SiteIcon } from "@/ui/site-icon";
import { cn } from "cn";

const FeedHomeContext = createContext<ReadonlyMap<string, string>>(new Map());

export function FeedHomes({
  feeds,
  works = [],
  children,
}: {
  readonly feeds: readonly { readonly id: string; readonly home?: string }[] | null;
  /** Works of the library, so a story of one played anywhere wears its site's icon. */
  readonly works?: readonly { readonly id: string; readonly origin: string }[];
  readonly children: ReactNode;
}) {
  const homes = useMemo(() => {
    const next = new Map<string, string>();
    for (const feed of feeds ?? []) {
      if (feed.home) next.set(feed.id, feed.home);
    }
    for (const work of works) {
      if (!/^https?:\/\//i.test(work.origin)) continue;
      next.set(`lib:${work.id}`, work.origin);
      next.set(`libtext:${work.id}`, work.origin);
    }
    return next;
  }, [feeds, works]);
  return <FeedHomeContext.Provider value={homes}>{children}</FeedHomeContext.Provider>;
}

export function useFeedHome(id: string): string | undefined {
  return useContext(FeedHomeContext).get(id);
}

export function FeedCover({
  home,
  className,
  fallback = "bg-muted",
}: {
  readonly home?: string;
  readonly className?: string;
  readonly fallback?: string;
}) {
  const [failedHome, setFailedHome] = useState<string | null>(null);
  const src = home && home !== failedHome ? `/api/favicon?url=${encodeURIComponent(home)}` : null;
  return (
    <span className={cn("relative grid shrink-0 place-items-center overflow-hidden", fallback, className)}>
      {src ? <SiteIcon src={src} onFailed={() => setFailedHome(home ?? null)} /> : null}
    </span>
  );
}
