import React, { useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import db from "../caches/indexeddb";
import Card from "../components/Card";
import { useRouteUpdater } from "../routing/router";
import { Track } from "../tracks/track";
import { getLineLength } from "../utils/distance";
import { buildFullCoordinates } from "../tracks/trackUtils";
import type { Tag } from "../caches/schema";
import { trackPage } from "../routing/routes";
import { trackName } from "../tracks/itemDisplay";
import { ColorDot, SharedBadge, TagChips } from "../components/ItemBadges";
import ItemListSection from "./ItemListSection";

function TrackCard({ track, tags }: { track: Track; tags: Tag[] }) {
  const updateRoute = useRouteUpdater();
  const distance = useMemo(() => getLineLength(buildFullCoordinates(track)), [track.coordinates, track.routedSegments]);

  return (
    <Card onClick={() => updateRoute({ page: trackPage(track.id!) })}>
      <div className="flex items-center gap-2">
        <ColorDot color={track.color} />
        <div className="flex-1 min-w-0">
          <h3 className="font-medium truncate">
            {trackName(track)}
            <span className="ml-2 text-sm font-normal text-gray-500">({distance.toFixed(2)} km)</span>
            <SharedBadge tags={tags} />
          </h3>
          <TagChips tags={tags} />
        </div>
      </div>
    </Card>
  );
}

export default function TracksSection() {
  const tracks = useLiveQuery(() => db.getTracks(), []) ?? [];

  return (
    <ItemListSection
      page="tracks"
      title="Tracks"
      noun="tracks"
      items={tracks}
      searchTexts={(t) => [trackName(t)]}
      renderItem={(t, tags) => <TrackCard track={t} tags={tags} />}
    />
  );
}
