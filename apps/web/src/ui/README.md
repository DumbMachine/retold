# The shared parts

Every page is made of these. Import from `@/ui`. Each file opens with a comment that gives its props in full, and `/ui` in the running app shows all of them together (`gallery.tsx`).

## The rules

- **Two kinds of row, never mixed up.** Something that PLAYS is a `TrackRow`: a post, a story, a track, a line of the queue. It ends in a quiet play glyph and More; pressing the row or the glyph plays it. Something that is OPENED is a `ShelfRow`: a feed, a book, a playlist, a past issue, a publication. It ends in a chevron; pressing it opens it, and its More (if any) sits before the chevron. A shelf row never has a play control.
- **One play control.** `PlayButton` is the only thing that draws play, pause or the spinner: `tone="solid"` once per page in the `PlaylistHeader`, `tone="quiet"` on every track row. No page adds a second one.
- **One header.** Every page opens with a `TopBar`. The three first pages (Home, Library, Agent) have no chevron and the same actions in the same order (`RootActions` in `@/root-actions`: Search on Library only, then Add; the bar adds Settings itself, last, on every page). Every other page has the chevron, whose label is "Back" and nothing else, a small title, and its More. To go up in code call `goBack()`; to open a page, `navigate(href)` or `go(event, href)`.
- **One playlist head.** `PlaylistHeader` has a fixed anatomy: cover with eyebrow, title (two lines at most) and meta at a fixed height; then one action row, quiet actions and More at the left, the play control at the right; then description, progress and notices. So the play control is at the same place on a feed, a book, a playlist and an issue.
- **One vocabulary.** A track row's More comes from `trackActions(track, ctx)` and nowhere else: Play next, Add to queue, Add to playlist…, Mark as heard / not heard, Open the original, Go to {where it is from}, then what the page adds (Remove from this playlist). A shelf row's More is Play, Add to queue, then Unfollow (a feed), Remove from library (a work) or Delete playlist, each asked first with `ConfirmSheet`. A sheet's heading is one short word (`menuTitle`: "Post", "Story", "Feed"), never a headline. Every add is confirmed by `say()`.
- **One sentence for a model that cannot answer.** `ModelNotice` (and `modelSentence` where there is only room for text). No page words this condition itself, and none promises "in a minute" unless `useModel().ok`.
- **One way to say a length and an age.** `spanOf(seconds)` and `agoOf(iso)`.
- **No error codes on screen.** A failure is an `InlineNotice` with one plain sentence and at most one action.
- **Type**: `t-page`, `t-section`, `t-row`, `t-meta`, `t-eyebrow`. **Surfaces**: `bg-background` (page), `bg-card` (raised), `bg-popover` (floating), `bg-surface-0` (the rail), `bg-muted` (a quiet fill). **Lines**: `border-hairline`, or `border-rule` when it must be seen. **Lines**: cards and pressable tiles use `border-2 border-line`. **Accent**: `text-pen` / `bg-pen` with `text-on-pen` on it. One accent, for what is playing, progress, the solid play control and a form's main button. **Shape** (in `index.css`): `lip` / `lip-sm` for anything pressed, `card-line` for a card, `chosen` for the chosen tab or chip, and `btn` with `btn-pen`, `btn-line` or `btn-ink` for a labelled button. No other colours.
- **Checked by a script.** The parts carry `data-ui` marks (`top-bar`, `back`, `track-row`, `row-play`, `shelf-row`, `row-open`, `playlist-header`, `header-play`, `play-button`, `model-notice`), and the audit that reads them must stay clean.

## The parts

