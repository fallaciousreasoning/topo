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
 *  - Decryption and decoding happen outside Dexie transactions (WebCrypto promises would
 *    otherwise commit them early); application happens in one transaction per page.
 */

import type { Table } from "dexie";
import type { Collection, ItemKind, OutboxEntry, TileDb } from "../caches/schema";
import { SyncApi, SyncHttpError, WireChange } from "./api";
import { HybridClock, compareClocks } from "./clock";
import { CollectionMeta, decode, encodeCollectionMeta, encodePoint, encodeTrack } from "./codec";
import { CollectionKeys, collectionKeys, fromB64, toB64 } from "./crypto";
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
  | { type: "meta"; rid: string; clock: string; meta: CollectionMeta };

interface PushPlan {
  changes: WireChange[];
  items: { entry: OutboxEntry; change: WireChange }[];
  nameClock?: string;
  dropped: string[];
}

export interface SyncResult {
  collectionId: string;
  status: Collection["status"];
  error?: string;
}

export class SyncEngine {
  #running: Promise<SyncResult[]> | null = null;
  #rerun = false;
  /** Set when applying a pull queued pushes to other collections, which may already have synced this pass. */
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
        const collections = await this.db.collections.toArray();
        results = [];
        for (const c of collections) results.push(await this.syncCollection(c.id));
        // Bounded: an item in a chain of collections settles in one pass per hop.
      } while ((this.#rerun || this.#crossQueued) && ++passes < 5);
      return results;
    })().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  /** Deletes a collection on the server (editors only). The caller then leaves it locally. */
  async deleteRemote(collectionId: string) {
    const col = await this.db.collections.get(collectionId);
    if (!isEditable(col)) throw new Error("collection is read-only");
    if (!col!.created) return;
    try {
      await this.api.deleteCollection(col!.id, col!.editSecret!);
    } catch (e) {
      if (!(e instanceof SyncHttpError && e.status === 404)) throw e;
    }
  }

  async syncCollection(collectionId: string): Promise<SyncResult> {
    let col = await this.db.collections.get(collectionId);
    if (!col || col.status === "gone") return { collectionId, status: col?.status ?? "gone" };
    const keys = await collectionKeys(col.key);
    const metaRid = await keys.rid(META_UID);
    const editable = !!col.editSecret;
    const token = col.editSecret ?? keys.readToken;

    try {
      if (editable && !col.created) {
        await this.api.createCollection(col.id, keys.readToken, col.editSecret!);
        await this.db.collections.update(col.id, { created: true });
      }

      let cursor = col.cursor;
      // Set while paging through a full snapshot after the server purged tombstones we hadn't seen.
      let snapshot: Set<string> | null = null;
      const dropped: string[] = [];

      for (let round = 0; round < MAX_ROUNDS; round++) {
        col = (await this.db.collections.get(collectionId))!;
        const push = editable ? await this.#planPush(col, keys, metaRid) : { changes: [], items: [], dropped: [] };
        dropped.push(...push.dropped);

        const res = await this.api.sync(col.id, token, cursor, push.changes, snapshot !== null);
        if (res.reset) snapshot = new Set();

        await this.#afterPush(col, keys, push);
        const incoming = await this.#open(keys, metaRid, res.changes);
        incoming.forEach((c) => snapshot?.add(c.rid));
        await this.#apply(collectionId, incoming);

        cursor = res.cursor;
        if (!snapshot) await this.db.collections.update(collectionId, { cursor });
        if (res.more) continue;

        if (snapshot) {
          await this.#reconcile(collectionId, snapshot);
          await this.db.collections.update(collectionId, { cursor });
          snapshot = null;
        }
        if (!editable || !(await this.#hasPending(collectionId))) break;
      }

      const error = dropped.length ? `Too large to sync: ${dropped.join(", ")}` : undefined;
      await this.db.collections.update(collectionId, { status: "ok", error, lastSyncedAt: Date.now() });
      return { collectionId, status: "ok", error };
    } catch (e) {
      if (e instanceof SyncHttpError && e.status === 404) {
        // Deleted, or its keys were rotated. Keep local data; the UI offers to leave.
        await this.db.collections.update(collectionId, { status: "gone", error: "This collection no longer exists" });
        return { collectionId, status: "gone" };
      }
      const error =
        e instanceof SyncHttpError && e.status === 403 ? "This edit link is no longer valid" : String((e as Error)?.message ?? e);
      await this.db.collections.update(collectionId, { status: "error", error });
      return { collectionId, status: "error", error };
    }
  }

  async #hasPending(collectionId: string) {
    const [pending, col] = await Promise.all([
      this.db.outbox.where("collectionId").equals(collectionId).count(),
      this.db.collections.get(collectionId),
    ]);
    return pending > 0 || !!col?.nameDirty;
  }

  async #planPush(col: Collection, keys: CollectionKeys, metaRid: string): Promise<PushPlan> {
    const plan: PushPlan = { changes: [], items: [], dropped: [] };
    let bytes = 0;

    if (col.nameDirty && col.nameClock) {
      const sealed = await keys.encrypt(await encodeCollectionMeta({ name: col.name }), `${metaRid}|${col.nameClock}`);
      plan.changes.push({ rid: metaRid, clock: col.nameClock, deleted: false, data: toB64(sealed) });
      plan.nameClock = col.nameClock;
    }

    const entries = await this.db.outbox.where("collectionId").equals(col.id).limit(PUSH_MAX_CHANGES - 1).toArray();
    for (const entry of entries) {
      const item = (await this.db.itemTable(entry.kind).where("uid").equals(entry.uid).first()) as Item | undefined;
      const rid = await keys.rid(entry.uid);
      let change: WireChange;

      if (item && !item.deleted && item.collections?.includes(col.id) && !entry.removedClock) {
        const plain = await encodeItem(entry.kind, item);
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

  async #afterPush(col: Collection, keys: CollectionKeys, push: PushPlan) {
    if (push.changes.length === 0) return;
    await this.db.transaction("rw", [this.db.outbox, this.db.members, this.db.collections], async () => {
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
        const current = await this.db.collections.get(col.id);
        if (current?.nameClock === push.nameClock) await this.db.collections.update(col.id, { nameDirty: false });
      }
    });
  }

  /** Decrypts and decodes a page of remote changes. Undecryptable records are skipped. */
  async #open(keys: CollectionKeys, metaRid: string, changes: WireChange[]): Promise<Incoming[]> {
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

  async #apply(collectionId: string, incoming: Incoming[]) {
    if (incoming.length === 0) return;
    const clock = this.getClock();
    const db = this.db;
    await db.transaction("rw", [db.tracks, db.points, db.members, db.outbox, db.collections], async () => {
      const collections = await db.collections.toArray();
      const editable = new Set(collections.filter(isEditable).map((c) => c.id));

      for (const ch of incoming) {
        clock.observe(ch.clock);

        if (ch.type === "meta") {
          const col = await db.collections.get(collectionId);
          if (col && compareClocks(ch.clock, col.nameClock) > 0) {
            await db.collections.update(collectionId, { name: ch.meta.name, nameClock: ch.clock, nameDirty: false });
          }
          continue;
        }

        const known = await db.members.get([collectionId, ch.rid]);
        if (known && compareClocks(known.clock, ch.clock) >= 0) continue; // echo or stale

        if (ch.type === "tombstone") {
          await db.members.put({ collectionId, rid: ch.rid, uid: known?.uid, kind: known?.kind, clock: ch.clock, deleted: true });
          if (known?.uid && known.kind) await this.#applyRemoval(collectionId, known.kind, known.uid, ch.clock);
        } else {
          await db.members.put({ collectionId, rid: ch.rid, uid: ch.item.uid, kind: ch.kind, clock: ch.clock, deleted: false });
          await this.#applyUpsert(collectionId, ch.kind, ch.item, ch.clock, editable);
        }
      }
    });
  }

  async #applyRemoval(collectionId: string, kind: ItemKind, uid: string, clock: string) {
    const table = this.db.itemTable(kind) as Table<Item, number>;
    const local = await table.where("uid").equals(uid).first();
    if (!local?.collections?.includes(collectionId)) return;
    const pending = await this.db.outbox.get([collectionId, uid]);
    // A newer local edit that's still waiting to be pushed wins; it'll re-create the record.
    if (pending && !pending.removedClock && !local.deleted && compareClocks(local.clock, clock) > 0) return;

    await this.db.outbox.delete([collectionId, uid]);
    const collections = local.collections.filter((c) => c !== collectionId);
    if (collections.length === 0) await table.delete(local.id!);
    else await table.update(local.id!, { collections });
  }

  async #applyUpsert(collectionId: string, kind: ItemKind, remote: Item, clock: string, editable: Set<string>) {
    const table = this.db.itemTable(kind) as Table<Item, number>;
    const uid = remote.uid!;
    const local = await table.where("uid").equals(uid).first();
    const pending = await this.db.outbox.get([collectionId, uid]);

    // We removed it from this collection more recently than this version: our removal wins.
    if (pending?.removedClock && compareClocks(pending.removedClock, clock) > 0) return;

    if (local && compareClocks(local.clock, clock) >= 0) {
      // Ours is at least as new. Record the membership and make sure the server catches up.
      if (!local.deleted && !local.collections?.includes(collectionId)) {
        await table.update(local.id!, { collections: [...(local.collections ?? []), collectionId] });
      }
      if (editable.has(collectionId) && compareClocks(local.clock, clock) > 0) {
        await this.db.outbox.put({ collectionId, uid, kind, stamp: crypto.randomUUID() });
      }
      return;
    }

    const collections = [...new Set([...(local?.collections ?? []), collectionId])];
    const next: Item = { ...(payloadOf(remote) as unknown as Item), uid, clock, collections };
    if (remote.forkedFrom) next.forkedFrom = remote.forkedFrom;
    if (local) next.id = local.id;
    await table.put(next);

    // Remote is newer, so any queued push of our older version to this collection is moot.
    if (pending && !pending.removedClock) await this.db.outbox.delete([collectionId, uid]);
    // Keep the item's other editable collections in step with this version.
    for (const other of collections) {
      if (other !== collectionId && editable.has(other)) {
        await this.db.outbox.put({ collectionId: other, uid, kind, stamp: crypto.randomUUID() });
        this.#crossQueued = true;
      }
    }
  }

  /** After a full snapshot: anything we thought was on the server but wasn't listed is gone. */
  async #reconcile(collectionId: string, seen: Set<string>) {
    const db = this.db;
    await db.transaction("rw", [db.tracks, db.points, db.members, db.outbox], async () => {
      const members = await db.members.where("collectionId").equals(collectionId).toArray();
      for (const m of members) {
        if (seen.has(m.rid)) continue;
        if (m.uid && m.kind && !m.deleted) await this.#applyRemoval(collectionId, m.kind, m.uid, m.clock);
        await db.members.delete([collectionId, m.rid]);
      }
    });
  }
}

function encodeItem(kind: ItemKind, item: Item) {
  const payload = { ...payloadOf(item), uid: item.uid, ...(item.forkedFrom ? { forkedFrom: item.forkedFrom } : {}) };
  return kind === "track" ? encodeTrack(payload as unknown as Track) : encodePoint(payload as unknown as Point);
}
