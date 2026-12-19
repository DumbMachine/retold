import assert from "node:assert/strict";
import { test } from "node:test";

import { addressFrom, feedLinks, fromOpml, knownFeeds, nameFromHost, toOpml } from "./follow.ts";

test("a page's feed links are found in the order the page names them", () => {
  const html = `<head>
    <link rel="stylesheet" href="/a.css">
    <link rel="alternate" type="application/rss+xml" title="Posts" href="/feeds/main?a=1&amp;b=2">
    <link type='application/atom+xml' rel='alternate' href='https://other.example/atom.xml'>
    <link rel="alternate" type="text/html" href="/fr/">
  </head>`;
  assert.deepEqual(feedLinks(html, "https://daringfireball.net/"), ["https://daringfireball.net/feeds/main?a=1&b=2", "https://other.example/atom.xml"]);
  assert.deepEqual(feedLinks("<p>no links</p>", "https://a.example/"), []);
});

test("an address is taken with or without its scheme, and named after its site", () => {
  assert.equal(addressFrom(" daringfireball.net "), "https://daringfireball.net/");
  assert.equal(addressFrom("http://lobste.rs/rss"), "http://lobste.rs/rss");
  assert.equal(nameFromHost("https://www.theverge.com/rss/index.xml"), "Theverge");
  assert.throws(() => addressFrom(""), /Paste the address/);
  assert.throws(() => addressFrom("verge"), /does not look like/);
});

test("sources go out as OPML and come back the same", () => {
  const feeds = [
    { id: "a", name: 'Tom & "Jerry"', description: "Cat <and> mouse", url: "https://a.example/feed?x=1&y=2" },
    { id: "b", name: "Plain", description: "", url: "https://b.example/rss" },
  ];
  const opml = toOpml(feeds);
  assert.match(opml, /<opml version="2.0">/);
  assert.deepEqual(fromOpml(opml), [
    { name: 'Tom & "Jerry"', url: "https://a.example/feed?x=1&y=2" },
    { name: "Plain", url: "https://b.example/rss" },
  ]);
});

test("an OPML file from another reader is read: folders are passed over and a missing name comes from the site", () => {
  const opml = `<opml><body>
    <outline text="Tech">
      <outline text="Lobsters" type="rss" xmlUrl='https://lobste.rs/rss' htmlUrl="https://lobste.rs"/>
      <outline type="rss" xmlUrl="https://www.example.org/feed.xml"/>
      <outline text="Lobsters again" xmlUrl="https://lobste.rs/rss"/>
      <outline text="Not a feed" xmlUrl="ftp://nope"/>
    </outline></body></opml>`;
  assert.deepEqual(fromOpml(opml), [
    { name: "Lobsters", url: "https://lobste.rs/rss" },
    { name: "Example", url: "https://www.example.org/feed.xml" },
  ]);
});

test("a YouTube channel, an Apple podcast and a subreddit lead to their feeds, and X says it has none", async () => {
  const pages: Record<string, string> = {
    "https://www.youtube.com/@veritasium": '<script>{"externalId":"UCHnyfMqiRRG1u-2MsSQLbXA"}</script>',
    "https://itunes.apple.com/lookup?id=1200361736&entity=podcast": JSON.stringify({ results: [{ feedUrl: "https://feeds.example/daily" }] }),
  };
  const read = async (url: string) => pages[url] ?? "";
  assert.deepEqual((await knownFeeds("https://www.youtube.com/@veritasium", read)).urls, ["https://www.youtube.com/feeds/videos.xml?channel_id=UCHnyfMqiRRG1u-2MsSQLbXA"]);
  assert.deepEqual((await knownFeeds("https://www.youtube.com/channel/UCHnyfMqiRRG1u-2MsSQLbXA", read)).urls, ["https://www.youtube.com/feeds/videos.xml?channel_id=UCHnyfMqiRRG1u-2MsSQLbXA"]);
  assert.deepEqual((await knownFeeds("https://podcasts.apple.com/us/podcast/the-daily/id1200361736", read)).urls, ["https://feeds.example/daily"]);
  assert.equal((await knownFeeds("https://www.reddit.com/r/MachineLearning/", read)).urls[0], "https://www.reddit.com/r/MachineLearning/.rss");
  const x = await knownFeeds("https://x.com/paulg", read);
  assert.deepEqual(x.urls, []);
  assert.match(x.none ?? "", /X gives no feed/);
  assert.deepEqual((await knownFeeds("https://simonwillison.net/", read)).urls, []);
});
