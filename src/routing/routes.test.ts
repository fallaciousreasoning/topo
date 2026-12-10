import { test } from "node:test";
import assert from "node:assert/strict";
import { locationPage, matchPage, numericPageId, pageId, parseLocationPage, pointPage, tagPage, trackPage } from "./routes";

test("locationPage encodes the name and omits it when missing", () => {
  assert.equal(locationPage(-43.5, 170.1, "Mt Cook / Aoraki"), "location/-43.5/170.1/Mt%20Cook%20%2F%20Aoraki");
  assert.equal(locationPage(-43.5, 170.1), "location/-43.5/170.1");
  assert.equal(locationPage(-43.5, 170.1, ""), "location/-43.5/170.1");
  assert.equal(locationPage(-43.5, 170.1, null), "location/-43.5/170.1");
});

test("parseLocationPage round-trips locationPage", () => {
  assert.deepEqual(parseLocationPage(locationPage(-43.5, 170.1, "Lake Wānaka (300m)")), {
    lat: -43.5,
    lon: 170.1,
    name: "Lake Wānaka (300m)",
  });
  assert.deepEqual(parseLocationPage("location/-43.5/170.1"), { lat: -43.5, lon: 170.1, name: undefined });
});

test("parseLocationPage rejects other pages and bad coordinates", () => {
  assert.equal(parseLocationPage(null), null);
  assert.equal(parseLocationPage("track/3"), null);
  assert.equal(parseLocationPage("location/abc/170"), null);
  assert.equal(parseLocationPage("location/-43"), null);
});

test("a malformed escape in a name doesn't throw", () => {
  assert.equal(parseLocationPage("location/-43/170/100%")?.name, "100%");
});

test("matchPage", () => {
  assert.deepEqual(matchPage("tag/abc", "tag/:id"), { id: "abc" });
  assert.equal(matchPage("tags", "tag/:id"), null);
  assert.equal(matchPage("points", "point/:id"), null);
  assert.deepEqual(matchPage("search", "search"), {});
  assert.equal(matchPage("search/x", "search", true), null);
  assert.deepEqual(matchPage("search/x", "search"), {});
  assert.equal(matchPage(null, "search"), null);
});

test("page ids", () => {
  assert.equal(numericPageId(trackPage(12), "track"), 12);
  assert.equal(numericPageId(pointPage(7), "point"), 7);
  assert.equal(numericPageId(pointPage(7), "track"), null);
  assert.equal(numericPageId("track/new", "track"), null);
  assert.equal(pageId(tagPage("x-y"), "tag"), "x-y");
});
