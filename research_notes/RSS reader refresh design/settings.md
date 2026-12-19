# Feed refresh settings a local RSS reader exposes

Scope: one local, single-user reader and one settings page. Compared with what NetNewsWire, Reeder, Newsboat, Thunderbird, FreshRSS, Miniflux, and Feedly actually ship. Versions and docs checked against sources current through 2026. Facts below are sourced. The "Inferences" bullets are recommendations for this app and are not documented settings of those products.

Product versions the sources describe:

- NetNewsWire 7.0.6 (Mac and iOS), released 26 May 2026. — [Mac release](https://github.com/Ranchero-Software/NetNewsWire/releases/tag/mac-7.0.6); [iOS release](https://github.com/Ranchero-Software/NetNewsWire/releases/tag/ios-7.0.6)
- Newsboat configuration reference for release 2.40, the newest manual returned from newsboat.org. No newer newsboat.org manual appeared in search. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- Thunderbird: per-feed intervals have been in the product since the Thunderbird 60 notes; a hands-on review is dated 23 October 2024; a bug filed against a June 2025 build still treats 100 minutes as the default for a newly added feed. The exact Thunderbird version string of that 2025 build was not in the bug text. — [Thunderbird 60 notes, cited from a forum](https://forums.theregister.com/post/reply/3631824); [23 Oct 2024 review](https://www.virtualcuriosities.com/articles/2580/my-review-of-thunderbird-as-an-rss-client); [bug 1970219](https://bugzilla.mozilla.org/show_bug.cgi?id=1970219)
- FreshRSS: user-config default on the `edge` branch, user docs, and maintainer comments through 30 January 2025. — [config-user.default.php](https://github.com/FreshRSS/FreshRSS/blob/edge/config-user.default.php); [Refreshing feeds](https://freshrss.github.io/FreshRSS/en/users/09_refreshing_feeds.html)
- Miniflux: current configuration reference on miniflux.app. A per-feed interval pull request was closed unmerged on 1 August 2026, so that control is not a shipped setting. — [Configuration](https://miniflux.app/docs/configuration.html); [PR 4293](https://github.com/miniflux/v2/pull/4293)
- Reeder: current help at reeder.app does not document a minute interval. Reeder Classic's three sync modes are described in secondary write-ups (2014 through a Reeder 5 tutorial), not in the current help page. — [Reeder help](https://www.reeder.app/help/)
- Feedly: plan polling docs plus the publisher-facing poller page. Feedly is a hosted service, included only as a contrast with a local reader. — [How often does Feedly update feeds?](https://docs.feedly.com/article/212-how-often-does-feedly-update); [Feedly Poller](https://feedly.com/poller.html)

## Which readers offer a global refresh interval, a per-feed override, a manual refresh, and a refresh-on-startup switch? What are the allowed values?

### Takeaway

Three local-or-self-hosted readers expose a real interval: Newsboat (global minutes, default 60, auto-reload off), FreshRSS (global floor, default 1 hour, per-feed override down to 15 minutes), and Thunderbird (account default 100 minutes, per-feed number from 1 minute upward, or never). NetNewsWire 7 removed the interval control. Current Reeder help and Feedly do not let the user pick minutes. Manual refresh exists in every local reader checked. A startup switch is a first-class setting in Newsboat (default off) and one of three sync modes in Reeder Classic; it is not a settings-page control in NetNewsWire, FreshRSS, Miniflux, or Feedly.

### Cited Findings

Newsboat, global interval and startup, from the 2.40 configuration reference:

- `reload-time` is the number of minutes between automatic reloads. Default 60. The manual's example is 120. An earlier syntax example in the same manual uses `reload-time=15`. No minimum or maximum is stated. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- `auto-reload` default `no`. `yes` reloads every feed at startup and then again every `reload-time` minutes. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- `refresh-on-startup` default `no`. `yes` reloads every feed when Newsboat starts, same as `-r`, and does not keep reloading. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- `suppress-first-reload` default `no`. `yes` skips the startup reload when `auto-reload` is `yes`. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- Manual refresh is a key, not a setting: `R` reloads the selected feed, Shift+R reloads all feeds. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- The 2.40 configuration command list has no per-feed reload interval. `always-download` is per URL, and it disables conditional GET for those URLs. It does not set a different period. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)

FreshRSS, global floor plus per-feed override:

- The setting is named "Do not automatically refresh more often than" and lives under Configuration, Archiving. It is a minimum gap, not a cron expression. The cron job may run as often as the operator wants; a feed last fetched more recently than this value is skipped. — [Refreshing feeds](https://freshrss.github.io/FreshRSS/en/users/09_refreshing_feeds.html); [issue 5615, Frenzie, 29 Aug 2023](https://github.com/FreshRSS/FreshRSS/issues/5615)
- Shipped default is `ttl_default` of 3600 seconds, one hour, in `config-user.default.php` on `edge`. A December 2024 discussion reply also says the default is 1 hour and that the UI can be lowered to 20 minutes. — [config-user.default.php](https://github.com/FreshRSS/FreshRSS/blob/edge/config-user.default.php); [discussion 7124](https://github.com/FreshRSS/FreshRSS/discussions/7124)
- The global control cannot be set faster than every 20 minutes. Individual feeds can be set down to 15 minutes, and that per-feed value overrides the global one. Maintainer comments repeating this: 20 May 2016, 25 October 2019, and 30 January 2025. — [Refreshing feeds](https://freshrss.github.io/FreshRSS/en/users/09_refreshing_feeds.html); [issue 1158](https://github.com/FreshRSS/FreshRSS/issues/1158); [issue 2595](https://github.com/FreshRSS/FreshRSS/issues/2595); [issue 7273](https://github.com/FreshRSS/FreshRSS/issues/7273)
- In a 2018 maintainer comment on the data model, `feed.ttl` uses `-2` for "use the global setting", `-1` for "never refresh", and a positive number of seconds at or above 900 for a per-feed period (900 = 15 minutes, 1200 = 20 minutes). — [PR 1750 comment](https://github.com/FreshRSS/FreshRSS/pull/1750)
- The full list of longer menu entries (hours, days, a month) was not retrieved. The archiving view path tried on `edge` returned 404. A 2019 pull request proposed a 10-minute option and a span "from 10min to 1mo"; the maintainer rejected treating under 15 minutes as useful, and 2025 comments still state the 15/20 minute floors. Those menu endpoints are not cited as current. — [PR 2263](https://github.com/FreshRSS/FreshRSS/pull/2263)
- Manual refresh: a navigation-menu action updates every feed, and the feed menu updates the selected feed. A progress bar is shown for the full update. — [Refreshing feeds](https://freshrss.github.io/FreshRSS/en/users/09_refreshing_feeds.html)
- There is no "refresh on application startup" switch. Refresh is a cron script (`app/actualize_script.php`) or an HTTP cron URL. Docker's `CRON_MIN` schedules that script; leaving it empty disables the in-container cron. The docs' recommended Docker example is `13,43` (twice an hour), and they say the script will not update a given feed more often than every twenty minutes, so a faster cron does not help past that floor. — [Automatic feed updating](https://freshrss.github.io/FreshRSS/en/admins/08_FeedUpdates.html)

Thunderbird, account default plus a free per-feed number:

- Account settings for a Blogs & News Feeds account include "Check for new articles every N minutes". A June 2025 bug report says a feed added into an existing subfolder still receives 100 minutes even after the account value was changed to 1 day, and that the folder-level control is greyed out in Subscribe. Choosing the account root in Subscribe does use the changed account value. So 100 minutes is still the code default for a new feed, and the account control does not reliably become the default for feeds placed in subfolders. — [bug 1970219](https://bugzilla.mozilla.org/show_bug.cgi?id=1970219)
- The same 100-minute account default is what the per-feed work preserved: the patch reviewer was told the internal scan is every 1 minute, while "the default for network downloads for individual feed urls remains 100min." That patch shipped the per-feed control (bug resolved fixed, milestone recorded as Thunderbird 54; the user-facing note cited for Thunderbird 60 is "Individual feed update interval"). — [bug 1312813](https://bugzilla.mozilla.org/show_bug.cgi?id=1312813); [Thunderbird 60 note via The Register forums](https://forums.theregister.com/post/reply/3631824)
- A 23 October 2024 hands-on review of the feed subscription dialog: each feed has a numeric update interval, observed from 1 minute up to an unbounded number of days (the field accepted a 1e27-scale value and then displayed it in floating point). A feed can be set to never update automatically. The review does not list a closed set of presets. — [23 Oct 2024 review](https://www.virtualcuriosities.com/articles/2580/my-review-of-thunderbird-as-an-rss-client)
- Manual refresh: "Get Messages" fetches the selected feed. With the account root selected it fetches every feed. With a folder selected it fetches that folder's descendants. — [23 Oct 2024 review](https://www.virtualcuriosities.com/articles/2580/my-review-of-thunderbird-as-an-rss-client)
- The implementing patch's notes: a manual Get New Messages ignores the timer and runs immediately, including when the account or folder is paused. Pausing is a folder-pane command at account or folder level. Startup behavior in those same notes: account update on startup is supported and forces an update even if timers have not expired; the author also wrote that this matters less because expired feeds are scanned within 1 minute of startup anyway. The 2024 review does not mention a startup checkbox, so the current label and default of that checkbox were not reconfirmed. — [bug 1312813](https://bugzilla.mozilla.org/show_bug.cgi?id=1312813)

NetNewsWire, no interval setting in 7.0.6:

- On 19 March 2026 the developer said users can no longer set a refresh time, and that he does not plan to put that setting back, because frequent polling gets readers banned, costs battery, and should be replaced by the app learning update patterns and by honoring what the server says to cache. On 26 May 2026 he said the Settings UI still had not gained the control, and that he does not want to encourage more frequent updating, while he does want a manual refresh to work better. — [Refresh Feeds, discourse](https://discourse.netnewswire.com/t/refresh-feeds/196)
- What used to be offered, as reported by a user on 2 April 2025 while asking for per-site values: 10 minutes, 30 minutes, 1 hour, 2 hours, 4 hours, 8 hours. The user did not remember the out-of-box default. That issue was still open on 26 September 2026, with another user asking for the control back. This is evidence of the old menu, not of a setting in 7.0.6. — [issue 4560](https://github.com/Ranchero-Software/NetNewsWire/issues/4560)
- 7.0.6 release note, 26 May 2026: "Lowered the minimum time between feed refreshes from 29 minutes to 9 minutes" and "Started respecting Cache-Control headers (when present) for minimum time between feed refreshes (with a limit of 5 hours as the maximum minimum)." Both are hard-coded behavior, not settings. — [Mac 7.0.6](https://github.com/Ranchero-Software/NetNewsWire/releases/tag/mac-7.0.6)
- Manual refresh exists. The May 2026 thread ties the 9-minute floor to making manual refresh more useful, which implies the floor was also in the way of a manual refresh. The notes do not say a manual refresh bypasses the 9 minutes. — [Refresh Feeds, discourse](https://discourse.netnewswire.com/t/refresh-feeds/196)
- No refresh-on-startup switch was described in the 7.0.6 notes or the March 2026 settings thread.

Miniflux, operator config rather than a reader settings page, and no shipped per-feed interval:

- `POLLING_FREQUENCY`: how often the scheduler selects a batch, in minutes. Default 60. It does not mean each feed is refreshed every 60 minutes. — [Configuration](https://miniflux.app/docs/configuration.html)
- `SCHEDULER_ROUND_ROBIN_MIN_INTERVAL` default 60 minutes, `SCHEDULER_ROUND_ROBIN_MAX_INTERVAL` default 1440 minutes (24 hours). `POLLING_SCHEDULER` default `round_robin`; the other value is `entry_frequency`. — [Configuration](https://miniflux.app/docs/configuration.html)
- `entry_frequency` sets each feed's interval from how often it published over the past week, clamped by `SCHEDULER_ENTRY_FREQUENCY_MIN_INTERVAL` (default 5 minutes) and `SCHEDULER_ENTRY_FREQUENCY_MAX_INTERVAL` (default 1440). `SCHEDULER_ENTRY_FREQUENCY_FACTOR` default 1. The batch is still capped by `POLLING_FREQUENCY` and `BATCH_SIZE`. — [Configuration](https://miniflux.app/docs/configuration.html)
- `BATCH_SIZE` default 100 feeds per scheduler tick. `WORKER_POOL_SIZE` default 16. `DISABLE_SCHEDULER_SERVICE` default false. — [Configuration](https://miniflux.app/docs/configuration.html)
- Manual refresh exists on the API (`PUT /v1/feeds/42/refresh`). `FORCE_REFRESH_INTERVAL` is the minimum interval between two manual refreshes, default 30 minutes. — [Configuration](https://miniflux.app/docs/configuration.html); [API reference](https://miniflux.app/docs/api.html)
- There is no startup switch. The scheduler runs with the server.
- Per-feed interval is not shipped. PR 4293 (opened 6 May 2026, closed by the stale bot on 1 August 2026) would have added an Edit Feed field "Refresh interval (minutes)", empty meaning the global schedule, allowed range 5 to 10080. The maintainer's review said the value was not actually saved on create, and that the scheduler only looks at due feeds on each `POLLING_FREQUENCY` tick, so an override of 5 minutes with `POLLING_FREQUENCY` of 60 would still refresh about once an hour. — [PR 4293](https://github.com/miniflux/v2/pull/4293)
- Per-feed controls that do exist on the feed form and API include disabled, custom User-Agent, cookie, username and password, ignore HTTP cache, fetch via proxy, allow self-signed certificates, and crawler rules. — [API reference](https://miniflux.app/docs/api.html); [model/feed.go at v1.0.46, which has those fields and does not have a refresh-interval field](https://github.com/miniflux/v2/blob/v1.0.46/model/feed.go)

Reeder:

- Current Reeder help documents a manual refresh and says the app waits until the refresh finishes before showing new items. It points slow fetches at Settings, Diagnostics. The help text in search results does not document a minute interval, a per-feed interval, or a startup switch. — [Reeder help](https://www.reeder.app/help/)
- Reeder Classic, from a Reeder 5 tutorial and a Reeder 4 write-up: each account has a Sync choice of Background refresh, Manually, or On start. A 2014 note on Reeder 2.2 said background refresh was a per-account setting and disabled by default, and that the control previously offered On Start or Manually. None of these sources give a minute value. The 2014 and tutorial pages are secondary, and they describe Classic, not the current reeder.app help. — [Reeder 2.2 note, 27 May 2014](http://williamgallagher.com/blog/2014/05/27/reeder-updated-with-background-refresh/); [Reeder 4 account settings](https://matthewcassinelli.com/reeder-4/); [Reeder 5 tutorial](https://meta.appinn.net/t/topic/29400)

Feedly, no user interval:

- Pro+ and Enterprise: polling "as low as 7 minutes". Pro: between 15 minutes and an hour. Basic: between 30 minutes and 1 day, depending on how popular the site is and how often it publishes. The user does not pick the number. Paid plans poll "about 10x more often" than Basic, with nothing to turn on. — [Feedly docs, article 212](https://docs.feedly.com/article/212-how-often-does-feedly-update)
- The same 7 / 15-to-60 / 30-to-a-day figures are repeated on Feedly's Pro support page, which adds that they are best-case and that real timing depends on how often a site publishes. — [Feedly Pro support knowledge](https://docs.feedly.com/article/863-feedly-pro-support-knowledge-private)
- Publisher-facing poller page: "Poller shouldn't retrieve feeds from most sites more than once every hour on average. Some frequently updated sites may be refreshed more often." That page and the plan docs are both official and they do not match as a single number. The plan page is the user-facing claim; the poller page is the claim made to site operators. — [Feedly Poller](https://feedly.com/poller.html); contradicted in specificity by [article 212](https://docs.feedly.com/article/212-how-often-does-feedly-update)

### Inferences

- A local single-user settings page that follows the readers which still let the user choose would have: one global "do not refresh more often than", default 1 hour; a per-feed override of "use the default", "never", or a longer gap; a manual refresh of one feed and of all feeds; and a separate "refresh when the app opens" switch defaulting off. That combination is Newsboat's startup switch plus FreshRSS's floor-and-override, with Thunderbird as the evidence that per-feed numbers are what people use for "this one is a blog".
- The allowed global values that are safe to copy without inventing a menu are the floors and defaults that are explicit: not faster than 15 minutes per feed or 20 minutes globally (FreshRSS), default 60 minutes (FreshRSS `ttl_default`, Newsboat `reload-time`, Miniflux round-robin minimum and polling tick). Thunderbird's 1-minute field is real and is the outlier; the patch discussion itself called 1 minute too short.
- NetNewsWire's removal of the control is a documented counter-position, not a missing feature. Copying it would mean no interval on the settings page at all, and a hard floor of 9 minutes plus Cache-Control. For a local reader whose user pays for their own fetches, the FreshRSS/Newsboat pair is the closer precedent: expose the interval, and put the floor in the control so 1 minute is not a choice.
- Do not copy Feedly's plan tiers or Reeder Classic's three sync modes as the whole design. Feedly has no local scheduler to configure. Reeder Classic's On start / Manually / Background choice replaces the interval rather than sitting beside it, and the current Reeder help no longer documents even that.
- Miniflux's 30-minute lock on manual refresh (`FORCE_REFRESH_INTERVAL`) is an operator knob on a server that many users share. On a one-user settings page it fights the reason manual refresh exists. Thunderbird's manual command ignores the timer on purpose, including while paused.

### Gaps

- FreshRSS's exact dropdown above the 15- and 20-minute floors (which hour and day choices are in the current Archiving and feed forms) was not in the docs pages fetched, and the guessed view file 404'd.
- Newsboat states no minimum for `reload-time`. Whether a value of 1 minute is accepted at runtime was not tested.
- Thunderbird's current startup checkbox label, and whether that checkbox still exists after 2024, was not reconfirmed. The 1-minute internal scan and the "startup forces an update" behavior are from the original patch notes, not from a 2025 settings screenshot.
- Reeder's current build was not opened. The claim that it has no minute interval is the absence of that control on the help page, plus secondary descriptions of Classic.
- No source gave NetNewsWire's automatic refresh period when Cache-Control is absent, only the 9-minute minimum between refreshes.

## Do any readers let the user follow the feed's ttl or HTTP cache lifetime instead of a fixed interval?

### Takeaway

No reader in this set offers a settings choice whose label is "follow the feed's `<ttl>`". Miniflux applies RSS `<ttl>`, `Retry-After`, `Cache-Control`, and `Expires` inside the scheduler, as a delay on top of its own interval. NetNewsWire 7.0.6 applies `Cache-Control` as a minimum gap, capped so the enforced minimum cannot exceed 5 hours. FreshRSS's setting named around "ttl" is the user's own minimum interval in seconds, and the project separately sends conditional GET headers. Thunderbird's original per-feed patch displays the publisher's syndication-module recommendation; it was not shown that Thunderbird replaces the user's number with `<ttl>` or with `Cache-Control`.

### Cited Findings

- Miniflux, a reply on issue 2287: besides the round-robin min and max, refresh timing is also affected by the RSS `ttl` field, the `Retry-After` header, and `Cache-Control` or `Expires` when those are present. The reply does not say the user opts into this. The comment author is not named in the captured text. — [issue 2287](https://github.com/miniflux/v2/issues/2287)
- The unmerged Miniflux PR described the same rule as a floor: a per-feed override cannot undercut "the HTTP refresh delay (RSS TTL, `Retry-After`, `Cache-Control`, `Expires`)". That PR never shipped, but it is the author's statement of how the existing delay works. — [PR 4293](https://github.com/miniflux/v2/pull/4293)
- Miniflux does let a feed ignore the HTTP cache validators. `ignore_http_cache` is a per-feed boolean on the API since Miniflux 2.0.27. The feed record stores `etag_header` and `last_modified_header`. — [API reference](https://miniflux.app/docs/api.html)
- NetNewsWire 7.0.6 respects `Cache-Control` when present, and the enforced minimum is capped at 5 hours. — [Mac 7.0.6](https://github.com/Ranchero-Software/NetNewsWire/releases/tag/mac-7.0.6)
- Before that, NetNewsWire stored `Cache-Control` only for OpenRSS feeds. The developer wrote that applying it to every feed "caused huge problems because Cache-Control settings for most feeds are completely unintentional, and it sometimes led to days between updates." — [issue 4345](https://github.com/Ranchero-Software/NetNewsWire/issues/4345)
- The March 2026 NetNewsWire thread says the app should also learn how often a feed updates and which hours to skip, and should pay attention to server cache lifetime. That is described as direction, and the 7.0.6 note only claims the Cache-Control change, not a learned schedule and not RSS `<ttl>`. — [Refresh Feeds, discourse](https://discourse.netnewswire.com/t/refresh-feeds/196)
- FreshRSS "ttl" in configuration is the user's interval. `ttl_default` is 3600 in the default user config. Maintainer description of `feed.ttl`: `-2` global, `-1` never, otherwise seconds. A 2026 support discussion tells people that feeds "with their own TTL" keep that user-set interval and get skipped by a global refresh. Nothing in those pages says this value is read from the feed's `<ttl>` element. — [config-user.default.php](https://github.com/FreshRSS/FreshRSS/blob/edge/config-user.default.php); [PR 1750](https://github.com/FreshRSS/FreshRSS/pull/1750); [discussion 9519](https://github.com/FreshRSS/FreshRSS/discussions/9519)
- FreshRSS does send conditional GET. On 30 January 2025 a maintainer answered "That is done, yes" to a request that assumed `If-Modified-Since` and `If-None-Match` / ETag. — [issue 7273](https://github.com/FreshRSS/FreshRSS/issues/7273)
- FreshRSS's alternative to a shorter poll is WebSub (formerly PubSubHubbub), on by default for compatible feeds, not a ttl-following mode. The server must be reachable from the internet. — [Refreshing feeds](https://freshrss.github.io/FreshRSS/en/users/09_refreshing_feeds.html); [issue 7273](https://github.com/FreshRSS/FreshRSS/issues/7273)
- In 2019 the FreshRSS maintainer said values under 15 minutes would not do anything because a local disk cache is "another safety barrier to prevent excessive refresh rates." That sentence was not repeated in the 2025 docs. — [PR 2263](https://github.com/FreshRSS/FreshRSS/pull/2263)
- Thunderbird's per-feed patch lists "display publisher recommended interval (syndication update tags)" as a feature, and the patch adds the RSS syndication namespace with units hourly, daily, weekly, monthly, yearly. "Display" is the verb in the patch summary. The 2024 review of the subscription dialog does not mention a "use the publisher's interval" choice. — [bug 1312813](https://bugzilla.mozilla.org/show_bug.cgi?id=1312813); [23 Oct 2024 review](https://www.virtualcuriosities.com/articles/2580/my-review-of-thunderbird-as-an-rss-client)
- Feedly, for feeds that advertise a push hub: subscribe to the hub and reduce polls to once a day. PuSH sources show up in near real time. This is not a user setting and it is not `<ttl>`. — [Feedly Poller](https://feedly.com/poller.html); [article 212](https://docs.feedly.com/article/212-how-often-does-feedly-update)
- Newsboat's 2.40 manual documents conditional GET (saved `Last-Modified` and `ETag`) and does not document reading `<ttl>`, `Cache-Control`, or `Expires` as the reload period. The period is `reload-time`. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)

### Inferences

- The setting that belongs on the page is the user's floor ("not more often than"). Honoring `Cache-Control`, `Expires`, and `Retry-After` belongs in the fetcher, as a gap that can only lengthen that floor, with a cap so a sloppy `max-age` cannot mean "next week". NetNewsWire's cap is 5 hours. Miniflux's round-robin cap is 24 hours. NetNewsWire's own history is the reason for a cap: uncapped `Cache-Control` produced multi-day gaps because many feeds send that header without meaning it.
- Do not add a checkbox for "follow the feed's ttl". None of these products expose `<ttl>` as a mode the user picks. Miniflux consumes it internally. Thunderbird at most shows the syndication module's suggestion.
- A learned "this feed publishes daily" schedule is something NetNewsWire's developer said he wants, and something Miniflux already computes when `POLLING_SCHEDULER=entry_frequency` (default is still round-robin). It is a scheduler strategy, not a settings-page control, unless the product wants a single "automatic / fixed" choice. Shipping that choice would be ahead of NetNewsWire and in line with an opt-in Miniflux operator flag, not with FreshRSS or Newsboat.

### Gaps

- The Miniflux issue 2287 reply was not re-fetched to name its author. The configuration reference itself does not mention RSS `<ttl>`.
- No FreshRSS source consulted said whether the `<ttl>` element inside a feed is read. Absence is not proof that it is ignored.
- No Thunderbird source from 2024 or 2025 confirmed that the syndication-module recommendation is still shown, or that choosing it changes the timer.
- Newsboat's behavior when a server sends `Cache-Control: max-age` was not in the 2.40 manual sections read.

## What limits do they expose or hard-code: concurrent fetches, per-host delay, minimum interval, request timeout?

### Takeaway

Minimum interval is the limit these products argue about in public, and it is usually hard-coded even when a setting exists: FreshRSS 20 minutes global and 15 minutes per feed, NetNewsWire 9 minutes (Cache-Control may raise it, at most to 5 hours), Miniflux 60 minutes round-robin by default and 5 minutes in the frequency scheduler, Thunderbird allowing 1 minute. Concurrency and timeout are config-file or compile-time knobs, not the main settings screen: Newsboat defaults to 1 parallel reload and a 30-second timeout; Miniflux defaults to 16 workers, no per-host cap, and a 20-second timeout; FreshRSS's online cron defaults to 10 feeds per call. A per-host delay was not found as a user setting. NetNewsWire has been observed issuing two or three GETs a second apart while adding one feed.

### Cited Findings

Minimum interval:

- NetNewsWire 7.0.6: hard minimum 9 minutes between refreshes, down from 29. `Cache-Control` can raise that minimum, and the raised minimum is itself capped at 5 hours. — [Mac 7.0.6](https://github.com/Ranchero-Software/NetNewsWire/releases/tag/mac-7.0.6)
- FreshRSS: global UI floor 20 minutes, per-feed floor 15 minutes, default 3600 seconds. Design statement: pull faster than every 15 minutes is intentionally unsupported. — [Refreshing feeds](https://freshrss.github.io/FreshRSS/en/users/09_refreshing_feeds.html); [issue 7273, 30 Jan 2025](https://github.com/FreshRSS/FreshRSS/issues/7273)
- FreshRSS, 9 March 2019: a per-feed value under 15 minutes "would not do anything" because of a local disk cache used as a safety barrier. Not restated in the 2025 docs. — [PR 2263](https://github.com/FreshRSS/FreshRSS/pull/2263)
- Miniflux round-robin minimum default 60 minutes, maximum default 1440. Entry-frequency minimum default 5 minutes, maximum default 1440. Manual-refresh minimum `FORCE_REFRESH_INTERVAL` default 30 minutes. — [Configuration](https://miniflux.app/docs/configuration.html)
- The closed Miniflux PR would have hard-coded a per-feed floor of 5 minutes (`MinFeedRefreshIntervalMinutes`) and a ceiling of 10080 minutes. It did not merge. — [PR 4293](https://github.com/miniflux/v2/pull/4293)
- Thunderbird: observed per-feed minimum 1 minute in October 2024, with no stated maximum other than the field's floating-point range. Account/network default remains 100 minutes as of the June 2025 bug. Internal due-check `kBiffPollMinutes` is 1 minute and is not a user setting. — [23 Oct 2024 review](https://www.virtualcuriosities.com/articles/2580/my-review-of-thunderbird-as-an-rss-client); [bug 1970219](https://bugzilla.mozilla.org/show_bug.cgi?id=1970219); [bug 1312813](https://bugzilla.mozilla.org/show_bug.cgi?id=1312813)
- Newsboat `reload-time` default 60 minutes, no documented minimum. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- Feedly's published floors are plan limits, not user settings: 7 minutes, 15 minutes, and 30 minutes at the fast end of Pro+, Pro, and Basic. The poller page tells publishers "not more than once every hour on average" for most sites. — [article 212](https://docs.feedly.com/article/212-how-often-does-feedly-update); [Feedly Poller](https://feedly.com/poller.html)

Concurrency and per host:

- Newsboat `reload-threads` default 1. "The number of parallel reload threads that shall be started when all feeds are reloaded." No maximum is stated. This is a config command, not a separate per-host delay. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- Miniflux `WORKER_POOL_SIZE` default 16. `POLLING_LIMIT_PER_HOST` default 0, and 0 means the per-host concurrent limit is disabled. `BATCH_SIZE` default 100. — [Configuration](https://miniflux.app/docs/configuration.html)
- FreshRSS online cron: `maxFeeds` defaults to 10 when the parameter is used as documented ("The default setting is 10"). The admin cron page does not repeat a concurrency number for `actualize_script.php` itself. — [Refreshing feeds](https://freshrss.github.io/FreshRSS/en/users/09_refreshing_feeds.html)
- NetNewsWire: no user setting for concurrent feeds or per-host delay was found. While adding one feed, server logs showed two GETs one second apart, and in another attempt three GETs within about eleven seconds, all unconditional, User-Agent `NetNewsWire (RSS Reader; https://netnewswire.com/)`. The second request received 429 from a feed that allows an unconditional GET once a day. The developer replied only that he would look into it. — [issue 4531](https://github.com/Ranchero-Software/NetNewsWire/issues/4531)
- No product doc consulted listed a "wait N seconds between requests to the same host" setting.

Timeouts and retries:

- Newsboat `download-timeout` default 30 seconds. `download-retries` default 1 (so one extra attempt after the first failure; the manual's wording is "how many times Newsboat shall try to successfully download a feed before giving up", example 4). Both are described as help for slow links such as Tor, and both are config commands. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- Miniflux `HTTP_CLIENT_TIMEOUT` default 20 seconds. `HTTP_CLIENT_MAX_BODY_SIZE` default 15 MiB. — [Configuration](https://miniflux.app/docs/configuration.html)
- Miniflux `POLLING_PARSING_ERROR_LIMIT` default 3. After that many parsing errors the feed is no longer polled until a manual refresh. 0 means unlimited. — [Configuration](https://miniflux.app/docs/configuration.html)
- Request timeouts for NetNewsWire, Thunderbird, FreshRSS, Reeder, and Feedly were not in the pages read.

### Inferences

- On one settings page, the only limit worth showing is the refresh floor, with the fastest choice at 15 or 20 minutes and the default at 1 hour. Concurrency, per-host spacing, and the HTTP timeout are hard-coded or buried in a config file in every GUI reader here. Newsboat exposes threads and timeout because its settings file is the whole UI.
- A local reader should still hard-code a small parallel pool and a gap between requests to one host. The evidence is negative: NetNewsWire's double GET on subscribe is enough to 429 a careful publisher, and FreshRSS's maintainers say too-frequent pulls get an IP or a shared User-Agent banned. Miniflux's defaults (16 workers, per-host limit off) are for a server process refreshing many users' feeds, and they are a poor default to copy into a desktop app that refetches on open.
- A parse-error circuit breaker like Miniflux's (stop after 3 failures, wait for a manual refresh) is a better settings-page candidate than a timeout field, because the user can see a dead feed and do something. The timeout itself can stay at a fixed 20–30 seconds, which is the only range these docs state.

### Gaps

- NetNewsWire's concurrent download limit, if any, was not found in release notes or the issues read.
- FreshRSS's CLI actualize concurrency and its HTTP client timeout were not found. `maxFeeds` default 10 is documented for the online cron URL.
- Thunderbird's socket timeout and whether it serializes feed fetches were not found. A 2012 bug comment wished for staggered requests; that is a request, not behavior. — [bug 711173](https://bugzilla.mozilla.org/show_bug.cgi?id=711173)
- Reeder and Feedly publish no client-side timeout or concurrency figures in the pages read.

## How do they present failure and staleness in settings or in the feed view (last updated, last error, next refresh)?

### Takeaway

Failure is shown on the feed, not as a settings-page log, except where Newsboat can write an error file. Miniflux is the only one of these products whose API documents all three of last check, next check, and the last parsing error, and it stops scheduling a feed after a default of three parse errors. Newsboat shows a transient "x" while a reload-all is running and does not show last-updated in the default feed line. Thunderbird's patch puts an error or busy mark on the folder icon and in the subscribe dialog. Next-refresh is generally computed and not edited.

### Cited Findings

Newsboat:

- During `reload-all`, the feed-line download status can be `_` (queued), `.` (downloading), a space (success), or `x` (download error). The identifier is `%S`. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- The default feed list format is `"%4i %n %11u %t"` (index, unread flag, unread/total, title). Last update is not in that default. `lastupdated` is one of the feed sort keys (`feed-sort-order`), along with `latestunread`. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- `error-log` has no default path. If set, user errors, "e.g. errors regarding defunct RSS feeds", are appended to that file. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- Nothing in the configuration reference describes a "next refresh at" time in the feed list.

Miniflux:

- Feed JSON includes `checked_at`, `next_check_at`, `parsing_error_message`, and `parsing_error_count`, plus stored `etag_header` and `last_modified_header`. — [API reference](https://miniflux.app/docs/api.html); [model/feed.go](https://github.com/miniflux/v2/blob/v1.0.46/model/feed.go)
- After `POLLING_PARSING_ERROR_LIMIT` parsing errors (default 3), polling stops until the user refreshes that feed by hand. — [Configuration](https://miniflux.app/docs/configuration.html)
- The web UI labels for those fields were not copied from a screenshot in this pass. The API is the documented contract.

Thunderbird:

- Patch notes: if any feed is in error or busy, the folder-pane icon shows it. The same state is shown in the Subscribe dialog on that feed's row when its folder is open. An Update there verifies the feed and displays an error message. — [bug 1312813](https://bugzilla.mozilla.org/show_bug.cgi?id=1312813)
- Paused accounts and folders are drawn at lower opacity. — [bug 1312813](https://bugzilla.mozilla.org/show_bug.cgi?id=1312813)
- The October 2024 review does not mention last-error text, last-updated, or next-refresh in the feed pane. It does confirm manual Get Messages. — [23 Oct 2024 review](https://www.virtualcuriosities.com/articles/2580/my-review-of-thunderbird-as-an-rss-client)

FreshRSS:

- Archiving docs: an article still present in the upstream feed is always kept, regardless of the purge policy, so later refreshes can still tell new articles from old ones. Purge is based on when FreshRSS discovered the article, not the published date. — [Configuration](https://freshrss.github.io/FreshRSS/en/users/05_Configuration.html)
- A full manual update shows a progress bar. — [Refreshing feeds](https://freshrss.github.io/FreshRSS/en/users/09_refreshing_feeds.html)
- Feed rows have a `lastUpdate` and a `ttl` used to decide who is due. A 2026 discussion says the refresh button lists every feed whose last attempt is older than the global minimum, and that a feed with its own ttl is skipped. — [discussion 9519](https://github.com/FreshRSS/FreshRSS/discussions/9519)
- The feed-management screen's exact strings for last error and next refresh were not retrieved.

NetNewsWire and Reeder:

- NetNewsWire 7.0.6 notes and the settings thread do not describe a per-feed "last error" or "next refresh" line in Settings. — [Refresh Feeds, discourse](https://discourse.netnewswire.com/t/refresh-feeds/196); [Mac 7.0.6](https://github.com/Ranchero-Software/NetNewsWire/releases/tag/mac-7.0.6)
- Current Reeder help: a refresh that is still running is why new items wait to appear, and Settings, Diagnostics is how you find feeds that are slow. The help page does not document last-error or next-refresh fields. — [Reeder help](https://www.reeder.app/help/)
- A Reeder 5 tutorial says the account screen has a "Feed issues" section and that the feeds home shows a refresh time and an unread count. That is a secondary description of Classic, in translation. — [Reeder 5 tutorial](https://meta.appinn.net/t/topic/29400)

Feedly:

- No user-facing last-error or next-poll control was found. Timing is described only as plan ranges and as near-real-time for PuSH. — [article 212](https://docs.feedly.com/article/212-how-often-does-feedly-update)

### Inferences

- The feed row should show last successful fetch and the last error. That is the intersection of Thunderbird's folder icon, Miniflux's `checked_at` plus `parsing_error_message`, and Newsboat's `x`. Putting the log only in Settings hides which feed broke.
- Next refresh does not need to be editable. Miniflux stores `next_check_at` because the scheduler needs it. Showing it is optional; editing it would be a second interval control.
- After repeated failures, stop the automatic timer for that feed and leave the last good articles in place until the user hits refresh. Miniflux's default of three parse errors is the only concrete threshold found. Newsboat does not stop; it retries on the next `reload-time` and can log the error if asked.
- A progress indication for "refresh everything" is the other half of failure display. FreshRSS uses a progress bar. Newsboat uses per-line `_` / `.` / `x`. A single spinner with no per-feed failure is what makes a bad host invisible.

### Gaps

- Whether Miniflux's web UI shows `next_check_at` and the parsing error on the feed page, or only via the API, was not confirmed from a UI doc.
- FreshRSS's feed-edit screen labels for the last error were not fetched.
- NetNewsWire's article list or feed inspector may show an error that the release notes do not mention. That UI was not opened.
- The Reeder 5 "Feed issues" item is from a translated tutorial, not from reeder.app/help, so it is weak evidence for the current app.

## What should stay out of settings because every serious reader hard-codes it (conditional requests, keeping the last good copy, a User-Agent)?

### Takeaway

Conditional GET is on by default in every reader whose fetch path was documented, and it is not a global settings toggle. It is not universally hidden: Newsboat can exempt URLs, and Miniflux has a per-feed "ignore HTTP cache". Keeping already-downloaded articles is the normal library behavior and is not a refresh setting. A User-Agent is not something every reader hard-codes out of sight: NetNewsWire hard-codes one identifiable string with no version, Miniflux has a default plus a per-feed override, and Newsboat's `user-agent` is an optional config string that is empty by default.

### Cited Findings

Conditional requests:

- Newsboat: "Newsboat uses a number of measures to preserve the users' and feed providers' bandwidth through the use of conditional HTTP downloading. It saves every feed's Last-Modified and ETag response header values (if present)." Turning it off is per feed, via `always-download`, which can be repeated. There is no global "disable conditional GET" switch. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- NetNewsWire technote: on download it "sends the appropriate headers to give the server a chance to respond with 304 Not Modified." The developer, August 2024: the client must send the stored `Last-Modified` back as `If-Modified-Since` and the stored ETag as `If-None-Match`. A bug had skipped saving new validators when the body hash was unchanged; the fix saves them even when the body is unchanged. A content hash is a second, non-HTTP skip when servers ignore validators. — [AvoidFeedParsing.markdown](https://github.com/Ranchero-Software/NetNewsWire/blob/main/Technotes/AvoidFeedParsing.markdown); [inessential, 3 Aug 2024](https://inessential.com/2024/08/03/netnewswire_and_conditional_get_issues.html)
- NetNewsWire issue 4345, developer: "We store ETag and LastModified for all feeds to do Conditional GET requests." — [issue 4345](https://github.com/Ranchero-Software/NetNewsWire/issues/4345)
- FreshRSS maintainer, 30 January 2025, confirming `If-Modified-Since` and `If-None-Match`: "That is done, yes." — [issue 7273](https://github.com/FreshRSS/FreshRSS/issues/7273)
- Miniflux stores `etag_header` and `last_modified_header` on the feed. Ignoring them is the per-feed `ignore_http_cache` flag, not a global preference. — [API reference](https://miniflux.app/docs/api.html)
- No documentation page consulted offered "turn off conditional GET" as a global setting.

Keeping the last good copy:

- Newsboat: downloaded articles stay in the cache. After a later reload, articles that have fallen out of the feed can still be read. `max-items` default 0 means keep all; a positive number drops the oldest past that count. That is retention, and the manual does not separately say "an HTTP error must not delete the previous articles." The reload status `x` is a mark on the feed line, which only makes sense if the previous articles are still there to read. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- FreshRSS: purge never removes an article that is still in the upstream feed, so the database can keep distinguishing new items. Again, this is the retention rule, not a sentence about HTTP 500. — [Configuration, Archival](https://freshrss.github.io/FreshRSS/en/users/05_Configuration.html)
- Miniflux: a parsing error increments `parsing_error_count` and stores `parsing_error_message` on the feed. The entry-cleanup settings archive old entries on a timer (`CLEANUP_ARCHIVE_READ_DAYS` default 60, unread default 180); they are not "delete the feed's articles because the last fetch failed." — [Configuration](https://miniflux.app/docs/configuration.html); [model/feed.go](https://github.com/miniflux/v2/blob/v1.0.46/model/feed.go)
- None of the settings pages described a control called "keep the last good copy".

User-Agent:

- NetNewsWire sends `NetNewsWire (RSS Reader; https://netnewswire.com/)` and does not offer it as a setting. The developer, on the double-GET bug: the string "deliberately lacks platform and app version as an anti-fingerprinting measure." — [issue 4531](https://github.com/Ranchero-Software/NetNewsWire/issues/4531)
- Miniflux `HTTP_CLIENT_USER_AGENT` default empty, and empty means a built-in User-Agent that includes the Miniflux version. The same header can be overridden per feed. — [Configuration](https://miniflux.app/docs/configuration.html); [API reference](https://miniflux.app/docs/api.html)
- Newsboat `user-agent` default is unset (`n/a` in the manual). If set to a non-empty string, that string is the User-Agent on every HTTP request. — [Newsboat 2.40 docs](https://newsboat.org/releases/2.40/docs/newsboat.html)
- FreshRSS maintainers discuss bans "by user agent" as a reason to keep the global poll at 20 minutes or slower, which implies one product User-Agent shared by installs. The literal default string was not fetched. — [issue 2595](https://github.com/FreshRSS/FreshRSS/issues/2595); [issue 7273](https://github.com/FreshRSS/FreshRSS/issues/7273)
- Thunderbird and Reeder User-Agent strings were not in the sources read.

### Inferences

- Conditional GET, and not deleting articles when a fetch fails, should not be settings. Every documented fetcher does the first by default. The second is how the libraries are built: errors annotate the feed, retention is a separate policy. A global off switch would be a new idea, not a copy of these products.
- A per-feed "ignore cache" escape hatch is what Newsboat and Miniflux actually ship, for servers that mishandle validators. It fits a feed-debug affordance, not the main settings page. Default off.
- User-Agent should be hard-coded on the main settings page, in the NetNewsWire shape: one stable product name and a URL, without a version or OS token. Putting it on the page is the Newsboat and Miniflux choice, and both are config-file or per-feed power tools. A shared, versioned User-Agent is also what FreshRSS's maintainers say gets whole communities banned when one install polls too fast. For this local reader, a custom User-Agent does not earn a row on the only settings page.
- Also leave off that page, because they showed up as code or operator config rather than reader preferences: worker count, per-host limit, HTTP timeout, retry count, and the internal "check who is due" tick (Thunderbird's 1 minute, Miniflux's `POLLING_FREQUENCY` as distinct from the per-feed gap).

### Gaps

- An explicit "on HTTP error, do not replace stored articles" sentence was not found for NetNewsWire, Thunderbird, or FreshRSS. The inference that they keep the last good copy is from retention behavior and from error being stored beside the feed, not from a test or a spec line.
- FreshRSS's exact User-Agent string was not opened in source.
- Thunderbird's conditional-GET behavior was not confirmed in the sources read. It is not listed above as a fact.
- Reeder's User-Agent and conditional-GET behavior were not found.
