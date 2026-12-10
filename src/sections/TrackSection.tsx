import React, { useState, useEffect } from "react";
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
  const [name, setName] = useState("");

  const trackId = numericPageId(params.page, "track");

  const track = useLiveQuery(
    () => (trackId ? db.getTrack(trackId) : undefined),
    [trackId],
  );

  useEffect(() => {
    if (track) setName(track.name ?? "");
  }, [track?.id]);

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
            value={name}
            placeholder={trackName({ id: track.id })}
            onChange={e => setName(e.target.value)}
            onBlur={e => db.updateTrack({ ...track, name: e.target.value })}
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
