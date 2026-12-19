import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

import { SiteIcon } from "@/ui/site-icon";
import { cn } from "cn";

const FeedHomeContext = createContext<ReadonlyMap<string, string>>(new Map());

export function FeedHomes({
  feeds,
  children,
}: {
  readonly feeds: readonly { readonly id: string; readonly home?: string }[] | null;
  readonly children: ReactNode;
}) {
  const homes = useMemo(() => {
    const next = new Map<string, string>();
    for (const feed of feeds ?? []) {
      if (feed.home) next.set(feed.id, feed.home);
    }
    return next;
  }, [feeds]);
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
