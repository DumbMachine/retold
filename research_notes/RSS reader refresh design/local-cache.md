# Local feed cache

Facts below are from reader source, manuals, and HTTP caching specs as of this pass (2026). Design recommendations are only in **Inferences**. Hosted readers (Miniflux, FreshRSS) are cited only where the local lesson is explicit: what one feed row stores, and what a failed refresh is allowed to touch.

## What do readers persist per feed?

### Takeaway

Local readers persist parsed items, not the raw feed document, as the thing the UI reads. Beside the items they keep HTTP validators (ETag and Last-Modified), a fetch or check time, and an error flag. Miniflux also stores the next time to fetch. Raw XML, when kept at all, is a short-lived fetch cache separate from the item rows.

### Cited Findings

- NetNewsWire stores each account’s articles in `DB.sqlite3`, feed attributes that do not belong in OPML in `FeedMetadata.plist`, and the feed list in `Subscriptions.opml`. The local account reads feeds directly and does not sync. — [Accounts](https://github.com/Ranchero-Software/NetNewsWire/blob/main/Technotes/Accounts.markdown)
- NetNewsWire splits immutable article rows (`articleID`, `title`, `contentHTML`, `uniqueID`, `url`, and related columns) from mutable status rows (`read`, `starred`, `dateArrived`). — [Articles and statuses](https://github.com/Ranchero-Software/NetNewsWire/blob/941342f12221880753cd7e426cf6fa59d31029e5/Technotes/ArticlesAndStatuses.markdown)
- On a successful download NetNewsWire stores an MD5 of the raw body and the `ETag` and `Last-Modified` values to send on the next request. It does not use dates inside the feed to decide whether to parse. — [Avoid feed parsing](https://github.com/Ranchero-Software/NetNewsWire/blob/main/Technotes/AvoidFeedParsing.markdown); [conditional GET bug writeup, 2024](https://inessential.com/2024/08/03/netnewswire_and_conditional_get_issues.html)
- NetNewsWire stores `ETag` and `Last-Modified` for every feed. It stores `Cache-Control` only for OpenRSS feeds, because honoring ordinary feeds’ `Cache-Control` produced multi-day gaps between updates. — [Conditional HTTP requests](https://github.com/Ranchero-Software/NetNewsWire/issues/4345)
- Newsboat’s `rss_feed` row is the feed URL, site URL, title, RTL flag, `lastmodified`, and `etag`. Items live in `rss_item` (guid, title, author, url, feedurl, pubDate, content, unread, enclosure fields, deleted). There is no raw-XML column. — [cache.cpp schema](https://github.com/newsboat/newsboat/blob/master/src/cache.cpp)
- Newsboat saves each feed’s `Last-Modified` and `ETag` and sends them so the server can answer with no body. `always-download` turns that off for listed URLs. `refresh-on-startup` and `auto-reload` both default to no, so opening the app does not refetch. — [Newsboat 2.41 manual](https://newsboat.org/releases/2.41/docs/newsboat.html)
- Miniflux’s feed row stores `checked_at`, `next_check_at`, `etag_header`, `last_modified_header`, `parsing_error_message`, `parsing_error_count`, and `ignore_http_cache`. Entries store the parsed title, URL, content, author, published time, and a hash. — [feed model](https://github.com/miniflux/v2/blob/main/internal/model/feed.go); [API feed object](https://miniflux.app/docs/api.html)
- Miniflux sends the stored ETag and Last-Modified unless `ignore_http_cache` or a forced refresh is set. If the response is not modified, it still copies a new `Last-Modified` onto the feed, citing RFC 9111 sections 3.2 and 4.3.4, and does not reparse. A modified body is parsed and the new validators are stored only after that parse. — [handler.go](https://github.com/miniflux/v2/blob/main/internal/reader/handler/handler.go)
- Miniflux’s next check is at least the scheduler minimum, and at least the largest of the RSS TTL, `Cache-Control` max-age, `Expires`, and `Retry-After`. The result is clamped to a maximum (default 1440 minutes). Round-robin minimum defaults to 60 minutes; entry-frequency minimum defaults to 5 minutes and maximum to 1440. The background scheduler wakes every `POLLING_FREQUENCY` minutes (default 60) and selects feeds whose `next_check_at` has passed and whose `parsing_error_count` is under `POLLING_PARSING_ERROR_LIMIT` (default 3). — [feed.go ScheduleNextCheck](https://github.com/miniflux/v2/blob/main/internal/model/feed.go); [configuration](https://miniflux.app/docs/configuration.html)
- FreshRSS’s SQLite `feed` row stores `url`, `name`, `website`, `description`, `lastUpdate`, `error`, `ttl`, and cached unread/entry counts. It does not store ETag or Last-Modified as columns on that row. — [install.sql.sqlite.php](https://github.com/FreshRSS/FreshRSS/blob/edge/app/SQL/install.sql.sqlite.php)
- FreshRSS also keeps the fetched body in a file cache. A file newer than `cache_duration` (default 800 seconds, clamped by default between 60 and 86400 seconds) is served with a synthetic status of `-200` and no network request. Age-based deletion of those files is separate: `CLEANCACHE_HOURS` defaults to 720 hours (30 days). — [httpUtil.php](https://github.com/FreshRSS/FreshRSS/blob/edge/app/Utils/httpUtil.php); [config.default.php](https://github.com/FreshRSS/FreshRSS/blob/HEAD/config.default.php); [cache cleanup discussion, Aug 2026](https://github.com/FreshRSS/FreshRSS/discussions/9221)
- FreshRSS skips a pull when `now <= lastUpdate + ttl` (default `ttl_default` 3600 seconds). On a fetch exception it sets `error` and `lastUpdate` and leaves the entry table alone. HTTP 410 mutes the feed. — [feedController.php](https://github.com/FreshRSS/FreshRSS/blob/43248b461d4f7b74fe0ab761259ef29e4b0636c6/app/Controllers/feedController.php); [FeedDAO::updateLastUpdate](https://github.com/FreshRSS/FreshRSS/blob/aeb55693/app/Models/FeedDAO.php); [config-user.default.php](https://github.com/FreshRSS/FreshRSS/blob/edge/config-user.default.php)

### Inferences

- For a single-user local reader, one feed record should hold: feed URL, site URL, title, `etag`, `last_modified` (the header strings verbatim), a hash of the last raw body, `fetched_at` (last attempt), `succeeded_at` (last parse that committed), `error_message`, `error_count`, and `next_fetch_at`.
- The feed page should read parsed item rows. Do not keep raw XML as the paint source. A partial download file is useful only to resume a fetch; it is not a feed.
- Copy NetNewsWire’s lesson on validators: always store `ETag` and `Last-Modified`, and do not let a publisher’s `Cache-Control` hide items or stretch the refresh gap past a local maximum. Miniflux’s clamp (default 24 hours) is the hosted version of that cap. A local app can use a shorter cap, on the order of the FreshRSS default TTL of one hour, because the user is the only client.
- Update validators even when the body hash matches. NetNewsWire’s 2024 bug skipped that and then kept sending stale validators.
- Store read and starred state on a separate row from the item text, as NetNewsWire does, so a refresh cannot reset them.

### Gaps

- This pass did not read `UpdateFeedError` in Miniflux, so it is not confirmed which columns a failed refresh persists besides the translated error message. The error path does not call `RefreshFeedEntries`.
- FreshRSS’s edge `httpUtil.php` shows a time-based file cache. This pass did not confirm whether current FreshRSS sends `If-None-Match`. A January 2024 report said clients identifying as FreshRSS 1.23.1 sent an `If-Modified-Since` value that was not the origin’s `Last-Modified` and sent no `If-None-Match`. — [issue 6056](https://github.com/FreshRSS/FreshRSS/issues/6056)

## How does stale-while-revalidate apply to feeds?

### Takeaway

HTTP caching allows a stale stored response to be served immediately while it is revalidated, or when revalidation fails, only when a directive or an out-of-band rule says so. Feed readers already do the useful half of that by painting the last parsed items and refreshing on their own schedule. They should not block the page on the network, and they should not treat a feed’s `Cache-Control` as a reason to show nothing.

### Cited Findings

- RFC 9111: a cache must not serve a stale response if `no-cache`, `must-revalidate`, or an applicable shared-cache directive forbids it. Otherwise it must not serve a stale response unless it is disconnected or the client or origin explicitly allows it (`max-stale`, the RFC 5861 extensions, or an out-of-band contract). — [RFC 9111 §4.2.4](https://www.rfc-editor.org/rfc/rfc9111.html#section-4.2.4)
- `must-revalidate` means that once a response is stale it cannot be reused until the origin validates it. If the cache is disconnected, it must generate an error rather than reuse the stale response. — [RFC 9111 §5.2.2.2](https://www.rfc-editor.org/rfc/rfc9111.html#section-5.2.2.2)
- When no explicit expiry is present, a cache may assign a heuristic lifetime. The spec suggests no more than a fraction of the age since `Last-Modified`, “a typical setting of this fraction might be 10%.” Heuristics must not override an explicit expiry. — [RFC 9111 §4.2.2](https://www.rfc-editor.org/rfc/rfc9111.html#section-4.2.2)
- A 304 means the stored response can be updated and reused. The cache must update the stored header fields from the 304. — [RFC 9111 §4.3.4](https://www.rfc-editor.org/rfc/rfc9111.html#section-4.3.4)
- `stale-while-revalidate=<seconds>` lets a cache return a stale response immediately and revalidate without blocking, for that many seconds after freshness ends. After the window, the next request blocks on validation. The extension is meant to be triggered by a real request, not by a timer that amplifies traffic. — [RFC 5861 §3](https://httpwg.org/specs/rfc5861.html)
- `stale-if-error` lets a cache serve the stale response when it cannot reach the origin while revalidating. — [RFC 5861 §4](https://httpwg.org/specs/rfc5861.html)
- Newsboat’s article list is the on-disk items. Startup does not reload unless `refresh-on-startup` or `auto-reload` is turned on (both default to no). A reload that gets “not modified” marks success and does not replace the feed. — [Newsboat 2.41 manual](https://newsboat.org/releases/2.41/docs/newsboat.html); [reloader.cpp](https://github.com/newsboat/newsboat/blob/master/src/reloader.cpp)
- NetNewsWire’s speed writeup treats conditional GET and the body hash as ways to skip parsing, and treats the SQLite database, run off the main thread, as the reason the UI is fast. — [Why NetNewsWire is fast](https://inessential.com/2020/05/18/why_netnewswire_is_fast.html)
- Miniflux, on an unmodified response, does not replace entries. It may update `Last-Modified`, then clears the error counter and writes the feed row. — [handler.go](https://github.com/miniflux/v2/blob/main/internal/reader/handler/handler.go)

### Inferences

- The feed page is not an HTTP cache, and `must-revalidate` is the wrong rule for it. A disconnected reader that refused to show stale items would be an empty app. The out-of-band contract for this app is: the last good item list is always servable.
- Three UI states:
  - **Fresh hit.** `succeeded_at` is inside the local interval (a reasonable local default is one hour, matching FreshRSS `ttl_default`, with a hard cap of 24 hours so a wild `max-age` cannot stall the feed). Render the stored items. Do not start a request.
  - **Stale hit.** The interval has passed, or the user asked to refresh. Render the stored items in the same frame, then revalidate in the background with `If-None-Match` and `If-Modified-Since`. A 304 only refreshes `succeeded_at` and the stored validators. A 200 is parsed, compared to the stored body hash, and committed only after the hash or the item write succeeds. The list swaps to the new rows after the commit. The list never goes blank to show a spinner.
  - **Failed refresh.** See the last question. The list stays on the last commit. Show the error and the age of `succeeded_at`.
- Do not wait for the `stale-while-revalidate` window to expire and then block the page. Feed traffic is sparse; RFC 5861 notes that a short window means many requests miss it and block. A local reader can keep serving the last good list indefinitely and only change the error indicator.
- Drive background refresh from opening the feed or from an explicit refresh, plus a timer while the app is open. Do not refetch on a timer when the app is closed. RFC 5861 warns that unsolicited revalidation amplifies load.

### Gaps

- This pass did not find a reader that implements the `stale-while-revalidate` response directive by name. The same behavior is a product rule (paint the database, refresh beside it), not a parser of that token.
- No source in this pass states a single best freshness interval for a local reader. The numbers above are the defaults those projects already ship.

## How long do readers keep items, and how do they deduplicate?

### Takeaway

Identity is per feed and is the item’s guid when it has one, with a documented fallback to the link and then the title. A separate content hash is what detects an edit. Retention is a later delete of old or dropped items, and an empty or failed response is not a reason to delete. Defaults differ: Newsboat keeps everything until configured otherwise; FreshRSS defaults to three months and 200 items; Miniflux archives read items after 60 days and unread after 180; NetNewsWire’s local account shows only what the current feed still contains, except starred items.

### Cited Findings

- Newsboat `get_guid` uses the RSS guid, else `link + pubDate`, else the link, else the title, else an empty string. The comment says the fallback cannot recognize a duplicate once the title or link changes. — [rssparser.cpp](https://github.com/newsboat/newsboat/blob/master/src/rssparser.cpp)
- Newsboat `max-items` defaults to 0, which keeps every article. `keep-articles-days` defaults to 0, which disables age deletion. Setting it above 0 deletes items whose `pubDate` is older than that many days, at startup via `clean_old_articles`. Items that have left the upstream feed are still readable. `remove_old_deleted_items` deletes only rows already marked `deleted = 1`, and it skips that cleanup when the reload produced no guids. — [Newsboat 2.41 manual](https://newsboat.org/releases/2.41/docs/newsboat.html); [cache.cpp](https://github.com/newsboat/newsboat/blob/master/src/cache.cpp)
- Newsboat’s manual states that a feed only contains its latest items, and that `max-items` does not fetch older ones. RFC 5005 paging is not implemented. — [Newsboat FAQ](https://github.com/newsboat/newsboat/blob/master/doc/faq.asciidoc)
- Miniflux’s RSS adapter hashes identity with SHA-256: the guid for the first occurrence of that guid; `guid|url` or `guid|position` when the same guid repeats in one document; otherwise the URL; otherwise `title + content`. Lookup is `(feed_id, hash)`. — [adapter.go](https://github.com/miniflux/v2/blob/main/internal/reader/rss/adapter.go)
- On refresh, Miniflux inserts when that hash is new and, unless the crawler or `ignore_entry_updates` is on, updates title, URL, content, author, tags, and language of an existing hash. It does not change `published_at`, because a missing date would become “now” and reorder history. Deleted entries leave a tombstone on `(feed_id, hash)` so a later refresh does not reinsert them. Archiving defaults: read entries after 60 days, unread after 180, both skipping bookmarked and shared entries; `-1` disables a side. Cleanup runs every 24 hours. — [handler.go](https://github.com/miniflux/v2/blob/main/internal/reader/handler/handler.go); [entry.go storage](https://github.com/miniflux/v2/blob/main/internal/storage/entry.go); [configuration](https://miniflux.app/docs/configuration.html)
- FreshRSS decides the guid from the feed’s `unicityCriteria`. The default is the item’s native id. Alternatives include the permalink and SHA-1 of combinations of link, date, title, and content. A blank result falls through native id, then permalink plus date, then title, then content. Existing guids are loaded with their content hashes; a different hash updates the stored entry instead of inserting another row. — [Feed.php decideEntryGuid](https://github.com/FreshRSS/FreshRSS/blob/aeb55693/app/Models/Feed.php); [entry management](https://deepwiki.com/FreshRSS/FreshRSS/3.2-entry-management)
- FreshRSS’s default archiving is `keep_period` `P3M`, `keep_max` 200, `keep_min` 50, keep favourites, keep labels, do not keep unreads. Purge uses the discovery time (`lastSeen`), not the published date. An article still in the upstream feed is kept regardless of policy. The delete also refuses to remove the articles seen on the latest refresh. Purge runs on a random subset of refreshes (about 1 in 30 in the controller that was read), not on every fetch. — [config-user.default.php](https://github.com/FreshRSS/FreshRSS/blob/edge/config-user.default.php); [archiving docs](https://freshrss.github.io/FreshRSS/en/users/05_Configuration.html); [EntryDAO::cleanOldEntries](https://github.com/FreshRSS/FreshRSS/blob/aeb55693/app/Models/EntryDAO.php)
- NetNewsWire local and iCloud accounts show articles still in the feed, plus starred articles forever. While processing a feed, articles that disappeared are deleted unless the feed came back with zero articles, in which case nothing is deleted. Status rows for a gone article are kept 30 days so a later reappearance is not treated as new. Syncing accounts instead keep read articles for 90 days and leftover statuses for 180 days, for the same reappearance reason, including items that have no `pubDate`. — [Retention policy](https://github.com/Ranchero-Software/NetNewsWire/blob/main/Technotes/RetentionPolicy.markdown); [articles and statuses](https://github.com/Ranchero-Software/NetNewsWire/blob/941342f12221880753cd7e426cf6fa59d31029e5/Technotes/ArticlesAndStatuses.markdown)
- NetNewsWire’s retention note says databases of about 1 GB already happen, and unbounded article HTML makes the app slow and large. The product is defined as keeping up with what is new, not as an archive. — [Retention policy](https://github.com/Ranchero-Software/NetNewsWire/blob/main/Technotes/RetentionPolicy.markdown)

### Inferences

- Deduplicate inside one feed with a stable identity, in this order: guid, else canonical item URL, else title plus published time. Hash that string. Do not put the body in the identity, or every edit becomes a second item. Newsboat’s `link+pubDate` fallback is stricter than “link alone” and will duplicate an item whose date string changes; prefer the link alone when the guid is missing.
- Keep a second, content hash if edited posts should refresh the stored summary. Miniflux does the update by default when the crawler is off. Match that: update the summary in place, and do not change the arrival time or the read flag.
- Keep a tombstone only if the user can delete an item. Otherwise the next refresh would insert it again, which is what Miniflux’s `entry_tombstones` prevents.
- Retention for this app: keep items that have fallen off the feed for a bounded time (FreshRSS’s default of three months or 200 items is a concrete bound; Newsboat’s default of “keep all” is how databases reach the size NetNewsWire warns about). Starred or queued items stay. Never delete because a response was empty, a parse failed, or the new document’s guid set is empty. That is the overlap of NetNewsWire’s empty-feed rule, Newsboat’s “no guids means do not clean,” and FreshRSS’s “keep what the last refresh saw.”

### Gaps

- The FreshRSS content-hash algorithm was not opened in source here. A secondary summary describes it as CRC32b. The primary fact used above is only that a stored hash is compared and a mismatch updates the row. — [entry management summary](https://deepwiki.com/FreshRSS/FreshRSS/3.2-entry-management)
- NetNewsWire’s retention note describes the intended local policy. This pass did not trace the Swift call that deletes dropped articles to confirm the empty-feed guard is unchanged on the shipping branch.

## How should article-page fetches differ from feed fetches?

### Takeaway

The feed fetch is one conditional GET of the feed document, and it stores the item summary that was inside that document. Fetching the article HTML is a second request, off by default, done for a new item or on demand, and its failure must leave the feed summary in place. Readers that do extract full text usually write it into the same item content field; they do not refetch every article when the feed is merely opened.

### Cited Findings

- Miniflux’s crawler defaults off. During a refresh it scrapes an entry only when the crawler is on and the entry is new, or when the refresh is forced. `IsNewEntry` is false when the hash is already stored or tombstoned, and the comment says that is so the crawler is not repeated for items that will be discarded. If the scrape errors, the feed content is kept; content is replaced only when the scraper returns no error and a non-empty body. When the crawler is on, later refreshes do not update existing entries, so a later short feed blurb does not overwrite the scraped text. — [processor.go](https://github.com/miniflux/v2/blob/main/internal/reader/processor/processor.go); [handler.go](https://github.com/miniflux/v2/blob/main/internal/reader/handler/handler.go); [IsNewEntry](https://github.com/miniflux/v2/blob/main/internal/storage/entry.go)
- Miniflux’s on-demand fetch is `GET /v1/entries/{id}/fetch-content`. `update_content=true` writes the extracted HTML back onto that entry. The default is not to write. — [API](https://miniflux.app/docs/api.html)
- Newsboat `download-full-page` defaults to no. When it is yes, items that have a link and no content have that link downloaded and the result stored as the item content, only as part of downloading the feed. A maintainer note says cached items are not revisited until the feed is actually downloaded again. — [Newsboat 2.41 manual](https://newsboat.org/releases/2.41/docs/newsboat.html); [issue 931](https://github.com/newsboat/newsboat/issues/931)
- NetNewsWire stores `contentHTML` on the article row from the feed parse. The conditional-GET and hash notes are about the feed document, not about refetching each item URL. — [Avoid feed parsing](https://github.com/Ranchero-Software/NetNewsWire/blob/main/Technotes/AvoidFeedParsing.markdown)

### Inferences

- Feed open reads item rows only. It must not GET each item URL.
- Full text is a second cache, keyed by the item URL (or by feed identity plus URL). Fill it when the user opens the article, or when a background pass decides the feed body is only a blurb. A failed page fetch stores an error on that article record and leaves the feed summary as the text the UI can still show.
- Prefer a separate article record over Miniflux’s “replace `entries.content`.” Replacing the summary couples the feed refresh to the article cache: Miniflux then has to disable entry updates whenever the crawler is on, or the next feed document clobbers the extraction. A separate row can expire or be rebuilt without touching the list the feed page paints.
- Give the article cache its own timestamp and TTL. It is not invalidated by a feed 304, and a feed refresh does not refetch it. Invalidate it when the item’s content hash changes, or when the user asks to reload that article.

### Gaps

- This pass did not find a FreshRSS core table that stores extracted article HTML apart from the entry body. Full-text behavior there may live in extensions and was not reviewed.
- No source gave a measured cost for scraping every item on feed open. The concrete warning is Newsboat’s manual: `download-full-page` “may significantly increase the download times of empty feeds.”

## What makes the first paint fast?

### Takeaway

The first paint is a bounded read of item rows already on disk. Network, feed parsing, and article-page extraction stay off that path. Readers that feel immediate either do not refresh on startup, or they refresh only after the database view is up, and they skip parsing when the body has not changed.

### Cited Findings

- Newsboat starts on the feed list and shows cached articles without a reload. `refresh-on-startup` defaults to no. `reload-threads` defaults to 1. `download-timeout` defaults to 30 seconds and `download-retries` defaults to 1, so a refresh that did run on the paint path would stall the UI for that long. — [Newsboat 2.41 manual](https://newsboat.org/releases/2.41/docs/newsboat.html)
- A 2025 Newsboat report says that when startup reload waits on a remote account, cached articles cannot be read until the connection returns. The request was to show the cache first. — [issue 3136](https://github.com/newsboat/newsboat/issues/3136)
- NetNewsWire runs the database on a serial queue so it does not block the main thread, uses the body hash to skip parsing, and uses conditional GET so an unchanged feed often has no body to parse. The author identifies the database work as the main reason the app is fast. — [Why NetNewsWire is fast](https://inessential.com/2020/05/18/why_netnewswire_is_fast.html)
- Miniflux selects a batch of due feeds (`next_check_at`, error limit) rather than every feed on every request, and it scrapes only new entries. — [batch query](https://github.com/miniflux/v2/blob/9a774083ab4f61f7d604fb950bdd6aff029824a1/internal/storage/batch.go); [processor.go](https://github.com/miniflux/v2/blob/main/internal/reader/processor/processor.go)
- FreshRSS will not pull a feed whose `lastUpdate + ttl` is still in the future, and it will not hit the network when the SimplePie file is younger than `cache_duration`. — [feedController.php](https://github.com/FreshRSS/FreshRSS/blob/43248b461d4f7b74fe0ab761259ef29e4b0636c6/app/Controllers/feedController.php); [httpUtil.php](https://github.com/FreshRSS/FreshRSS/blob/edge/app/Utils/httpUtil.php)

### Inferences

- On feed open: one indexed read, `WHERE feed_id = ? ORDER BY published_at DESC LIMIT N`, with N large enough for the list and no larger. Do not load every stored article, and do not join article-page bodies into that query.
- Return that result before any HTTP call. If the feed is stale, start one feed GET after the response is sent. Cap that GET (Newsboat’s 30 second timeout is a real bound; a local UI can use a shorter one because the list is already visible).
- Skip the parser when the new body hash equals the stored hash. Skip the GET entirely on a fresh hit.
- Do not walk item URLs on this path. Article extraction is scheduled from the open article, or from a background queue of items whose feed text is short, one page at a time.

### Gaps

- This pass did not measure query time or a recommended `LIMIT` for this app’s store. NetNewsWire’s 1 GB warning is the only size figure found, and it is anecdotal. — [Retention policy](https://github.com/Ranchero-Software/NetNewsWire/blob/main/Technotes/RetentionPolicy.markdown)

## How do readers survive a failed refresh?

### Takeaway

A failed fetch or parse writes an error onto the feed and does not replace or delete the last good items. A successful “not modified” is not a failure and does not rewrite items either. Deletion runs only after a successful parse that actually contains items, and even then only under the retention rule.

### Cited Findings

- Newsboat calls `replace_feed` (which writes the cache) only when parsing returns a feed. `NotModifiedException` sets download status success and does not replace. Any other retrieve or parse error sets `DL_ERROR`, shows the error, and does not call `replace_feed`. — [reloader.cpp](https://github.com/newsboat/newsboat/blob/master/src/reloader.cpp); [controller.cpp replace_feed](https://github.com/newsboat/newsboat/blob/master/src/controller.cpp)
- Miniflux, on a transport error, rate limit, or parse error, translates the message onto the feed and calls `UpdateFeedError`. It returns before `RefreshFeedEntries`. The error counter increments in `WithTranslatedErrorMessage`. A later success calls `ResetErrorCounter`. After `POLLING_PARSING_ERROR_LIMIT` failures (default 3), the feed drops out of automatic polling until a manual refresh. — [handler.go](https://github.com/miniflux/v2/blob/main/internal/reader/handler/handler.go); [feed.go](https://github.com/miniflux/v2/blob/main/internal/model/feed.go); [configuration](https://miniflux.app/docs/configuration.html)
- FreshRSS on `FreshRSS_Feed_Exception` logs, calls `updateLastUpdate(id, true)` so `error` is 1 and `lastUpdate` moves forward, unlocks, and continues. It does not run the entry commit on that path. HTTP 410 also mutes the feed. An unchanged cached feed is explicitly not treated as an empty feed. — [feedController.php](https://github.com/FreshRSS/FreshRSS/blob/43248b461d4f7b74fe0ab761259ef29e4b0636c6/app/Controllers/feedController.php)
- NetNewsWire local cleanup refuses to delete articles when the processed feed contains zero articles. — [Retention policy](https://github.com/Ranchero-Software/NetNewsWire/blob/main/Technotes/RetentionPolicy.markdown)
- Newsboat will not delete already-deleted rows when the guid list from the reload is empty, and the log line says it is skipping cleanup because the reload detected no changes. — [cache.cpp remove_old_deleted_items](https://github.com/newsboat/newsboat/blob/master/src/cache.cpp)
- Miniflux still schedules `next_check_at` before the request returns. A 429 then schedules again using `Retry-After` as the floor, still clamped by the scheduler maximum. — [handler.go](https://github.com/miniflux/v2/blob/main/internal/reader/handler/handler.go)

### Inferences

- Commit rule: write item changes only inside the success path, after the body has been parsed and is non-empty. A 304 commits validators and `succeeded_at` only. A timeout, non-304 HTTP error, or parse error commits `error_message`, increments `error_count`, sets `fetched_at`, and leaves `succeeded_at` and the item rows untouched.
- Back off `next_fetch_at` on failure (Miniflux stops after three automatic failures; a local app can keep trying with a capped delay, since one user is not a polling fleet). A 429 should wait at least `Retry-After`, and still not past the local maximum.
- The feed page on a failed refresh shows the last committed items, the error text, and how long ago `succeeded_at` was. It does not replace the list with an error screen when any last good items exist.
- Do not advance a “this item was seen in the feed” timestamp on a failed attempt. FreshRSS uses `lastSeen` both for purge and for “keep the last refresh.” Stamping it on failure would make a later purge treat the failure as a successful sighting, or, if the opposite mistake is made, would let purge delete items the user can still read.

### Gaps

- It is not confirmed whether Miniflux’s `UpdateFeedError` also persists the `next_check_at` that was computed before the failed request. The visible behavior is that entries are not rewritten.
- Newsboat’s `DL_ERROR` is an in-memory status on the feed object. This pass did not find a durable error column in `rss_feed`. A local app that must show the last error after a restart needs a column Newsboat does not have.
