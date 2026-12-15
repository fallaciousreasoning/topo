import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createPageAliases,
  formatUrl,
  isLegacyHash,
  legacyRouteToUrl,
  PAGE_ROOTS,
  pathToPage,
  readUrl,
  type RouteParams,
} from "./url";
import { locationPage, matchPage, parseLocationPage } from "./routes";

const decodedSegments = (page: string | null) =>
  page?.split("/").map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  }) ?? null;

const read = (href: string, aliases?: Parameters<typeof readUrl>[1]) => readUrl(new URL(href, "https://topos.nz"), aliases);

// ---------------------------------------------------------------------------------------------
// Old links. Before URL routing, every link the app (and people, and other sites) produced was
// `https://topos.nz/#<URLSearchParams>`. These are out there in bookmarks, forum posts, QR codes
// and chat logs, so they must open exactly what they always did, forever.
//
// DO NOT EDIT these to make a change pass - add new cases instead.
// ---------------------------------------------------------------------------------------------

const LEGACY_LINKS: { href: string; expect: Partial<RouteParams>; otherHash?: string }[] = [
  {
    // A plain map view, as the address bar always showed it.
    href: "/#lat=-43.59557&lon=170.1422&zoom=14&rotation=0&pitch=0&basemap=topo-raster&overlays=huts%2Cmountains%2Cpoints%2Ctracks",
    expect: {
      lat: -43.59557,
      lon: 170.1422,
      zoom: 14,
      rotation: 0,
      pitch: 0,
      basemap: "topo-raster",
      overlays: ["huts", "mountains", "points", "tracks"],
      page: null,
    },
  },
  {
    // A hut, opened from the map (`location/<lat>/<lon>/<encoded name>`, which URLSearchParams
    // encodes again - so the name is double encoded in the hash).
    href: "/#lat=-43.8&lon=170.12&zoom=14.5&basemap=linz-aerial&overlays=huts&page=location%2F-43.8%2F170.12%2FMueller%2520Hut",
    expect: { lat: -43.8, lon: 170.12, zoom: 14.5, basemap: "linz-aerial", overlays: ["huts"], page: "location/-43.8/170.12/Mueller%20Hut" },
  },
  {
    // The server-rendered /place pages' old "open on the map" link (locationRoute in src/seo/urls.ts).
    href: "/#lat=-44.67&lon=167.92&zoom=14&page=location%2F-44.67%2F167.92%2FMount%2520Tutoko%2520(2723m)",
    expect: { lat: -44.67, lon: 167.92, zoom: 14, page: "location/-44.67/167.92/Mount%20Tutoko%20(2723m)" },
  },
  {
    // A name with a slash in it (encoded as %2F inside the page segment).
    href: "/#page=location%2F-43.5%2F170.1%2FMt%2520Cook%2520%252F%2520Aoraki",
    expect: { page: "location/-43.5/170.1/Mt%20Cook%20%2F%20Aoraki" },
  },
  {
    // Hand-written / unencoded links still worked, so they still must.
    href: "/#lat=-41.29&lon=174.78&zoom=12&page=location/-41.29/174.78/Mount Victoria",
    expect: { lat: -41.29, lon: 174.78, zoom: 12, page: "location/-41.29/174.78/Mount Victoria" },
  },
  { href: "/#page=track/12&editingFeature=12", expect: { page: "track/12", editingFeature: 12 } },
  { href: "/#page=point/7", expect: { page: "point/7" } },
  { href: "/#page=tag/abc-def", expect: { page: "tag/abc-def" } },
  { href: "/#page=search", expect: { page: "search" } },
  { href: "/#page=tracks", expect: { page: "tracks" } },
  { href: "/#page=menu", expect: { page: "menu" } },
  { href: "/#page=settings", expect: { page: "settings" } },
  { href: "/#page=mountains", expect: { page: "mountains" } },
  { href: "/#zoom=8", expect: { zoom: 8, page: null } },
  {
    // Southern hemisphere, east of the antimeridian (Chathams) - negative lon.
    href: "/#lat=-43.9&lon=-176.5&zoom=10",
    expect: { lat: -43.9, lon: -176.5, zoom: 10 },
  },
  {
    // Not a route at all: a sync share link. The router must leave it for ShareLinkHandler.
    href: "/#share=AAAAAAAAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
    expect: { page: null },
    otherHash: "share=AAAAAAAAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
  },
];

for (const { href, expect, otherHash = "" } of LEGACY_LINKS) {
  test(`legacy link still opens the same thing: ${href}`, () => {
    const { params, otherHash: rest } = read(href);
    for (const [key, value] of Object.entries(expect)) {
      assert.deepEqual(params[key as keyof RouteParams], value, key);
    }
    assert.equal(rest, otherHash);

    // ...and rewriting it to the new form (what the router does on load) keeps every param.
    const rewritten = read(formatUrl(params, undefined, rest));
    assert.equal(rewritten.legacy, false, "the rewritten URL is in the new form");
    // The browser percent-encodes anything a path can't hold raw (spaces in a hand-written
    // link), which the page's matchers decode again - so compare decoded segments.
    const { page: before = null, ...viewBefore } = params;
    const { page: after = null, ...viewAfter } = rewritten.params;
    assert.deepEqual(viewAfter, viewBefore, "round trips the view");
    assert.deepEqual(decodedSegments(after), decodedSegments(before), "round trips the page");
    assert.equal(rewritten.otherHash, otherHash);
  });
}

