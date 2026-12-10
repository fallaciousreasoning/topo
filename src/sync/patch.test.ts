import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { TileDb } from "../caches/schema";
import { HybridClock } from "./clock";
import { createItemStore } from "./items";

const makeStore = () => {
  const db = new TileDb(`patch-${Math.random()}`);
  const clock = new HybridClock("device-a");
  return createItemStore(db, () => clock);
};

test("patch changes only the given fields, on top of the latest saved item", async () => {
  const store = makeStore();
  const track = await store.updateTrack({ name: "Old", color: "#ff0000", coordinates: [[170, -43], [170.1, -43.1]] });

  // A text field loaded the track, then the colour changed elsewhere before its save landed.
  await store.updateTrack({ ...(await store.getTrack(track.id!))!, color: "#00ff00" });
  await store.patch("track", track.id!, { description: "Nice walk" });

  const latest = (await store.getTrack(track.id!))!;
  assert.equal(latest.description, "Nice walk");
  assert.equal(latest.color, "#00ff00");
  assert.equal(latest.name, "Old");
  assert.deepEqual(latest.coordinates, [[170, -43], [170.1, -43.1]]);
});

test("patch doesn't bring back a deleted item", async () => {
  const store = makeStore();
  const point = await store.updatePoint({ name: "Camp", coordinates: [170, -43], tags: [] });
  await store.deletePoint(point);
  await store.patch("point", point.id!, { description: "late save" });
  assert.equal(await store.getPoint(point.id!), undefined);
});

test("patch of a missing item does nothing", async () => {
  const store = makeStore();
  await store.patch("point", 12345, { description: "x" });
  assert.equal(await store.getPoint(12345), undefined);
});
