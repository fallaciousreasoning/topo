/**
 * Sync engine: pushes the outbox and pulls remote changes for each collection.
 *
 * Per collection, each round trip pushes up to a page of pending changes (editors only) and
 * pulls everything after the stored cursor. Remote changes are applied last-write-wins against
 * the local item's clock. The `members` table mirrors what the server holds per record, so
 * tombstones (which carry only a rid) can be mapped back to local items and echoes of our own
 * writes are skipped.
 *
 * Semantics worth knowing:
 *  - A remote tombstone removes the item from that collection only. If that was its last
 *    collection, the item is deleted locally.
 *  - A remote update to an item that is also in other *editable* collections is re-pushed to
 *    those, so an item shared onward keeps following its upstream version.
 *  - The "everything" tag's collection (your own devices) also carries tag records and each
 *    item's tag list. A removal there means the item was deleted, so it's deleted locally unless
 *    it also arrives through another shared tag.
 *  - Decryption and decoding happen outside Dexie transactions (WebCrypto promises would
 *    otherwise commit them early); application happens in one transaction per page.
 */

import type { Table } from "dexie";
import { Tag, ItemKind, OutboxEntry, TileDb, hasKeys, tagRecordUid } from "../caches/schema";
import { SyncApi, SyncHttpError, WireChange } from "./api";
import { HybridClock, compareClocks } from "./clock";
import { CollectionMeta, TagRecord, decode, encodeCollectionMeta, encodePoint, encodeTagRecord, encodeTrack } from "./codec";
import { CollectionKeys, collectionKeys, fromB64, toB64 } from "./crypto";
import type { ShareLink } from "./links";
import { isEditable } from "./items";
import { Syncable, payloadOf } from "./syncable";
import type { Track } from "../tracks/track";
import type { Point } from "../tracks/point";

type Item = (Track | Point) & Syncable;

/** Reserved uid for the collection's metadata record (can't collide with a UUID). */
const META_UID = "collection-meta";
const PUSH_MAX_CHANGES = 200;
const PUSH_MAX_BYTES = 6 * 1024 * 1024;
/** Server rejects items over 1.5 MB; base64 inflates by 4/3. */
const MAX_SEALED_BYTES = 1.5 * 1024 * 1024;
const MAX_ROUNDS = 10_000;

type Incoming =
  | { type: "tombstone"; rid: string; clock: string }
  | { type: "item"; rid: string; clock: string; kind: ItemKind; item: Item }
  | { type: "meta"; rid: string; clock: string; meta: CollectionMeta }
  | { type: "tag"; rid: string; clock: string; record: TagRecord };

interface PushPlan {
  changes: WireChange[];
  items: { entry: OutboxEntry; change: WireChange }[];
  nameClock?: string;
  dropped: string[];
}

/** What a link currently holds, read without saving anything (see SyncEngine.peek). */
export interface Peeked {
  name?: string;
  tracks: Track[];
  points: Point[];
}

export interface SyncResult {
  collectionId: string;
  status: Tag["status"];
  error?: string;
}

export class SyncEngine {
  #running: Promise<SyncResult[]> | null = null;
  #rerun = false;
  /**
   * Set when applying a pull queued pushes to other collections (which may already have synced
   * this pass), or brought in a shared tag from another of your devices that should sync now.
   */
  #crossQueued = false;

  constructor(
    private db: TileDb,
    private api: SyncApi,
    private getClock: () => HybridClock,
  ) {}

