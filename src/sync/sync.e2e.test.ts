// End-to-end sync tests: several simulated devices against the real Worker (wrangler dev + local D1).
import "fake-indexeddb/auto";
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { Device, TestServer, editLink, syncAll, viewLink } from "./test/harness";
import { collectionKeys, fromB64 } from "./crypto";
import { parseShareLink, shareUrl } from "./links";

const server = new TestServer(8798);
const devices: Device[] = [];
const device = (name: string) => {
  const d = new Device(name, server);
  devices.push(d);
  return d;
};

before(() => server.start());
after(() => {
  devices.forEach((d) => d.close());
  server.stop();
});

describe("sharing with an edit link", () => {
  test("tracks, points and the collection name reach another device", async () => {
    const a = device("a");
    const b = device("b");
    const trip = await a.store.createCollection("Arthur's Pass trip");
    const track = await a.addTrack({ name: "Day 1", color: "#ff0000", tags: ["tramping"] }, trip.id);
    await a.addPoint({ name: "Hut", tags: ["hut"], description: "12 bunks" }, trip.id);
    await a.addTrack({ name: "Not shared" });
    await a.sync();
    assert.equal(await a.pending(), 0);

    await b.store.joinCollection(parseShareLink(shareUrl(editLink(trip)))!);
    await b.sync();

    assert.equal((await b.store.getCollection(trip.id))?.name, "Arthur's Pass trip");
    const [bTrack] = await b.store.getTracks();
    assert.deepEqual(
      { name: bTrack.name, color: bTrack.color, tags: bTrack.tags, coordinates: bTrack.coordinates, uid: bTrack.uid },
      { name: "Day 1", color: "#ff0000", tags: ["tramping"], coordinates: track.coordinates, uid: track.uid },
    );
    assert.deepEqual(bTrack.collections, [trip.id]);
    const [bPoint] = await b.store.getPoints();
    assert.equal(bPoint.description, "12 bunks");
    assert.deepEqual(await b.trackNames(), ["Day 1"]);
  });

  test("edits and deletes flow both ways", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createCollection("c");
    const track = await a.addTrack({ name: "v1" }, c.id);
    const point = await a.addPoint({ name: "p" }, c.id);
    await a.sync();
    await b.store.joinCollection(editLink(c));
    await b.sync();

    const bTrack = (await b.trackByUid(track.uid!))!;
    await b.store.updateTrack({ ...bTrack, name: "v2", coordinates: [...bTrack.coordinates, [171.6, -42.8]] });
    await syncAll(b, a);
    const aTrack = (await a.trackByUid(track.uid!))!;
    assert.equal(aTrack.name, "v2");
    assert.equal(aTrack.coordinates.length, 3);

    await a.store.deletePoint(point);
    await syncAll(a, b);
    assert.deepEqual(await b.store.getPoints(), []);
    assert.equal(await a.pending(), 0);
    assert.equal(await b.pending(), 0);
  });

  test("routed segments survive the round trip", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createCollection("c");
    const p1: [number, number] = [171.5123456, -42.9123456];
    const p2: [number, number] = [171.52, -42.92];
    const key = `${p1[0]},${p1[1]}:${p2[0]},${p2[1]}`;
    const track = await a.addTrack({ coordinates: [p1, p2], routedSegments: { [key]: [p1, [171.515, -42.915], p2] } }, c.id);
    await a.sync();
    await b.store.joinCollection(editLink(c));
    await b.sync();
    assert.deepEqual((await b.trackByUid(track.uid!))!.routedSegments, { [key]: [p1, [171.515, -42.915], p2] });
  });

  test("a large GPS track (65k points) syncs intact", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createCollection("c");
    const coordinates: [number, number][] = [];
    let lon = 171.5, lat = -42.9;
    for (let i = 0; i < 65_000; i++) {
      lon = Math.round((lon + (Math.random() - 0.5) * 1e-4) * 1e7) / 1e7;
      lat = Math.round((lat + (Math.random() - 0.5) * 1e-4) * 1e7) / 1e7;
      coordinates.push([lon, lat]);
    }
    const track = await a.addTrack({ name: "big", coordinates }, c.id);
    await a.sync();
    await b.store.joinCollection(editLink(c));
    await b.sync();
    assert.deepEqual((await b.trackByUid(track.uid!))!.coordinates, coordinates);
  });

  test("hundreds of items page through push and pull", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createCollection("c");
    for (let i = 0; i < 450; i++) await a.addPoint({ name: `p${i}` }, c.id);
    await a.sync();
    assert.equal(await a.pending(), 0);
    await b.store.joinCollection(viewLink(c));
    await b.sync();
    assert.equal((await b.store.getPoints()).length, 450);
  });
});

