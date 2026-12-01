// End-to-end sync tests: several simulated devices against the real Worker (wrangler dev + local D1).
import "fake-indexeddb/auto";
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { Device, TestServer, editLink, syncAll, viewLink } from "./test/harness";
import { collectionKeys, fromB64 } from "./crypto";
import { parseShareLink, shareUrl } from "./links";
import { connectDevice, setUpDeviceSync } from "./devices";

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
    const trip = await a.store.createTag("Arthur's Pass trip", { shared: true });
    const track = await a.addTrack({ name: "Day 1", color: "#ff0000" }, trip.id);
    await a.store.addTagByName("track", track.id!, "tramping"); // a private tag: never shared
    await a.addPoint({ name: "Hut", tags: ["hut"], description: "12 bunks" }, trip.id);
    await a.addTrack({ name: "Not shared" });
    await a.sync();
    assert.equal(await a.pending(), 0);

    await b.store.joinShared(parseShareLink(shareUrl(editLink(trip)))!);
    await b.sync();

    assert.equal((await b.store.getTag(trip.id))?.name, "Arthur's Pass trip");
    const [bTrack] = await b.store.getTracks();
    assert.deepEqual(
      { name: bTrack.name, color: bTrack.color, coordinates: bTrack.coordinates, uid: bTrack.uid },
      { name: "Day 1", color: "#ff0000", coordinates: track.coordinates, uid: track.uid },
    );
    assert.deepEqual(bTrack.tags, [trip.id], "only the shared tag, not a's private one");
    assert.deepEqual((await b.store.getTags()).map((t) => t.name), ["Arthur's Pass trip"]);
    const [bPoint] = await b.store.getPoints();
    assert.equal(bPoint.description, "12 bunks");
    assert.deepEqual(await b.trackNames(), ["Day 1"]);
  });

  test("edits and deletes flow both ways", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createTag("c", { shared: true });
    const track = await a.addTrack({ name: "v1" }, c.id);
    const point = await a.addPoint({ name: "p" }, c.id);
    await a.sync();
    await b.store.joinShared(editLink(c));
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
    const c = await a.store.createTag("c", { shared: true });
    const p1: [number, number] = [171.5123456, -42.9123456];
    const p2: [number, number] = [171.52, -42.92];
    const key = `${p1[0]},${p1[1]}:${p2[0]},${p2[1]}`;
    const track = await a.addTrack({ coordinates: [p1, p2], routedSegments: { [key]: [p1, [171.515, -42.915], p2] } }, c.id);
    await a.sync();
    await b.store.joinShared(editLink(c));
    await b.sync();
    assert.deepEqual((await b.trackByUid(track.uid!))!.routedSegments, { [key]: [p1, [171.515, -42.915], p2] });
  });

  test("a large GPS track (65k points) syncs intact", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createTag("c", { shared: true });
    const coordinates: [number, number][] = [];
    let lon = 171.5, lat = -42.9;
    for (let i = 0; i < 65_000; i++) {
      lon = Math.round((lon + (Math.random() - 0.5) * 1e-4) * 1e7) / 1e7;
      lat = Math.round((lat + (Math.random() - 0.5) * 1e-4) * 1e7) / 1e7;
      coordinates.push([lon, lat]);
    }
    const track = await a.addTrack({ name: "big", coordinates }, c.id);
    await a.sync();
    await b.store.joinShared(editLink(c));
    await b.sync();
    assert.deepEqual((await b.trackByUid(track.uid!))!.coordinates, coordinates);
  });

  test("hundreds of items page through push and pull", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createTag("c", { shared: true });
    for (let i = 0; i < 450; i++) await a.addPoint({ name: `p${i}` }, c.id);
    await a.sync();
    assert.equal(await a.pending(), 0);
    await b.store.joinShared(viewLink(c));
    await b.sync();
    assert.equal((await b.store.getPoints()).length, 450);
  });
});

