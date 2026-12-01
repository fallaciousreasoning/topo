/**
 * Local item store: the only code that writes tracks/points on behalf of the user.
 *
 * Owns the sync rules for local edits:
 *  - sync metadata (uid, clock, collections, ...) is managed here; callers can't set it
 *  - every edit to an item in an editable collection is queued in the outbox for that collection
 *  - deleting a shared item leaves a tombstone so the delete syncs
 *  - fork-on-edit: editing an item that belongs to a view-only collection doesn't touch the
 *    upstream copy. The edited version becomes a new item (new uid, `forkedFrom` the original)
 *    that keeps the local id (so open pages keep working) and takes over the original's editable
 *    memberships; the upstream version moves to a new local id and keeps following upstream.
 */

import type { Table } from "dexie";
import type { Collection, ItemKind, TileDb } from "../caches/schema";
import type { Track } from "../tracks/track";
import type { Point } from "../tracks/point";
import { HybridClock } from "./clock";
import { newCollectionSecrets } from "./crypto";
import type { ShareLink } from "./links";
import { Syncable, SYNC_FIELDS, payloadOf } from "./syncable";

type Item = (Track | Point) & Syncable;

export const isEditable = (c: Collection | undefined) => !!c && !!c.editSecret && c.status !== "gone";

function stripSync<T extends Item>(item: T): T {
  const next = { ...item };
  for (const k of SYNC_FIELDS) if (k !== "id") delete (next as Syncable)[k as keyof Syncable];
  return next;
}

const samePayload = (a: Item, b: Item) => JSON.stringify(payloadOf(a)) === JSON.stringify(payloadOf(b));
const stamp = () => crypto.randomUUID();

export type ItemStore = ReturnType<typeof createItemStore>;

