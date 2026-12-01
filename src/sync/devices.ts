/**
 * Syncing all your tracks, points and tags between your own devices, through the hidden
 * "everything" tag. A device link is its edit link, so anyone holding it gets all your data,
 * including the keys of every tag you share. The UI warns about this.
 */

import type { Tag } from "../caches/schema";
import type { SyncEngine, SyncResult } from "./engine";
import type { ItemStore } from "./items";
import type { ShareLink } from "./links";

/** Starts device sync on this device: everything you have goes into a new private collection. */
export async function setUpDeviceSync(store: ItemStore, engine: SyncEngine): Promise<Tag> {
  const tag = await store.createEverythingTag();
  await store.fillEverythingTag();
  await engine.syncCollection(tag.id);
  return (await store.getTag(tag.id))!;
}

/**
 * Connects this device to your other devices. It pulls everything first, merges its own tags
 * into same-named ones it received, then uploads its own tracks and points, so both sides end
 * up with the union.
 */
export async function connectDevice(store: ItemStore, engine: SyncEngine, link: ShareLink): Promise<SyncResult> {
  if (!link.editSecret) throw new Error("a device link must be an edit link");
  // Joining a different device group replaces the old one; this device's items stay and come along.
  const previous = (await store.getTags()).find((t) => t.everything && t.id !== link.id);
  if (previous) await store.deleteTag(previous.id, { keepItems: true });

  const tag = await store.joinShared(link, { everything: true });
  const first = await engine.syncCollection(tag.id);
  if (first.status !== "ok") {
    await store.deleteTag(tag.id, { keepItems: true });
    return first;
  }
  await store.mergeTagsByName(tag.id);
  await store.fillEverythingTag();
  const results = await engine.syncAll();
  return results.find((r) => r.collectionId === tag.id) ?? first;
}
