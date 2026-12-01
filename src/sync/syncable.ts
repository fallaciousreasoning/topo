/**
 * Sync metadata carried by every track and point. These fields are owned by the item store and
 * the sync engine; UI code never sets them (the store ignores whatever a caller passes). The
 * item's `tags` (tag ids) are owned by the store too: change them with addTag/removeTag. They
 * are never part of the synced payload, so a shared item never reveals its other tags.
 */
export interface Syncable {
  /** Stable identity across devices and collections. The numeric `id` stays local-only. */
  uid?: string;
  /** Hybrid logical clock of the last write (see sync/clock.ts), for last-write-wins. */
  clock?: string;
  /** Tombstone: kept so the delete can sync, hidden from all reads. */
  deleted?: boolean;
  /** uid of the item this was forked from, when editing an item from a view-only collection. */
  forkedFrom?: string;
}

export const SYNC_FIELDS = ["id", "uid", "clock", "deleted", "tags", "forkedFrom"] as const;

/** The synced content of an item: everything except local id, sync metadata and tags. */
export function payloadOf<T extends object>(item: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(item)) {
    if (v !== undefined && !(SYNC_FIELDS as readonly string[]).includes(k)) out[k] = v;
  }
  return out;
}
