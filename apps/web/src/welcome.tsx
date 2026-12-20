/**
 * Welcome: the onboarding, as a full screen over the app. Two flows share it.
 *
 *   tour     how the app works, in five steps: what it is, following sites, bringing in a book or a link,
 *            playing and liking, and the agent. It opens by itself the first time the app is opened, and
 *            Settings offers it again.
 *   clipper  the browser clipper: add it, pin it, save with a shortcut, and where saved pages go. The clipper
 *            is not published yet, so its first step says so and goes on; CLIPPER_URLS takes its addresses.
 *
 * Each step is a scene that plays on a loop, a title, one or two sentences and the buttons. The bar at the top
 * has the mark and Back at the left, a dash for each step in the middle, and Skip at the right. Escape skips,
 * the arrow keys move. A scene rests on its last frame when the system asks for reduced motion.
 *
 *   openWelcome("tour")   openWelcome("clipper")   <Welcome /> is mounted once by the shell.
 */
import { ArrowUpRight, Check, ChevronLeft, Heart, Pin, Play, Puzzle, X } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { openAdd } from "@/add-sheet";
import { SystemStatusNote, useSystemStatus } from "@/components/system-status";
import { Agent, Cover, Mark } from "@/ui";
import { cn } from "cn";

export type WelcomeFlow = "tour" | "clipper";

const SEEN_KEY = "hello.welcomed";

/** Where the clipper is published for each browser. Empty until it is. */
export const CLIPPER_URLS: Partial<Record<Browser, string>> = {};

let current: WelcomeFlow | null = null;
const listeners = new Set<() => void>();

function put(next: WelcomeFlow | null): void {
  current = next;
  for (const listener of listeners) listener();
}

export function openWelcome(flow: WelcomeFlow): void {
  put(flow);
}

/** The tour opens by itself once: the first time the app is opened in this browser. */
export function welcomeOnFirstRun(): void {
  try {
    if (localStorage.getItem(SEEN_KEY)) return;
  } catch {
    return;
  }
  put("tour");
}

function done(): void {
  try {
    localStorage.setItem(SEEN_KEY, String(Date.now()));
  } catch {
    // Shown again next time, then.
  }
  put(null);
}

type Browser = "Firefox" | "Chrome" | "Safari" | "Edge" | "Arc";

