/**
 * Add: the one way anything new comes into the app. It is a sheet with one box and three other choices.
 *
 *   openAdd()                    open it from anywhere (the + on Home and Library, the rail on a wide screen).
 *   openAdd({ file })            start with a file already chosen, as when one is dropped on Library.
 *   <AddSheet onChanged={…} />   mounted once, in the shell. onChanged is called after anything was added.
 *
 * The box takes any address. A site's front page is followed as a feed; a page, a video or a PDF is added
 * once to the library. The line that says what happened offers the other reading as one press.
 */
import { FileUp, ListMusic, Rss, Sparkles, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";

import { EDITOR_DRAFT_KEY } from "@/components/chat/composer";
import { followAddress, importOpml } from "@/issue";
import { addAddress, type WorkSummary } from "@/library";
import { createList } from "@/lists";
import { navigate } from "@/router";
import { ActionSheet, InlineNotice, ProgressBar, say } from "@/ui";

interface AddState {
  readonly open: boolean;
  readonly file?: File;
  readonly mode?: "playlist";
}

let state: AddState = { open: false };
const listeners = new Set<() => void>();

function set(next: AddState): void {
  state = next;
  for (const listener of listeners) listener();
}

export function openAdd(options: { readonly file?: File; readonly mode?: "playlist" } = {}): void {
  set({ open: true, ...options });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const ACCEPTED_FILES = ".pdf,.epub,.docx,.txt,.md,.html,.htm,.csv,.opml";

/**
 * An export from another app: a CSV of saved links (Pocket, Instapaper, Readwise, Matter, Omnivore) or an OPML
 * list of feeds. Says in one sentence what came in.
 */
export async function importExport(file: File): Promise<string> {
  const text = await file.text();
  if (/\.opml$/i.test(file.name) || /<opml[\s>]/i.test(text.slice(0, 2000))) {
    const result = await importOpml(text);
    const added = result.added.length;
    return added > 0 ? `Following ${added} ${added === 1 ? "feed" : "feeds"} from ${file.name}.` : "You already follow every feed in that file.";
  }
  const response = await fetch("/api/library/import", { method: "POST", headers: { "content-type": "text/plain" }, body: text });
  const body = (await response.json().catch(() => null)) as { added?: number; already?: number; left?: number; error?: string } | null;
  if (!response.ok || !body) throw new Error(body?.error ?? "That file could not be imported.");
  const parts = [body.added ? `Added ${body.added} ${body.added === 1 ? "link" : "links"} to your library` : "Nothing new to add"];
  if (body.already) parts.push(`${body.already} were already here`);
  if (body.left) parts.push(`${body.left} more were left out, so your library is not filled at once; import again for the next ${Math.min(25, body.left)}`);
  return `${parts.join(". ")}.`;
}
const FILE_LIMIT = 80_000_000;

/** A file sent with its real progress. fetch cannot say how much has gone; XMLHttpRequest can. */
export function uploadWork(file: File, onProgress: (fraction: number) => void): Promise<WorkSummary> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/library");
    request.setRequestHeader("content-type", "application/octet-stream");
    request.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    request.onerror = () => reject(new Error("The file could not be sent. Check that the app is still running."));
    request.onload = () => {
      let body: { work?: WorkSummary; error?: string } = {};
      try {
        body = JSON.parse(request.responseText) as typeof body;
      } catch {
        // Handled below as a failure with no message.
      }
      if (request.status >= 200 && request.status < 300 && body.work) resolve(body.work);
      else reject(new Error(body.error ?? "That file could not be read."));
    };
    request.send(file);
  });
}

/** True for an address that names a whole site or a feed, as opposed to one page of it. */
export function looksLikeSite(input: string): boolean {
  const text = input.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return false;
  }
  if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$/i.test(url.hostname)) return false;
  const path = url.pathname.replace(/\/+$/, "");
  if (path === "") return true;
  if (/\.(pdf|epub|docx?|txt|md|html?)$/i.test(path)) return false;
  if (/(^|\/)(feed|rss|atom)(\.xml)?$|\.(xml|rss|atom)$|\/feeds?\//i.test(path)) return true;
  return path.split("/").filter(Boolean).length === 1 && !/\d{4}|-.*-/.test(path);
}

