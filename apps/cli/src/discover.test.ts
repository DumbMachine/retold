import { test } from "node:test";

import { DISCOVER_CATEGORIES, DISCOVER_SOURCES, libraryMatch, type DiscoverCategory } from "./discover.ts";

const FEED_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

test("every discover publication is a unique feed the library can save", () => {
  const ids = new Set<string>();
  const urls = new Set<string>();
  const categories = new Set<DiscoverCategory>(DISCOVER_CATEGORIES.map((category) => category.id));
  if (DISCOVER_SOURCES.length === 0) throw new Error("the catalog is empty");
  for (const source of DISCOVER_SOURCES) {
    if (ids.has(source.id)) throw new Error(`duplicate id ${source.id}`);
    ids.add(source.id);
    if (!FEED_ID.test(source.id) || source.id.length > 40) throw new Error(`bad id ${source.id}`);
    if (source.name.trim().length === 0 || source.name.length > 80) throw new Error(`bad name ${source.id}`);
    if (source.author.trim().length === 0 || source.author.length > 80) throw new Error(`bad author ${source.id}`);
    if (source.description.trim().length === 0 || source.description.length > 280) {
      throw new Error(`bad description ${source.id}`);
    }
    let url: URL;
    try {
      url = new URL(source.url);
    } catch {
      throw new Error(`bad url ${source.id}`);
    }
    if (url.protocol !== "https:") throw new Error(`${source.id} is not https`);
    if (urls.has(url.href)) throw new Error(`duplicate url ${url.href}`);
    urls.add(url.href);
    let site: URL;
    try {
      site = new URL(source.site);
    } catch {
      throw new Error(`bad site ${source.id}`);
    }
    if (site.protocol !== "https:") throw new Error(`${source.id} site is not https`);
    if (!categories.has(source.category)) throw new Error(`unknown category ${source.category}`);
  }
  for (const category of categories) {
    if (!DISCOVER_SOURCES.some((source) => source.category === category)) {
      throw new Error(`${category} has no publications`);
    }
  }
});

test("a publication already in the library is matched by id, then by address", () => {
  const source = DISCOVER_SOURCES.find((item) => item.id === "stratechery");
  if (!source) throw new Error("stratechery is missing");
  if (libraryMatch(source, []) !== null) throw new Error("an empty library looked saved");
  const byId = libraryMatch(source, [{ id: "stratechery", url: "https://example.com/feed" }]);
  if (byId !== "stratechery") throw new Error(`id match was ${byId}`);
  const byUrl = libraryMatch(source, [{ id: "ben", url: source.url }]);
  if (byUrl !== "ben") throw new Error(`url match was ${byUrl}`);
});