describe("one-click share", () => {
  test("sharing an item makes a collection named after it, and reuses it next time", async () => {
    const a = device("a");
    const b = device("b");
    const track = await a.addTrack({ name: "Avalanche Peak loop" });
    const first = await a.store.shareItem("track", track.id!, "Avalanche Peak loop");
    const again = await a.store.shareItem("track", track.id!, "Avalanche Peak loop");
    assert.equal(again.id, first.id);
    assert.equal(first.name, "Avalanche Peak loop");
    assert.equal((await a.store.getCollections()).length, 1);
    await a.engine.syncCollection(first.id);

    await b.store.joinCollection(viewLink(first));
    await b.sync();
    assert.deepEqual(await b.trackNames(), ["Avalanche Peak loop"]);
    assert.equal((await b.store.getCollection(first.id))?.name, "Avalanche Peak loop");
  });

  test("an item already in a bigger or view-only collection gets its own new one", async () => {
    const a = device("a");
    const viewer = device("viewer");
    const trip = await a.store.createCollection("Trip");
    const hut = await a.addPoint({ name: "Hut" }, trip.id);
    await a.addPoint({ name: "Tarn" }, trip.id);
    const own = await a.store.shareItem("point", hut.id!, "Hut");
    assert.notEqual(own.id, trip.id);
    assert.deepEqual((await a.store.getPoint(hut.id!))?.collections?.sort(), [trip.id, own.id].sort());

    await a.sync();
    await viewer.store.joinCollection(viewLink(own));
    await viewer.sync();
    const upstream = (await viewer.store.getPoints())[0];
    const reshared = await viewer.store.shareItem("point", upstream.id!, "Hut");
    assert.notEqual(reshared.id, own.id, "can't reuse a collection the viewer can't edit");
    assert.ok(reshared.editSecret);
  });
});

describe("last write wins", () => {
  async function pair() {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createCollection("c");
    const track = await a.addTrack({ name: "original" }, c.id);
    await a.sync();
    await b.store.joinCollection(editLink(c));
    await b.sync();
    return { a, b, uid: track.uid! };
  }

  const rename = async (d: Device, uid: string, name: string) =>
    d.store.updateTrack({ ...(await d.trackByUid(uid))!, name });

  test("concurrent edits converge on the later one, whichever syncs first", async () => {
    for (const order of [["a", "b"], ["b", "a"]] as const) {
      const { a, b, uid } = await pair();
      await rename(a, uid, "from a");
      await new Promise((r) => setTimeout(r, 5));
      await rename(b, uid, "from b"); // later
      const devs = { a, b };
      await syncAll(devs[order[0]], devs[order[1]], devs[order[0]]);
      assert.equal((await a.trackByUid(uid))!.name, "from b", `order ${order}`);
      assert.equal((await b.trackByUid(uid))!.name, "from b", `order ${order}`);
    }
  });

  test("a device with a slow clock still wins once it has seen the newer edit", async () => {
    const { a, b, uid } = await pair();
    b.skew = -60 * 60 * 1000; // an hour behind
    await rename(a, uid, "a's edit");
    await syncAll(a, b);
    await rename(b, uid, "b's later edit");
    await syncAll(b, a);
    assert.equal((await a.trackByUid(uid))!.name, "b's later edit");
  });

  test("an edit made after a delete brings the item back everywhere", async () => {
    const { a, b, uid } = await pair();
    await a.store.deleteTrack((await a.trackByUid(uid))!);
    await new Promise((r) => setTimeout(r, 5));
    await rename(b, uid, "still wanted");
    await syncAll(a, b, a);
    assert.equal((await a.trackByUid(uid))?.name, "still wanted");
    assert.equal((await b.trackByUid(uid))?.name, "still wanted");
  });

  test("a delete made after an edit wins everywhere", async () => {
    const { a, b, uid } = await pair();
    await rename(b, uid, "doomed");
    await new Promise((r) => setTimeout(r, 5));
    await a.store.deleteTrack((await a.trackByUid(uid))!);
    await syncAll(b, a, b);
    assert.equal(await a.trackByUid(uid), undefined);
    assert.equal(await b.trackByUid(uid), undefined);
  });

  test("collection renames are last write wins too", async () => {
    const { a, b } = await pair();
    const [c] = await a.store.getCollections();
    await a.store.renameCollection(c.id, "a's name");
    await new Promise((r) => setTimeout(r, 5));
    await b.store.renameCollection(c.id, "b's name");
    await syncAll(b, a, b);
    assert.equal((await a.store.getCollection(c.id))?.name, "b's name");
    assert.equal((await b.store.getCollection(c.id))?.name, "b's name");
  });

  test("saving without changes doesn't queue a sync", async () => {
    const { a, uid } = await pair();
    await a.store.updateTrack({ ...(await a.trackByUid(uid))! });
    assert.equal(await a.pending(), 0);
  });
});