export function createItemStore(db: TileDb, getClock: () => HybridClock) {
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const tables = [db.tracks, db.points, db.collections, db.outbox];

  async function roles(ids: string[] = []) {
    const cols = await db.collections.bulkGet(ids);
    return {
      editable: ids.filter((_, i) => isEditable(cols[i])),
      viewOnly: ids.filter((_, i) => cols[i] && !isEditable(cols[i])),
    };
  }

  async function enqueue(collectionId: string, uid: string, kind: ItemKind, removedClock?: string) {
    await db.outbox.put({ collectionId, uid, kind, removedClock, stamp: stamp() });
  }

  async function save<T extends Item>(kind: ItemKind, item: T): Promise<T> {
    const table = db.itemTable(kind) as unknown as Table<T, number>;
    const clock = getClock();
    let changed = false;
    const result = await db.transaction("rw", tables, async () => {
      const existing = item.id != null ? await table.get(item.id) : undefined;
      // Don't resurrect a tombstone (e.g. a debounced save landing after a delete).
      if (existing?.deleted) return existing;

      const next = stripSync(item);
      if (!existing) {
        next.uid = crypto.randomUUID();
        next.clock = clock.tick();
        next.id = await table.put(next);
        return next;
      }
      if (samePayload(existing, next)) return existing;

      changed = true;
      // Never produce a clock older than the one being replaced, even if the wall clock went back.
      if (existing.clock) clock.observe(existing.clock);
      const { editable, viewOnly } = await roles(existing.collections);

      if (viewOnly.length > 0) {
        const fork = {
          ...next,
          id: existing.id,
          uid: crypto.randomUUID(),
          forkedFrom: existing.uid,
          clock: clock.tick(),
          collections: editable,
        } as T;
        const upstream = { ...existing, collections: viewOnly };
        delete upstream.id;
        await table.put(fork); // frees existing.uid before re-adding the upstream copy
        await table.add(upstream);
        for (const c of editable) {
          await enqueue(c, existing.uid!, kind, fork.clock); // the fork replaces the original here
          await enqueue(c, fork.uid!, kind);
        }
        return fork;
      }

      next.uid = existing.uid;
      next.collections = existing.collections;
      next.forkedFrom = existing.forkedFrom;
      next.clock = clock.tick();
      await table.put(next);
      for (const c of editable) await enqueue(c, next.uid!, kind);
      return next;
    });
    if (changed) notify();
    return result;
  }

  /** Local-only items are removed outright; shared ones become tombstones so the delete syncs. */
  async function remove(kind: ItemKind, id: number) {
    const table = db.itemTable(kind);
    const clock = getClock();
    await db.transaction("rw", tables, async () => {
      const existing = await table.get(id);
      if (!existing || existing.deleted) return;
      if (!existing.collections?.length) return table.delete(id);
      if (existing.clock) clock.observe(existing.clock);
      const tombstone: Item = {
        id,
        uid: existing.uid,
        clock: clock.tick(),
        deleted: true,
        collections: existing.collections,
        forkedFrom: existing.forkedFrom,
      } as Item;
      await table.put(tombstone);
      // View-only collections can't be written to; a newer upstream edit will resurrect the item.
      for (const c of (await roles(existing.collections)).editable) await enqueue(c, existing.uid!, kind);
    });
    notify();
  }

  const live = <T extends Item>(items: T[]) => items.filter((i) => !i.deleted);
  const liveOne = <T extends Item>(item: T | undefined) => (item?.deleted ? undefined : item);

  async function getCollectionItems(collectionId: string) {
    const [tracks, points] = await Promise.all([
      db.tracks.where("collections").equals(collectionId).toArray(),
      db.points.where("collections").equals(collectionId).toArray(),
    ]);
    return { tracks: live(tracks), points: live(points) };
  }

  /** Creates a new editable collection. It's created on the server on the next sync. */
  async function createCollection(name: string): Promise<Collection> {
    const { id, key, editSecret } = newCollectionSecrets();
    const collection: Collection = {
      id,
      key,
      editSecret,
      name,
      nameClock: getClock().tick(),
      nameDirty: true,
      cursor: 0,
      created: false,
      status: "ok",
      addedAt: Date.now(),
    };
    await db.collections.add(collection);
    notify();
    return collection;
  }

  async function addToCollection(kind: ItemKind, id: number, collectionId: string) {
    const table = db.itemTable(kind);
    const clock = getClock();
    await db.transaction("rw", tables, async () => {
      const [item, collection] = await Promise.all([table.get(id), db.collections.get(collectionId)]);
      if (!isEditable(collection)) throw new Error("collection is read-only");
      if (!item || item.deleted || item.collections?.includes(collectionId)) return;
      // Bump the clock so the add beats any earlier removal tombstone of this item.
      if (item.clock) clock.observe(item.clock);
      await table.update(id, { collections: [...(item.collections ?? []), collectionId], clock: clock.tick() });
      await enqueue(collectionId, item.uid!, kind);
    });
    notify();
  }

  /**
   * The one-click "Share" for a single track or point: reuses an editable collection that holds
   * just this item, or creates one named after it. The caller syncs it so the link works at once.
   */
  async function shareItem(kind: ItemKind, id: number, name: string): Promise<Collection> {
    const item = await db.itemTable(kind).get(id);
    if (!item || item.deleted) throw new Error(`${kind} not found`);
    for (const collectionId of item.collections ?? []) {
      const collection = await db.collections.get(collectionId);
      if (!isEditable(collection)) continue;
      const { tracks, points } = await getCollectionItems(collectionId);
      if (tracks.length + points.length === 1) return collection!;
    }
    const collection = await createCollection(name);
    await addToCollection(kind, id, collection.id);
    return collection;
  }

  return {
    /** Called after any local change that needs syncing. Returns an unsubscribe function. */
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    updateTrack: (track: Track) => save("track", track),
    deleteTrack: (track: Track) => remove("track", track.id!),
    getTracks: async () => live(await db.tracks.toArray()),
    getTrack: async (id: number) => liveOne(await db.tracks.get(id)),

    updatePoint: (point: Point) => save("point", point),
    deletePoint: (point: Point) => remove("point", point.id!),
    getPoints: async () => live(await db.points.toArray()),
    getPoint: async (id: number) => liveOne(await db.points.get(id)),
    getPointsByTag: async (tag: string) => live(await db.points.where("tags").equals(tag).toArray()),

    // ---- Collections ----

    getCollections: () => db.collections.orderBy("id").toArray().then((c) => c.sort((a, b) => a.addedAt - b.addedAt)),
    getCollection: (id: string) => db.collections.get(id),
    getCollectionItems,
    createCollection,
    addToCollection,
    shareItem,



    async renameCollection(id: string, name: string) {
      await db.transaction("rw", db.collections, async () => {
        const c = await db.collections.get(id);
        if (!isEditable(c)) throw new Error("collection is read-only");
        await db.collections.update(id, { name, nameClock: getClock().tick(), nameDirty: true });
      });
      notify();
    },

    /** Joins a collection from a share link, or upgrades a view-only membership to edit. */
    async joinCollection(link: ShareLink): Promise<Collection> {
      const result = await db.transaction("rw", db.collections, async () => {
        const existing = await db.collections.get(link.id);
        if (existing) {
          if (existing.key !== link.key) throw new Error("link doesn't match the collection you already have");
          if (link.editSecret && !existing.editSecret) {
            await db.collections.update(link.id, { editSecret: link.editSecret, status: "ok", error: undefined });
          }
          return (await db.collections.get(link.id))!;
        }
        const collection: Collection = {
          id: link.id,
          key: link.key,
          editSecret: link.editSecret,
          cursor: 0,
          created: true,
          status: "ok",
          addedAt: Date.now(),
        };
        await db.collections.add(collection);
        return collection;
      });
      notify();
      return result;
    },

    /**
     * Forgets a collection on this device. Items that were only in this collection are removed
     * unless `keepItems`; items also in other collections just lose the membership.
     */
    async leaveCollection(id: string, { keepItems = false } = {}) {
      await db.transaction("rw", [db.tracks, db.points, db.collections, db.outbox, db.members], async () => {
        for (const table of [db.tracks, db.points] as Table<Item, number>[]) {
          const items = await table.where("collections").equals(id).toArray();
          for (const item of items) {
            const collections = item.collections!.filter((c) => c !== id);
            if (collections.length === 0 && (!keepItems || item.deleted)) await table.delete(item.id!);
            else await table.update(item.id!, { collections });
          }
        }
        await db.outbox.where("collectionId").equals(id).delete();
        await db.members.where("collectionId").equals(id).delete();
        await db.collections.delete(id);
      });
    },


    async removeFromCollection(kind: ItemKind, id: number, collectionId: string) {
      const table = db.itemTable(kind);
      const clock = getClock();
      await db.transaction("rw", tables, async () => {
        const [item, collection] = await Promise.all([table.get(id), db.collections.get(collectionId)]);
        if (!isEditable(collection)) throw new Error("collection is read-only");
        if (!item?.collections?.includes(collectionId)) return;
        if (item.clock) clock.observe(item.clock);
        await table.update(id, { collections: item.collections.filter((c) => c !== collectionId) });
        await enqueue(collectionId, item.uid!, kind, clock.tick());
      });
      notify();
    },
  };
}
