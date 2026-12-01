/**
 * App-wide sync: one engine, triggered on startup, when coming online or back to the tab,
 * shortly after local edits, and periodically. Does nothing (no network) until the user has
 * shared a tag or joined a shared one.
 */

import { itemStore, tileDb } from "../caches/indexeddb";
import { SyncApi, DEFAULT_SYNC_URL } from "./api";
import { deviceClock } from "./clock";
import { SyncEngine } from "./engine";
import type { ShareLink } from "./links";

export const syncEngine = new SyncEngine(tileDb, new SyncApi(import.meta.env.VITE_SYNC_URL || DEFAULT_SYNC_URL), deviceClock);

const EDIT_DEBOUNCE_MS = 3000;
const PERIODIC_MS = 5 * 60 * 1000;

let started = false;

export function startSync() {
  if (started) return;
  started = true;

  const run = () => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    syncEngine.syncAll().catch((e) => console.warn("sync failed", e));
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  itemStore.subscribe(() => {
    clearTimeout(timer);
    timer = setTimeout(run, EDIT_DEBOUNCE_MS);
  });
  window.addEventListener("online", run);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") run();
  });
  setInterval(() => {
    if (document.visibilityState === "visible") run();
  }, PERIODIC_MS);
  run();
}

export const DEAD_LINK = "This link doesn't work any more. It may have been deleted, or its links replaced.";

/**
 * Adds a shared tag from a view or edit link and syncs it. If the link turns out to be dead (or
 * its edit secret is forged), nothing is left behind, and a tag we could already view keeps its
 * view access. Returns the tag id, or an error message.
 */
export async function joinSharedLink(link: ShareLink): Promise<{ tagId: string } | { error: string }> {
  const hadIt = !!(await itemStore.getTag(link.id));
  const tag = await itemStore.joinShared(link);
  const result = await syncEngine.syncCollection(tag.id);
  if (result.status !== "gone") return { tagId: tag.id };
  if (hadIt) {
    await tileDb.tags.update(tag.id, { editSecret: undefined, status: "ok", error: undefined });
    await syncEngine.syncCollection(tag.id);
  } else {
    await itemStore.deleteTag(tag.id, { keepItems: false });
  }
  return { error: DEAD_LINK };
}

/** Deletes a shared tag for everyone (editors only), keeping this device's copies of its items. */
export async function deleteSharedTag(tagId: string) {
  await syncEngine.deleteRemote(tagId);
  await itemStore.deleteTag(tagId, { keepItems: true });
}
