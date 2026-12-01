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

/** A synced collection this device belongs to. Holding `editSecret` is what makes it editable. */
export interface Collection {
  id: string;
  /** Content key K (base64url). Never sent to the server. */
  key: string;
  editSecret?: string;
  name?: string;
  /** Clock of the collection name, LWW like items. */
  nameClock?: string;
  /** Name changed locally and not yet pushed. */
  nameDirty?: boolean;
  /** Server seq this device has pulled up to. */
  cursor: number;
  /** Whether the server knows about the collection yet (we create collections lazily). */
  created: boolean;
  status: "ok" | "gone" | "error";
  error?: string;
  lastSyncedAt?: number;
  /** Local creation time, for stable ordering in the UI. */
  addedAt: number;
}

/** A (collection, item) pair that needs pushing. */
export interface OutboxEntry {
  collectionId: string;
  uid: string;
  kind: ItemKind;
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
  kind?: ItemKind;
  clock: string;
  deleted: boolean;
}

export class TileDb extends Dexie {
  tracks!: Table<Track, number>;
  points!: Table<Point, number>;
  downloads!: Table<Download, number>;
  collections!: Table<Collection, string>;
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
  }

  itemTable(kind: ItemKind): Table<Track | Point, number> {
    return (kind === "track" ? this.tracks : this.points) as Table<Track | Point, number>;
  }
}