| Part | What it is | Props |
| --- | --- | --- |
| `TopBar` | The bar at the top of every page, 48 px, sticky. | `title?`, `titleShown?: "scrolled" \| "always"`, `leading?`, `actions?` (up to two `IconButton`s), `menu?: MenuItem[]`, `menuLabel?` |
| `PlaylistHeader` | The head of a playlist page: cover, kind, title, meta, description, progress, the large play control, actions. | `cover`, `eyebrow?`, `title`, `meta?`, `description?`, `progress?: { value?, label?, detail? }`, `play: { state, label, onPress, disabled? }`, `actions?`, `menu?`, `children?` |
| `TrackRow` | The row for what plays. 56 px with one line of title, 75 with two. Always ends in the quiet play glyph. | `title`, `subtitle?`, one of `number?` / `cover?` / `figure?`, `state?: "idle" \| "playing" \| "paused" \| "preparing" \| "unavailable"`, `heard?`, `progress?` (0..1), `badge?`, `trailing?`, `onPlay`, `actions?: MenuItem[]`, `menuTitle?` |
| `TrackRowSkeleton` | Rows that are loading, same height. | `rows?`, `lead?: "number" \| "cover" \| "none"` |
| `ShelfRow` | The row for what is opened. 72 px, ends in a chevron. | `cover`, `title`, `meta?`, `badge?`, `href` or `onOpen`, `progress?` (0..1), `detail?`, `actions?: MenuItem[]`, `menuTitle?`, `trailing?` |
| `ShelfRowSkeleton` | Shelf rows that are loading. | `rows?` |
| `ModelNotice` | The one notice for a model that cannot answer. Draws nothing when it can. | `what?`, `onRetry?` (also `useModel()`, `modelSentence()`) |
| `PlayButton` | The play control. | `tone?: "solid" \| "quiet"`, `state: "idle" \| "playing" \| "preparing"`, `size?: "sm" \| "md" \| "lg"` (32, 44, 56), `label`, `onPress`, `disabled?` |
| `LikeButton` | The heart, on whatever is playing: Now Playing beside the title, the player bar and the mini player. Pressed, it fills saffron with a pop and the track goes first in Liked (`/list/liked`); the line above the player says so. Every track's More has Like or Remove from Liked too. | `track`, `size?: "sm" \| "md"` (also `likeOrUnlike(track)`) |
| `Mark` | The Echo R: a saffron R with its echo behind it. `wordmark` adds a plain "retold"; `breathe` moves the echo while something plays. | `size?`, `wordmark?`, `breathe?` |
| `Agent` | One of the cast, felt characters for AI at work only: editor, reader, cutter, teller, quizzer, scout. | `who`, `mood?: idle \| working \| asleep \| happy \| worried`, `size?` |
| `Emblem` | Small illustrated marks (an issue's calendar page, clock, retold, original, stories) for where a line icon is flat. | `kind`, `size?`, `day?`, `month?` |
| `Cover` | Art for anything. A Stages colour and the initials, with their echo, from the title; the site's icon or a picture when there is one. | `title`, `kind?`, `size?: 28 \| 40 \| 56 \| 96 \| 160`, `src?`, `home?`, `figure?` |
| `SiteIcon` | A site's icon fitted to its tile: a mark on a flat colour takes that colour and is sized again, a picture fills the tile, a bare mark sits on a tint of its own colour (a one-colour dark mark turns light on a dark page). Fills its parent; `Cover` and `FeedCover` use it. | `src`, `onFailed?` |
| `MoreButton`, `Menu` | The three dots, or any trigger, with a list of actions. | `items: MenuItem[]`, `label`, `title?` (+ `children`, `align?` on `Menu`) |
| `ActionSheet` | The bare sheet, for a form or a picker. A dialog on a wide screen. | `open`, `onClose`, `title?`, `children` |
| `IconButton` | A quiet round 44 px button holding an icon. | `label`, `onPress`, `children`, `pressed?`, `disabled?` |
| `Chip` | A filter. | `label`, `on`, `onPress`, `count?` |
| `ProgressBar` | Work with a known length, or without one (leave `value` out). | `value?` (0..1), `label?`, `detail?`, `size?: "sm" \| "md"` |
| `Section` | A titled group of rows, such as a part of a book. | `title`, `count?`, `progress?`, `action?`, `collapsible?`, `defaultOpen?`, `open?`, `onOpenChange?`, `children` |
| `EmptyState` | A list with nothing in it. | `icon?`, `title`, `text?`, `action?: { label, onPress }` |
| `InlineNotice` | One sentence, one action. | `tone?: "info" \| "working" \| "problem"`, `children`, `action?: { label, onPress, busy? }` |

`MenuItem` is `{ label, icon?, hint?, checked?, disabled?, destructive?, onSelect }` or `"-"` for a rule.

## Putting a page on these

A page's own padding is `px-4 md:px-6` for text and `px-2 md:px-4` around rows (a row has 8 px of its own).

For the cover of whatever a track belongs to, use `trackCover(track, home)` from `@/player/player`, so a row, the mini player and the queue agree.

## Sortable

`Sortable({ items, keyOf, nameOf, onArrange(item, slot), render(item, index) })` puts a drag handle at the left of each row. The queue and a hand-made playlist use it. Keep Move up and Move down in the row's menu as well.

`TrackRow` has `reserve="figure"` for a list where only some rows have a figure, and its menu shows the row's own title under one word for what it is. `wholeActions(entries, player, name)` gives a playlist's head menu Play next, Add to queue and Add to playlist… for everything in it.
