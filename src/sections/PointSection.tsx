import React from "react";
import { useDraft } from "../hooks/useDraft";
import Section from "./Section";
import { useLiveQuery } from "dexie-react-hooks";
import db from "../caches/indexeddb";
import Button from "../components/Button";
import ItemTags from "../components/ItemTags";
import ShareItemButton from "../components/ShareItemButton";
import { useParams, useRouteUpdater } from "../routing/router";
import { numericPageId, pointPage } from "../routing/routes";
import { exportGPX, downloadGPX } from "../utils/exportGPX";
import { useTagMap } from "../sync/ui";
import { DEFAULT_ITEM_COLOR, pointName } from "../tracks/itemDisplay";

export default function PointSection() {
  const params = useParams();
  const updateRoute = useRouteUpdater();
  const tagMap = useTagMap();

  // Extract point ID from page parameter (e.g., "point/123")
  const pointId = numericPageId(params.page, "point");

  const point = useLiveQuery(
    () => (pointId ? db.getPoint(pointId) : undefined),
    [pointId],
  );

  // Keyed by pointId, so closing the section (or opening another point) saves what was typed.
  const name = useDraft(point?.name ?? "", (name) => pointId && db.patch("point", pointId, { name }), pointId);
  const description = useDraft(
    point?.description ?? "",
    (description) => pointId && db.patch("point", pointId, { description }),
    pointId,
  );

  if (!pointId || !point) return null;

  const handleExport = () => {
    const gpx = exportGPX([], [point], (id) => {
      const tag = tagMap.get(id);
      return tag && !tag.everything ? tag.name : undefined;
    });
    downloadGPX(gpx, `${point.name || `point-${point.id}`}.gpx`);
  };

  const handleDelete = () => {
    if (window.confirm("Delete this point?")) {
      db.deletePoint(point);
      updateRoute({ page: "points" });
    }
  };

  return (
    <Section backButton page={pointPage(pointId ?? "")} title="Edit Point">
      <div className="flex flex-col gap-4">
        <div>
          <label className="text-sm text-gray-600 block mb-1">Color</label>
          <input
            type="color"
            value={point.color ?? DEFAULT_ITEM_COLOR}
            onChange={(e) => db.updatePoint({ ...point, color: e.target.value })}
            className="w-full h-12 cursor-pointer"
          />
        </div>

        <div>
          <label className="text-sm text-gray-600 block mb-1">Name</label>
          <input
            className="w-full border rounded px-2 py-1"
            placeholder={pointName({ id: point.id })}
            {...name}
          />
        </div>

        <div>
          <label className="text-sm text-gray-600 block mb-1">
            Description
          </label>
          <textarea
            className="w-full border rounded p-2"
            placeholder="Add description..."
            {...description}
            rows={4}
          />
        </div>

        <ItemTags kind="point" item={point} />

        <div className="flex gap-2 flex-wrap">
          <ShareItemButton kind="point" id={pointId} name={pointName(point)} />
          <Button onClick={handleExport}>Export GPX</Button>
          <Button onClick={handleDelete}>Delete Point</Button>
        </div>
      </div>
    </Section>
  );
}