describe("tags", () => {
  test("plain tags stay on the device and never queue anything to sync", async () => {
    const a = device("a");
    const track = await a.addTrack({ name: "t" });
    await a.store.addTagByName("track", track.id!, "todo");
    await a.store.addTagByName("track", track.id!, "todo"); // same name: same tag, no duplicate
    const tags = await a.store.getTags();
    assert.deepEqual(tags.map((t) => [t.name, !!t.key]), [["todo", false]]);
    assert.deepEqual((await a.store.getTrack(track.id!))?.tags, [tags[0].id]);
    assert.equal(await a.pending(), 0);
    assert.deepEqual(await a.engine.syncAll(), []);
  });

  test("sharing an existing tag uploads everything already in it", async () => {
    const a = device("a");
    const b = device("b");
    const t1 = await a.addTrack({ name: "one" });
    const t2 = await a.addTrack({ name: "two" });
    await a.addTrack({ name: "untagged" });
    const tag = await a.store.tagForName("Weekend");
    await a.store.addTag("track", t1.id!, tag.id);
    await a.store.addTag("track", t2.id!, tag.id);
    await a.store.setShared(tag.id, true);
    await a.sync();

    const shared = (await a.store.getTag(tag.id))!;
    assert.equal(shared.id, tag.id, "the tag keeps its id");
    await b.store.joinShared(viewLink(shared));
    await b.sync();
    assert.deepEqual(await b.trackNames(), ["one", "two"]);
    assert.equal((await b.store.getTag(tag.id))?.name, "Weekend");
  });

  test("pausing a shared tag stops syncing here; resuming pushes what changed meanwhile", async () => {
    const a = device("a");
    const b = device("b");
    const tag = await a.store.createTag("Trip", { shared: true });
    const keep = await a.addTrack({ name: "keep" }, tag.id);
    const drop = await a.addTrack({ name: "drop" }, tag.id);
    await a.sync();
    await b.store.joinShared(editLink(tag));
    await b.sync();

    await a.store.setShared(tag.id, false);
    await a.store.updateTrack({ ...(await a.store.getTrack(keep.id!))!, name: "keep v2" });
    await a.store.removeTag("track", drop.id!, tag.id);
    await a.addTrack({ name: "added while paused" }, tag.id);
    assert.deepEqual(await a.engine.syncAll(), [], "a paused tag doesn't sync");
    await b.sync();
    assert.deepEqual(await b.trackNames(), ["drop", "keep"], "the link still works but nothing new arrived");

    await a.store.setShared(tag.id, true);
    await syncAll(a, b);
    assert.deepEqual(await b.trackNames(), ["added while paused", "keep v2"]);
  });

  test("a remote removal keeps the item if it has a private tag here", async () => {
    const a = device("a");
    const b = device("b");
    const tag = await a.store.createTag("Trip", { shared: true });
    const t = await a.addTrack({ name: "favourite" }, tag.id);
    await a.sync();
    await b.store.joinShared(editLink(tag));
    await b.sync();
    const bTrack = (await b.trackByUid(t.uid!))!;
    await b.store.addTagByName("track", bTrack.id!, "favourites");

    await a.store.removeTag("track", t.id!, tag.id);
    await syncAll(a, b);
    const kept = await b.trackByUid(t.uid!);
    assert.ok(kept, "kept because of b's private tag");
    assert.deepEqual((await Promise.all(kept!.tags!.map((id) => b.store.getTag(id)))).map((x) => x?.name), ["favourites"]);
  });

  test("view-only tags can't be added, removed or renamed", async () => {
    const a = device("a");
    const b = device("b");
    const tag = await a.store.createTag("Public", { shared: true });
    await a.addTrack({ name: "t" }, tag.id);
    await a.sync();
    await b.store.joinShared(viewLink(tag));
    await b.sync();
    const [bTrack] = await b.store.getTracks();
    await assert.rejects(b.store.removeTag("track", bTrack.id!, tag.id), /read-only/);
    await assert.rejects(b.store.renameTag(tag.id, "mine now"), /read-only/);
    const other = await b.addTrack({ name: "other" });
    await assert.rejects(b.store.addTag("track", other.id!, tag.id), /read-only/);
  });
});

