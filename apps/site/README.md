# Retold's landing page

A static Astro site. It loads no framework in the browser: the demos are the app's pages redrawn in HTML and CSS, inside a Mac, an iPad and an iPhone, and they loop with CSS. A short script plays the story, reveals sections as they come into view and pauses demos that are off screen. With reduced motion every demo is shown at rest.

```bash
pnpm --filter @hello/site dev      # http://localhost:4321
pnpm --filter @hello/site build    # → apps/site/dist
pnpm --filter @hello/site preview
```

## What it says

Everything you meant to read, told as a story. The page lets you hear that before it explains anything:

1. **Told as a story.** A real story to press play on, with its words lighting up as they do in the app.
2. **Hear the story, not the summary.** The same moment both ways, side by side, each with its own play control.
3. **Your own show, every day.** The daily issue.
4. **Finally finish that book.** A PDF or an EPUB as short episodes.
5. **See it as you hear it.** The drawn visuals.
6. **Ask for a story about anything.** The agent.

Each of these is one short line, one sentence and one demo, and should stay that short. How it works (the AI it uses, privacy, the phone, cost, MCP) waits in the questions at the foot. The characters sit on the demo of the work they do.

Every claim is something the app does today (see `AGENTS.md`). Three are easy to get wrong: the voice is private and offline but a retelling sends the text to the reader's AI; a phone plays from the Mac over the same Wi-Fi; and what has been heard is kept by each browser, so it is not the same on every device. Lengths in the demos are ones the app makes: one to two and a half minutes for a story of the issue, three at most for a story of a book.

The story comes from Shackleton's *South* (1919, public domain). `src/story.ts` says how it was made. It is the app's own output and voice, unedited, so changing a word means recording it again.

## Parts

| Path | Role |
| --- | --- |
| `src/pages/index.astro` | The page, its copy and its layout. `DOWNLOAD` at the top is where Get Retold leads. |
| `src/pages/changelog.astro` | The changelog (`/changelog`, linked in the header and the footer): the latest update as a feature, the same phrases read out and retold, then every version as a card with its picture and its notes. |
| `src/changelog.ts` | Reads `CHANGELOG.md` into versions: the number and date from each `##` heading, the line under it as the headline (`*words*` go on the saffron marker), and its bullets. `COVERS` gives each version its picture and colour; a version not listed gets its number, large. |
| `src/components/UpdateCover.astro` | One update's picture: the Echo R, the headline with its marker, and the app drawn on a Stages shape. Sized from its own width, so it scales like an image. |
| `src/styles/global.css` | The app's tokens (Stages, the echo, the room by day and night), device frames, and the parts drawn inside screens. |
| `src/components/devices` | `Mac`, `Ipad` and `Iphone`. A screen is a CSS container, so what is in it is sized in em from the screen's width. |
| `src/story.ts`, `public/audio` | The story, the same moment as a summary and as a story, and their recordings. |
| `src/components` | `StoryPlayer` (the story with its words), `StoryArt` (its cover), `PlayButton` (a sound; one plays at a time) and `Scene` (one idea of the page: a line, a sentence, a demo). |
| `src/components/screens` | The app's pages redrawn. On the page: an issue, a book, Now Playing and the agent. Not on it now: the phone's Home, the Library, the reading list (`Backlog`) and the menu-bar panel. |
| `src/components` | `Mark` (the Echo R), `Cover`, `Agent` (the felt cast) and `Icon` (lucide, inlined at build time). |
| `public/film` | The launch film and its poster, rendered from `remotion-videos/projects/retold-launch`. |

## Where it lives

https://retold.dmach.in, on Cloudflare (`wrangler.jsonc`). `pnpm run deploy` builds it and publishes it, with the Cloudflare sign-in on this machine (`pnpm dlx wrangler@4 login`). `worker.js` serves the recordings and the film in parts, which seeking needs, and sends http to https.

- `DOWNLOAD` is the latest GitHub release.
- A file can be 25 MB at most there. The film is 14 MB.
