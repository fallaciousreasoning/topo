// How tracks and points are labelled and coloured wherever they're shown.

import type { Tag } from "../caches/schema";

/** Colour of a track or point that hasn't been given one. */
export const DEFAULT_ITEM_COLOR = "#3b82f6";

type Named = { id?: number; name?: string };

export const pointName = (point: Named) => point.name || `Untitled Point${point.id ? ` ${point.id}` : ""}`;
export const trackName = (track: Named) => track.name || `Untitled Track${track.id ? ` ${track.id}` : ""}`;
export const itemName = (kind: "point" | "track", item: Named) => (kind === "point" ? pointName : trackName)(item);

/** An item's tags to show: known tags, minus the hidden "everything" tag used for device sync. */
export const visibleTags = (ids: string[] | undefined, tagMap: Map<string, Tag>): Tag[] =>
  (ids ?? []).map((id) => tagMap.get(id)).filter((t): t is Tag => !!t && !t.everything);
