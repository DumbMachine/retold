# Retold's landing page

A static Astro site. It loads no framework in the browser: the demos are the app's pages redrawn in HTML and CSS, inside a Mac, an iPad and an iPhone, and they loop with CSS. A short script reveals sections as they come into view and pauses demos that are off screen. With reduced motion every demo is shown at rest.

```bash
pnpm --filter @hello/site dev      # http://localhost:4321
pnpm --filter @hello/site build    # → apps/site/dist
pnpm --filter @hello/site preview
```

## What it says

Retold is the read-it-later app for listeners. The story: your saves pile up, your feeds go stale, and long reads are hard on a screen, so hear them instead, or have an issue made just for you, and get to inbox zero. Then learn whatever you're curious about. A hero and four sections, and it should stay that short:

1. **From backlog to all caught up.** The reading list cleared by ear (the `Backlog` demo counts down to zero).
2. **Made to be heard.** Agents rewrite for the ear, with infographics, extra context in audio, and a private, offline voice.
3. **An issue made just for you.** Your agent builds the feed: the built-in chat, and MCP for your own agents.
4. **Quench your curiosity.** Any PDF becomes a feed; a series on anything.

It does not compare itself with other reading apps, and it does not show the cast. Feeds, articles, the book and the video show their real icons, cover and thumbnail (`public/icons`, `public/books`, mapped in `src/sources.ts`), never initials when a real image exists. Every claim is something the app does today (see `AGENTS.md`).

## Parts

| Path | Role |
| --- | --- |
| `src/pages/index.astro` | The page, its copy and its layout. `DOWNLOAD` at the top is where Get Retold leads. |
| `src/styles/global.css` | The app's tokens (Stages, the echo, the room by day and night), device frames, and the parts drawn inside screens. |
| `src/components/devices` | `Mac`, `Ipad` and `Iphone`. A screen is a CSS container, so what is in it is sized in em from the screen's width. |
| `src/components/screens` | The app's pages redrawn: Now Playing, the phone's Home, the reading list (`Backlog`), an issue, the Library, a book's page, the agent, the menu-bar panel. |
| `src/components` | `Mark` (the Echo R), `Cover`, `Agent` (the felt cast) and `Icon` (lucide, inlined at build time). |
| `public/film` | The launch film and its poster, rendered from `remotion-videos/projects/retold-launch`. |

## Before it goes live

- `DOWNLOAD` is `#get`. Point it at the download or the store.
- The film is a 14 MB mp4 in `public/film`. Host it somewhere else if the repo should not carry it.