function browserName(): Browser {
  const agent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/Firefox\//.test(agent)) return "Firefox";
  if (/Edg\//.test(agent)) return "Edge";
  if (/Arc\//.test(agent)) return "Arc";
  if (/Chrome\//.test(agent)) return "Chrome";
  if (/Safari\//.test(agent)) return "Safari";
  return "Chrome";
}

const STORE_HOST: Record<Browser, string> = {
  Firefox: "addons.mozilla.org",
  Chrome: "chromewebstore.google.com",
  Arc: "chromewebstore.google.com",
  Edge: "microsoftedge.microsoft.com",
  Safari: "apps.apple.com",
};

function isMac(): boolean {
  return typeof navigator !== "undefined" && /Mac/.test(navigator.platform || navigator.userAgent);
}

interface Step {
  readonly key: string;
  readonly scene: ReactNode;
  readonly title: string;
  readonly text: ReactNode;
  readonly primary: { readonly label: string; readonly icon?: ReactNode; readonly disabled?: boolean; readonly run?: () => void };
  readonly secondary?: { readonly label: string; readonly run?: () => void };
  readonly note?: string;
}

export function Welcome() {
  const flow = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => null,
  );
  return flow ? createPortal(<Flow key={flow} flow={flow} />, document.body) : null;
}

function Flow({ flow }: { readonly flow: WelcomeFlow }) {
  const [at, setAt] = useState(0);
  const status = useSystemStatus();
  const steps = flow === "tour" ? tourSteps() : clipperSteps();
  const step = steps[at] ?? steps[0]!;
  const last = at === steps.length - 1;
  const next = useCallback(() => (at < steps.length - 1 ? setAt(at + 1) : done()), [at, steps.length]);
  const back = useCallback(() => setAt((value) => Math.max(0, value - 1)), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === "Escape") done();
      else if (event.key === "ArrowRight") next();
      else if (event.key === "ArrowLeft") back();
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [next, back]);

  return (
    <div role="dialog" aria-modal="true" aria-label={flow === "tour" ? "Welcome to Retold" : "The Retold clipper"} data-ui="welcome" className="fixed inset-0 z-[95] flex flex-col overflow-y-auto bg-background text-foreground motion-safe:animate-[fade-in_180ms_ease-out]">
      <header className="sticky top-0 z-10 grid h-16 shrink-0 grid-cols-[1fr_auto_1fr] items-center bg-background/90 px-4 backdrop-blur md:px-6">
        <div className="flex items-center gap-2">
          <Mark size={28} />
          {at > 0 ? (
            <button type="button" className="ml-2 inline-flex h-10 items-center gap-1 rounded-full pr-3 pl-1.5 text-sm font-bold text-muted-foreground hover:bg-muted hover:text-foreground" onClick={back}>
              <ChevronLeft className="size-5" strokeWidth={2.5} aria-hidden />
              <span className="sr-only sm:not-sr-only">Back</span>
            </button>
          ) : null}
        </div>
        <ol className="flex items-center gap-1.5" aria-label={`Step ${at + 1} of ${steps.length}`}>
          {steps.map((item, index) => (
            <li key={item.key}>
              <button
                type="button"
                aria-label={`Step ${index + 1}`}
                aria-current={index === at ? "step" : undefined}
                className={cn("block h-1.5 rounded-full transition-[width,background-color] duration-300 motion-reduce:transition-none", index === at ? "w-10 bg-pen" : index < at ? "w-6 bg-foreground/45" : "w-6 bg-foreground/15")}
                onClick={() => setAt(index)}
              />
            </li>
          ))}
        </ol>
        <div className="flex justify-end">
          {!last ? (
            <button type="button" className="h-10 rounded-full px-3 text-sm font-bold text-muted-foreground hover:bg-muted hover:text-foreground" onClick={done}>
              Skip
            </button>
          ) : (
            <button type="button" aria-label="Close" className="grid size-10 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground" onClick={done}>
              <X className="size-5" />
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-7 px-5 pt-4 pb-10 md:pt-8">
        <div key={step.key} className="wl-scene card-line aspect-[4/3] w-full bg-muted/60 motion-safe:animate-[fade-in_220ms_ease-out] sm:aspect-[16/9]" aria-hidden>
          {step.scene}
        </div>
        <div key={`${step.key}-words`} className="flex flex-col gap-3 motion-safe:animate-[fade-in_260ms_ease-out]">
          <h1 className="font-heading text-[1.875rem] leading-[1.05] font-extrabold tracking-tight md:text-[2.375rem]">{step.title}</h1>
          <p className="max-w-[36rem] text-[1.0625rem] leading-relaxed text-muted-foreground">{step.text}</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <button
            type="button"
            autoFocus
            disabled={step.primary.disabled}
            className="btn btn-pen lip h-12 px-6 text-[0.875rem] disabled:opacity-50"
            onClick={() => {
              if (step.primary.run) step.primary.run();
              else next();
            }}
          >
            {step.primary.label}
            {step.primary.icon}
          </button>
          {step.secondary ? (
            <button
              type="button"
              className="h-12 rounded-full px-2 text-[0.9375rem] font-bold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              onClick={() => {
                if (step.secondary?.run) step.secondary.run();
                else next();
              }}
            >
              {step.secondary.label}
            </button>
          ) : null}
        </div>
        {step.note ? <p className="-mt-3 text-sm text-muted-foreground">{step.note}</p> : null}
        {/* The first start downloads the voice while the tour is open, so the tour says how far it has got. */}
        <SystemStatusNote status={status} className="mx-0 my-0" />
      </main>
    </div>
  );
}

function tourSteps(): Step[] {
  return [
    {
      key: "intro",
      scene: <IntroScene />,
      title: "Everything you read, told aloud",
      text: "Retold turns the sites you follow, the books you bring in and the links you save into something to listen to. Here is how, in four steps.",
      primary: { label: "Show me" },
      secondary: { label: "I know my way around", run: done },
    },
    {
      key: "follow",
      scene: <FollowScene />,
      title: "Follow a site, get a daily issue",
      text: "Paste any site's address into Add. Each morning its new posts are written into today's issue, told for the ear, a few minutes each.",
      primary: { label: "Continue" },
    },
    {
      key: "book",
      scene: <BookScene />,
      title: "Bring in a book or a link",
      text: "Add a PDF, an EPUB, an article or a YouTube video. It is cut into stories by idea, and you can start listening in a minute or two, while the rest is written.",
      primary: { label: "Continue" },
    },
    {
      key: "play",
      scene: <PlayScene />,
      title: "Press play. Like what you love",
      text: "Everything is a playlist. Press any row and it plays, with what follows lined up after it. The heart keeps a track in Liked, and the queue shows what is next.",
      primary: { label: "Continue" },
    },
    {
      key: "agent",
      scene: <AgentScene />,
      title: "Or just ask",
      text: "Tell the agent what you want to hear. It finds and follows sites, writes a series that teaches a subject, builds playlists, and changes how stories are told.",
      primary: { label: "Start listening", run: done },
      secondary: {
        label: "Add your first site",
        run: () => {
          done();
          openAdd();
        },
      },
    },
  ];
}

function clipperSteps(): Step[] {
  const browser = browserName();
  const url = CLIPPER_URLS[browser];
  const keys = isMac() ? "⌥ R" : "Alt+R";
  return [
    {
      key: "store",
      scene: <StoreScene browser={browser} />,
      title: `Add Retold to ${browser}`,
      text: "Save any article, newsletter or thread to your Library in one click, without leaving the page. It is ready to hear by the time you are.",
      primary: url ? { label: `Add to ${browser}`, icon: <ArrowUpRight className="size-4" strokeWidth={2.75} />, run: () => window.open(url, "_blank", "noopener") } : { label: "Coming soon", disabled: true },
      secondary: { label: url ? "I've installed it" : "See how it will work" },
      ...(url ? {} : { note: "The clipper is on its way. These steps show how it will work." }),
    },
    {
      key: "pin",
      scene: <PinScene browser={browser} />,
      title: "Pin it to your toolbar",
      text: "Open the puzzle-piece menu in the toolbar and press the pin beside Retold, so saving is always one click away.",
      primary: { label: "I've pinned it" },
    },
    {
      key: "keys",
      scene: <ShortcutScene mac={isMac()} />,
      title: "Save with a shortcut",
      text: (
        <>
          On any page, press <Kbd>{keys}</Kbd> to save it to your Library.
        </>
      ),
      primary: { label: "Continue" },
      note: "You can change it in your browser's extension shortcuts.",
    },
    {
      key: "library",
      scene: <SavedScene />,
      title: "It waits in your Library",
      text: "A saved page joins your Library, ready to hear in its own words. Press Retell to have it told as stories, or like it for later.",
      primary: { label: "Done", run: done },
    },
  ];
}

function Kbd({ children }: { readonly children: ReactNode }) {
  return <kbd className="mx-0.5 inline-block rounded-md border-2 border-line bg-card px-1.5 py-0.5 font-sans text-[0.875em] font-bold text-foreground shadow-[0_2px_0_var(--line)]">{children}</kbd>;
}

/* ------------------------------------------------------------------ scenes */

const anim = (name: string, delay = 0, extra: CSSProperties = {}): CSSProperties => ({ animationName: name, animationDelay: `${delay}s`, ...extra });

/** The pointer, moved along one of the paths in index.css. */
function Pointer({ path }: { readonly path: string }) {
  return (
    <svg data-wl viewBox="0 0 24 24" className="absolute z-20 size-7 drop-shadow-[2px_3px_0_rgba(0,0,0,0.25)] motion-reduce:hidden" style={anim(path)}>
      <path d="M4 2.5 19.5 12l-6.8 1.6L9.6 20.4z" fill="var(--foreground)" stroke="var(--background)" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

function Line({ width, className }: { readonly width: string; readonly className?: string }) {
  return <span className={cn("block h-2 rounded-full bg-foreground/15", className)} style={{ width }} />;
}

function IntroScene() {
  return (
    <div className="absolute inset-0 grid grid-cols-[1fr_auto_1fr] items-center gap-4 px-[8%]">
      <div className="card-line flex flex-col gap-2.5 p-4">
        <span className="block h-2.5 w-3/4 rounded-full bg-foreground/35" />
        {["100%", "92%", "96%", "70%", "88%"].map((width, index) => (
          <span key={width + index} data-wl className="block" style={anim("wl-print", index * 0.18)}>
            <Line width={width} />
          </span>
        ))}
      </div>
      <Mark size={64} breathe />
      <div className="flex flex-col items-center gap-3">
        <div className="flex h-24 items-end gap-1.5">
          {[0.6, 0.9, 0.5, 1, 0.7, 0.85, 0.45].map((height, index) => (
            <i key={index} data-wl className="block w-3 origin-bottom rounded-full bg-pen" style={{ height: `${height * 100}%`, ...anim("wl-sound", index * 0.12, { animationDuration: "1.1s", animationTimingFunction: "ease-in-out" }) }} />
          ))}
        </div>
        <Agent who="reader" mood="working" size={52} />
      </div>
    </div>
  );
}

function FollowScene() {
  const feeds = ["Stratechery", "The Verge", "Noahpinion"];
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-[8%]">
      <div className="flex gap-6">
        {feeds.map((name, index) => (
          <div key={name} data-wl className="flex flex-col items-center gap-1" style={anim("wl-drop", index * 0.3)}>
            <Cover title={name} kind="feed" size={40} className="rounded-xl" />
            <span className="text-[0.6875rem] font-bold text-muted-foreground">{name}</span>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-4">
        <div data-wl style={anim("wl-beat", 0.4)}>
          <Cover title="December 18" kind="issue" figure="18" size={96} />
        </div>
        <div className="flex w-48 flex-col gap-2 sm:w-60">
          {["Apple's quiet AI bet", "Phones, priced in tariffs", "Why rates did not move"].map((title, index) => (
            <div key={title} data-wl className="card-line flex items-center gap-2 px-2.5 py-1.5" style={anim("wl-rise", 1 + index * 0.35)}>
              <span className="grid size-5 shrink-0 place-items-center rounded-full bg-pen text-on-pen">
                <Play className="size-2.5 fill-current" />
              </span>
              <span className="truncate text-xs font-bold">{title}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function BookScene() {
  const stories = ["A shop in Aden", "The first mill", "Licence Raj", "The polyester bet"];
  return (
    <div className="absolute inset-0 grid grid-cols-[auto_1fr] items-center gap-6 px-[8%]">
      <div className="relative">
        <Cover title="The Polyester Prince" kind="book" size={96} className="rounded-2xl" />
        <Agent who="cutter" mood="working" size={44} className="absolute -right-5 -bottom-4" />
      </div>
      <div className="flex flex-col gap-2">
        {stories.map((title, index) => (
          <div key={title} data-wl className="card-line flex items-center gap-2.5 px-3 py-1.5" style={anim("wl-rise", 0.3 + index * 0.45)}>
            <span className="w-4 text-right font-heading text-sm font-extrabold text-muted-foreground">{index + 1}</span>
            <span className="min-w-0 flex-1 truncate text-xs font-bold sm:text-sm">{title}</span>
            <span className="text-[0.6875rem] text-muted-foreground tabular-nums">{4 + index} min</span>
          </div>
        ))}
        <div className="mt-1 flex items-center gap-2">
          <span className="relative h-2 flex-1 overflow-hidden rounded-full bg-foreground/10">
            <span data-wl className="absolute inset-0 origin-left rounded-full bg-pen" style={anim("wl-fill")} />
          </span>
          <span className="text-[0.6875rem] font-bold text-muted-foreground">Retelling</span>
        </div>
      </div>
    </div>
  );
}

function PlayScene() {
  const rows = ["Why rates did not move", "A shop in Aden", "The quiet AI bet"];
  return (
    <div className="absolute inset-0">
      <div className="flex flex-col gap-1 px-[7%] pt-[6%]">
        {rows.map((title, index) => (
          <div key={title} className="flex items-center gap-3 rounded-xl px-2 py-2">
            <Cover title={title} kind="article" size={28} />
            <span data-wl className={cn("min-w-0 flex-1 truncate text-sm font-bold", index === 0 && "text-pen-ink")} style={index === 0 ? anim("wl-now") : undefined}>
              {title}
            </span>
            <span className="grid size-8 place-items-center rounded-full border-2 border-line bg-card">
              <Play className="size-3 fill-current" />
            </span>
          </div>
        ))}
      </div>
      <div data-wl className="absolute inset-x-[5%] bottom-[5%] z-10 flex items-center gap-3 rounded-2xl border-2 border-line bg-card px-3 py-2 shadow-[3px_3px_0_var(--line)]" style={anim("wl-player")}>
        <Cover title={rows[0]!} kind="article" size={28} />
        <span className="min-w-0 flex-1 truncate pr-[18%] text-xs font-extrabold">{rows[0]}</span>
        {/* The heart sits at a fixed place in the scene, where the pointer goes to press it. */}
        <Heart data-wl className="absolute top-1/2 left-[80%] size-5 -translate-x-1/2 -translate-y-1/2 fill-pen text-pen-ink" strokeWidth={2.25} style={{ ...anim("wl-heart"), left: "83%" }} />
        <span className="ml-auto grid size-8 place-items-center rounded-full bg-pen text-on-pen shadow-[2px_2px_0_var(--echo)]">
          <span className="flex gap-0.5">
            <i className="block h-3 w-1 rounded-sm bg-current" />
            <i className="block h-3 w-1 rounded-sm bg-current" />
          </span>
        </span>
      </div>
      <div data-wl className="absolute bottom-[26%] left-1/2 z-10 -translate-x-1/2 rounded-full bg-foreground px-3 py-1.5 text-xs font-bold whitespace-nowrap text-background" style={anim("wl-later")}>
        Added to Liked.
      </div>
      <Pointer path="wl-pointer-play" />
    </div>
  );
}

function AgentScene() {
  return (
    <div className="absolute inset-0 flex flex-col justify-center gap-3 px-[8%]">
      <div className="flex justify-end">
        <p data-wl className="chosen rounded-2xl rounded-br-md border-2 px-3.5 py-2 text-sm font-bold" style={anim("wl-type")}>
          Follow the best sources on climate
        </p>
      </div>
      <div className="flex items-start gap-2.5">
        <Agent who="editor" mood="happy" size={40} className="shrink-0" />
        <div className="flex flex-col gap-2">
          <p data-wl className="card-line px-3.5 py-2 text-sm" style={anim("wl-late")}>
            I followed three sites on climate. Their stories join tomorrow's issue.
          </p>
          <div className="flex flex-wrap gap-2">
            {["Carbon Brief", "Heatmap", "Inside Climate News"].map((name) => (
              <span key={name} data-wl className="inline-flex items-center gap-1.5 rounded-full border-2 border-line bg-card px-2.5 py-1 text-[0.6875rem] font-bold" style={anim("wl-later")}>
                <Check className="size-3 text-pen-ink" strokeWidth={3} />
                Followed {name}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A browser window, drawn plainly, for the clipper's scenes. */
function BrowserFrame({ host, children, toolbar }: { readonly host: string; readonly children: ReactNode; readonly toolbar?: ReactNode }) {
  return (
    <div className="absolute inset-x-[6%] top-[9%] bottom-0 flex flex-col overflow-visible rounded-t-2xl border-2 border-b-0 border-line bg-card">
      <div className="flex h-11 shrink-0 items-center gap-3 border-b-2 border-line px-3">
        <span className="flex gap-1.5">
          <i className="size-2.5 rounded-full bg-foreground/20" />
          <i className="size-2.5 rounded-full bg-foreground/20" />
          <i className="size-2.5 rounded-full bg-foreground/20" />
        </span>
        <span className="flex h-7 min-w-0 flex-1 items-center rounded-lg bg-muted px-3 text-xs text-muted-foreground">
          <span className="truncate">{host}</span>
        </span>
        {toolbar ?? <Puzzle className="size-4 text-muted-foreground" />}
      </div>
      <div className="relative min-h-0 flex-1">{children}</div>
    </div>
  );
}

function StoreScene({ browser }: { readonly browser: Browser }) {
  return (
    <>
      <BrowserFrame host={STORE_HOST[browser]}>
        <div className="flex items-center gap-4 p-[6%]">
          <span className="grid size-14 shrink-0 place-items-center rounded-2xl border-2 border-line bg-background">
            <Mark size={34} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-heading text-lg font-extrabold">Retold</span>
            <span className="truncate text-xs text-muted-foreground">Save anything to listen to later</span>
          </span>
          <span className="relative">
            <span data-wl className="btn btn-pen h-9 px-4 text-[0.6875rem] opacity-0" style={anim("wl-early-out")}>
              Add to {browser}
            </span>
            <span data-wl className="btn btn-line absolute inset-0 h-9 px-4 text-[0.6875rem]" style={anim("wl-late")}>
              <Check className="size-3.5" strokeWidth={3} />
              Added
            </span>
          </span>
        </div>
      </BrowserFrame>
      <Pointer path="wl-pointer-store" />
    </>
  );
}

function PinScene({ browser }: { readonly browser: Browser }) {
  return (
    <>
      <BrowserFrame
        host={`an article you are reading in ${browser}`}
        toolbar={
          <span className="flex items-center gap-2">
            <span data-wl className="grid size-6 place-items-center" style={anim("wl-pinned")}>
              <Mark size={18} />
            </span>
            <span className="grid size-7 place-items-center rounded-md bg-muted">
              <Puzzle className="size-4 text-muted-foreground" />
            </span>
          </span>
        }
      >
        <div className="flex flex-col gap-2.5 p-[6%]">
          <span className="block h-3 w-1/2 rounded-full bg-foreground/30" />
          <Line width="90%" />
          <Line width="84%" />
          <Line width="88%" />
          <Line width="60%" />
        </div>
        <div data-wl className="absolute top-1 right-2 w-[46%] rounded-xl border-2 border-line bg-popover p-2 shadow-[3px_3px_0_var(--line)]" style={anim("wl-menu")}>
          <p className="px-2 pt-0.5 pb-1.5 text-[0.6875rem] font-bold text-muted-foreground">Extensions</p>
          <div className="flex items-center gap-2 rounded-lg bg-muted px-2 py-1.5">
            <Mark size={16} />
            <span className="flex-1 text-xs font-bold">Retold</span>
            <Pin className="size-3.5 text-pen-ink" strokeWidth={2.5} />
          </div>
          <div className="flex items-center gap-2 px-2 py-1.5">
            <span className="size-4 rounded bg-foreground/15" />
            <Line width="45%" />
          </div>
        </div>
      </BrowserFrame>
      <Pointer path="wl-pointer-pin" />
    </>
  );
}

function ShortcutScene({ mac }: { readonly mac: boolean }) {
  const cap = "grid h-16 place-items-center rounded-2xl border-2 border-line bg-card font-heading text-2xl font-extrabold";
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-6">
      <div data-wl className="inline-flex items-center gap-2 rounded-full border-2 border-line bg-card px-4 py-2 text-sm font-bold shadow-[3px_3px_0_var(--line)]" style={anim("wl-late")}>
        <span className="grid size-5 place-items-center rounded-full bg-pen text-on-pen">
          <Check className="size-3" strokeWidth={3.5} />
        </span>
        Saved to Retold
      </div>
      <div className="flex items-end gap-3">
        <span data-wl className={cn(cap, "w-24 items-end justify-start p-2.5 text-base")} style={anim("wl-key", 0, { animationTimingFunction: "ease-out" })}>
          {mac ? "⌥ option" : "Alt"}
        </span>
        <span data-wl className={cn(cap, "w-16")} style={anim("wl-key", 0.12, { animationTimingFunction: "ease-out" })}>
          R
        </span>
      </div>
    </div>
  );
}

function SavedScene() {
  return (
    <div className="absolute inset-0 grid grid-cols-2 items-center gap-6 px-[7%]">
      <div data-wl className="card-line flex flex-col gap-2 p-4" style={anim("wl-fly")}>
        <span className="block h-3 w-4/5 rounded-full bg-foreground/35" />
        <Line width="100%" />
        <Line width="92%" />
        <Line width="70%" />
      </div>
      <div className="flex flex-col gap-2">
        {["Superlinear Returns", "The Polyester Prince"].map((title) => (
          <div key={title} className="card-line flex items-center gap-2.5 px-2.5 py-2">
            <Cover title={title} kind="article" size={28} />
            <span className="min-w-0 truncate text-xs font-bold">{title}</span>
          </div>
        ))}
        <div data-wl className="card-line flex items-center gap-2.5 px-2.5 py-2" style={anim("wl-late")}>
          <Cover title="How to Do Great Work" kind="article" size={28} />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-xs font-bold">How to Do Great Work</span>
            <span className="relative h-3.5 text-[0.625rem] text-muted-foreground">
              <span data-wl className="absolute inset-0 whitespace-nowrap opacity-0" style={anim("wl-late-out")}>
                Cutting into stories…
              </span>
              <span data-wl className="absolute inset-0 font-bold whitespace-nowrap text-pen-ink" style={anim("wl-later")}>
                Ready · 15 stories
              </span>
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