describe("offline", () => {
  test("edits made offline are queued and pushed when back online", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createCollection("c");
    await a.addTrack({ name: "before" }, c.id);
    await a.sync();
    await b.store.joinCollection(editLink(c));
    await b.sync();

    a.online = false;
    await a.addTrack({ name: "offline 1" }, c.id);
    await a.addTrack({ name: "offline 2" }, c.id);
    const [result] = await a.engine.syncAll();
    assert.equal(result.status, "error");
    assert.ok((await a.pending()) >= 2);

    a.online = true;
    await syncAll(a, b);
    assert.deepEqual(await b.trackNames(), ["before", "offline 1", "offline 2"]);
    assert.equal((await a.store.getCollection(c.id))?.status, "ok");
  });

  test("a collection created offline is created on the server once online", async () => {
    const a = device("a");
    const b = device("b");
    a.online = false;
    const c = await a.store.createCollection("made offline");
    await a.addTrack({ name: "t" }, c.id);
    await a.engine.syncAll();
    a.online = true;
    await a.sync();
    await b.store.joinCollection(viewLink(c));
    await b.sync();
    assert.deepEqual(await b.trackNames(), ["t"]);
  });
});

describe("view-only links", () => {
  async function shared() {
    const owner = device("owner");
    const viewer = device("viewer");
    const c = await owner.store.createCollection("public");
    const track = await owner.addTrack({ name: "route" }, c.id);
    await owner.sync();
    await viewer.store.joinCollection(viewLink(c));
    await viewer.sync();
    return { owner, viewer, c, uid: track.uid! };
  }

  test("viewers receive updates but can't add to the collection", async () => {
    const { owner, viewer, c, uid } = await shared();
    await owner.store.updateTrack({ ...(await owner.trackByUid(uid))!, name: "route v2" });
    await syncAll(owner, viewer);
    assert.equal((await viewer.trackByUid(uid))?.name, "route v2");

    const mine = await viewer.addTrack({ name: "mine" });
    await assert.rejects(viewer.store.addToCollection("track", mine.id!, c.id), /read-only/);
  });

  test("a viewer's edit forks the item; the original keeps following upstream", async () => {
    const { owner, viewer, uid } = await shared();
    const original = (await viewer.trackByUid(uid))!;
    const fork = await viewer.store.updateTrack({ ...original, name: "my version" });

    assert.equal(fork.id, original.id, "the fork keeps the local id so open pages keep working");
    assert.notEqual(fork.uid, uid);
    assert.equal(fork.forkedFrom, uid);
    assert.deepEqual(fork.collections, []);
    assert.deepEqual(await viewer.trackNames(), ["my version", "route"]);
    assert.equal(await viewer.pending(), 0);

    await owner.store.updateTrack({ ...(await owner.trackByUid(uid))!, name: "route v2" });
    await syncAll(viewer, owner, viewer);
    assert.deepEqual(await viewer.trackNames(), ["my version", "route v2"]);
    assert.deepEqual(await owner.trackNames(), ["route v2"], "the owner never sees the fork");
  });

  test("a viewer deleting an upstream item hides it until upstream changes it", async () => {
    const { owner, viewer, uid } = await shared();
    await viewer.store.deleteTrack((await viewer.trackByUid(uid))!);
    await viewer.sync();
    assert.equal(await viewer.trackByUid(uid), undefined);
    assert.ok(await owner.trackByUid(uid));

    await owner.store.updateTrack({ ...(await owner.trackByUid(uid))!, name: "updated upstream" });
    await syncAll(owner, viewer);
    assert.equal((await viewer.trackByUid(uid))?.name, "updated upstream");
  });

  test("an edit link upgrades an existing view-only membership", async () => {
    const { owner, viewer, c, uid } = await shared();
    await viewer.store.joinCollection(editLink(c));
    await viewer.store.updateTrack({ ...(await viewer.trackByUid(uid))!, name: "edited by former viewer" });
    await syncAll(viewer, owner);
    assert.equal((await owner.trackByUid(uid))?.name, "edited by former viewer");
  });
});

