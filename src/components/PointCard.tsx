import React from "react";
import Card from "./Card";
import DescriptionText from "./DescriptionText";
import type { Point } from "../tracks/point";
import type { Tag } from "../caches/schema";
import { tagName } from "../sync/ui";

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
        <div className="w-4 h-4 rounded-full flex-shrink-0" style={{ backgroundColor: point.color ?? "#3b82f6" }} />
        <h3 className="font-medium flex-1 min-w-0 truncate">
          {point.name || `Untitled Point${point.id ? ` ${point.id}` : ""}`}
          {tags.some((t) => t.key) && (
            <span className="ml-2 text-xs font-normal px-1.5 py-0.5 bg-purple-100 text-purple-800 rounded align-middle">Shared</span>
          )}
        </h3>
      </div>
      {tags.length > 0 && (
        <div className="flex gap-1 mt-1 flex-wrap">
          {tags.map((tag) => (
            <span key={tag.id} className="text-xs px-2 py-0.5 bg-blue-100 text-blue-800 rounded">{tagName(tag)}</span>
          ))}
        </div>
      )}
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