describe("your own devices", () => {
  const names = async (d: Device, id: string) => (await d.store.getTag(id))?.name;
  const tagNames = async (d: Device, tags?: string[]) =>
    (await Promise.all((tags ?? []).map((id) => d.store.getTag(id))))
      .filter((t) => t && !t.everything).map((t) => t!.name).sort();

  async function twoDevices() {
    const laptop = device("laptop");
    const phone = device("phone");
    const hut = await laptop.addPoint({ name: "Hut" });
    await laptop.store.addTagByName("point", hut.id!, "hike");
    await laptop.store.addTagByName("point", hut.id!, "todo");
    const route = await laptop.addTrack({ name: "Route" });
    await laptop.store.addTagByName("track", route.id!, "hike");
    // The phone already has some data of its own, including a same-named tag.
    const tarn = await phone.addPoint({ name: "Tarn" });
    await phone.store.addTagByName("point", tarn.id!, "hike");

    const everything = await setUpDeviceSync(laptop.store, laptop.engine);
    const result = await connectDevice(phone.store, phone.engine, editLink(everything));
    assert.equal(result.status, "ok");
    await laptop.sync();
    return { laptop, phone, everything };
  }

  test("connecting a device merges both devices' tracks, points and tags", async () => {
    const { laptop, phone } = await twoDevices();
    for (const d of [laptop, phone]) {
      assert.deepEqual(await d.trackNames(), ["Route"], d.name);
      assert.deepEqual((await d.store.getPoints()).map((p) => p.name).sort(), ["Hut", "Tarn"], d.name);
      const visible = (await d.store.getTags()).filter((t) => !t.everything).map((t) => t.name).sort();
      assert.deepEqual(visible, ["hike", "todo"], `${d.name}: one "hike", not two`);
      const hut = (await d.store.getPoints()).find((p) => p.name === "Hut")!;
      assert.deepEqual(await tagNames(d, hut.tags), ["hike", "todo"], d.name);
      const tarn = (await d.store.getPoints()).find((p) => p.name === "Tarn")!;
      assert.deepEqual(await tagNames(d, tarn.tags), ["hike"], d.name);
    }
    assert.equal(await laptop.pending(), 0);
    assert.equal(await phone.pending(), 0);
  });

  test("new items, tag changes, renames and deletes keep flowing", async () => {
    const { laptop, phone } = await twoDevices();
    const peak = await laptop.addPoint({ name: "Peak" });
    await laptop.store.addTagByName("point", peak.id!, "summits");
    await syncAll(laptop, phone);
    const phonePeak = (await phone.store.getPoints()).find((p) => p.name === "Peak")!;
    assert.deepEqual(await tagNames(phone, phonePeak.tags), ["summits"]);

    const summits = (await laptop.store.getTags()).find((t) => t.name === "summits")!;
    await laptop.store.renameTag(summits.id, "Summits");
    await phone.store.removeTag("point", phonePeak.id!, summits.id);
    await phone.store.updatePoint({ ...(await phone.store.getPoint(phonePeak.id!))!, description: "edited on phone" });
    await syncAll(laptop, phone, laptop);
    assert.equal(await names(phone, summits.id), "Summits");
    const laptopPeak = (await laptop.store.getPoint(peak.id!))!;
    assert.equal(laptopPeak.description, "edited on phone");
    assert.deepEqual(await tagNames(laptop, laptopPeak.tags), []);

    const todo = (await phone.store.getTags()).find((t) => t.name === "todo")!;
    await phone.store.deleteTag(todo.id);
    await phone.store.deletePoint(phonePeak);
    await syncAll(phone, laptop);
    assert.equal(await laptop.store.getTag(todo.id), undefined);
    assert.ok((await laptop.store.getPoints()).find((p) => p.name === "Hut"), "deleting a tag keeps its items");
    assert.equal((await laptop.store.getPoints()).find((p) => p.name === "Peak"), undefined);
  });

  test("shared tags come along with their keys, and stay private towards others", async () => {
    const { laptop, phone } = await twoDevices();
    const friend = device("friend");
    const route = (await laptop.store.getTracks())[0];
    const trip = await laptop.store.createTag("Trip", { shared: true });
    await laptop.store.addTag("track", route.id!, trip.id);
    await syncAll(laptop, phone);
    const phoneTrip = (await phone.store.getTag(trip.id))!;
    assert.ok(phoneTrip.editSecret && phoneTrip.shared, "the phone can edit the shared tag too");

    await friend.store.joinShared(viewLink(trip));
    await friend.sync();
    const [friendRoute] = await friend.store.getTracks();
    assert.deepEqual(await tagNames(friend, friendRoute.tags), ["Trip"], "no hike/everything tags leak to a friend");

    const phoneRoute = (await phone.store.getTracks())[0];
    await phone.store.updateTrack({ ...phoneRoute, name: "Route (from phone)" });
    await syncAll(phone, friend);
    assert.deepEqual(await friend.trackNames(), ["Route (from phone)"]);
  });

  test("deleting on one device keeps copies that also come through someone else's tag", async () => {
    const { laptop, phone } = await twoDevices();
    const owner = device("owner");
    const pub = await owner.store.createTag("Public", { shared: true });
    await owner.addTrack({ name: "Upstream" }, pub.id);
    await owner.sync();
    await laptop.store.joinShared(viewLink(pub));
    await syncAll(laptop, phone);
    assert.deepEqual(await phone.trackNames(), ["Route", "Upstream"], "the phone joined the view-only tag too");

    const mine = (await laptop.store.getTracks()).find((t) => t.name === "Route")!;
    await laptop.store.deleteTrack(mine);
    await syncAll(laptop, phone);
    assert.deepEqual(await phone.trackNames(), ["Upstream"]);
  });

  test("stopping sharing works even if another of your devices uploaded the tag", async () => {
    const { laptop, phone } = await twoDevices();
    const friend = device("friend");
    const route = (await laptop.store.getTracks())[0];
    const trip = await laptop.store.createTag("Trip", { shared: true });
    await laptop.store.addTag("track", route.id!, trip.id);
    await laptop.engine.syncCollection((await laptop.store.everythingTag())!.id); // the record, not the tag
    await phone.sync(); // the phone creates the shared tag on the server
    await friend.store.joinShared(viewLink(trip));
    assert.equal((await friend.engine.syncAll())[0].status, "ok");

    await laptop.engine.deleteRemote(trip.id);
    assert.equal((await friend.engine.syncAll())[0].status, "gone");
  });

  test("connecting with a view link is refused", async () => {
    const { everything } = await twoDevices();
    const other = device("other");
    await assert.rejects(connectDevice(other.store, other.engine, viewLink(everything)), /edit link/);
  });
});

