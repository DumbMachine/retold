<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-dark.svg">
  <img src=".github/assets/logo-light.svg" alt="Retold" width="96">
</picture>

# Retold

### Everything you meant to read, told as a story.

**Listen to your articles, feeds and books**,<br>
told the way a good storyteller would tell them.

**[Hear one at retold.dmach.in](https://retold.dmach.in)** · **[Download for Mac](https://github.com/DumbMachine/retold/releases/latest)**

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-1c2a66?style=flat-square)](LICENSE)
[![macOS · Apple silicon](https://img.shields.io/badge/macOS-Apple%20silicon-25233a?style=flat-square&logo=apple&logoColor=white)](#quick-start)
[![On-device voice](https://img.shields.io/badge/voice-on--device%20%26%20offline-8fc4a8?style=flat-square)](#private-by-design)
[![MCP](https://img.shields.io/badge/MCP-every%20action%20is%20a%20tool-b7a6dc?style=flat-square)](#bring-your-own-agent-over-mcp)
[![GitHub stars](https://img.shields.io/github/stars/DumbMachine/retold?style=flat-square&color=f0a531)](https://github.com/DumbMachine/retold/stargazers)

[**Quick start**](#quick-start) · [**Story, not summary**](#hear-the-story-not-the-summary) · [**Daily show**](#your-own-show-every-day) · [**Books**](#finally-finish-that-book) · [**MCP**](#bring-your-own-agent-over-mcp) · [**How it works**](#how-it-works) · [**Contributing**](#contributing)

<br>

<a href="https://retold.dmach.in"><img src=".github/assets/story.jpg" alt="The wave at midnight, a story told by Retold from Shackleton's South. Press play at retold.dmach.in" width="820"></a>

</div>

<br>

## Why Retold

The best things you save stay unread. Screens are tiring, there's never a quiet hour, and a summary gives you the facts without the reason you wanted them.

But your ears are free: on the walk, the commute, the washing up. So Retold finds the thread in what you saved, and tells it in order, with the people, the numbers and the lines that carry it.

- 🎧 **Told whole, not summarised.** All of the article is told, so each piece is as long as what it has to say, and a two-line post is never padded.
- 📰 **Your own show, every day.** What happened on the sites you follow, each story told once, with its sources named.
- 📚 **Books you'll finish.** A PDF or an EPUB becomes short episodes, one idea each, and keeps your place.
- 🖼️ **Drawn as you listen.** Steps, numbers and who is who appear as the voice gets there.
- 🔒 **The voice is on your Mac.** It works offline. The text to be retold goes only to the AI you connect.
- 🤖 **Agent-native.** Chat with it, or connect Claude Code (or any MCP client): every action in the app is a tool.

<div align="center">
<img src=".github/assets/retold-devices.jpg" alt="Retold on a Mac and an iPhone" width="900">
</div>

## Features

### Hear the story, not the summary

A summary tells you what happened. A story makes you want to know what happens next. Retold is asked to find who wants what, what stands in the way and what turned, and to tell all of it: every example, number and step, from the first line to the last. It uses only what the source says. It is still written by AI and can get something wrong, so for anything in your library the original words are one switch away.

<img src=".github/assets/not-the-summary.jpg" alt="The same moment from Shackleton's South, as a summary and as Retold tells it" width="100%">

### Save anything

Save a page with **⌥R** from the [browser clipper](apps/clipper/README.md), paste a link, or drop in a file: articles, YouTube videos, PDFs, EPUBs, Word files. Press play and the first words arrive in about a second, in the original words. Press **Retell** when you want it told as a story; you see roughly what that takes from your AI plan first, and Settings can retell everything, or nothing.

Everything a player should have is there too: a queue, speed, a sleep timer, the lock screen and headphone controls, likes, playlists, and a menu-bar player on the Mac. The words follow along like lyrics; press any sentence to jump there.

### Your own show, every day

Follow a site by its address alone: blogs, newsletters, YouTube channels, Apple Podcasts and subreddits. Each day Retold picks what is worth telling and makes one issue of it, with every story told once, from every post about it, for as long as it's worth. You decide how stories are told, in plain sentences you can edit, and every change the agent makes can be undone.

<img src=".github/assets/your-own-show.jpg" alt="Today's issue on a phone, with each story's length and sources" width="100%">

### Finally finish that book

Drop it in. Retold cuts it **by idea, not by chapter**, groups the episodes into parts, and you can start listening in a minute or two while the rest is written. Each episode keeps one line to remember, and every part ends with a few questions, which come back until you know them.

<img src=".github/assets/finish-that-book.jpg" alt="A book as short episodes, with Test yourself" width="100%">

### See it as you hear it

When a story has steps, numbers or people to keep straight, Retold draws them as the voice gets there, and marks each drawing on the scrubber.

<img src=".github/assets/see-it.jpg" alt="Now Playing: a drawing for the idea being spoken" width="100%">

### Ask for a story about anything

*"Teach me how interest rates work, in five short pieces."* The agent writes the series for the ear, in order, as a playlist. It also finds and follows sources, and changes how your stories are told.

<img src=".github/assets/ask-for-a-story.jpg" alt="The agent making a five-part series" width="100%">

### Private by design

- **The voice is on-device.** Speech is made by [MLX Audio](https://github.com/Blaizzy/mlx-audio) running [Kokoro](https://huggingface.co/mlx-community/Kokoro-82M-bf16) on your Mac. Nothing you listen to is sent anywhere to be read aloud. Spanish, French, Italian and Portuguese get a voice of their own.
- **Your library stays local.** Feeds, books and recordings live in `~/.hello` on your Mac. What you've heard is kept by the browser or app you heard it in.
- **Retelling uses your AI.** The text of what is retold, and of each day's issue, goes to the model you connect. With none connected, nothing is sent and Retold reads the originals aloud.
- **Bring your own AI.** Retold uses the sign-ins already on your Mac (Claude Code, Codex, Cursor) or a key you paste (Anthropic, OpenAI, Google, OpenRouter, xAI and more), and moves to the next model when one is busy.
- **On your phone, over your Wi-Fi.** Scan a QR code in Settings and your iPhone or iPad plays through your Mac's voice and library, while the Mac is on. No cloud in between.

### Bring your own agent, over MCP

Anything you can do in Retold, an agent can do too. While Retold runs, it serves every action (follow, save, retell, make a playlist, edit the issue, play) as an MCP tool:

```json
{
  "mcpServers": {
    "retold": {
      "type": "http",
      "url": "http://127.0.0.1:4173/mcp"
    }
  }
}
```

Drop that into Claude Code's `.mcp.json` (or any MCP client) and say *"follow the best newsletters on climate and make tomorrow's issue about them."* An outside agent can even retell a whole book itself with `read_work_text` and `write_stories`, so nothing waits on Retold's own model.

## Quick start

### Download the Mac app

**[Download Retold for Mac](https://github.com/DumbMachine/retold/releases/latest)** (Apple silicon, macOS 13 or later).

**Install ffmpeg first.** The voice needs it to make sound your Mac can play. With [Homebrew](https://brew.sh), run this in Terminal:

```bash
brew install ffmpeg
```

Retold isn't notarized by Apple yet, so macOS asks you to confirm once:

1. Open the `.dmg` and drag **Retold** to **Applications**.
2. Open Retold. macOS says it *could not verify Retold is free of malware*. Press **Done**.
3. Open **System Settings → Privacy & Security**, scroll to **Security**, and press **Open Anyway** next to Retold. Confirm with your password. (On macOS 13 or 14 you can instead Control-click Retold in Applications and choose **Open**.)

If that still doesn't open it, run this in Terminal: `xattr -dr com.apple.quarantine /Applications/Retold.app`

**Check it's the real one.** Each release lists the SHA-256 of its `.dmg`. In Terminal, `shasum -a 256 ~/Downloads/Retold_*.dmg` should print the same value. The app is ad-hoc signed, and `codesign --verify --deep --strict /Applications/Retold.app` should print nothing.

**On first launch,** Retold sets up its voice: it downloads the speech model and its tools once (about 2 GB on disk), which takes a few minutes. After that, playback starts in about a second and the voice works offline. To have articles rewritten for listening, connect one AI sign-in in **Settings → Agent**: Claude Code, Codex or Cursor already on your Mac, or an API key. Without one, Retold reads the originals aloud.

### Build from source

**You need:** a Mac with Apple silicon, [Node.js](https://nodejs.org) 22+, [pnpm](https://pnpm.io) 11, [uv](https://docs.astral.sh/uv/), [ffmpeg](https://formulae.brew.sh/formula/ffmpeg) (`brew install ffmpeg`), and one AI sign-in (Claude Code, Codex or Cursor on this Mac, or an API key you paste into Settings).

```bash
git clone https://github.com/DumbMachine/retold.git
cd retold
pnpm install
pnpm build && pnpm start      # builds the app and opens it in your browser
```

The first start sets up the voice, which downloads the model and can take a few minutes. After that, play starts in about a second.

**The Mac app** (a window and a menu-bar player around the same program) needs [Rust](https://rustup.rs):

```bash
pnpm install:mac              # builds Retold.app, puts it in /Applications and opens it
```

**The browser clipper** (Chrome, Edge, Arc, Firefox): see [`apps/clipper`](apps/clipper/README.md).

**Developing:** `pnpm dev` runs the program on port 4173 with Vite in front of it; open the address it prints.

## How it works

| Piece | What it is |
| --- | --- |
| [`apps/cli`](apps/cli) | The `hello` program: feeds, the library, the daily issue, the agent, the MCP server, and the API. TypeScript on Node. |
| [`apps/web`](apps/web) | The app itself: React, served by the program, and the same on Mac, iPhone and iPad. |
| [`apps/voice`](apps/voice) | The on-device speech engine: MLX Audio through uv, started and stopped by the program. |
| [`apps/desktop`](apps/desktop) | The Mac app (Tauri): a window and a menu-bar player. |
| [`apps/clipper`](apps/clipper) | The browser clipper (WXT): save a page, a link or a selection with ⌥R. |
| [`apps/site`](apps/site) | The landing page, [retold.dmach.in](https://retold.dmach.in) (Astro, on Cloudflare). |

[`AGENTS.md`](AGENTS.md) is the full specification of how every part behaves, written for people and coding agents alike.

## Contributing

Issues and pull requests are welcome. Read [`AGENTS.md`](AGENTS.md) first: it is the source of truth, and a change in behaviour comes with a change there. Before opening a PR:

```bash
pnpm typecheck
node --experimental-strip-types --test apps/cli/src/*.test.ts
```

## Support Retold

If Retold tells you something you would never have read, **[give it a ⭐ on GitHub](https://github.com/DumbMachine/retold)**. It's the best way to help other listeners find it.

<a href="https://star-history.com/#DumbMachine/retold&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=DumbMachine/retold&type=Date&theme=dark" />
    <img alt="Star history" src="https://api.star-history.com/svg?repos=DumbMachine/retold&type=Date" width="600" />
  </picture>
</a>

## License

[AGPL-3.0](LICENSE). You can use, change and share Retold freely; if you run a changed version as a service for others, you share your changes too.