describe("items in several collections", () => {
  test("an upstream item shared onward follows upstream, and forks when edited", async () => {
    // owner shares X view-only with relay; relay adds the track to its own collection Y, shared
    // with friend. Owner's edits flow X -> relay -> Y -> friend until relay edits it.
    const owner = device("owner");
    const relay = device("relay");
    const friend = device("friend");
    const x = await owner.store.createCollection("X");
    const track = await owner.addTrack({ name: "route" }, x.id);
    await owner.sync();
    await relay.store.joinCollection(viewLink(x));
    await relay.sync();

    const y = await relay.store.createCollection("Y");
    const upstream = (await relay.trackByUid(track.uid!))!;
    await relay.store.addToCollection("track", upstream.id!, y.id);
    await relay.sync();
    await friend.store.joinCollection(editLink(y));
    await friend.sync();
    assert.deepEqual(await friend.trackNames(), ["route"]);

    await owner.store.updateTrack({ ...(await owner.trackByUid(track.uid!))!, name: "route v2" });
    await syncAll(owner, relay, friend);
    assert.deepEqual(await friend.trackNames(), ["route v2"]);

    await relay.store.updateTrack({ ...(await relay.trackByUid(track.uid!))!, name: "relay's variant" });
    await syncAll(relay, friend, owner);
    assert.deepEqual(await friend.trackNames(), ["relay's variant"], "the fork replaced the original in Y");
    assert.deepEqual(await relay.trackNames(), ["relay's variant", "route v2"]);
    assert.deepEqual(await owner.trackNames(), ["route v2"]);

    await owner.store.updateTrack({ ...(await owner.trackByUid(track.uid!))!, name: "route v3" });
    await syncAll(owner, relay, friend);
    assert.deepEqual(await relay.trackNames(), ["relay's variant", "route v3"]);
    assert.deepEqual(await friend.trackNames(), ["relay's variant"], "Y no longer follows X");
  });

  test("removing from one collection keeps the item in the others", async () => {
    const a = device("a");
    const b = device("b");
    const x = await a.store.createCollection("X");
    const y = await a.store.createCollection("Y");
    const track = await a.addTrack({ name: "both" }, x.id);
    await a.store.addToCollection("track", track.id!, y.id);
    await a.sync();
    await b.store.joinCollection(editLink(x));
    await b.store.joinCollection(editLink(y));
    await b.sync();
    assert.deepEqual((await b.trackByUid(track.uid!))?.collections?.sort(), [x.id, y.id].sort());

    await a.store.removeFromCollection("track", track.id!, x.id);
    await syncAll(a, b);
    assert.deepEqual((await b.trackByUid(track.uid!))?.collections, [y.id]);

    await a.store.removeFromCollection("track", track.id!, y.id);
    await syncAll(a, b);
    assert.equal(await b.trackByUid(track.uid!), undefined, "gone once it's in none of b's collections");
    assert.ok(await a.trackByUid(track.uid!), "still on a, now local-only");
  });

  test("re-adding an item after removing it wins over the old removal", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createCollection("c");
    const track = await a.addTrack({ name: "boomerang" }, c.id);
    await a.sync();
    await b.store.joinCollection(editLink(c));
    await b.sync();
    await a.store.removeFromCollection("track", track.id!, c.id);
    await syncAll(a, b);
    assert.deepEqual(await b.trackNames(), []);
    await a.store.addToCollection("track", track.id!, c.id);
    await syncAll(a, b);
    assert.deepEqual(await b.trackNames(), ["boomerang"]);
  });

  test("leaving a collection drops only the items that were just in it", async () => {
    const a = device("a");
    const b = device("b");
    const x = await a.store.createCollection("X");
    const y = await a.store.createCollection("Y");
    await a.addTrack({ name: "only X" }, x.id);
    const both = await a.addTrack({ name: "X and Y" }, x.id);
    await a.store.addToCollection("track", both.id!, y.id);
    await a.sync();
    await b.store.joinCollection(viewLink(x));
    await b.store.joinCollection(viewLink(y));
    await b.addTrack({ name: "b's own" });
    await b.sync();

    await b.store.leaveCollection(x.id);
    assert.deepEqual(await b.trackNames(), ["X and Y", "b's own"]);
    assert.deepEqual((await b.store.getCollections()).map((c) => c.id), [y.id]);
  });
});