type Outcome =
  | { readonly kind: "followed"; readonly id: string; readonly name: string; readonly address: string }
  | { readonly kind: "problem"; readonly text: string; readonly other?: { readonly label: string; readonly run: () => void } };

export function AddSheet({ onChanged }: { readonly onChanged: () => void }) {
  const current = useSyncExternalStore(subscribe, () => state);
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const picker = useRef<HTMLInputElement>(null);

  function close(): void {
    set({ open: false });
  }

  useEffect(() => {
    if (!current.open) {
      setAddress("");
      setBusy(null);
      setSent(null);
      setOutcome(null);
      setNaming(false);
      setName("");
      return;
    }
    if (current.mode === "playlist") setNaming(true);
    if (current.file) upload(current.file);
    // Only when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.open]);

  function fail(caught: unknown, fallback: string, other?: { readonly label: string; readonly run: () => void }): void {
    setBusy(null);
    setSent(null);
    setOutcome({ kind: "problem", text: caught instanceof Error && caught.message ? caught.message : fallback, ...(other ? { other } : {}) });
  }

  function addOnce(input: string, offerFollow: boolean): void {
    setBusy("Fetching it…");
    setOutcome(null);
    addAddress(input)
      .then((work) => {
        onChanged();
        close();
        navigate(`/library/${work.id}`);
      })
      .catch((caught: unknown) => fail(caught, "That address could not be read.", offerFollow ? { label: "Follow the site instead", run: () => follow(input, false) } : undefined));
  }

  function follow(input: string, offerOnce: boolean): void {
    setBusy("Looking for its feed…");
    setOutcome(null);
    followAddress(input)
      .then((feed) => {
        onChanged();
        setBusy(null);
        setAddress("");
        setOutcome({ kind: "followed", id: feed.id, name: feed.name, address: input });
      })
      .catch((caught: unknown) => fail(caught, "No feed was found at that address.", offerOnce ? { label: "Add that page once instead", run: () => addOnce(input, false) } : undefined));
  }

  function submit(event: FormEvent): void {
    event.preventDefault();
    const input = address.trim();
    if (!input || busy) return;
    if (looksLikeSite(input)) follow(input, true);
    else addOnce(input, true);
  }

  function upload(file: File): void {
    if (/\.(csv|opml)$/i.test(file.name)) {
      setOutcome(null);
      setBusy(`Importing ${file.name}…`);
      importExport(file)
        .then((said) => {
          onChanged();
          window.dispatchEvent(new Event("hello:library"));
          close();
          say(said, "/library");
        })
        .catch((caught: unknown) => fail(caught, "That file could not be imported."));
      return;
    }
    if (file.size > FILE_LIMIT) {
      setOutcome({ kind: "problem", text: "That file is larger than 80 MB, which is the most this app takes." });
      return;
    }
    setOutcome(null);
    setBusy(`Sending ${file.name}`);
    setSent(0);
    uploadWork(file, setSent)
      .then((work) => {
        onChanged();
        close();
        navigate(`/library/${work.id}`);
      })
      .catch((caught: unknown) => fail(caught, "That file could not be read."));
  }

  function makeList(event: FormEvent): void {
    event.preventDefault();
    const title = name.trim();
    if (!title || busy) return;
    setBusy("Making it…");
    createList(title)
      .then((list) => {
        onChanged();
        close();
        navigate(`/list/${list.id}`);
      })
      .catch((caught: unknown) => fail(caught, "The playlist could not be made."));
  }

  function askAgent(): void {
    try {
      sessionStorage.setItem(EDITOR_DRAFT_KEY, "Make me a playlist that teaches ");
    } catch {
      // The box opens empty.
    }
    close();
    navigate("/editor");
  }

  return (
    <ActionSheet open={current.open} onClose={close} title={naming ? "New playlist" : "Add to your library"}>
      <div className="flex flex-col gap-3 px-4 pt-1 pb-4">
        {naming ? (
          <form className="flex flex-col gap-2" onSubmit={makeList}>
            <label htmlFor="add-list-name" className="t-meta">
              Name the playlist. You fill it from any row's menu, or ask the agent to.
            </label>
            <input id="add-list-name" autoFocus value={name} disabled={busy !== null} placeholder="Playlist name" className="h-12 w-full rounded-xl border border-rule bg-background px-3.5 text-base outline-none focus-visible:border-foreground" onChange={(event) => setName(event.target.value)} />
            <div className="flex gap-2">
              <button type="submit" disabled={!name.trim() || busy !== null} className="btn btn-pen lip h-11 flex-1 disabled:opacity-40">
                {busy ?? "Create playlist"}
              </button>
              <button type="button" className="h-11 rounded-full px-4 text-sm font-semibold" onClick={() => (current.mode === "playlist" ? close() : setNaming(false))}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <>
            <form className="flex flex-col gap-2" onSubmit={submit}>
              <label htmlFor="add-address" className="t-meta">
                Paste an address. A site is followed as a feed. An article, a video or a PDF is added once.
              </label>
              <div className="flex gap-2">
                <input
                  id="add-address"
                  inputMode="url"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  value={address}
                  disabled={busy !== null}
                  placeholder="Paste a link"
                  className="h-12 min-w-0 flex-1 rounded-xl border border-rule bg-background px-3.5 text-base outline-none focus-visible:border-foreground"
                  onChange={(event) => {
                    setAddress(event.target.value);
                    setOutcome(null);
                  }}
                />
                <button type="submit" disabled={!address.trim() || busy !== null} className="btn btn-pen lip h-12 shrink-0 disabled:opacity-40">
                  {address.trim() && looksLikeSite(address) ? "Follow" : "Add"}
                </button>
              </div>
            </form>
            {busy ? sent !== null ? <ProgressBar value={sent} label={busy} detail={`${Math.round(sent * 100)}%`} /> : <InlineNotice tone="working">{busy}</InlineNotice> : null}
            {outcome?.kind === "followed" ? (
              <InlineNotice
                action={{
                  label: "Open it",
                  onPress: () => {
                    close();
                    navigate(`/feed/${outcome.id}`);
                  },
                }}
              >
                You now follow {outcome.name}. Its new posts will come in by themselves.{" "}
                <button type="button" className="underline underline-offset-4" onClick={() => addOnce(outcome.address, false)}>
                  Add that one page as well
                </button>
              </InlineNotice>
            ) : null}
            {outcome?.kind === "problem" ? (
              <InlineNotice tone="problem" {...(outcome.other ? { action: { label: outcome.other.label, onPress: outcome.other.run } } : {})}>
                {outcome.text}
              </InlineNotice>
            ) : null}
            <div className="flex flex-col pt-1">
              <Choice icon={FileUp} label="Upload a file" hint="A PDF, EPUB, Word or text file, up to 80 MB. Or an export from Pocket, Instapaper, Readwise or Matter (CSV), or a list of feeds (OPML)." disabled={busy !== null} onPress={() => picker.current?.click()} />
              <Choice icon={ListMusic} label="New playlist" hint="A list you build yourself from anything here." disabled={busy !== null} onPress={() => setNaming(true)} />
              <Choice icon={Sparkles} label="Ask the agent to make something" hint="A series that teaches a subject, or sources on a topic." disabled={busy !== null} onPress={askAgent} />
              <Choice
                icon={Rss}
                label="Find feeds to follow"
                hint="Publications picked out by subject."
                disabled={busy !== null}
                onPress={() => {
                  close();
                  navigate("/discover");
                }}
              />
            </div>
            <input
              ref={picker}
              type="file"
              accept={ACCEPTED_FILES}
              className="sr-only"
              tabIndex={-1}
              aria-label="File to add"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) upload(file);
              }}
            />
          </>
        )}
      </div>
    </ActionSheet>
  );
}

function Choice({ icon: Icon, label, hint, disabled, onPress }: { readonly icon: LucideIcon; readonly label: string; readonly hint: string; readonly disabled: boolean; readonly onPress: () => void }) {
  return (
    <button type="button" disabled={disabled} className="flex min-h-14 items-center gap-3 rounded-2xl px-2 py-2 text-left transition-colors active:bg-muted disabled:opacity-45 [@media(hover:hover)]:hover:bg-muted/70" onClick={onPress}>
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted">
        <Icon className="size-5" strokeWidth={1.75} />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="t-row">{label}</span>
        <span className="t-meta">{hint}</span>
      </span>
    </button>
  );
}
