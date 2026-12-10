import React, { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import Section from "./Section";
import Card from "../components/Card";
import ElevationChart from "../components/ElevationChart";
import { itemStore } from "../caches/indexeddb";
import { useRouteUpdater } from "../routing/router";
import { joinSharedLink } from "../sync";
import { closePreview, useFocusPreview, usePreview } from "../sync/preview";
import { SmallButton } from "../components/Button";
import { getLineLength } from "../utils/distance";
import { buildFullCoordinates } from "../tracks/trackUtils";
import type { Track } from "../tracks/track";
import { downloadGPX, exportGPX } from "../utils/exportGPX";
import PointCard from "../components/PointCard";
import { tagPage } from "../routing/routes";
import { trackName } from "../tracks/itemDisplay";
import { ColorDot } from "../components/ItemBadges";
import DescriptionText from "../components/DescriptionText";

function TrackInfo({ track, onClick }: { track: Track; onClick: () => void }) {
  const km = useMemo(() => getLineLength(buildFullCoordinates(track)), [track]);
  return (
    <Card onClick={onClick}>
      <div className="flex items-center gap-2">
        <ColorDot color={track.color} size="sm" />
        <h3 className="font-medium flex-1 truncate">{trackName(track)}</h3>
        <span className="text-sm text-gray-500">{km.toFixed(2)} km</span>
      </div>
      {track.description && (
        <DescriptionText text={track.description} className="text-sm text-gray-600 mt-1" imageClassName="max-h-80 object-cover" />
      )}
      {track.coordinates.length >= 2 && <ElevationChart track={track} />}
    </Card>
  );
}

/** A shared link opened as a preview: shown on the map, nothing saved until "Add to my map". */
export default function PreviewSection() {
  const preview = usePreview();
  const updateRoute = useRouteUpdater();
  const focus = useFocusPreview();
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const existing = useLiveQuery(() => (preview ? itemStore.getTag(preview.link.id) : undefined), [preview?.link.id]);
  // This page stays mounted while hidden, so start each new preview fresh (not stuck on "Adding…").
  useEffect(() => setState({ busy: false }), [preview?.token]);

  const close = () => {
    closePreview();
    updateRoute({ page: null });
  };

  const add = async () => {
    if (!preview) return;
    setState({ busy: true });
    try {
      const result = await joinSharedLink(preview.link);
      if ("error" in result) return setState({ busy: false, error: result.error });
      close();
    } catch (e) {
      setState({ busy: false, error: (e as Error).message });
    }
  };

  const data = preview?.status === "ready" ? preview.data : undefined;
  const canEdit = !!preview?.link.editSecret;
  // Already have it, with at least the access this link gives.
  const haveIt = !!existing && (!!existing.editSecret || !canEdit);
  const title = data?.name || data?.tracks[0]?.name || data?.points[0]?.name || "Shared with you";

  return (
    <Section closable exact page="preview" title={title}>
      <div className="flex flex-col gap-3 mt-2">
        {!preview && <p className="text-gray-600">Nothing to show.</p>}
        {preview?.status === "loading" && <p className="text-gray-600">Loading…</p>}
        {preview?.status === "error" && <p className="text-red-700">{preview.error}</p>}

        {data && (
          <p className="text-sm text-gray-600">
            {canEdit
              ? "Shared with you, and you can edit it. It's only shown on the map for now; add it to keep it. Changes you make will sync to everyone with the link."
              : "Shared with you. It's only shown on the map for now; add it to keep it and get any updates."}
          </p>
        )}

        {state.error && <p className="text-sm text-red-700">{state.error}</p>}
        <div className="flex gap-2 flex-wrap">
          {data && !haveIt && (
            <SmallButton onClick={add} disabled={state.busy}>
              {state.busy ? "Adding…" : existing ? "Enable editing" : canEdit ? "Add to my map (you can edit)" : "Add to my map"}
            </SmallButton>
          )}
          {data && haveIt && (
            <SmallButton onClick={() => { closePreview(); updateRoute({ page: tagPage(existing.id) }); }}>
              You already have this: open it
            </SmallButton>
          )}
          {data && (
            <SmallButton variant="plain" onClick={() => downloadGPX(exportGPX(data.tracks, data.points), `${title}.gpx`)}>
              Download GPX
            </SmallButton>
          )}
          <SmallButton variant="plain" onClick={close}>Close</SmallButton>
        </div>

        {data && (
          <>
            {data.tracks.map((t) => (
              <TrackInfo key={t.uid} track={t} onClick={() => focus({ tracks: [t], points: [] })} />
            ))}
            {data.points.map((p) => (
              <PointCard key={p.uid} point={p} onClick={() => focus({ tracks: [], points: [p] })} />
            ))}
          </>
        )}
      </div>
    </Section>
  );
}