  /**
   * Syncs every collection. Concurrent calls coalesce: if a sync is in flight, one more pass runs
   * after it (so changes made during a sync aren't missed) and both callers get that result.
   */
  syncAll(): Promise<SyncResult[]> {
    if (this.#running) {
      this.#rerun = true;
      return this.#running;
    }
    this.#running = (async () => {
      let results: SyncResult[];
      let passes = 0;
      do {
        this.#rerun = false;
        this.#crossQueued = false;
        // The everything tag goes first: it brings the keys of any shared tags to sync next.
        const tags = (await this.db.tags.toArray())
          .filter((t) => t.shared && hasKeys(t))
          .sort((a, b) => Number(!!b.everything) - Number(!!a.everything));
        results = [];
        for (const t of tags) results.push(await this.syncCollection(t.id));
        // Bounded: an item in a chain of collections settles in one pass per hop.
      } while ((this.#rerun || this.#crossQueued) && ++passes < 5);
      return results;
    })().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  /**
   * Reads a shared tag's current contents without saving anything locally: for previewing a link
   * on the map before (or without) adding it. Throws SyncHttpError 404 if the link is dead.
   */
  async peek(link: ShareLink): Promise<Peeked> {
    const keys = await collectionKeys(link.key);
    const metaRid = await keys.rid(META_UID);
    const items = new Map<string, Extract<Incoming, { type: "item" }>>();
    let name: string | undefined;
    let cursor = 0;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const res = await this.api.sync(link.id, keys.readToken, cursor, []);
      for (const ch of await this.#open(keys, metaRid, res.changes, false)) {
        if (ch.type === "meta") name = ch.meta.name;
        else if (ch.type === "item") items.set(ch.rid, ch);
        else if (ch.type === "tombstone") items.delete(ch.rid);
      }
      cursor = res.cursor;
      if (!res.more) break;
    }
    const all = [...items.values()];
    const plain = (i: Item) => ({ ...(payloadOf(i) as unknown as Item), uid: i.uid });
    return {
      name,
      tracks: all.filter((i) => i.kind === "track").map((i) => plain(i.item) as Track),
      points: all.filter((i) => i.kind === "point").map((i) => ({ tags: [], ...plain(i.item) }) as Point),
    };
  }

  /** Deletes a collection on the server (editors only). The caller then leaves it locally. */
  async deleteRemote(collectionId: string) {
    const col = await this.db.tags.get(collectionId);
    if (!isEditable(col)) throw new Error("tag is read-only");
    // Don't skip this when our copy isn't uploaded yet: another of your devices may have created it.
    try {
      await this.api.deleteCollection(col!.id, col!.editSecret!);
    } catch (e) {
      if (!(e instanceof SyncHttpError && e.status === 404)) throw e;
    }
  }

