import { TileDb, Download } from "./schema";
import { deviceClock } from "../sync/clock";
import { createItemStore } from "../sync/items";
import type { Syncable } from "../sync/syncable";

export type { Download } from "./schema";

// Existing items get a uid and clock when upgrading to the sync schema (v8).
export const tileDb = new TileDb("database", (item: Syncable) => {
  item.uid ??= crypto.randomUUID();
  item.clock ??= deviceClock().tick();
});

/** Tracks, points and collections, with sync bookkeeping. See sync/items.ts. */
export const itemStore = createItemStore(tileDb, deviceClock);

const db = tileDb;

export default {
  ...itemStore,

  async updateDownload(download: Download) {
    const id = await db.downloads.put(download);
    return { ...download, id };
  },
  async deleteDownload(download: Download) {
    await db.downloads.delete(download.id!);
  },
  async getDownloads() {
    return db.downloads.toArray();
  },
  async getDownload(regionId: string, layerId: string) {
    return db.downloads.where('regionId').equals(regionId).and(d => d.layerId === layerId).first();
  },
  async findPointByCoordinates(lng: number, lat: number, tolerance = 0.0001) {
    // Find a point within tolerance distance (roughly ~10 meters)
    const points = await itemStore.getPoints();
    return points.find((p) => {
      const [pLng, pLat] = p.coordinates;
      return (
        Math.abs(pLng - lng) < tolerance && Math.abs(pLat - lat) < tolerance
      );
    });
  },
};
