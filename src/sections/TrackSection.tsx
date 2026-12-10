import React from "react";
import { useDraft } from "../hooks/useDraft";
import Section from "./Section";
import { useLiveQuery } from "dexie-react-hooks";
import db from "../caches/indexeddb";
import Button from "../components/Button";
import { useParams, useRouteUpdater } from "../routing/router";
import { numericPageId, trackPage } from "../routing/routes";
import ElevationChart from "../components/ElevationChart";
import ItemTags from "../components/ItemTags";
import ShareItemButton from "../components/ShareItemButton";
import { exportGPX, downloadGPX } from "../utils/exportGPX";
import { DEFAULT_ITEM_COLOR, trackName } from "../tracks/itemDisplay";

export default function TrackSection() {
  const params = useParams();
  const updateRoute = useRouteUpdater();

  const trackId = numericPageId(params.page, "track");

  const track = useLiveQuery(
    () => (trackId ? db.getTrack(trackId) : undefined),
    [trackId],
  );

  // Keyed by trackId, so closing the section (or opening another track) saves what was typed.
  const name = useDraft(track?.name ?? "", (name) => trackId && db.patch("track", trackId, { name }), trackId);
  const description = useDraft(
    track?.description ?? "",
    (description) => trackId && db.patch("track", trackId, { description }),
    trackId,
  );

  if (!trackId || !track) return null;

  const handleDelete = () => {
    if (window.confirm("Delete this track?")) {
      if (params.editingFeature === trackId) updateRoute({ editingFeature: null, page: "tracks" });
      else updateRoute({ page: "tracks" });
      db.deleteTrack(track);
    }
  };

  return (
    <Section backButton page={trackPage(trackId ?? "")} title="Edit Track">
      <div className="flex flex-col gap-4">
        <div>
          <label className="text-sm text-gray-600 block mb-1">Color</label>
          <input
            type="color"
            value={track.color ?? DEFAULT_ITEM_COLOR}
            onChange={e => db.updateTrack({ ...track, color: e.target.value })}
            className="w-full h-12 cursor-pointer"
          />
        </div>

        <div>
          <label className="text-sm text-gray-600 block mb-1">Name</label>
          <input
            className="w-full border rounded px-2 py-1"
            placeholder={trackName({ id: track.id })}
            {...name}
          />
        </div>

        <div>
          <label className="text-sm text-gray-600 block mb-1">Description</label>
          <textarea
            className="w-full border rounded p-2"
            placeholder="Add description..."
            rows={4}
            {...description}
          />
        </div>

        <ItemTags kind="track" item={track} />

        {track.coordinates.length >= 2 && (
          <div>
            <label className="text-sm text-gray-600 block mb-1">Elevation Profile</label>
            <ElevationChart track={track} />
          </div>
        )}

        <div className="flex gap-2 flex-wrap">
          <ShareItemButton kind="track" id={trackId} name={trackName(track)} />
          <Button onClick={() => updateRoute({ editingFeature: trackId }, true)}>Edit Track</Button>
          <Button onClick={() => downloadGPX(exportGPX([track], []), `${track.name || `track-${track.id}`}.gpx`)}>Export GPX</Button>
          <Button onClick={handleDelete}>Delete Track</Button>
        </div>
      </div>
    </Section>
  );
}