test("a legacy location link's page still matches the location section", () => {
  const { params } = read(LEGACY_LINKS[1].href);
  assert.deepEqual(parseLocationPage(params.page), { lat: -43.8, lon: 170.12, name: "Mueller Hut" });
  const slash = read(LEGACY_LINKS[3].href).params;
  assert.equal(parseLocationPage(slash.page)?.name, "Mt Cook / Aoraki");
  assert.deepEqual(matchPage(read(LEGACY_LINKS[5].href).params.page, "track/:id"), { id: "12" });
});

test("legacy hash wins over the path and query", () => {
  const { params, legacy } = read("/track/1?lat=1&lon=2#lat=-43&lon=170&page=point/3");
  assert.equal(legacy, true);
  assert.equal(params.page, "point/3");
  assert.equal(params.lat, -43);
});

test("isLegacyHash", () => {
  assert.equal(isLegacyHash(""), false);
  assert.equal(isLegacyHash("#"), false);
  assert.equal(isLegacyHash("#share=abc.def"), false);
  assert.equal(isLegacyHash("#device=abc.def.ghi"), false);
  assert.equal(isLegacyHash("#page=search"), true);
  assert.equal(isLegacyHash("#lat=1"), true);
});

// ---------------------------------------------------------------------------------------------
// New URLs.

test("pages are the path, the map view is the query", () => {
  const url = formatUrl({
    lat: -43.5,
    lon: 170.1,
    zoom: 14,
    rotation: 0,
    pitch: 0,
    basemap: "topo-raster",
    overlays: ["huts", "points"],
    page: locationPage(-43.5, 170.1, "Mt Cook / Aoraki"),
    editingFeature: null,
  });
  assert.equal(
    url,
    "/location/-43.5/170.1/Mt%20Cook%20%2F%20Aoraki?lat=-43.5&lon=170.1&zoom=14&rotation=0&pitch=0&basemap=topo-raster&overlays=huts%2Cpoints",
  );
  const { params, legacy } = read(url);
  assert.equal(legacy, false);
  assert.equal(parseLocationPage(params.page)?.name, "Mt Cook / Aoraki");
  assert.deepEqual(params.overlays, ["huts", "points"]);
});

test("no page is the root", () => {
  assert.equal(formatUrl({ page: null, zoom: 3 }), "/?zoom=3");
  assert.equal(formatUrl({ page: null }), "/");
  assert.equal(read("/?zoom=3").params.page, null);
});

test("a page can't spill into the query or hash", () => {
  const url = formatUrl({ page: "location/-43/170/what?#now" });
  assert.equal(url, "/location/-43/170/what%3F%23now");
  assert.equal(parseLocationPage(read(url).params.page)?.name, "what?#now");
});

test("a malformed escape in the path doesn't throw", () => {
  assert.equal(parseLocationPage(read("/location/-43/170/100%").params.page)?.name, "100%");
});

test("pathToPage only knows the app's pages", () => {
  assert.equal(pathToPage("/"), null);
  assert.equal(pathToPage("/search/"), "search");
  assert.equal(pathToPage("/track/12"), "track/12");
  assert.equal(pathToPage("/place/hut/123/x"), null);
  assert.equal(pathToPage("/favicon.svg"), null);
});

test("aliases show a page under another path, both ways", () => {
  const aliases = createPageAliases();
  const page = locationPage(-43.8, 170.12, "Mueller Hut");
  aliases.set(page, "/place/hut/100062554/mueller-hut/");
  assert.equal(formatUrl({ page, zoom: 14 }, aliases), "/place/hut/100062554/mueller-hut?zoom=14");
  assert.equal(read("/place/hut/100062554/mueller-hut?zoom=14", aliases).params.page, page);
  // Other pages are unaffected.
  assert.equal(formatUrl({ page: "search" }, aliases), "/search");
});

test("legacyRouteToUrl converts a topo-route to a URL", () => {
  assert.equal(
    legacyRouteToUrl("lat=-43.8&lon=170.12&zoom=14&page=location%2F-43.8%2F170.12%2FMueller%2520Hut"),
    "/location/-43.8/170.12/Mueller%20Hut?lat=-43.8&lon=170.12&zoom=14",
  );
});

test("vercel.json serves the app for every page", () => {
  const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8"));
  const spa = vercel.rewrites.find((r: { destination: string }) => r.destination === "/index.html");
  assert.ok(spa, "an /index.html rewrite");
  const roots = spa.source.match(/\(([^)]*)\)/)[1].split("|");
  assert.deepEqual([...roots].sort(), [...PAGE_ROOTS].sort());
});