  async syncCollection(collectionId: string): Promise<SyncResult> {
    let col = await this.db.tags.get(collectionId);
    // Plain tags, paused shared tags and dead links don't sync.
    if (!hasKeys(col) || !col.shared || col.status === "gone") return { collectionId, status: col?.status ?? "gone" };
    const keys = await collectionKeys(col.key);
    const metaRid = await keys.rid(META_UID);
    const editable = !!col.editSecret;
    const token = col.editSecret ?? keys.readToken;

    try {
      if (editable && !col.created) {
        await this.api.createCollection(col.id, keys.readToken, col.editSecret!);
        await this.db.tags.update(col.id, { created: true });
      }

      let cursor = col.cursor;
      // Set while paging through a full snapshot after the server purged tombstones we hadn't seen.
      let snapshot: Set<string> | null = null;
      const dropped: string[] = [];

      for (let round = 0; round < MAX_ROUNDS; round++) {
        col = (await this.db.tags.get(collectionId))!;
        const push = editable ? await this.#planPush(col, keys, metaRid) : { changes: [], items: [], dropped: [] };
        dropped.push(...push.dropped);

        const res = await this.api.sync(col.id, token, cursor, push.changes, snapshot !== null);
        if (res.reset) snapshot = new Set();

        await this.#afterPush(col, keys, push);
        const incoming = await this.#open(keys, metaRid, res.changes, !!col.everything);
        incoming.forEach((c) => snapshot?.add(c.rid));
        await this.#apply(col, incoming);

        cursor = res.cursor;
        if (!snapshot) await this.db.tags.update(collectionId, { cursor });
        if (res.more) continue;

        if (snapshot) {
          await this.#reconcile(col, snapshot);
          await this.db.tags.update(collectionId, { cursor });
          snapshot = null;
        }
        if (!editable || !(await this.#hasPending(collectionId))) break;
      }

      const error = dropped.length ? `Too large to sync: ${dropped.join(", ")}` : undefined;
      await this.db.tags.update(collectionId, { status: "ok", error, lastSyncedAt: Date.now() });
      return { collectionId, status: "ok", error };
    } catch (e) {
      if (e instanceof SyncHttpError && e.status === 404) {
        // Deleted, or its keys were rotated. Keep local data; the UI offers to leave.
        await this.db.tags.update(collectionId, { status: "gone", error: "This shared tag no longer exists" });
        return { collectionId, status: "gone" };
      }
      const error =
        e instanceof SyncHttpError && e.status === 403 ? "This edit link is no longer valid" : String((e as Error)?.message ?? e);
      await this.db.tags.update(collectionId, { status: "error", error });
      return { collectionId, status: "error", error };
    }
  }

  async #hasPending(collectionId: string) {
    const [pending, col] = await Promise.all([
      this.db.outbox.where("collectionId").equals(collectionId).count(),
      this.db.tags.get(collectionId),
    ]);
    return pending > 0 || !!col?.nameDirty;
  }

  async #planPush(col: Tag, keys: CollectionKeys, metaRid: string): Promise<PushPlan> {
    const plan: PushPlan = { changes: [], items: [], dropped: [] };
    let bytes = 0;

    if (col.nameDirty && col.nameClock) {
      const sealed = await keys.encrypt(await encodeCollectionMeta({ name: col.name }), `${metaRid}|${col.nameClock}`);
      plan.changes.push({ rid: metaRid, clock: col.nameClock, deleted: false, data: toB64(sealed) });
      plan.nameClock = col.nameClock;
    }

    const entries = await this.db.outbox.where("collectionId").equals(col.id).limit(PUSH_MAX_CHANGES - 1).toArray();
    for (const entry of entries) {
      const rid = await keys.rid(entry.uid);
      let change: WireChange;

      if (entry.kind === "tag") {
        const tag = await this.db.tags.get(entry.uid.slice("tag:".length));
        if (tag && !entry.removedClock) {
          const record: TagRecord = {
            uid: entry.uid, id: tag.id, name: tag.name, key: tag.key, editSecret: tag.editSecret,
            ...(tag.itemShare ? { itemShare: true } : {}),
          };
          const clock = tag.clock ?? this.getClock().tick();
          const sealed = await keys.encrypt(await encodeTagRecord(record), `${rid}|${clock}`);
          change = { rid, clock, deleted: false, data: toB64(sealed) };
        } else {
          change = { rid, clock: entry.removedClock ?? this.getClock().tick(), deleted: true };
        }
        plan.changes.push(change);
        plan.items.push({ entry, change });
        continue;
      }

      const item = (await this.db.itemTable(entry.kind).where("uid").equals(entry.uid).first()) as Item | undefined;
      if (item && !item.deleted && item.tags?.includes(col.id) && !entry.removedClock) {
        const plain = await encodeItem(entry.kind, item, !!col.everything);
        const sealed = await keys.encrypt(plain, `${rid}|${item.clock}`);
        if (sealed.length > MAX_SEALED_BYTES) {
          plan.dropped.push((item as Track).name ?? entry.uid);
          await this.db.outbox.delete([entry.collectionId, entry.uid]);
          continue;
        }
        change = { rid, clock: item.clock!, deleted: false, data: toB64(sealed) };
      } else {
        // Removed from this collection, or deleted. The removal clock is recorded at removal
        // time so an offline removal doesn't beat edits made after it elsewhere.
        const clock = entry.removedClock ?? (item?.deleted ? item.clock : undefined) ?? this.getClock().tick();
        change = { rid, clock: clock!, deleted: true };
      }

      bytes += change.data?.length ?? 0;
      if (bytes > PUSH_MAX_BYTES && plan.changes.length > 0) break;
      plan.changes.push(change);
      plan.items.push({ entry, change });
    }
    return plan;
  }