describe("previewing a link", () => {
  test("peek shows what a link holds without saving anything", async () => {
    const a = device("a");
    const viewer = device("viewer");
    const tag = await a.store.createTag("Weekend", { shared: true });
    const t = await a.addTrack({ name: "Loop", color: "#ff0000" }, tag.id);
    await a.addPoint({ name: "Hut", description: "12 bunks" }, tag.id);
    const gone = await a.addPoint({ name: "Removed" }, tag.id);
    await a.store.addTagByName("track", t.id!, "private");
    await a.sync();
    await a.store.removeTag("point", gone.id!, tag.id);
    await a.sync();

    const peeked = await viewer.engine.peek(viewLink(tag));
    assert.equal(peeked.name, "Weekend");
    assert.deepEqual(peeked.tracks.map((x) => [x.name, x.color, x.coordinates.length]), [["Loop", "#ff0000", 2]]);
    assert.deepEqual(peeked.points.map((x) => [x.name, x.description]), [["Hut", "12 bunks"]]);
    assert.equal((peeked.tracks[0] as any).tags, undefined, "no tags travel with a shared item");
    assert.deepEqual(await viewer.store.getTags(), [], "nothing saved");
    assert.deepEqual(await viewer.store.getTracks(), []);
    assert.equal(await viewer.db.members.count(), 0);
  });

  test("peeking a deleted link fails with 404", async () => {
    const a = device("a");
    const tag = await a.store.createTag("Temp", { shared: true });
    await a.sync();
    await a.engine.deleteRemote(tag.id);
    await assert.rejects(device("v").engine.peek(viewLink(tag)), (e: any) => e.status === 404);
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
    assert.equal((await a.store.getTags()).length, 1);
    await a.engine.syncCollection(first.id);

    await b.store.joinShared(viewLink(first));
    await b.sync();
    assert.deepEqual(await b.trackNames(), ["Avalanche Peak loop"]);
    assert.equal((await b.store.getTag(first.id))?.name, "Avalanche Peak loop");
  });

  test("Share never reuses an ordinary tag, and its tag takes no other items", async () => {
    const a = device("a");
    const track = await a.addTrack({ name: "Solo" });
    const weekend = await a.store.createTag("Weekend", { shared: true }); // an ordinary shared tag
    await a.store.addTag("track", track.id!, weekend.id); // that happens to hold just this track
    const shared = await a.store.shareItem("track", track.id!, "Solo");
    assert.notEqual(shared.id, weekend.id);
    assert.equal(shared.itemShare, true);

    const other = await a.addTrack({ name: "Other" });
    await assert.rejects(a.store.addTag("track", other.id!, shared.id), /single item/);
    const typed = await a.store.tagForName("Solo");
    assert.notEqual(typed.id, shared.id, "typing its name makes a plain tag instead");
    assert.equal((await a.store.shareItem("track", track.id!, "Solo")).id, shared.id, "reused on the next Share");
  });

  test("an item already in a bigger or view-only collection gets its own new one", async () => {
    const a = device("a");
    const viewer = device("viewer");
    const trip = await a.store.createTag("Trip", { shared: true });
    const hut = await a.addPoint({ name: "Hut" }, trip.id);
    await a.addPoint({ name: "Tarn" }, trip.id);
    const own = await a.store.shareItem("point", hut.id!, "Hut");
    assert.notEqual(own.id, trip.id);
    assert.deepEqual((await a.store.getPoint(hut.id!))?.tags?.sort(), [trip.id, own.id].sort());

    await a.sync();
    await viewer.store.joinShared(viewLink(own));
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
    const c = await a.store.createTag("c", { shared: true });
    const track = await a.addTrack({ name: "original" }, c.id);
    await a.sync();
    await b.store.joinShared(editLink(c));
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
    const [c] = await a.store.getTags();
    await a.store.renameTag(c.id, "a's name");
    await new Promise((r) => setTimeout(r, 5));
    await b.store.renameTag(c.id, "b's name");
    await syncAll(b, a, b);
    assert.equal((await a.store.getTag(c.id))?.name, "b's name");
    assert.equal((await b.store.getTag(c.id))?.name, "b's name");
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
    const c = await a.store.createTag("c", { shared: true });
    await a.addTrack({ name: "before" }, c.id);
    await a.sync();
    await b.store.joinShared(editLink(c));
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
    assert.equal((await a.store.getTag(c.id))?.status, "ok");
  });

  test("a collection created offline is created on the server once online", async () => {
    const a = device("a");
    const b = device("b");
    a.online = false;
    const c = await a.store.createTag("made offline", { shared: true });
    await a.addTrack({ name: "t" }, c.id);
    await a.engine.syncAll();
    a.online = true;
    await a.sync();
    await b.store.joinShared(viewLink(c));
    await b.sync();
    assert.deepEqual(await b.trackNames(), ["t"]);
  });
});

