/**
 * App-wide sync: one engine, triggered on startup, when coming online or back to the tab,
 * shortly after local edits, and periodically. Does nothing (no network) until the user has
 * created or joined a collection.
 */

import { itemStore, tileDb } from "../caches/indexeddb";
import { SyncApi, DEFAULT_SYNC_URL } from "./api";
import { deviceClock } from "./clock";
import { SyncEngine } from "./engine";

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

/** Deletes a collection for everyone (editors only), keeping this device's copies of its items. */
export async function deleteCollection(collectionId: string) {
  await syncEngine.deleteRemote(collectionId);
  await itemStore.leaveCollection(collectionId, { keepItems: true });
}
