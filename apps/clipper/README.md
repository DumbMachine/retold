# Retold Clipper

A browser extension, built with [WXT](https://wxt.dev), that saves the page you are on to Retold. Retold is a
desktop app: the clipper sends to it on this computer (`http://127.0.0.1:4173` unless the popup's port says
otherwise) and to nothing else.

What it does:

- **The toolbar button** saves the page at once, as the browser shows it (so a paywalled or signed-in page comes
  through), and the popup says so: Open in Retold, or Undo. A page already saved is not saved twice. While it is open
  the popup follows the fetching of the text: "Getting the transcript…", "Transcript ready", or why it could not be
  read, with Try again.
- **⌥R on a Mac, Alt+R elsewhere** saves without opening anything; a small note in Retold's colours appears on the
  page with Open. Change the key in the browser's extension shortcuts.
- **Right-click** saves the page, a link, or the selected passage.
- The popup also offers **Save the selection** when text is selected, and **Follow** when the site has a feed (or is
  a YouTube channel, an Apple podcast or a subreddit), so its new posts join the daily issue.
- When Retold is not open, the popup says so, with Try again.

## Build and load

```bash
pnpm --filter @hello/clipper build      # .output/chrome-mv3 and .output/firefox-mv2
pnpm --filter @hello/clipper dev        # a Chromium with the clipper loaded, reloading as you edit
pnpm --filter @hello/clipper zip        # store packages
```

Chrome, Edge, Arc: `chrome://extensions`, turn on Developer mode, Load unpacked, choose `.output/chrome-mv3`.
Firefox: `about:debugging#/runtime/this-firefox`, Load Temporary Add-on, choose `.output/firefox-mv2/manifest.json`.

`pnpm --filter @hello/clipper icons` redraws the Echo R icons into `public/icon` (it needs Playwright installed
globally). A build with `CLIPPER_TEST=1` may read every page, so a test can drive it without a click; it is never
published.

## How it talks to Retold

It asks `GET /api/clipper/hello` once for a token. The app gives it only to a request from an extension (no
Origin, or an extension's own) on a loopback address, so a web page in the same browser cannot get it. Every
`POST /api/clip` carries the token in `x-retold-token`, and so does `GET /api/clip/{id}`, which says how far getting
the text of something saved has got. See `apps/cli/src/clipper.ts`.
