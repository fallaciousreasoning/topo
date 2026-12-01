// Upgrading an existing database: v9 (string tags + collections) -> v11 (tag records).
import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import Dexie from "dexie";
import { TileDb } from "../caches/schema";

test("string tags and collections become tag records", async () => {
  const name = `migration-${Math.random()}`;
  // The schema as it was at v9.
  const old = new Dexie(name);
  old.version(9).stores({
    tracks: "++id,&uid,*collections",
    points: "++id,&uid,*tags,*collections",
    downloads: "++id,regionId,layerId",
    collections: "id",
    outbox: "[collectionId+uid], collectionId",
    members: "[collectionId+rid], [collectionId+uid], collectionId",
  });
  const collection = { id: "c".repeat(22), key: "k".repeat(43), editSecret: "e".repeat(43), name: "Trip",
    cursor: 7, created: true, status: "ok", addedAt: 1 };
  await old.table("collections").add(collection);
  await old.table("tracks").bulkAdd([
    { uid: "t1", clock: "x", coordinates: [], tags: ["hike", "todo"], collections: [collection.id] },
    { uid: "t2", clock: "x", coordinates: [], tags: ["hike"] },
    { uid: "t3", clock: "x", coordinates: [] },
  ]);
  await old.table("points").add({ uid: "p1", clock: "x", coordinates: [0, 0], tags: ["mountain"] });
  await old.table("outbox").add({ collectionId: collection.id, uid: "t1", kind: "track", stamp: "s" });
  old.close();

  const db = new TileDb(name);
  const tags = await db.tags.toArray();
  const byName = Object.fromEntries(tags.map((t) => [t.name, t]));
  assert.deepEqual(Object.keys(byName).sort(), ["Trip", "hike", "mountain", "todo"]);
  assert.deepEqual(
    { ...byName.Trip },
    { ...collection, shared: true },
    "the collection keeps its id, keys and sync state",
  );
  for (const n of ["hike", "todo", "mountain"]) {
    assert.equal(byName[n].shared, false);
    assert.equal(byName[n].key, undefined);
    assert.match(byName[n].id, /^[A-Za-z0-9_-]{22}$/);
  }

  const tracks = Object.fromEntries((await db.tracks.toArray()).map((t) => [t.uid, t]));
  assert.deepEqual(tracks.t1.tags, [byName.hike.id, byName.todo.id, collection.id]);
  assert.equal((tracks.t1 as any).collections, undefined);
  assert.deepEqual(tracks.t2.tags, [byName.hike.id]);
  assert.deepEqual(tracks.t3.tags, []);
  assert.deepEqual((await db.points.toArray())[0].tags, [byName.mountain.id]);
  assert.deepEqual((await db.tracks.where("tags").equals(byName.hike.id).toArray()).map((t) => t.uid).sort(), ["t1", "t2"]);
  assert.equal((await db.outbox.toArray()).length, 1, "queued pushes survive");
  assert.ok(!db.tables.some((t) => t.name === "collections"), "the old table is gone");
  db.close();
});