describe("view-only links", () => {
  async function shared() {
    const owner = device("owner");
    const viewer = device("viewer");
    const c = await owner.store.createTag("public", { shared: true });
    const track = await owner.addTrack({ name: "route" }, c.id);
    await owner.sync();
    await viewer.store.joinShared(viewLink(c));
    await viewer.sync();
    return { owner, viewer, c, uid: track.uid! };
  }

  test("viewers receive updates but can't add to the collection", async () => {
    const { owner, viewer, c, uid } = await shared();
    await owner.store.updateTrack({ ...(await owner.trackByUid(uid))!, name: "route v2" });
    await syncAll(owner, viewer);
    assert.equal((await viewer.trackByUid(uid))?.name, "route v2");

    const mine = await viewer.addTrack({ name: "mine" });
    await assert.rejects(viewer.store.addTag("track", mine.id!, c.id), /read-only/);
  });

  test("a viewer's edit forks the item; the original keeps following upstream", async () => {
    const { owner, viewer, uid } = await shared();
    const original = (await viewer.trackByUid(uid))!;
    const fork = await viewer.store.updateTrack({ ...original, name: "my version" });

    assert.equal(fork.id, original.id, "the fork keeps the local id so open pages keep working");
    assert.notEqual(fork.uid, uid);
    assert.equal(fork.forkedFrom, uid);
    assert.deepEqual(fork.tags, []);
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
    await viewer.store.joinShared(editLink(c));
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
    const x = await owner.store.createTag("X", { shared: true });
    const track = await owner.addTrack({ name: "route" }, x.id);
    await owner.sync();
    await relay.store.joinShared(viewLink(x));
    await relay.sync();

    const y = await relay.store.createTag("Y", { shared: true });
    const upstream = (await relay.trackByUid(track.uid!))!;
    await relay.store.addTag("track", upstream.id!, y.id);
    await relay.sync();
    await friend.store.joinShared(editLink(y));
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
    const x = await a.store.createTag("X", { shared: true });
    const y = await a.store.createTag("Y", { shared: true });
    const track = await a.addTrack({ name: "both" }, x.id);
    await a.store.addTag("track", track.id!, y.id);
    await a.sync();
    await b.store.joinShared(editLink(x));
    await b.store.joinShared(editLink(y));
    await b.sync();
    assert.deepEqual((await b.trackByUid(track.uid!))?.tags?.sort(), [x.id, y.id].sort());

    await a.store.removeTag("track", track.id!, x.id);
    await syncAll(a, b);
    assert.deepEqual((await b.trackByUid(track.uid!))?.tags, [y.id]);

    await a.store.removeTag("track", track.id!, y.id);
    await syncAll(a, b);
    assert.equal(await b.trackByUid(track.uid!), undefined, "gone once it's in none of b's collections");
    assert.ok(await a.trackByUid(track.uid!), "still on a, now local-only");
  });

  test("re-adding an item after removing it wins over the old removal", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createTag("c", { shared: true });
    const track = await a.addTrack({ name: "boomerang" }, c.id);
    await a.sync();
    await b.store.joinShared(editLink(c));
    await b.sync();
    await a.store.removeTag("track", track.id!, c.id);
    await syncAll(a, b);
    assert.deepEqual(await b.trackNames(), []);
    await a.store.addTag("track", track.id!, c.id);
    await syncAll(a, b);
    assert.deepEqual(await b.trackNames(), ["boomerang"]);
  });

  test("leaving a collection drops only the items that were just in it", async () => {
    const a = device("a");
    const b = device("b");
    const x = await a.store.createTag("X", { shared: true });
    const y = await a.store.createTag("Y", { shared: true });
    await a.addTrack({ name: "only X" }, x.id);
    const both = await a.addTrack({ name: "X and Y" }, x.id);
    await a.store.addTag("track", both.id!, y.id);
    await a.sync();
    await b.store.joinShared(viewLink(x));
    await b.store.joinShared(viewLink(y));
    await b.addTrack({ name: "b's own" });
    await b.sync();

    await b.store.deleteTag(x.id, { keepItems: false });
    assert.deepEqual(await b.trackNames(), ["X and Y", "b's own"]);
    assert.deepEqual((await b.store.getTags()).map((c) => c.id), [y.id]);
  });
});

