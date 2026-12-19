import { useEffect, useState } from "react";

import { ArticleReader } from "@/article-reader";
import { Button } from "@/components/ui/button";
import { coverClass } from "@/covers";
import { FeedCover } from "@/feed-cover";
import { spokenText } from "@/player/speech";
import { itemTrack, usePlayer, type Track } from "@/player/player";
import { dropAlgorithm, keepMorning, loadPlaylist, loadPlaylists, startPlaylist, type Playlist, type PlaylistSummary } from "@/playlists";
import { loadFeed } from "@/reader";
import { go, navigate } from "@/router";

export function PlaylistPage({ id, onLibrary }: { readonly id: string; readonly onLibrary?: () => void }) {
  const [playlist, setPlaylist] = useState<Playlist | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    async function pull(): Promise<void> {
      try {
        const next = await loadPlaylist(id);
        if (cancelled) return;
        setPlaylist(next);
        setError(null);
        if (next.status === "running") timer = window.setTimeout(() => void pull(), 2000);
      } catch (caught: unknown) {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : "Could not open that playlist");
      }
    }
    void pull();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [id]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!playlist) return <p className="text-sm text-muted-foreground">Opening…</p>;
  return <PlaylistView playlist={playlist} onChange={setPlaylist} onLibrary={onLibrary} />;
}