  async #afterPush(col: Tag, keys: CollectionKeys, push: PushPlan) {
    if (push.changes.length === 0) return;
    await this.db.transaction("rw", [this.db.outbox, this.db.members, this.db.tags], async () => {
      for (const { entry, change } of push.items) {
        const key: [string, string] = [entry.collectionId, entry.uid];
        // Only clear the entry if nothing re-queued it while the request was in flight.
        if ((await this.db.outbox.get(key))?.stamp === entry.stamp) await this.db.outbox.delete(key);
        const known = await this.db.members.get([col.id, change.rid]);
        if (!known || compareClocks(change.clock, known.clock) > 0) {
          await this.db.members.put({
            collectionId: col.id,
            rid: change.rid,
            uid: entry.uid,
            kind: entry.kind,
            clock: change.clock,
            deleted: change.deleted,
          });
        }
      }
      if (push.nameClock) {
        const current = await this.db.tags.get(col.id);
        if (current?.nameClock === push.nameClock) await this.db.tags.update(col.id, { nameDirty: false });
      }
    });
  }

  /** Decrypts and decodes a page of remote changes. Undecryptable records are skipped. */
  async #open(keys: CollectionKeys, metaRid: string, changes: WireChange[], everything: boolean): Promise<Incoming[]> {
    const out: Incoming[] = [];
    for (const c of changes) {
      if (c.deleted) {
        out.push({ type: "tombstone", rid: c.rid, clock: c.clock });
        continue;
      }
      try {
        const plain = await keys.decrypt(fromB64(c.data!), `${c.rid}|${c.clock}`);
        const decoded = await decode(plain);
        if (decoded.kind === "meta") {
          if (c.rid === metaRid) out.push({ type: "meta", rid: c.rid, clock: c.clock, meta: decoded.item });
          continue;
        }
        if (decoded.kind === "tag") {
          // Tag records only belong in your own devices' collection, at the rid of their uid.
          const rec = decoded.item;
          if (!everything || rec.uid !== tagRecordUid(rec.id) || (await keys.rid(rec.uid)) !== c.rid) throw new Error("bad tag record");
          out.push({ type: "tag", rid: c.rid, clock: c.clock, record: rec });
          continue;
        }
        const item = decoded.item as Item;
        // A record must live at the rid derived from its own uid, or the server swapped it.
        if (!item.uid || (await keys.rid(item.uid)) !== c.rid) throw new Error("rid mismatch");
        out.push({ type: "item", rid: c.rid, clock: c.clock, kind: decoded.kind, item });
      } catch (e) {
        console.warn(`sync: skipping unreadable record ${c.rid}`, e);
      }
    }
    return out;
  }

  async #apply(col: Tag, incoming: Incoming[]) {
    if (incoming.length === 0) return;
    const collectionId = col.id;
    const everything = !!col.everything;
    const clock = this.getClock();
    const db = this.db;
    await db.transaction("rw", [db.tracks, db.points, db.members, db.outbox, db.tags], async () => {
      const tags = await db.tags.toArray();
      const editable = new Set(tags.filter(isEditable).map((t) => t.id));

      for (const ch of incoming) {
        clock.observe(ch.clock);

        if (ch.type === "meta") {
          const col = await db.tags.get(collectionId);
          if (col && compareClocks(ch.clock, col.nameClock) > 0) {
            await db.tags.update(collectionId, { name: ch.meta.name?.trim() || "Untitled", nameClock: ch.clock, nameDirty: false });
          }
          continue;
        }

        const known = await db.members.get([collectionId, ch.rid]);
        if (known && compareClocks(known.clock, ch.clock) >= 0) continue; // echo or stale

        if (ch.type === "tombstone") {
          await db.members.put({ collectionId, rid: ch.rid, uid: known?.uid, kind: known?.kind, clock: ch.clock, deleted: true });
          if (known?.uid && known.kind === "tag") await this.#applyTagRemoval(known.uid, ch.clock);
          else if (known?.uid && known.kind) await this.#applyRemoval(collectionId, known.kind as ItemKind, known.uid, ch.clock, everything);
        } else if (ch.type === "tag") {
          await db.members.put({ collectionId, rid: ch.rid, uid: ch.record.uid, kind: "tag", clock: ch.clock, deleted: false });
          await this.#applyTagUpsert(ch.record, ch.clock);
        } else {
          await db.members.put({ collectionId, rid: ch.rid, uid: ch.item.uid, kind: ch.kind, clock: ch.clock, deleted: false });
          await this.#applyUpsert(collectionId, ch.kind, ch.item, ch.clock, editable, everything);
        }
      }
    });
  }

  async #applyRemoval(collectionId: string, kind: ItemKind, uid: string, clock: string, everything = false) {
    const table = this.db.itemTable(kind) as Table<Item, number>;
    const local = await table.where("uid").equals(uid).first();
    if (!local?.tags?.includes(collectionId)) return;
    const pending = await this.db.outbox.get([collectionId, uid]);
    // A newer local edit that's still waiting to be pushed wins; it'll re-create the record.
    if (pending && !pending.removedClock && !local.deleted && compareClocks(local.clock, clock) > 0) return;

    await this.db.outbox.delete([collectionId, uid]);
    const tags = local.tags.filter((t) => t !== collectionId);
    let keep: boolean;
    if (everything) {
      // Deleted on another of your devices. Keep it only if it also comes through another shared tag.
      const others = await this.db.tags.bulkGet(tags);
      keep = others.some((t) => hasKeys(t) && !t.everything);
    } else {
      // Gone from this shared tag. Keep the item if it has any other tag (including private ones).
      keep = tags.length > 0;
    }
    if (keep) await table.update(local.id!, { tags });
    else await table.delete(local.id!);
  }

  async #applyUpsert(
    collectionId: string, kind: ItemKind, remote: Item, clock: string, editable: Set<string>, everything = false,
  ) {
    const table = this.db.itemTable(kind) as Table<Item, number>;
    const uid = remote.uid!;
    const local = await table.where("uid").equals(uid).first();
    const pending = await this.db.outbox.get([collectionId, uid]);

    // We removed it from this collection more recently than this version: our removal wins.
    if (pending?.removedClock && compareClocks(pending.removedClock, clock) > 0) return;

    if (local && compareClocks(local.clock, clock) >= 0) {
      // Ours is at least as new. Record the membership and make sure the server catches up.
      if (!local.deleted && !local.tags?.includes(collectionId)) {
        await table.update(local.id!, { tags: [...(local.tags ?? []), collectionId] });
      }
      if (editable.has(collectionId) && compareClocks(local.clock, clock) > 0) {
        await this.db.outbox.put({ collectionId, uid, kind, stamp: crypto.randomUUID() });
      }
      return;
    }

    // payloadOf drops `tags` from the payload: tags are only shared between your own devices
    // (the everything collection); elsewhere only membership of this tag is.
    const tags = everything
      ? [...new Set([...(remote.tags ?? []), collectionId])]
      : [...new Set([...(local?.tags ?? []), collectionId])];
    const next: Item = { ...(payloadOf(remote) as unknown as Item), uid, clock, tags };
    if (remote.forkedFrom) next.forkedFrom = remote.forkedFrom;
    if (local) next.id = local.id;
    await table.put(next);

    // Remote is newer, so any queued push of our older version to this collection is moot.
    if (pending && !pending.removedClock) await this.db.outbox.delete([collectionId, uid]);
    // Keep the item's other editable collections in step with this version.
    for (const other of tags) {
      if (other !== collectionId && editable.has(other)) {
        await this.db.outbox.put({ collectionId: other, uid, kind, stamp: crypto.randomUUID() });
        this.#crossQueued = true;
      }
    }
  }

  /** A tag created, renamed or shared on another of your devices. */
  async #applyTagUpsert(rec: TagRecord, clock: string) {
    const local = await this.db.tags.get(rec.id);
    if (local?.everything) return;
    if (rec.key && !local?.key) this.#crossQueued = true; // a newly usable shared tag: sync it this round
    if (!local) {
      await this.db.tags.add({
        id: rec.id, name: rec.name, key: rec.key, editSecret: rec.editSecret, shared: !!rec.key, cursor: 0,
        ...(rec.itemShare ? { itemShare: true } : {}),
        // Your other device may not have uploaded a new shared tag yet; with the edit secret this
        // device can create it too (the server treats a second create as a no-op).
        created: !rec.editSecret, status: "ok", addedAt: Date.now(), clock,
      });
      return;
    }
    const update: Partial<Tag> = {};
    // Keys only ever get added: a device that can edit never loses that by syncing.
    if (rec.key && !local.key) Object.assign(update, { key: rec.key, shared: true, cursor: 0, created: !rec.editSecret });
    if (rec.editSecret && !local.editSecret) Object.assign(update, { editSecret: rec.editSecret, status: "ok" });
    if (rec.itemShare && !local.itemShare) update.itemShare = true;
    if (compareClocks(clock, local.clock) > 0) Object.assign(update, { name: rec.name, clock });
    if (Object.keys(update).length) await this.db.tags.update(rec.id, update);
  }

  /** A tag deleted (or left) on another of your devices: it goes here too; items are kept. */
  async #applyTagRemoval(uid: string, clock: string) {
    const id = uid.slice("tag:".length);
    const local = await this.db.tags.get(id);
    if (!local || local.everything || compareClocks(local.clock, clock) > 0) return;
    for (const table of [this.db.tracks, this.db.points] as Table<Item, number>[]) {
      for (const item of await table.where("tags").equals(id).toArray()) {
        await table.update(item.id!, { tags: item.tags!.filter((t) => t !== id) });
      }
    }
    await this.db.outbox.where("collectionId").equals(id).delete();
    await this.db.members.where("collectionId").equals(id).delete();
    await this.db.tags.delete(id);
  }

  /** After a full snapshot: anything we thought was on the server but wasn't listed is gone. */
  async #reconcile(col: Tag, seen: Set<string>) {
    const db = this.db;
    const collectionId = col.id;
    await db.transaction("rw", [db.tracks, db.points, db.members, db.outbox, db.tags], async () => {
      const members = await db.members.where("collectionId").equals(collectionId).toArray();
      for (const m of members) {
        if (seen.has(m.rid)) continue;
        if (m.uid && m.kind === "tag" && !m.deleted) await this.#applyTagRemoval(m.uid, m.clock);
        else if (m.uid && m.kind && !m.deleted) await this.#applyRemoval(collectionId, m.kind as ItemKind, m.uid, m.clock, !!col.everything);
        await db.members.delete([collectionId, m.rid]);
      }
    });
  }
}

/** Tags are only included for the everything collection (your own devices). */
function encodeItem(kind: ItemKind, item: Item, withTags: boolean) {
  const payload = {
    ...payloadOf(item),
    uid: item.uid,
    ...(item.forkedFrom ? { forkedFrom: item.forkedFrom } : {}),
    ...(withTags ? { tags: item.tags ?? [] } : {}),
  };
  return kind === "track" ? encodeTrack(payload as unknown as Track) : encodePoint(payload as unknown as Point);
}
