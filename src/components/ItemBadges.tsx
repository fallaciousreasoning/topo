import React from "react";
import type { Tag } from "../caches/schema";
import { tagName } from "../sync/ui";
import { DEFAULT_ITEM_COLOR } from "../tracks/itemDisplay";

/** The coloured dot in front of a track or point. */
export function ColorDot({ color, size = "md" }: { color?: string; size?: "sm" | "md" }) {
  const dimensions = size === "sm" ? "w-3 h-3" : "w-4 h-4";
  return <div className={`${dimensions} rounded-full flex-shrink-0`} style={{ backgroundColor: color ?? DEFAULT_ITEM_COLOR }} />;
}

/** "Shared" badge, shown when any of an item's tags is shared. */
export function SharedBadge({ tags }: { tags: Tag[] }) {
  if (!tags.some((t) => t.key)) return null;
  return (
    <span className="ml-2 text-xs font-normal px-1.5 py-0.5 bg-purple-100 text-purple-800 rounded align-middle">Shared</span>
  );
}

/** An item's tags as read-only chips. */
export function TagChips({ tags }: { tags: Tag[] }) {
  if (!tags.length) return null;
  return (
    <div className="flex gap-1 mt-1 flex-wrap">
      {tags.map((tag) => (
        <span key={tag.id} className="text-xs px-2 py-0.5 bg-blue-100 text-blue-800 rounded">
          {tagName(tag)}
        </span>
      ))}
    </div>
  );
}
