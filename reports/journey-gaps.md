# Retold against Matter and Readwise Reader: journeys we miss or that break

2026-12-18. "Tested" means tried against a fresh copy of the app (empty data folder, real sign-ins, the voice engine running). "Code" means read from the source. M = Matter has it, R = Readwise Reader has it.

## Status, 2026-12-18 (second pass)

Fixed and checked against a running copy: 1 (YouTube channels, with uploads spoken from their transcripts), 2 (Apple Podcasts, with episodes playing their own sound and length), 3 (subreddits are tried; X says it has no feed), 4, 5, 6, 14, 23 (Spanish, French, Italian and Portuguese voices), and the heart with a Liked playlist. 11 is half done: a CSV export from Pocket, Instapaper, Readwise, Matter or Omnivore brings in its first 25 links. 17 is done: Library search finds the words of posts and stories. An onboarding tour and the clipper's steps were added.

Still open, in the order they matter: 31 and 32 (another device, and a phone), 8 and 9 (the clipper itself, and a share sheet), 10 (newsletters by email), 27 and 28 (highlights and export), 29 (asking about the story playing), 16, 18 and 19 (archive, filters, bulk select), 21 (a reading view), 33 (sharing).

## Broken (tested)

1. **Following a YouTube channel fails.** `@veritasium` says "No feed was found". YouTube publishes a feed per channel (`/feeds/videos.xml?channel_id=`). M, R.
2. **Following a podcast fails.** An Apple Podcasts link finds no feed. Apple's lookup API gives the feed address. Once followed, an episode has no text to speak (see 14). M, R (transcripts).
3. **Following an X account or a subreddit fails.** Reddit serves `.rss`; X has no public feed. R does X Lists and Reddit.
4. **A short text cannot be added.** A 90-character `.txt` file becomes an error under 400 characters, and the message wrongly blames a scanned PDF (`library.ts`, `startReading`).
5. **Saving the same address twice makes a second copy** (`greatwork` and `greatwork-2`). Both are cut and retold, so the model calls are paid twice. R moves the existing document to the top instead.
6. **An X post's Original version reads X's page clutter** ("Relevant people … Terms · Privacy … 12.9M Views 2.2K 10K"). The Retold version is clean.
7. **Some failures are reported as the wrong problem.** A news article address that fails (`nytimes.com`) says "That address did not answer". The test address may not exist, so this is unconfirmed; it needs a check against a real paywalled article.

## Missing, by journey

### Adding
8. **No browser extension, bookmarklet or save address** for one press from any page. M, R.
9. **No phone share sheet.** The app is local, binds to 127.0.0.1, and is not installable (no web app manifest). M, R.
10. **No save by email or newsletter address**, and no Gmail newsletter sync. Paid newsletters, which arrive by email, cannot be read. M, R.
11. **No import from Pocket, Instapaper, Readwise, Matter or Omnivore**, and no CSV of addresses. Only OPML works. M, R.
12. **No EPUB table of contents or Markdown upload check.** EPUB is cut into stories by idea, so the book's own chapters cannot be jumped to. R.

### Following
13. **No feed folders or groups in the Library.** Sections group feeds, but only for the issue. R.
14. **Podcast episodes and YouTube uploads from a followed channel are not playable.** There is no transcript or audio for an episode, only the feed's blurb. M, R.
15. **No subscribe prompt when a saved article's site has a feed**, and no suggested feeds from what was saved. R.

### Organising
16. **No archive, favourites or tags** on posts or works. There is only heard and not heard, and hiding heard posts. M, R.
17. **Search covers titles only**, not the text of posts, books or stories. M, R.
18. **No filters or sorts by length, date or source** beyond the kind chips and A to Z. Examples: quick listens under 5 minutes, or started but not finished. M, R.
19. **No bulk select** (mark heard, remove or add to a playlist many at once). M, R.
20. **No trash.** Removing a work is final after the confirmation. R.

### Reading
21. **No real reading view.** A post's text and an issue as text exist, but there is no text view for a book or a library story, and no font, size, theme or width settings. M, R.
22. **No offline listening on a phone.** Recordings are saved on the Mac, but nothing reaches a phone. M (reading), R.

### Listening (mostly covered)
Covered: a queue across everything with auto-advance (R lacks this), speed 0.75 to 3x, back 15 and forward 30, a sleep timer, lock-screen and headset controls, starting from any sentence in Words, follow-along words, and a resumed place.

23. **One voice for every language.** Nothing picks a voice from the article's language, so a French post is read by an English voice. M (15 languages), R.
24. **Code blocks are likely read aloud** (not tested). M skips them.
25. **No "save this sentence" while listening.** M uses both volume buttons; R uses a headphone tap.
26. **Speed tops out at 3x** (M goes to 3.5x). Minor.

### Remembering and annotating
Covered: a line to remember per story, questions per part with spaced review, and `/review`.

27. **No highlights or notes** on any text. M, R.
28. **No export** of takeaways, highlights or the library (Markdown, CSV, Notion, Obsidian, Readwise). Only OPML. M, R.

### AI
Covered: retellings, the daily issue, the agent chat with app tools, and drawn visuals.

29. **No questions about one document**, such as asking about the story playing or the book open. The agent cannot be pointed at "this". M (Co-Reader), R (chat with a document).
30. **No definitions or explanations of a selected word or passage.** R.

### Account, devices, sharing
31. **Heard state, queue, places and quiz results live in one browser's storage.** Another browser or a phone starts from nothing. M, R.
32. **No phone use at all** without exposing an unauthenticated local server (see 9). M, R.
33. **No sharing** of a story, a link to it, or a quote card. M, R.
34. **No first-run guide** beyond Home's three ways in. M and R ship a Getting Started document.

## Where Retold is ahead
- A daily issue written from followed sources, with sections and feedback.
- Books retold by idea, with parts, an overview and study cards.
- A queue that runs across feeds, books and playlists, with auto-advance.
- Drawn visuals synced to the voice.
- Playlists the agent writes, such as a series that teaches a subject.
- An agent that changes the app itself.
- Everything runs locally, including the voice.
