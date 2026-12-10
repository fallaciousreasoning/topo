import { test } from "node:test";
import assert from "node:assert/strict";
import { itemName, pointName, trackName, visibleTags } from "./itemDisplay";
import type { Tag } from "../caches/schema";

test("item names fall back to an untitled label", () => {
  assert.equal(pointName({ id: 3, name: "Camp" }), "Camp");
  assert.equal(pointName({ id: 3 }), "Untitled Point 3");
  assert.equal(pointName({ id: 3, name: "" }), "Untitled Point 3");
  assert.equal(pointName({}), "Untitled Point");
  assert.equal(trackName({ id: 9 }), "Untitled Track 9");
  assert.equal(itemName("track", { id: 1 }), "Untitled Track 1");
  assert.equal(itemName("point", { id: 1 }), "Untitled Point 1");
});

test("visibleTags drops unknown ids and the device-sync tag", () => {
  const tags = new Map<string, Tag>([
    ["a", { id: "a", name: "Tararua" } as Tag],
    ["all", { id: "all", name: "", everything: true } as Tag],
  ]);
  assert.deepEqual(visibleTags(["a", "all", "missing"], tags).map((t) => t.id), ["a"]);
  assert.deepEqual(visibleTags(undefined, tags), []);
});
