import React from "react";
import Card from "./Card";
import DescriptionText from "./DescriptionText";
import type { Point } from "../tracks/point";
import type { Tag } from "../caches/schema";
import { pointName } from "../tracks/itemDisplay";
import { ColorDot, SharedBadge, TagChips } from "./ItemBadges";

/**
 * A point in a list: colour, name, tags and its description with photos. Used by the Points list
 * (`compact`: first photo, a few lines of text) and shared-link previews (everything).
 */
export default function PointCard({ point, onClick, tags = [], compact }: {
  point: Point;
  onClick: () => void;
  /** The point's visible tags; a shared one adds a "Shared" badge. */
  tags?: Tag[];
  compact?: boolean;
}) {
  return (
    <Card onClick={onClick}>
      <div className="flex items-center gap-2">
        <ColorDot color={point.color} />
        <h3 className="font-medium flex-1 min-w-0 truncate">
          {pointName(point)}
          <SharedBadge tags={tags} />
        </h3>
      </div>
      <TagChips tags={tags} />
      {point.description && (
        <DescriptionText
          text={point.description}
          compact={compact}
          className="text-sm text-gray-600 mt-1"
          imageClassName="max-h-80 object-cover"
        />
      )}
    </Card>
  );
}