describe("collection lifecycle", () => {
  test("deleting a collection marks it gone for everyone else, who keep their copies", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createCollection("c");
    await a.addTrack({ name: "keep me" }, c.id);
    await a.sync();
    await b.store.joinCollection(viewLink(c));
    await b.sync();

    await a.engine.deleteRemote(c.id);
    await a.store.leaveCollection(c.id, { keepItems: true });
    assert.deepEqual(await a.trackNames(), ["keep me"]);

    const [result] = await b.engine.syncAll();
    assert.equal(result.status, "gone");
    assert.deepEqual(await b.trackNames(), ["keep me"]);
  });

  test("a forged edit secret can't write", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createCollection("c");
    await a.sync();
    await b.store.joinCollection({ ...viewLink(c), editSecret: "A".repeat(43) });
    await b.addTrack({ name: "sneaky" }, c.id);
    const [result] = await b.engine.syncAll();
    assert.equal(result.status, "gone");
    await a.sync();
    assert.deepEqual(await a.trackNames(), []);
  });

  test("devices that missed purged deletes resync from scratch", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createCollection("c");
    const doomed = await a.addTrack({ name: "doomed" }, c.id);
    await a.addTrack({ name: "survivor" }, c.id);
    for (let i = 0; i < 520; i++) await a.addPoint({ name: `p${i}` }, c.id); // > one pull page
    await a.sync();
    await b.store.joinCollection(editLink(c));
    await b.sync();

    b.online = false;
    await a.store.deleteTrack(doomed);
    await b.addTrack({ name: "b's offline add" }, c.id);
    await a.sync();
    await server.purgeTombstones();

    b.online = true;
    await syncAll(b, a);
    assert.deepEqual(await b.trackNames(), ["b's offline add", "survivor"]);
    assert.equal((await b.store.getPoints()).length, 520);
    assert.deepEqual(await a.trackNames(), ["b's offline add", "survivor"]);
  });
});

describe("privacy", () => {
  test("the server only stores ciphertext, and record ids differ per collection", async () => {
    const a = device("a");
    const x = await a.store.createCollection("Top secret trip");
    const y = await a.store.createCollection("Other");
    const track = await a.addTrack({ name: "Secret Hut Route" }, x.id);
    await a.store.addToCollection("track", track.id!, y.id);
    await a.sync();

    const [kx, ky] = await Promise.all([collectionKeys(x.key), collectionKeys(y.key)]);
    const raw = await a.api.sync(x.id, kx.readToken, 0, []);
    const blob = raw.changes.map((c) => Buffer.from(fromB64(c.data!)).toString("latin1")).join("");
    assert.ok(raw.changes.length >= 2);
    for (const secret of ["Secret", "Top secret", track.uid!]) assert.ok(!blob.includes(secret), secret);

    const rid = await kx.rid(track.uid!);
    assert.notEqual(rid, await ky.rid(track.uid!));
    const record = raw.changes.find((c) => c.rid === rid)!;
    await assert.rejects(ky.decrypt(fromB64(record.data!), `${rid}|${record.clock}`), "another collection's key can't decrypt");
    await assert.rejects(kx.decrypt(fromB64(record.data!), `${rid}|zzzzzzzzz-0000-ff`), "ciphertext is bound to its clock");
  });

  test("the view key alone can't push", async () => {
    const a = device("a");
    const c = await a.store.createCollection("c");
    await a.sync();
    const keys = await collectionKeys(c.key);
    await assert.rejects(
      a.api.sync(c.id, keys.readToken, 0, [{ rid: "x", clock: "000000001-0000-aa", deleted: true }]),
      (e: any) => e.status === 403,
    );
  });
});
