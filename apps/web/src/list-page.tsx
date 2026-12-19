import { ArrowDown, ArrowUp, CircleCheck, ListMusic, Pencil, Trash2, Undo2, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import { useFeedHome } from "@/feed-cover";
import { loadList, removeList, updateList, type List, type ListTrack } from "@/lists";
import { trackCover, usePlayer } from "@/player/player";
import { goBack, navigate } from "@/router";
import { heardKey, setHeard } from "@/triage";
import { ActionSheet, ConfirmSheet, EmptyState, InlineNotice, PlaylistHeader, TopBar, TrackRow, TrackRowSkeleton, say, spanOf, trackActions, usePlaylist, type Entry, type MenuItem, type PlaylistRun, trackWord, Sortable, wholeActions } from "@/ui";

/** A playlist the reader (or the agent, when asked) put together: any tracks, in the order they were given. */
export function ListPage({ id }: { readonly id: string }) {
  const [list, setList] = useState<List | null>(null);
  const [error, setError] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(false);
    loadList(id)
      .then((next) => {
        if (!cancelled) setList(next);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    // Something added from another page while this one is open shows up when it comes back.
    const again = () => setTick((current) => current + 1);
    window.addEventListener("hello:lists", again);
    return () => {
      cancelled = true;
      window.removeEventListener("hello:lists", again);
    };
  }, [id, tick]);

  const player = usePlayer();
  const tracks = useMemo(() => list?.tracks ?? [], [list]);
  const entries = useMemo<Entry[]>(() => tracks.map((track) => ({ key: heardKey(track), track })), [tracks]);
  const run = usePlaylist(entries, { name: `list:${id}`, ...(list ? { title: list.name } : {}), href: `/list/${id}` });

  if (error && !list) {
    return (
      <>
        <TopBar title="Playlist" />
        <EmptyState icon={ListMusic} title="That playlist is not here" text="It may have been deleted." action={{ label: "Go back", onPress: goBack }} />
      </>
    );
  }
  if (!list) {
    return (
      <>
        <TopBar />
        <div className="px-2 pt-28 md:px-4">
          <TrackRowSkeleton rows={6} lead="cover" />
        </div>
      </>
    );
  }

  const here = `/list/${list.id}`;
  const secondsOf = (track: ListTrack) => track.seconds ?? track.spoken.length / 16;
  const total = tracks.reduce((sum, track) => sum + secondsOf(track), 0);
  const left = tracks.reduce((sum, track, index) => (run.isHeard(index) ? sum : sum + secondsOf(track)), 0);
  const keys = entries.map((entry) => entry.key);

  /** The page shows the new order at once; the app is told after, and the old order comes back if that fails. */
  function reorder(next: readonly ListTrack[], done?: string) {
    const before = list as List;
    setList({ ...before, tracks: next });
    setProblem(null);
    updateList(before.id, { tracks: next })
      .then((saved) => {
        setList(saved);
        window.dispatchEvent(new Event("hello:lists"));
        if (done) say(done);
      })
      .catch(() => {
        setList(before);
        setProblem("That change could not be saved. Is the app still running?");
      });
  }

  function move(index: number, by: -1 | 1) {
    const to = index + by;
    if (to < 0 || to >= tracks.length) return;
    const next = [...tracks];
    const [moved] = next.splice(index, 1);
    if (moved) next.splice(to, 0, moved);
    reorder(next);
  }

  const menu: MenuItem[] = [
    ...wholeActions(entries, player, list?.name ?? "this playlist"),
    ...(entries.length > 0 ? (["-"] as const) : []),
    { label: "Rename or describe", icon: Pencil, onSelect: () => setEditing(true) },
    ...(tracks.length > 0
      ? [run.heardCount < tracks.length ? { label: "Mark all as heard", icon: CircleCheck, onSelect: () => setHeard(keys, true) } : { label: "Mark none as heard", icon: Undo2, onSelect: () => setHeard(keys, false) }]
      : []),
    "-",
    { label: "Delete playlist", icon: Trash2, destructive: true, onSelect: () => setAsking(true) },
  ];

  return (
    <>
      <TopBar title={list.name} />
      <PlaylistHeader
        cover={{ title: list.name, kind: list.id === "liked" ? "liked" : "playlist" }}
        eyebrow="Playlist"
        title={list.name}
        meta={tracks.length > 0 ? `${tracks.length} ${tracks.length === 1 ? "track" : "tracks"} · ${spanOf(total)}` : "Empty"}
        {...(list.description ? { description: list.description } : {})}
        {...(run.heardCount > 0 && tracks.length > 0 ? { progress: { value: run.heardCount / tracks.length, label: `${run.heardCount} of ${tracks.length} heard`, detail: left > 0 ? `${spanOf(left)} left` : "All heard" } } : {})}
        play={run.header}
        menu={menu}
      >
        {problem || run.problem ? <InlineNotice tone="problem">{problem ?? run.problem}</InlineNotice> : null}
      </PlaylistHeader>

      <div className="flex flex-col px-2 md:px-4">
        <Sortable
          items={tracks}
          keyOf={(track) => `${track.feedId}|${track.index}|${track.title}`}
          nameOf={(track) => track.title}
          onArrange={(track, slot) => {
            const from = tracks.indexOf(track);
            if (from < 0 || from === slot) return;
            const next = [...tracks];
            next.splice(from, 1);
            next.splice(slot, 0, track);
            reorder(next, "Moved.");
          }}
          render={(track, index) => (
          <ListRow
            track={track}
            index={index}
            run={run}
            here={here}
            length={spanOf(secondsOf(track))}
            extra={[
              { label: "Move up", icon: ArrowUp, disabled: index === 0, onSelect: () => move(index, -1) },
              { label: "Move down", icon: ArrowDown, disabled: index === tracks.length - 1, onSelect: () => move(index, 1) },
              { label: "Remove from this playlist", icon: X, destructive: true, onSelect: () => reorder(tracks.filter((_, at) => at !== index), "Removed from the playlist.") },
            ]}
          />
          )}
        />
        {tracks.length === 0 ? (
          <EmptyState
            icon={ListMusic}
            title="Nothing in this playlist yet"
            text="Open More (the three dots) on any post or story and choose Add to playlist. Or ask the Agent to put one together for you."
            action={{ label: "Ask the Agent", onPress: () => navigate("/editor") }}
          />
        ) : null}
      </div>

      <EditSheet
        open={editing}
        list={list}
        onClose={() => setEditing(false)}
        onSaved={(next) => {
          setList(next);
          setEditing(false);
          window.dispatchEvent(new Event("hello:lists"));
        }}
      />
      <ConfirmSheet
        open={asking}
        title={`Delete ${list.name}?`}
        text="The playlist goes. What is in it stays where it came from."
        confirm="Delete"
        destructive
        onClose={() => setAsking(false)}
        onConfirm={() => {
          removeList(list.id)
            .then(() => {
              setAsking(false);
              window.dispatchEvent(new Event("hello:lists"));
              say(`Deleted ${list.name}.`);
              goBack();
            })
            .catch(() => {
              setAsking(false);
              setProblem("Could not delete that. Is the app still running?");
            });
        }}
      />
    </>
  );
}

function ListRow({ track, index, run, here, length, extra }: { readonly track: ListTrack; readonly index: number; readonly run: PlaylistRun; readonly here: string; readonly length: string; readonly extra: readonly MenuItem[] }) {
  const player = usePlayer();
  const home = useFeedHome(track.feedId);
  const mine = track.feedId.startsWith("list:");
  return (
    <TrackRow
      cover={mine ? { title: track.title, kind: "agent" } : trackCover(track, home)}
      title={track.title}
      subtitle={[mine ? "Written for this playlist" : track.feedName, length].filter(Boolean).join(" · ")}
      state={run.stateOf(index)}
      heard={run.isHeard(index)}
      onPlay={() => run.play(index)}
      menuTitle={trackWord(track)}
      actions={trackActions(track, { player, heard: run.isHeard(index), here, extra })}
    />
  );
}

function EditSheet({ open, list, onClose, onSaved }: { readonly open: boolean; readonly list: List; readonly onClose: () => void; readonly onSaved: (list: List) => void }) {
  const [name, setName] = useState(list.name);
  const [description, setDescription] = useState(list.description ?? "");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(list.name);
    setDescription(list.description ?? "");
    setFailed(false);
  }, [open, list]);

  function save(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    updateList(list.id, { name: name.trim(), description: description.trim() })
      .then(onSaved)
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  }

  return (
    <ActionSheet open={open} onClose={onClose} title="Rename or describe">
      <form className="flex flex-col gap-3 px-5 pb-5" onSubmit={save}>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
          Name
          <input value={name} maxLength={80} autoFocus onFocus={(event) => event.currentTarget.select()} className="h-11 rounded-lg border border-rule bg-background px-3 text-[0.9375rem] font-normal text-foreground outline-none focus:border-foreground" onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-muted-foreground">
          What it is for (optional)
          <textarea value={description} maxLength={300} rows={3} className="rounded-lg border border-rule bg-background px-3 py-2 text-[0.9375rem] font-normal text-foreground outline-none focus:border-foreground" onChange={(event) => setDescription(event.target.value)} />
        </label>
        {failed ? <p className="text-sm text-destructive">That could not be saved.</p> : null}
        <div className="flex gap-2">
          <button type="button" className="h-11 flex-1 rounded-full border border-rule text-sm font-semibold" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={!name.trim() || busy} className="btn btn-pen lip h-11 flex-1 disabled:opacity-40">
            Save
          </button>
        </div>
      </form>
    </ActionSheet>
  );
}
