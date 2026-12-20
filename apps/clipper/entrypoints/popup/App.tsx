/**
 * The popup. Pressing the toolbar button saves the page at once, as Pocket and Readwise do; the popup says how it
 * went, follows the fetching of its text while it is open, and offers what comes next: open it in Retold, undo, save only the selection, or follow the site.
 * When Retold is not open on this computer it says so, with Try again, and the port can be changed at its foot.
 */
import { ArrowUpRight, Check, Loader2, Quote, Rss, Settings, TriangleAlert, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { browser, type Browser } from "wxt/browser";

import { CannotSave, followable, look, NotRunning, openInRetold, portItem, savable, send, statusOf, type PageLook, type Saved, type SavedStatus } from "@/utils/retold";

type State =
  | { readonly kind: "saving"; readonly what: string }
  | { readonly kind: "done"; readonly saved: Saved }
  | { readonly kind: "undone" }
  | { readonly kind: "closed"; readonly message: string }
  | { readonly kind: "problem"; readonly message: string };

const R = "M12 8H34C46.5 8 54 14.8 54 24.5C54 31.6 50 36.6 43.5 38.8L56.5 56H42.5L31.5 40.8H25V56H12Z M25 19H33C38 19 41 21.3 41 24.9C41 28.5 38 30.8 33 30.8H25Z";

function Mark({ size = 26, sleepy = false }: { readonly size?: number; readonly sleepy?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="-2 0 68 64" aria-hidden="true" className={sleepy ? "mark sleepy" : "mark"}>
      <path d={R} fillRule="evenodd" fill="var(--echo)" transform="translate(5 3)" />
      <path d={R} fillRule="evenodd" fill="var(--pen)" />
    </svg>
  );
}

type SavedWork = Saved & { readonly kind: "saved" };

/**
 * How getting the text of what was saved is going, asked once a second until it is here or has failed. Null when
 * the app stops answering, so the popup never goes on saying that something is being done.
 */
function useProgress(saved: SavedWork | null): SavedStatus | null {
  const [status, setStatus] = useState<SavedStatus | null>(saved?.status ?? null);
  useEffect(() => {
    setStatus(saved?.status ?? null);
    if (!saved || (saved.status && saved.status.state !== "reading")) return;
    let over = false;
    let timer = 0;
    const ask = async () => {
      const next = await statusOf(saved.id);
      if (over) return;
      setStatus(next);
      if (next?.state === "reading") timer = window.setTimeout(() => void ask(), 1_000);
    };
    timer = window.setTimeout(() => void ask(), 700);
    return () => {
      over = true;
      window.clearTimeout(timer);
    };
  }, [saved]);
  return status;
}

const MAC = /Mac/.test(navigator.platform || navigator.userAgent);

export function App() {
  const [tab, setTab] = useState<Browser.tabs.Tab | null>(null);
  const [page, setPage] = useState<PageLook | null>(null);
  const [state, setState] = useState<State>({ kind: "saving", what: "Saving to Retold…" });
  const [more, setMore] = useState<State | null>(null);
  const [iconFailed, setIconFailed] = useState(false);
  const started = useRef(false);

  async function save(target: Browser.tabs.Tab): Promise<void> {
    setState({ kind: "saving", what: "Saving to Retold…" });
    try {
      if (!savable(target.url) || target.id === undefined) throw new CannotSave("This page can't be saved. Open an article, a post or a video, then press the button again.");
      const seen = /\.pdf(?:$|[?#])/i.test(target.url) ? null : await look(target.id);
      setPage(seen);
      const saved = seen ? await send({ action: "page", url: seen.url, title: seen.title, html: seen.html }) : await send({ action: "link", url: target.url, ...(target.title ? { title: target.title } : {}) });
      setState({ kind: "done", saved });
    } catch (error: unknown) {
      setState(error instanceof NotRunning ? { kind: "closed", message: error.message } : { kind: "problem", message: error instanceof Error ? error.message : "Retold could not save that." });
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void browser.tabs.query({ active: true, currentWindow: true }).then(([active]) => {
      if (!active) return;
      setTab(active);
      void save(active);
    });
  }, []);

  async function also(run: () => Promise<Saved>, what: string): Promise<void> {
    setMore({ kind: "saving", what });
    try {
      setMore({ kind: "done", saved: await run() });
    } catch (error: unknown) {
      setMore({ kind: "problem", message: error instanceof Error ? error.message : "That did not work." });
    }
  }

  async function undo(saved: Saved & { readonly kind: "saved" }): Promise<void> {
    if (!tab?.url) return;
    try {
      await send({ action: "remove", url: page?.url ?? tab.url, id: saved.id });
      setState({ kind: "undone" });
    } catch (error: unknown) {
      setState({ kind: "problem", message: error instanceof Error ? error.message : "It could not be taken back." });
    }
  }

  const status = useProgress(state.kind === "done" && state.saved.kind === "saved" ? state.saved : null);
  const host = tab?.url && /^https?:/.test(tab.url) ? new URL(tab.url).hostname.replace(/^www\./, "") : "";
  const title = page?.title || tab?.title || host || "This page";
  const selection = page?.selection ?? "";
  const canFollow = Boolean(tab?.url && savable(tab.url) && followable(tab.url, page?.hasFeed ?? false));
  const working = state.kind === "done";

  return (
    <main className="popup">
      <header className="bar">
        <Mark sleepy={state.kind === "closed"} />
        <span className="word">Retold</span>
        <span className={`status ${state.kind === "closed" ? "off" : "on"}`}>{state.kind === "closed" ? "Not open" : "On this computer"}</span>
      </header>

      {state.kind !== "closed" ? (
        <section className="page card">
          {tab?.favIconUrl && !iconFailed ? <img src={tab.favIconUrl} alt="" className="favicon" onError={() => setIconFailed(true)} /> : <span className="favicon blank">{(host[0] ?? "R").toUpperCase()}</span>}
          <span className="page-words">
            <span className="page-title">{title}</span>
            {host ? <span className="page-host">{host}</span> : null}
          </span>
        </section>
      ) : null}

      <Outcome state={state} status={status} onRetry={() => tab && void save(tab)} onOpen={(href) => void openInRetold(href).then(() => window.close())} onUndo={(saved) => void undo(saved)} />

      {working && (selection.length >= 20 || canFollow) ? (
        <section className="more">
          {selection.length >= 20 ? (
            <button type="button" className="row" disabled={more?.kind === "saving"} onClick={() => tab?.url && void also(() => send({ action: "selection", url: tab.url!, title, text: selection }), "Saving the selection…")}>
              <Quote className="icon" strokeWidth={2.25} />
              <span className="row-words">
                <span className="row-title">Save the selection</span>
                <span className="row-hint">"{selection.slice(0, 60)}{selection.length > 60 ? "…" : ""}"</span>
              </span>
            </button>
          ) : null}
          {canFollow ? (
            <button type="button" className="row" disabled={more?.kind === "saving"} onClick={() => tab?.url && void also(() => send({ action: "follow", url: tab.url! }), "Looking for its feed…")}>
              <Rss className="icon" strokeWidth={2.25} />
              <span className="row-words">
                <span className="row-title">Follow {host || "this site"}</span>
                <span className="row-hint">New posts join your daily issue</span>
              </span>
            </button>
          ) : null}
          {more ? <MoreLine state={more} onOpen={(href) => void openInRetold(href).then(() => window.close())} /> : null}
        </section>
      ) : null}

      <Footer />
    </main>
  );
}

function Outcome({ state, status, onRetry, onOpen, onUndo }: { readonly state: State; readonly status: SavedStatus | null; readonly onRetry: () => void; readonly onOpen: (href: string) => void; readonly onUndo: (saved: Saved & { readonly kind: "saved" }) => void }) {
  switch (state.kind) {
    case "saving":
      return (
        <section className="outcome" aria-live="polite">
          <span className="badge busy">
            <Loader2 className="spin" strokeWidth={2.75} />
          </span>
          <span className="outcome-words">
            <span className="outcome-title">{state.what}</span>
            <span className="outcome-hint">Sending the page as you see it</span>
          </span>
        </section>
      );
    case "done": {
      const saved = state.saved;
      if (saved.kind !== "saved") return null;
      const failed = status?.state === "failed";
      const reading = status?.state === "reading";
      const said = status ? `${status.detail}${reading && !/[.!?]$/.test(status.detail) ? "…" : ""}` : "Open it in Retold to see how it goes.";
      return (
        <>
          <section className="outcome" aria-live="polite">
            <span className={failed ? "badge warn" : "badge ok pop"}>{failed ? <TriangleAlert strokeWidth={2.5} /> : <Check strokeWidth={3.25} />}</span>
            <span className="outcome-words">
              <span className="outcome-title">{failed ? "Saved, but it couldn't be read" : saved.existing ? "Already in your Library" : "Saved to your Library"}</span>
              <span className="outcome-hint">
                {reading ? <Loader2 className="inline-icon spin" strokeWidth={3} /> : null}
                {said}
              </span>
            </span>
          </section>
          <div className="actions">
            {failed ? (
              <button type="button" className="btn btn-pen" onClick={onRetry}>
                Try again
              </button>
            ) : null}
            <button type="button" className={failed ? "link" : "btn btn-pen"} onClick={() => onOpen(saved.page)}>
              Open in Retold
              <ArrowUpRight className={failed ? "link-icon" : "btn-icon"} strokeWidth={2.75} />
            </button>
            {!saved.existing ? (
              <button type="button" className="link" onClick={() => onUndo(saved)}>
                <Undo2 className="link-icon" strokeWidth={2.5} />
                Undo
              </button>
            ) : null}
          </div>
        </>
      );
    }
    case "undone":
      return (
        <section className="outcome" aria-live="polite">
          <span className="badge quiet">
            <Undo2 strokeWidth={2.5} />
          </span>
          <span className="outcome-words">
            <span className="outcome-title">Taken back</span>
            <span className="outcome-hint">It is no longer in your Library.</span>
          </span>
        </section>
      );
    case "closed":
      return (
        <section className="asleep">
          <Mark size={56} sleepy />
          <span className="asleep-title">Retold isn't open</span>
          <span className="asleep-hint">The clipper saves to the Retold app on this computer. Open it, then try again.</span>
          <button type="button" className="btn btn-pen" onClick={onRetry}>
            Try again
          </button>
        </section>
      );
    case "problem":
      return (
        <section className="outcome" aria-live="polite">
          <span className="badge warn">
            <TriangleAlert strokeWidth={2.5} />
          </span>
          <span className="outcome-words">
            <span className="outcome-title">Couldn't save this</span>
            <span className="outcome-hint">{state.message}</span>
          </span>
        </section>
      );
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}

function MoreLine({ state, onOpen }: { readonly state: State; readonly onOpen: (href: string) => void }) {
  if (state.kind === "saving") return <p className="more-line">{state.what}</p>;
  if (state.kind === "problem" || state.kind === "closed") return <p className="more-line warn-text">{state.message}</p>;
  if (state.kind !== "done") return null;
  const saved = state.saved;
  const said = saved.kind === "followed" ? `Following ${saved.name}.` : saved.kind === "saved" ? "The selection is in your Library." : "";
  return (
    <p className="more-line">
      <Check className="inline-icon" strokeWidth={3} />
      {said}
      {"page" in saved ? (
        <button type="button" className="link small" onClick={() => onOpen(saved.page)}>
          Open
        </button>
      ) : null}
    </p>
  );
}

function Footer() {
  const [editing, setEditing] = useState(false);
  const [port, setPort] = useState(4173);
  useEffect(() => {
    void portItem.getValue().then(setPort);
  }, []);
  return (
    <footer className="foot">
      {editing ? (
        <form
          className="port"
          onSubmit={(event) => {
            event.preventDefault();
            if (port >= 1 && port <= 65535) void portItem.setValue(port).then(() => setEditing(false));
          }}
        >
          <label htmlFor="port">Retold's port</label>
          <input id="port" type="number" min={1} max={65535} value={port} onChange={(event) => setPort(Number(event.target.value))} autoFocus />
          <button type="submit" className="link small">
            Save
          </button>
        </form>
      ) : (
        <>
          <span>
            <kbd>{MAC ? "⌥ R" : "Alt R"}</kbd> saves without opening this
          </span>
          <button type="button" className="gear" aria-label="Change the port Retold uses" title="Change the port Retold uses" onClick={() => setEditing(true)}>
            <Settings strokeWidth={2.25} />
          </button>
        </>
      )}
    </footer>
  );
}
