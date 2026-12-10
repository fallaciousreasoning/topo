/**
 * Local item store: the only code that writes tracks, points and tags on behalf of the user.
 *
 * Tags are records (see Tag in caches/schema.ts); items list tag ids in `tags`. A tag with keys
 * is a synced collection. Sync rules for local edits:
 *  - sync metadata (uid, clock, tags, ...) is managed here; callers can't set it via update*
 *  - every edit to an item with an editable shared tag is queued in the outbox for that tag
 *    (also while the tag is paused, so resuming pushes what changed meanwhile)
 *  - deleting an item that has a shared tag leaves a tombstone so the delete syncs
 *  - fork-on-edit: editing an item that has a view-only shared tag doesn't touch the upstream
 *    copy. The edited version becomes a new item (new uid, `forkedFrom` the original) that keeps
 *    the local id (so open pages keep working) and takes over the original's editable and local
 *    tags; the upstream version moves to a new local id and keeps following upstream.
 *  - the "everything" tag (syncing your own devices) is on every item you create or own, and its
 *    collection also carries tag records and each item's tag list, so any tag change on an item
 *    or any change to a tag is queued for it too.
 */

import type { Table } from "dexie";
import { Tag, ItemKind, RecordKind, TileDb, hasKeys, randomTagId, tagRecordUid } from "../caches/schema";
import type { Track } from "../tracks/track";
import type { Point } from "../tracks/point";
import { HybridClock } from "./clock";
import { newCollectionSecrets } from "./crypto";
import type { ShareLink } from "./links";
import { Syncable, SYNC_FIELDS, payloadOf } from "./syncable";

type Item = (Track | Point) & Syncable;

/** Can this device push to the tag's collection? (Paused tags still queue changes.) */
export const isEditable = (t: Tag | undefined) => hasKeys(t) && !!t.editSecret && t.status !== "gone";
/** A shared tag this device can only read. */
export const isViewOnly = (t: Tag | undefined) => hasKeys(t) && !t.editSecret;

function stripSync<T extends Item>(item: T): T {
  const next = { ...item };
  for (const k of SYNC_FIELDS) if (k !== "id") delete (next as unknown as Record<string, unknown>)[k];
  return next;
}

const samePayload = (a: Item, b: Item) => JSON.stringify(payloadOf(a)) === JSON.stringify(payloadOf(b));
const stamp = () => crypto.randomUUID();

export type ItemStore = ReturnType<typeof createItemStore>;

