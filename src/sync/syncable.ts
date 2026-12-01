/**
 * Sync metadata carried by every track and point. These fields are owned by the db facade and
 * the sync engine; UI code never sets them (the facade ignores whatever a caller passes).
 */
export interface Syncable {
  /** Stable identity across devices and collections. The numeric `id` stays local-only. */
  uid?: string;
  /** Hybrid logical clock of the last write (see sync/clock.ts), for last-write-wins. */
  clock?: string;
  /** Tombstone: kept so the delete can sync, hidden from all reads. */
  deleted?: boolean;
  /** Ids of the collections this item belongs to. Empty/missing means local-only. */
  collections?: string[];
  /** uid of the item this was forked from, when editing an item from a view-only collection. */
  forkedFrom?: string;
}

export const SYNC_FIELDS = ["id", "uid", "clock", "deleted", "collections", "forkedFrom"] as const;

/** The user-visible content of an item, i.e. everything except local id and sync metadata. */
export function payloadOf<T extends object>(item: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(item)) {
    if (v !== undefined && !(SYNC_FIELDS as readonly string[]).includes(k)) out[k] = v;
  }
  return out;
}
