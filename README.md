<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/logo-dark.svg">
  <img src=".github/assets/logo-light.svg" alt="Retold" width="96">
</picture>

# Retold

### The modern way to read, learn and keep up.

Retold is the read-it-later app for listeners. Your saves pile up, your feeds go stale, and long reads are hard on a screen:<br>
**hear them instead**, rewritten for the ear, or have an agent build an issue made just for you, and finally get to inbox zero.

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-1c2a66?style=flat-square)](LICENSE)
[![macOS · Apple silicon](https://img.shields.io/badge/macOS-Apple%20silicon-25233a?style=flat-square&logo=apple&logoColor=white)](#quick-start)
[![On-device voice](https://img.shields.io/badge/voice-on--device%20%26%20offline-8fc4a8?style=flat-square)](#private-by-design)
[![MCP](https://img.shields.io/badge/MCP-every%20action%20is%20a%20tool-b7a6dc?style=flat-square)](#bring-your-own-agent-over-mcp)
[![GitHub stars](https://img.shields.io/github/stars/DumbMachine/retold?style=flat-square&color=f0a531)](https://github.com/DumbMachine/retold/stargazers)

[**Quick start**](#quick-start) · [**Read**](#read-from-backlog-to-all-caught-up) · [**Learn**](#learn-quench-your-curiosity) · [**Keep up**](#keep-up-an-issue-made-just-for-you) · [**MCP**](#bring-your-own-agent-over-mcp) · [**How it works**](#how-it-works) · [**Contributing**](#contributing)

<br>

<img src=".github/assets/demo.gif" alt="Retold: your reading list keeps piling up, so hear it instead" width="820">

</div>

<br>

## Why Retold

A reading list is a promise to your future self that rarely gets kept. Screens are tiring, there's never a quiet hour, and by the time you get to it, half of it is old news.

Retold starts from a different place: **your ears are free.** On the walk, the commute, the washing up. So reading, learning and keeping up all become listening: everything you save or follow becomes something to hear, and not as a robot reading a web page aloud: each piece is **rewritten for the ear** by an agent, with pictures for each idea as you listen.

- 🎧 **Save anything, hear it in about a second.** Articles, newsletters, feeds, YouTube videos, podcasts, PDFs, EPUBs, whole books.
- 📰 **One issue a day, made for you.** Your feeds arrive as a short daily issue: every story told once, merged from every post about it.
- ✅ **Inbox zero, by ear.** Things get ticked off as you hear them, on your Mac, iPhone and iPad.
- 📚 **Learn anything.** A PDF becomes a feed of short episodes. Ask for a series on any subject.
- 🔒 **Private by design.** The voice runs on your Mac, offline. Your library never leaves your computer.
- 🤖 **Agent-native.** Chat with it, or connect Claude Code (or any MCP client): every action in the app is a tool.

<div align="center">
<img src=".github/assets/retold-devices.jpg" alt="Retold on a Mac and an iPhone" width="900">
</div>

## Features

### Read: from backlog to all caught up

Save a page with **⌥R** from the browser clipper, paste a link, drop in a file, or follow a site by its address alone: blogs, newsletters, YouTube channels, Apple Podcasts and subreddits. Press play and the first words arrive in about a second. Each piece is marked heard when you get to the end, wherever it's listed, on every device.

<img src=".github/assets/inbox-zero.jpg" alt="A reading list being heard, one item at a time, down to zero unread" width="100%">

### Listen: made to be heard

Most writing is made for the eye. Retold's agents rewrite every article for the ear: the thread first, in order, with the details that carry it, so it lands the first time you hear it. The original is one switch away.

- **Infographics as you listen.** Each idea is drawn as the voice reaches it, and marked on the scrubber.
- **Words, like lyrics.** The sentence being spoken stays in the middle; tap any sentence to jump there.
- **Extra context, in audio.** Every book comes with an overview of who is who and the key ideas, and your agent will write a short background piece on request.
- **Everything a player should have.** A queue, speed, a sleep timer, the lock screen and headphone controls, likes, playlists, and a menu-bar player on the Mac.

<img src=".github/assets/made-to-be-heard.jpg" alt="Now Playing: a drawn scene for the idea being spoken" width="100%">

### Keep up: an issue made just for you

Tell your agent what you care about. It finds the best sources, follows them, and writes them into one issue each morning: every story told once, merged from every post about it, a few minutes each, with its sources. You decide how stories are told, in plain sentences you can edit line by line, and every change the agent makes can be undone.

<img src=".github/assets/your-issue.jpg" alt="The agent chat, and today's issue being written on the phone" width="100%">

### Learn: quench your curiosity

Have a book or a paper you've been meaning to get to? Drop it in. Retold cuts it **by idea, not by chapter**, groups the episodes into parts, and you can start listening in a minute or two while the rest is written. Each episode keeps one line to remember, and every part ends with a few questions, which come back until you know them.

Curious about something else? Ask: *"Teach me how interest rates work, in five short pieces."* The agent writes the series for the ear, in order, as a playlist.

<img src=".github/assets/learn.jpg" alt="A book broken into a feed of episodes, with Test yourself" width="100%">

### Private by design

- **The voice is on-device.** Speech is made by [MLX Audio](https://github.com/Blaizzy/mlx-audio) running [Kokoro](https://huggingface.co/mlx-community/Kokoro-82M-bf16) on your Mac. Nothing you listen to is sent anywhere to be read aloud. Spanish, French, Italian and Portuguese get a voice of their own.
- **Your library stays local.** Feeds, books, recordings and what you've heard live in `~/.hello` on your computer.
- **Bring your own AI.** Retold uses the sign-ins already on your Mac (Claude Code, Codex, Cursor) or a key you paste (Anthropic, OpenAI, Google, OpenRouter, xAI and more), and moves to the next model when one is busy.
- **On your phone, over your Wi-Fi.** Scan a QR code in Settings and your iPhone or iPad plays through your Mac's voice and library. No cloud in between.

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

Retold isn't notarized by Apple yet, so macOS asks you to confirm once:

1. Open the `.dmg` and drag **Retold** to **Applications**.
2. Open Retold. macOS says it *could not verify Retold is free of malware*. Press **Done**.
3. Open **System Settings → Privacy & Security**, scroll to **Security**, and press **Open Anyway** next to Retold. Confirm with your password. (On macOS 13 or 14 you can instead Control-click Retold in Applications and choose **Open**.)

If that still doesn't open it, run this in Terminal: `xattr -dr com.apple.quarantine /Applications/Retold.app`

**Check it's the real one.** Each release lists the SHA-256 of its `.dmg`. In Terminal, `shasum -a 256 ~/Downloads/Retold_*.dmg` should print the same value. The app is ad-hoc signed, and `codesign --verify --deep --strict /Applications/Retold.app` should print nothing.

**On first launch,** Retold sets up its voice: it downloads the speech model and its tools once (about 2 GB on disk), which takes a few minutes. After that, playback starts in about a second and the voice works offline. To have articles rewritten for listening, connect one AI sign-in in **Settings → Agent**: Claude Code, Codex or Cursor already on your Mac, or an API key. Without one, Retold reads the originals aloud.

### Build from source

**You need:** a Mac with Apple silicon, [Node.js](https://nodejs.org) 22+, [pnpm](https://pnpm.io) 11, [uv](https://docs.astral.sh/uv/), and one AI sign-in (Claude Code, Codex or Cursor on this Mac, or an API key you paste into Settings).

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
| [`apps/site`](apps/site) | The landing page (Astro). |

[`AGENTS.md`](AGENTS.md) is the full specification of how every part behaves, written for people and coding agents alike.

## Contributing

Issues and pull requests are welcome. Read [`AGENTS.md`](AGENTS.md) first: it is the source of truth, and a change in behaviour comes with a change there. Before opening a PR:

```bash
pnpm typecheck
node --experimental-strip-types --test apps/cli/src/*.test.ts
```

## Support Retold

If Retold helps you get through your reading list, **[give it a ⭐ on GitHub](https://github.com/DumbMachine/retold)**. It's the best way to help other listeners find it.

<a href="https://star-history.com/#DumbMachine/retold&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=DumbMachine/retold&type=Date&theme=dark" />
    <img alt="Star history" src="https://api.star-history.com/svg?repos=DumbMachine/retold&type=Date" width="600" />
  </picture>
</a>

## License

[AGPL-3.0](LICENSE). You can use, change and share Retold freely; if you run a changed version as a service for others, you share your changes too.