describe("collection lifecycle", () => {
  test("deleting a collection marks it gone for everyone else, who keep their copies", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createTag("c", { shared: true });
    await a.addTrack({ name: "keep me" }, c.id);
    await a.sync();
    await b.store.joinShared(viewLink(c));
    await b.sync();

    await a.engine.deleteRemote(c.id);
    await a.store.deleteTag(c.id, { keepItems: true });
    assert.deepEqual(await a.trackNames(), ["keep me"]);

    const [result] = await b.engine.syncAll();
    assert.equal(result.status, "gone");
    assert.deepEqual(await b.trackNames(), ["keep me"]);
  });

  test("a forged edit secret can't write", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createTag("c", { shared: true });
    await a.sync();
    await b.store.joinShared({ ...viewLink(c), editSecret: "A".repeat(43) });
    await b.addTrack({ name: "sneaky" }, c.id);
    const [result] = await b.engine.syncAll();
    assert.equal(result.status, "gone");
    await a.sync();
    assert.deepEqual(await a.trackNames(), []);
  });

  test("devices that missed purged deletes resync from scratch", async () => {
    const a = device("a");
    const b = device("b");
    const c = await a.store.createTag("c", { shared: true });
    const doomed = await a.addTrack({ name: "doomed" }, c.id);
    await a.addTrack({ name: "survivor" }, c.id);
    for (let i = 0; i < 520; i++) await a.addPoint({ name: `p${i}` }, c.id); // > one pull page
    await a.sync();
    await b.store.joinShared(editLink(c));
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
    const x = await a.store.createTag("Top secret trip", { shared: true });
    const y = await a.store.createTag("Other", { shared: true });
    const track = await a.addTrack({ name: "Secret Hut Route" }, x.id);
    await a.store.addTag("track", track.id!, y.id);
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
    const c = await a.store.createTag("c", { shared: true });
    await a.sync();
    const keys = await collectionKeys(c.key);
    await assert.rejects(
      a.api.sync(c.id, keys.readToken, 0, [{ rid: "x", clock: "000000001-0000-aa", deleted: true }]),
      (e: any) => e.status === 403,
    );
  });
});