export function createItemStore(db: TileDb, getClock: () => HybridClock) {
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const tables = [db.tracks, db.points, db.tags, db.outbox];

  async function roles(ids: string[] = []) {
    const tags = await db.tags.bulkGet(ids);
    return {
      editable: ids.filter((_, i) => isEditable(tags[i])),
      viewOnly: ids.filter((_, i) => isViewOnly(tags[i])),
      shared: ids.filter((_, i) => hasKeys(tags[i])),
    };
  }

  async function enqueue(collectionId: string, uid: string, kind: RecordKind, removedClock?: string) {
    await db.outbox.put({ collectionId, uid, kind, removedClock, stamp: stamp() });
  }

  /** The tag that syncs everything between your own devices, if set up and editable here. */
  async function everythingTag() {
    return (await db.tags.toArray()).find((t) => t.everything && isEditable(t));
  }

  /** Queues a tag's record (name, keys) for your other devices. A no-op without device sync. */
  async function enqueueTagRecord(tagId: string, removedClock?: string) {
    const everything = await everythingTag();
    if (!everything || everything.id === tagId) return;
    await enqueue(everything.id, tagRecordUid(tagId), "tag", removedClock);
  }

  /**
   * An item's tag list changed. Tag lists travel in the everything collection, so bump the item's
   * clock and queue it there.
   */
  async function touchForEverything(kind: ItemKind, id: number) {
    const everything = await everythingTag();
    const table = db.itemTable(kind);
    const item = await table.get(id);
    if (!everything || !item || item.deleted || !item.tags?.includes(everything.id)) return;
    const clock = getClock();
    if (item.clock) clock.observe(item.clock);
    await table.update(id, { clock: clock.tick() });
    await enqueue(everything.id, item.uid!, kind);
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
        const everything = await everythingTag();
        next.uid = crypto.randomUUID();
        next.clock = clock.tick();
        (next as Item).tags = everything ? [everything.id] : [];
        next.id = await table.put(next);
        if (everything) {
          await enqueue(everything.id, next.uid, kind);
          changed = true;
        }
        return next;
      }
      if (samePayload(existing, next)) return existing;

      changed = true;
      // Never produce a clock older than the one being replaced, even if the wall clock went back.
      if (existing.clock) clock.observe(existing.clock);
      const tags = existing.tags ?? [];
      const { editable, viewOnly } = await roles(tags);

      if (viewOnly.length > 0) {
        const fork = {
          ...next,
          id: existing.id,
          uid: crypto.randomUUID(),
          forkedFrom: existing.uid,
          clock: clock.tick(),
          tags: tags.filter((t) => !viewOnly.includes(t)),
        } as T;
        const upstream = { ...existing, tags: viewOnly };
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
      (next as Item).tags = tags;
      next.forkedFrom = existing.forkedFrom;
      next.clock = clock.tick();
      await table.put(next);
      for (const c of editable) await enqueue(c, next.uid!, kind);
      return next;
    });
    if (changed) notify();
    return result;
  }

  /** Items without shared tags are removed outright; shared ones become tombstones so the delete syncs. */
  async function remove(kind: ItemKind, id: number) {
    const table = db.itemTable(kind);
    const clock = getClock();
    await db.transaction("rw", tables, async () => {
      const existing = await table.get(id);
      if (!existing || existing.deleted) return;
      const { editable, shared } = await roles(existing.tags);
      if (shared.length === 0) return table.delete(id);
      if (existing.clock) clock.observe(existing.clock);
      const tombstone = {
        id,
        uid: existing.uid,
        clock: clock.tick(),
        deleted: true,
        tags: existing.tags,
        forkedFrom: existing.forkedFrom,
      } as Item;
      await table.put(tombstone);
      // View-only collections can't be written to; a newer upstream edit will resurrect the item.
      for (const c of editable) await enqueue(c, existing.uid!, kind);
    });
    notify();
  }

  const live = <T extends Item>(items: T[]) => items.filter((i) => !i.deleted);
  const liveOne = <T extends Item>(item: T | undefined) => (item?.deleted ? undefined : item);

  async function getTagItems(tagId: string) {
    const [tracks, points] = await Promise.all([
      db.tracks.where("tags").equals(tagId).toArray(),
      db.points.where("tags").equals(tagId).toArray(),
    ]);
    return { tracks: live(tracks), points: live(points) };
  }

  async function getTags() {
    return (await db.tags.toArray()).sort((a, b) => a.name.localeCompare(b.name) || a.addedAt - b.addedAt);
  }

  /** Creates a tag. With `shared`, it's also a new editable collection, uploaded on the next sync. */
  async function createTag(name: string, { shared = false, itemShare = false } = {}): Promise<Tag> {
    const tag: Tag = {
      id: randomTagId(),
      name: name.trim() || "Untitled",
      shared: false,
      cursor: 0,
      created: false,
      status: "ok",
      addedAt: Date.now(),
      clock: getClock().tick(),
      ...(itemShare ? { itemShare: true } : {}),
    };
    if (shared) {
      const { key, editSecret } = newCollectionSecrets();
      Object.assign(tag, { key, editSecret, shared: true, nameClock: getClock().tick(), nameDirty: true });
    }
    await db.transaction("rw", tables, async () => {
      await db.tags.add(tag);
      await enqueueTagRecord(tag.id);
    });
    notify();
    return tag;
  }

  /**
   * The tag to use when someone types a tag name: an existing plain tag with that name, else an
   * editable shared one, else a new plain tag. Shared tags with clashing names stay separate.
   */
  async function tagForName(name: string): Promise<Tag> {
    const trimmed = name.trim();
    // Single-item share tags never take other items, so typing their name makes a plain tag.
    const matches = (await db.tags.where("name").equals(trimmed).toArray()).filter((t) => !t.itemShare);
    return matches.find((t) => !hasKeys(t)) ?? matches.find(isEditable) ?? (await createTag(trimmed));
  }

  async function addTag(kind: ItemKind, id: number, tagId: string) {
    const table = db.itemTable(kind);
    const clock = getClock();
    await db.transaction("rw", tables, async () => {
      const [item, tag] = await Promise.all([table.get(id), db.tags.get(tagId)]);
      if (!tag) throw new Error("tag not found");
      if (isViewOnly(tag)) throw new Error("tag is read-only");
      if (!item || item.deleted || item.tags?.includes(tagId)) return;
      if (tag.itemShare) {
        const { tracks, points } = await getTagItems(tagId);
        if (tracks.length + points.length > 0) throw new Error("this tag shares a single item");
      }
      const tags = [...(item.tags ?? []), tagId];
      if (!isEditable(tag)) {
        await table.update(id, { tags });
      } else {
        // Bump the clock so the add beats any earlier removal tombstone of this item.
        if (item.clock) clock.observe(item.clock);
        await table.update(id, { tags, clock: clock.tick() });
        await enqueue(tagId, item.uid!, kind);
      }
      if (!tag.everything) await touchForEverything(kind, id);
    });
    notify();
  }

  async function removeTag(kind: ItemKind, id: number, tagId: string) {
    const table = db.itemTable(kind);
    const clock = getClock();
    await db.transaction("rw", tables, async () => {
      const [item, tag] = await Promise.all([table.get(id), db.tags.get(tagId)]);
      if (isViewOnly(tag)) throw new Error("tag is read-only");
      if (!item?.tags?.includes(tagId)) return;
      await table.update(id, { tags: item.tags.filter((t) => t !== tagId) });
      if (isEditable(tag)) {
        if (item.clock) clock.observe(item.clock);
        await enqueue(tagId, item.uid!, kind, clock.tick());
      }
      await touchForEverything(kind, id);
    });
    notify();
  }

  /**
   * Turns syncing on or off for a tag on this device. Turning it on for a tag that has never been
   * shared sets up a new collection with this tag's items. Turning it off only pauses syncing
   * here: the links keep working for everyone else, and changes queue until it's switched back on.
   */
  async function setShared(tagId: string, shared: boolean) {
    await db.transaction("rw", tables, async () => {
      const tag = await db.tags.get(tagId);
      if (!tag || tag.shared === shared) return;
      if (!shared || hasKeys(tag)) {
        await db.tags.update(tagId, { shared, ...(shared ? { status: "ok" as const, error: undefined } : {}) });
        return;
      }
      // First share: the tag becomes a collection. Tag ids are random 128-bit base64url, the
      // same shape as collection ids, so it keeps its id and its items need no rewriting.
      const { key, editSecret } = newCollectionSecrets();
      const clock = getClock();
      await db.tags.update(tagId, {
        key, editSecret, shared: true, created: false, cursor: 0, status: "ok",
        nameClock: clock.tick(), nameDirty: true, clock: clock.tick(),
      });
      await enqueueTagRecord(tagId);
      for (const kind of ["track", "point"] as const) {
        for (const item of await db.itemTable(kind).where("tags").equals(tagId).toArray()) {
          if (!item.deleted) await enqueue(tagId, item.uid!, kind);
        }
      }
    });
    notify();
  }

  /**
   * Removes a tag from this device. Plain tags just disappear from their items. For a shared tag
   * this means leaving the collection: items that were only in it are removed unless
   * `keepItems`; items with other tags just lose this one.
   */
  async function deleteTag(tagId: string, { keepItems = true } = {}) {
    const toRemove: [ItemKind, number][] = [];
    await db.transaction("rw", [db.tracks, db.points, db.tags, db.outbox, db.members], async () => {
      const tag = await db.tags.get(tagId);
      const everything = tag?.everything ? undefined : await everythingTag();
      for (const kind of ["track", "point"] as const) {
        const table = db.itemTable(kind) as Table<Item, number>;
        const items = await table.where("tags").equals(tagId).toArray();
        for (const item of items) {
          const tags = item.tags!.filter((t) => t !== tagId);
          const others = tags.filter((t) => t !== everything?.id);
          if (others.length === 0 && item.deleted) {
            await table.delete(item.id!);
            continue;
          }
          await table.update(item.id!, { tags });
          // Deleted via remove() below, so the delete reaches your other devices too.
          if (others.length === 0 && !keepItems) toRemove.push([kind, item.id!]);
          else if (everything) await touchForEverything(kind, item.id!);
        }
      }
      await db.outbox.where("collectionId").equals(tagId).delete();
      await db.members.where("collectionId").equals(tagId).delete();
      await db.tags.delete(tagId);
      if (tag && !tag.everything) await enqueueTagRecord(tagId, getClock().tick());
    });
    for (const [kind, id] of toRemove) await remove(kind, id);
    notify();
  }

  /**
   * The one-click "Share" for a single track or point: always a tag that shares just this item.
   * Reuses this item's own share tag if it has one (never an ordinary tag that happens to hold
   * one item), or creates one named after it. The caller syncs it so the link works at once.
   */
  async function shareItem(kind: ItemKind, id: number, name: string): Promise<Tag> {
    const item = await db.itemTable(kind).get(id);
    if (!item || item.deleted) throw new Error(`${kind} not found`);
    for (const tagId of item.tags ?? []) {
      const tag = await db.tags.get(tagId);
      if (!tag?.itemShare || !isEditable(tag)) continue;
      const { tracks, points } = await getTagItems(tagId);
      if (tracks.length + points.length === 1) {
        if (!tag!.shared) await setShared(tagId, true);
        return (await db.tags.get(tagId))!;
      }
    }
    const tag = await createTag(name, { shared: true, itemShare: true });
    await addTag(kind, id, tag.id);
    return tag;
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

    /**
     * Changes some fields of a track or point on top of its latest saved state - for edits that
     * land a while after the page rendered (a debounced text field), which would otherwise
     * overwrite anything changed in between (a tag, its colour, a sync from another device).
     */
    async patch<K extends ItemKind>(kind: K, id: number, fields: Partial<K extends "track" ? Track : Point>) {
      const latest = await db.itemTable(kind).get(id);
      if (!latest || latest.deleted) return;
      await save(kind, { ...latest, ...fields } as Item);
    },
    deletePoint: (point: Point) => remove("point", point.id!),
    getPoints: async () => live(await db.points.toArray()),
    getPoint: async (id: number) => liveOne(await db.points.get(id)),

    // ---- Tags ----

    getTags,
    getTag: (id: string) => db.tags.get(id),
    getTagItems,
    createTag,
    tagForName,
    addTag,
    removeTag,
    setShared,
    deleteTag,
    shareItem,

    everythingTag,

    /** Creates the "everything" tag for syncing between your own devices (without filling it). */
    async createEverythingTag(): Promise<Tag> {
      const existing = (await db.tags.toArray()).find((t) => t.everything);
      if (existing) return existing;
      const { id, key, editSecret } = newCollectionSecrets();
      const clock = getClock();
      const tag: Tag = {
        id, key, editSecret, name: "All tracks and points", everything: true, shared: true, cursor: 0, created: false,
        status: "ok", addedAt: Date.now(), nameClock: clock.tick(), nameDirty: true, clock: clock.tick(),
      };
      await db.tags.add(tag);
      notify();
      return tag;
    },

    /**
     * Puts everything on this device into the "everything" collection: every item you own (not
     * ones that only follow someone else's view-only tag) and every tag record.
     */
    async fillEverythingTag() {
      await db.transaction("rw", tables, async () => {
        const everything = await everythingTag();
        if (!everything) throw new Error("device sync isn't set up");
        const tags = await db.tags.toArray();
        const viewOnly = new Set(tags.filter(isViewOnly).map((t) => t.id));
        for (const kind of ["track", "point"] as const) {
          const table = db.itemTable(kind);
          for (const item of await table.toArray()) {
            if (item.deleted || item.tags?.some((t) => viewOnly.has(t))) continue;
            if (!item.tags?.includes(everything.id)) {
              await table.update(item.id!, { tags: [...(item.tags ?? []), everything.id] });
            }
            await enqueue(everything.id, item.uid!, kind);
          }
        }
        for (const tag of tags) if (tag.id !== everything.id) await enqueueTagRecord(tag.id);
      });
      notify();
    },

    /**
     * After a new device's first pull from the everything collection: its own plain tags merge
     * into received tags with the same name, so connecting doesn't leave duplicate "hike" tags.
     */
    async mergeTagsByName(everythingId: string) {
      await db.transaction("rw", [db.tracks, db.points, db.tags, db.members], async () => {
        const received = new Set(
          (await db.members.where("collectionId").equals(everythingId).toArray())
            .filter((m) => m.kind === "tag" && !m.deleted)
            .map((m) => m.uid!.slice("tag:".length)),
        );
        const tags = await db.tags.toArray();
        for (const local of tags) {
          if (received.has(local.id) || hasKeys(local)) continue;
          const target = tags.find((t) => t.id !== local.id && received.has(t.id) && !hasKeys(t) && t.name === local.name);
          if (!target) continue;
          for (const table of [db.tracks, db.points] as Table<Item, number>[]) {
            for (const item of await table.where("tags").equals(local.id).toArray()) {
              await table.update(item.id!, { tags: [...new Set(item.tags!.map((t) => (t === local.id ? target.id : t)))] });
            }
          }
          await db.tags.delete(local.id);
        }
      });
      notify();
    },

    /** Adds a tag by name (see tagForName), e.g. from the tag input. */
    async addTagByName(kind: ItemKind, id: number, name: string) {
      if (!name.trim()) return;
      await addTag(kind, id, (await tagForName(name)).id);
    },

    async renameTag(id: string, name: string) {
      await db.transaction("rw", tables, async () => {
        const tag = await db.tags.get(id);
        if (!tag) return;
        if (isViewOnly(tag)) throw new Error("tag is read-only");
        const trimmed = name.trim() || "Untitled";
        const clock = getClock();
        if (hasKeys(tag)) await db.tags.update(id, { name: trimmed, nameClock: clock.tick(), nameDirty: true, clock: clock.tick() });
        else await db.tags.update(id, { name: trimmed, clock: clock.tick() });
        await enqueueTagRecord(id);
      });
      notify();
    },

    /** Joins a shared tag from a link, or upgrades a view-only one to edit. */
    async joinShared(link: ShareLink, { everything = false } = {}): Promise<Tag> {
      const result = await db.transaction("rw", tables, async () => {
        const existing = await db.tags.get(link.id);
        if (existing) {
          if (existing.key !== link.key) throw new Error("link doesn't match the shared tag you already have");
          if (link.editSecret && !existing.editSecret) {
            await db.tags.update(link.id, { editSecret: link.editSecret, status: "ok", error: undefined, clock: getClock().tick() });
            await enqueueTagRecord(link.id);
          }
          if (!existing.shared) await db.tags.update(link.id, { shared: true });
          return (await db.tags.get(link.id))!;
        }
        const tag: Tag = {
          id: link.id,
          name: everything ? "All tracks and points" : "Shared tag", // the real name arrives on first sync
          shared: true,
          everything: everything || undefined,
          key: link.key,
          editSecret: link.editSecret,
          cursor: 0,
          created: true,
          status: "ok",
          addedAt: Date.now(),
          clock: getClock().tick(),
        };
        await db.tags.add(tag);
        // A device link queues nothing yet: connectDevice() pulls first, then merges and fills.
        if (!everything) await enqueueTagRecord(tag.id);
        return tag;
      });
      notify();
      return result;
    },
  };
}
