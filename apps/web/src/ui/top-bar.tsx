/**
 * TopBar: the one bar at the top of every page. Same height, same place, on every page and every screen size.
 *
 *   <TopBar title={work.title} actions={<IconButton label="Search" onPress={…}><Search /></IconButton>} menu={items} />
 *
 * A page inside a place gets the back chevron by itself (it is shown whenever the place's stack has a page under
 * this one). A place's first page has no chevron. The chevron never changes its look or its label on screen.
 *
 * Props (TopBarProps):
 *   title       the page's name in small type. By default it fades in once the page has scrolled about 3 rem,
 *               which is when the page's own large title has gone under the bar.
 *   titleShown  "scrolled" (default) or "always" (a page with no large title of its own, or one that does not scroll).
 *   leading     shown at the left on a first page in place of the chevron, such as the nameplate on Home.
 *   actions     up to two IconButtons.
 *   menu        MenuItem[] for a More button, then Settings, always last at the far right on every page.
 *   menuLabel   what the More button is called. Default "More".
 *   tabTitle    what the browser tab says, before "· Retold". Default: title. A page whose title is not its name
 *               (Home's greeting) gives its name here.
 *
 * PageScroller is the shell's part: it wraps the page, owns the scrolling element, tells the bar how far the
 * page has scrolled, and keeps each page's scroll position (see router.ts). Pages do not use it.
 */
import { ChevronLeft, Settings } from "lucide-react";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, useSyncExternalStore } from "react";

import { goBack, navigate, onScrollToTop, saveScroll, savedScroll, useNav } from "@/router";
import { IconButton, MoreButton, type MenuItem } from "./menu";
import { cn } from "cn";

const ScrolledContext = createContext(false);

/**
 * A playlist page's head hands its More to the bar above it, so the menu of every feed, book, playlist and
 * issue is in the same corner. The head registers; the bar draws.
 */
type HeadMenu = { readonly items: readonly MenuItem[]; readonly title: string } | null;
let headMenu: HeadMenu = null;
const headListeners = new Set<() => void>();
export function setHeadMenu(next: HeadMenu): void {
  headMenu = next;
  for (const listener of headListeners) listener();
}
function useHeadMenu(): HeadMenu {
  return useSyncExternalStore(
    (listener) => {
      headListeners.add(listener);
      return () => headListeners.delete(listener);
    },
    () => headMenu,
  );
}

export interface TopBarProps {
  readonly title?: string;
  readonly titleShown?: "scrolled" | "always";
  readonly leading?: ReactNode;
  readonly actions?: ReactNode;
  readonly menu?: readonly MenuItem[];
  readonly menuLabel?: string;
  readonly tabTitle?: string;
  readonly className?: string;
}

/** The browser tab names the page the reader is on: "The Atlantic · Retold". A bar with no title leaves "Retold". */
function useTabTitle(name: string | undefined): void {
  useEffect(() => {
    document.title = name ? `${name} · Retold` : "Retold";
  }, [name]);
}

export function TopBar({ title, titleShown = "scrolled", leading, actions, menu, menuLabel = "More", tabTitle, className }: TopBarProps) {
  useTabTitle(tabTitle ?? title);
  const nav = useNav();
  const scrolled = useContext(ScrolledContext);
  const shown = titleShown === "always" || scrolled;
  const head = useHeadMenu();
  const more = menu ? { items: menu, title } : head;
  const onSettings = typeof window !== "undefined" && window.location.pathname.replace(/\/$/, "") === "/settings";
  return (
    <div data-ui="top-bar" className={cn("sticky top-0 z-30 flex h-(--topbar-height) [margin-inline:min(0px,calc((100%-100vw+var(--bar-rail,0px))/2))] md:[--bar-rail:calc(var(--rail-width)+1.5rem)] shrink-0 items-center gap-1 px-1 transition-colors duration-150 md:px-4", scrolled ? "bg-background/95 shadow-[0_8px_14px_-10px_rgb(var(--shade)/0.3)] backdrop-blur" : "bg-background", className)}>
      {nav.canBack ? (
        <button type="button" aria-label="Back" title="Back" data-ui="back" className="grid size-11 shrink-0 place-items-center rounded-full text-foreground active:bg-muted [@media(hover:hover)]:hover:bg-muted" onClick={goBack}>
          <ChevronLeft className="size-7" strokeWidth={2.75} />
        </button>
      ) : leading ? (
        <div className="flex min-w-0 items-center pl-3 md:pl-0">{leading}</div>
      ) : (
        <span className="w-3 shrink-0 md:w-0" />
      )}
      <p aria-hidden={!shown} className={cn("min-w-0 flex-1 truncate text-base font-extrabold transition-opacity duration-150", shown && title ? "opacity-100" : "opacity-0")}>
        {title}
      </p>
      <div className="flex shrink-0 items-center">
        {actions}
        {more ? (
          <span data-ui="top-more" className="grid">
            <MoreButton items={more.items} label={menuLabel} {...(more.title ? { title: more.title } : {})} className="text-foreground/80" />
          </span>
        ) : null}
        {onSettings ? null : (
          <span data-ui="top-settings" className="grid">
            <IconButton label="Settings" onPress={() => navigate("/settings")} className="text-foreground/80">
              <Settings strokeWidth={1.75} />
            </IconButton>
          </span>
        )}
      </div>
    </div>
  );
}

/** The scrolling element of the page, owned by the shell. `fills` is for a page that lays itself out to the full height and scrolls inside itself. */
export function PageScroller({ fills, children, className }: { readonly fills?: boolean; readonly children: ReactNode; readonly className?: string }) {
  const nav = useNav();
  const element = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);

  // Coming back to a page puts it where it was. Its content may still be loading, so keep trying for a moment.
  useLayoutEffect(() => {
    const main = element.current;
    if (!main || fills) return;
    const want = savedScroll(nav.key);
    main.scrollTop = want;
    setScrolled(main.scrollTop > 40);
    if (want <= 0) return;
    let frame = 0;
    const until = performance.now() + 2500;
    const stop = () => cancelAnimationFrame(frame);
    const tick = () => {
      if (Math.abs(main.scrollTop - want) > 2) main.scrollTop = want;
      if (Math.abs(main.scrollTop - want) > 2 && performance.now() < until) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // The reader's own scroll wins at once.
    main.addEventListener("wheel", stop, { once: true, passive: true });
    main.addEventListener("touchstart", stop, { once: true, passive: true });
    return () => {
      stop();
      main.removeEventListener("wheel", stop);
      main.removeEventListener("touchstart", stop);
    };
  }, [nav.key, fills]);

  useEffect(() => {
    const main = element.current;
    if (!main) return;
    const key = nav.key;
    const onScroll = () => {
      saveScroll(key, main.scrollTop);
      setScrolled(main.scrollTop > 40);
    };
    main.addEventListener("scroll", onScroll, { passive: true });
    const off = onScrollToTop(() => main.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
    return () => {
      main.removeEventListener("scroll", onScroll);
      off();
    };
  }, [nav.key]);

  return (
    <ScrolledContext.Provider value={scrolled}>
      <main ref={element} className={cn("relative min-h-0 flex-1", fills ? "flex flex-col" : "overflow-x-hidden overflow-y-auto overscroll-contain", className)}>
        {children}
      </main>
    </ScrolledContext.Provider>
  );
}