export function AlgorithmPage({ id, onLibrary }: { readonly id: string; readonly onLibrary?: () => void }) {
  const [playlists, setPlaylists] = useState<readonly PlaylistSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadPlaylists()
      .then((next) => {
        if (!cancelled) setPlaylists(next.filter((item) => item.algorithmId === id));
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(caught instanceof Error ? caught.message : "Could not open that algorithm");
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const latest = playlists?.find((item) => item.status !== "error");
  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!latest) {
    return <p className="text-sm text-muted-foreground">{playlists ? "Nothing here yet. Run it from Home." : "Opening…"}</p>;
  }
  return <PlaylistPage id={latest.id} onLibrary={onLibrary} />;
}

function PlaylistView({
  playlist,
  onChange,
  onLibrary,
}: {
  readonly playlist: Playlist;
  readonly onChange: (playlist: Playlist) => void;
  readonly onLibrary?: () => void;
}) {
  const player = usePlayer();
  const [prompt, setPrompt] = useState(playlist.prompt);
  const [busy, setBusy] = useState<"run" | "morning" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const daily = Boolean(playlist.algorithmId);

  useEffect(() => {
    setPrompt(playlist.prompt);
  }, [playlist.id, playlist.prompt]);

  async function play(): Promise<void> {
    const tracks = await playlistTracks(playlist);
    if (tracks.length === 0) return;
    player.playTracks(tracks, 0);
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-8">
      <div className="flex items-end gap-4">
        <button type="button" className="relative shrink-0" aria-label={`Play ${playlist.title}`} onClick={() => void play()}>
          <FeedCover fallback={coverClass(playlist.algorithmId ?? playlist.id)} className="size-28 rounded-md sm:size-36" />
        </button>
        <div className="flex min-w-0 flex-col gap-2 pb-1">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{daily ? "Every morning" : "Playlist"}</p>
          <h2 className="truncate text-3xl font-semibold tracking-tight">{playlist.title}</h2>
          {playlist.chatId !== undefined ? (
            <a className="text-sm text-muted-foreground underline" href={`/chat/${playlist.chatId}`} onClick={(event) => go(event, `/chat/${playlist.chatId}`)}>
              How this was made
            </a>
          ) : null}
        </div>
      </div>
      <label className="flex flex-col gap-2">
        <span className="text-sm font-medium">Prompt</span>
        <textarea
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          rows={5}
          className="w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm leading-6"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy !== null}
          onClick={() => {
            setBusy("run");
            setNote(null);
            void startPlaylist({
              prompt,
              ...(playlist.algorithmId ? { algorithmId: playlist.algorithmId, everyMorning: true } : {}),
            })
              .then((next) => {
                navigate(`/playlist/${next.id}`);
              })
              .catch((caught: unknown) => setNote(caught instanceof Error ? caught.message : "Could not run that"))
              .finally(() => setBusy(null));
          }}
        >
          {busy === "run" ? "Starting…" : "Run now"}
        </Button>
        {daily && playlist.algorithmId ? (
          <Button
            variant="outline"
            disabled={busy !== null}
            onClick={() => {
              const algorithmId = playlist.algorithmId;
              if (!algorithmId) return;
              setBusy("morning");
              void dropAlgorithm(algorithmId)
                .then(() => {
                  onChange({ ...playlist, algorithmId: undefined });
                  onLibrary?.();
                })
                .catch((caught: unknown) => setNote(caught instanceof Error ? caught.message : "Could not stop the morning run"))
                .finally(() => setBusy(null));
            }}
          >
            Stop mornings
          </Button>
        ) : (
          <Button
            variant="outline"
            disabled={busy !== null}
            onClick={() => {
              setBusy("morning");
              void keepMorning(playlist.id, prompt)
                .then((algorithm) => {
                  onChange({ ...playlist, algorithmId: algorithm.id, prompt });
                  onLibrary?.();
                })
                .catch((caught: unknown) => setNote(caught instanceof Error ? caught.message : "Could not save that"))
                .finally(() => setBusy(null));
            }}
          >
            Every morning
          </Button>
        )}
      </div>
      {note ? <p className="text-sm text-destructive">{note}</p> : null}
      {playlist.status === "running" ? <p className="text-sm text-muted-foreground">Preparing speech</p> : null}
      {playlist.status === "error" ? <p className="text-sm text-destructive">{playlist.error ?? "The playlist did not finish."}</p> : null}
      {playlist.status === "ready" && playlist.markdown ? <ArticleReader title={playlist.title} markdown={playlist.markdown} /> : null}
      {playlist.sources.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium text-muted-foreground">Sources</h3>
          <ul className="flex flex-col">
            {playlist.sources.map((source, index) => (
              <li key={`${source.url ?? source.title}-${index}`} className="border-t border-border py-2 text-sm">
                {source.url ? (
                  <a className="underline" href={source.url} target="_blank" rel="noreferrer">
                    {source.title}
                  </a>
                ) : (
                  source.title
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

async function playlistTracks(playlist: Playlist): Promise<Track[]> {
  const article: Track = {
    feedId: `playlist:${playlist.id}`,
    index: 0,
    title: playlist.title,
    spoken: spokenText(playlist.spoken || playlist.title),
    feedName: playlist.title,
    playlistId: playlist.id,
    ...(playlist.algorithmId ? { algorithmId: playlist.algorithmId } : {}),
    href: `/playlist/${playlist.id}`,
  };
  const sources: Track[] = [];
  for (const [index, source] of playlist.sources.entries()) {
    if (source.feed && source.index !== undefined) {
      try {
        const feed = await loadFeed(source.feed);
        const item = feed.items[source.index];
        if (item) {
          sources.push({
            ...itemTrack(source.feed, feed.name, { ...item, index: source.index }),
            playlistId: playlist.id,
            ...(playlist.algorithmId ? { algorithmId: playlist.algorithmId } : {}),
          });
          continue;
        }
      } catch {
        // The library post is gone. The title still plays.
      }
    }
    const spoken = spokenText(source.title);
    if (!spoken) continue;
    sources.push({
      feedId: `playlist:${playlist.id}`,
      index: index + 1,
      title: source.title,
      spoken,
      feedName: playlist.title,
      playlistId: playlist.id,
      ...(playlist.algorithmId ? { algorithmId: playlist.algorithmId } : {}),
      ...(source.url ? { href: source.url } : {}),
    });
  }
  return [article, ...sources];
}
