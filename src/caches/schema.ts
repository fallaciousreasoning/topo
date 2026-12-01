import Dexie, { Table } from "dexie";
import type { Track } from "../tracks/track";
import type { Point } from "../tracks/point";
import type { Syncable } from "../sync/syncable";

export interface Download {
  id?: number
  /** Matches a Region.id for preconfigured regions; null for user-defined rectangular downloads. */
  regionId: string | null
  /** User-provided label, for user-defined rectangular downloads. */
  name?: string
  layerId: string
  minZoom: number
  maxZoom: number
  /** Closed [lng, lat] ring representing the download bounds. */
  polygon: [number, number][]
  status: 'downloading' | 'complete' | 'error'
  /** Overall progress 0–1, updated periodically during a download. */
  progress: number
  tilesDownloaded: number
  /** Bytes downloaded so far in the current/most recent run, for a live byte counter. */
  bytesDownloaded?: number
  /** Bundle downloads only: byte offset already fetched, for resuming via a Range request. */
  resumeOffset?: number
  error?: string
}

export type ItemKind = "track" | "point";

export function randomTagId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * A tag. Plain tags are local labels/folders. A tag with sharing set up is also a synced
 * collection: it has a content key (and an edit secret if this device can edit it), and its
 * items sync to everyone with its link. `shared` is whether this device syncs it right now;
 * switching it off pauses syncing here but keeps the keys, so the links keep working for others
 * and switching it back on resumes (changes made meanwhile are queued).
 */
export interface Tag {
  id: string;
  name: string;
  /** Whether this device syncs the tag. Only meaningful once it has a key. */
  shared: boolean;
  /**
   * The "everything" tag: implicitly on every track and point, for syncing between your own
   * devices. Its collection also carries your tags (names, which items have them, and shared tags'
   * keys). Hidden from tag chips. At most one per device.
   */
  everything?: boolean;
  /**
   * Made by the Share button on a track, point or place: it shares exactly that one item, so no
   * other item can be added to it, and it's left out of tag suggestions.
   */
  itemShare?: boolean;
  /** Clock of the tag record itself (name, keys), for syncing tags between your own devices. */
  clock?: string;
  /** Content key K (base64url), present once sharing has been set up. Never sent to the server. */
  key?: string;
  editSecret?: string;
  /** Clock of the name, LWW like items (shared tags only). */
  nameClock?: string;
  /** Name changed locally and not yet pushed. */
  nameDirty?: boolean;
  /** Server seq this device has pulled up to. */
  cursor: number;
  /** Whether the server knows about the collection yet (created lazily on first sync). */
  created: boolean;
  status: "ok" | "gone" | "error";
  error?: string;
  lastSyncedAt?: number;
  /** Local creation time, for stable ordering in the UI. */
  addedAt: number;
}

/** A tag that has sharing set up (has keys), whether or not it's currently syncing. */
export const hasKeys = (t: Tag | undefined): t is Tag & { key: string } => !!t?.key;

/** Uid of a tag's record in the "everything" collection. */
export const tagRecordUid = (tagId: string) => `tag:${tagId}`;

/** What a synced record is: an item, or (in the "everything" collection) a tag record. */
export type RecordKind = ItemKind | "tag";

/** A (collection, record) pair that needs pushing. */
export interface OutboxEntry {
  collectionId: string;
  uid: string;
  kind: RecordKind;
  /** For removals from a collection: the clock of the removal, pushed as a tombstone. */
  removedClock?: string;
  /** Changes on every enqueue, so a push only clears entries that weren't re-enqueued meanwhile. */
  stamp: string;
}

/** What this device knows the server holds for each record of a collection. */
export interface Member {
  collectionId: string;
  rid: string;
  /** Unknown for a tombstone we've never seen the live version of. */
  uid?: string;
  kind?: RecordKind;
  clock: string;
  deleted: boolean;
}

export class TileDb extends Dexie {
  tracks!: Table<Track, number>;
  points!: Table<Point, number>;
  downloads!: Table<Download, number>;
  tags!: Table<Tag, string>;
  outbox!: Table<OutboxEntry, [string, string]>;
  members!: Table<Member, [string, string]>;

  constructor(name = "database", stamp?: (item: Syncable) => void) {
    super(name);

    this.version(4).stores({
      tiles: "id,layer",
      tracks: "++id",
    })

    this.version(5).stores({
      tiles: "id,layer",
      tracks: "++id",
      points: "++id,*tags",
    });

    this.version(6).stores({
      tiles: null,
      tracks: "++id",
      points: "++id,*tags",
    });

    this.version(7).stores({
      downloads: "++id,regionId,layerId",
    });

    // Sync: global uid, LWW clock, tombstones, collection membership.
    this.version(8)
      .stores({
        tracks: "++id,&uid,*collections",
        points: "++id,&uid,*tags,*collections",
      })
      .upgrade(async (tx) => {
        if (!stamp) return;
        await tx.table("tracks").toCollection().modify(stamp);
        await tx.table("points").toCollection().modify(stamp);
      });

    this.version(9).stores({
      collections: "id",
      outbox: "[collectionId+uid], collectionId",
      members: "[collectionId+rid], [collectionId+uid], collectionId",
    });

    // Tags and collections merge: tags become records, collections become shared tags (same id,
    // so outbox/members keep working), and items list tag ids in `tags`.
    this.version(10)
      .stores({
        tags: "id, name",
        tracks: "++id,&uid,*tags",
        points: "++id,&uid,*tags",
      })
      .upgrade(async (tx) => {
        const now = Date.now();
        const tags = new Map<string, Tag>(); // by name, for plain string tags
        const newTag = (name: string): Tag => ({
          id: randomTagId(), name, shared: false, cursor: 0, created: false, status: "ok", addedAt: now,
        });
        const collections = await tx.table("collections").toArray();
        for (const c of collections) {
          await tx.table("tags").add({ ...c, name: c.name ?? "Untitled collection", shared: true });
        }
        for (const table of ["tracks", "points"]) {
          await tx.table(table).toCollection().modify((item: { tags?: string[]; collections?: string[] }) => {
            const ids = (item.tags ?? []).map((name) => {
              if (!tags.has(name)) tags.set(name, newTag(name));
              return tags.get(name)!.id;
            });
            item.tags = [...new Set([...ids, ...(item.collections ?? [])])];
            delete item.collections;
          });
        }
        await tx.table("tags").bulkAdd([...tags.values()]);
      });

    this.version(11).stores({ collections: null });
  }

  itemTable(kind: ItemKind): Table<Track | Point, number> {
    return (kind === "track" ? this.tracks : this.points) as Table<Track | Point, number>;
  }
}
