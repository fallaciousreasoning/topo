import { test } from "node:test";
import assert from "node:assert/strict";
import { bestMatches, matchRank, matchesAll, queryParts, stripDiacritics } from "./textMatch";

test("queryParts lowercases, strips macrons and splits words", () => {
  assert.deepEqual(queryParts("  Lake  Wānaka "), ["lake", "wanaka"]);
  assert.equal(stripDiacritics("Ōhau"), "Ohau");
});

test("matchRank requires every word and prefers early, in-order matches", () => {
  assert.equal(matchRank(queryParts("cook hut"), "Mount Cook"), 0);
  assert.ok(matchRank(queryParts("cook"), "Cook River") > matchRank(queryParts("cook"), "Mount Cook"));
  assert.ok(matchRank(queryParts("lake wanaka"), "Lake Wānaka") > matchRank(queryParts("wanaka lake"), "Lake Wānaka"));
});

test("matchesAll lets each word match a different text", () => {
  assert.equal(matchesAll(queryParts("tongariro shared"), ["Tongariro Crossing", "shared"]), true);
  assert.equal(matchesAll(queryParts("tongariro shared"), ["Tongariro Crossing", undefined]), false);
  assert.equal(matchesAll([], ["anything"]), true);
});

test("bestMatches ranks the best match first, not the first in the data", () => {
  const names = ["Lake Aoraki Track", "Big Aoraki Bend", "Aoraki/Mount Cook", "Other"];
  assert.deepEqual(bestMatches(names, queryParts("aoraki"), (n) => n, 10), [
    "Aoraki/Mount Cook",
    "Big Aoraki Bend",
    "Lake Aoraki Track",
  ]);
});

test("bestMatches keeps data order for ties and caps the count", () => {
  const names = ["Hut A", "Hut B", "Hut C"];
  assert.deepEqual(bestMatches(names, queryParts("hut"), (n) => n, 2), ["Hut A", "Hut B"]);
});
