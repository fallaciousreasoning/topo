import React, { useEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import db from "../caches/indexeddb";
import { OverlayDefinition } from "./config";
import Layer from "../map/Layer";
import Source from "../map/Source";
import { useLayerHandler } from "../hooks/useLayerClickHandler";
import { useRouteUpdater, useParams } from "../routing/router";
import { useMap } from "../map/Map";
import { isRecentLongPress } from "../controls/LongPressLookup";
import { useIsItemVisible } from "../sync/tagVisibility";
import mountains from "./mountains";

export default {
  id: "points",
  name: "Points",
  description: "Saved Points",
  type: "overlay",
  cacheable: false,
  source: () => {
    const allPoints = useLiveQuery(() => db.getPoints(), []) ?? [];
    // Tags are ids; the "mountain" rule below goes by name.
    const mountainTagIds = new Set(
      (useLiveQuery(() => db.getTags(), []) ?? []).filter((t) => t.name === "mountain").map((t) => t.id),
    );
    const updateRoute = useRouteUpdater();
    const isVisible = useIsItemVisible();
    const { map } = useMap();
    const params = useParams();

    // Filter out mountain points if mountains layer is showing
    const mountainsLayerActive = params.overlays.includes(mountains.id);

    // Extract location page coordinates if showing
    const isLocationPage = params.page?.startsWith('location/');
    const locationMatch = isLocationPage ? params.page?.match(/^location\/([-\d.]+)\/([-\d.]+)/) : null;
    const pinnedLat = locationMatch ? parseFloat(locationMatch[1]) : null;
    const pinnedLon = locationMatch ? parseFloat(locationMatch[2]) : null;

    const points = allPoints.filter((p) => {
      if (!isVisible(p.tags)) return false;

      // Filter out mountain points if mountains layer is active
      if (mountainsLayerActive && p.tags.some((t) => mountainTagIds.has(t))) {
        return false;
      }

      // Filter out the pinned point
      if (pinnedLat !== null && pinnedLon !== null) {
        const [pLon, pLat] = p.coordinates;
        const tolerance = 0.0001; // ~10 meters
        if (Math.abs(pLat - pinnedLat) < tolerance && Math.abs(pLon - pinnedLon) < tolerance) {
          return false;
        }
      }

      return true;
    });

    useLayerHandler("click", "points-circle", (e) => {
      // Don't pin if this was a long press (which already pins the location)
      if (isRecentLongPress()) return;

      const feature = e.features?.[0];
      if (!feature) return;

      const name = feature.properties?.name;
      const coords = feature.geometry.coordinates;

      updateRoute({
        page: name
          ? `location/${coords[1]}/${coords[0]}/${encodeURIComponent(name)}`
          : `location/${coords[1]}/${coords[0]}`
      });
    });

    useLayerHandler("mouseenter", "points-circle", () => {
      map.getCanvas().style.cursor = "pointer";
    });

    useLayerHandler("mouseleave", "points-circle", () => {
      map.getCanvas().style.cursor = "";
    });

    const geojson: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: points.map((point) => ({
        type: "Feature",
        geometry: {
          type: "Point",
          coordinates: point.coordinates,
        },
        properties: {
          id: point.id,
          name: point.name ?? `Point ${point.id}`,
          description: point.description,
          color: point.color ?? "#3b82f6",
        },
      })),
    };

    // Update the source data when points or mountains layer state changes
    useEffect(() => {
      const source = map.getSource("points") as any;
      if (source && source.setData) {
        source.setData(geojson);
      }
    }, [allPoints, mountainsLayerActive, map, geojson]);

    if (points.length === 0) return null;

    return (
      <Source id="points" spec={{ type: "geojson", data: geojson }}>
        {/* Circle layer for the point markers */}
        <Layer
          layer={{
            id: "points-circle",
            type: "circle",
            source: "points",
            paint: {
              "circle-radius": {
                stops: [
                  [10, 4],
                  [13, 6],
                  [16, 8],
                ],
              },
              "circle-color": ["get", "color"],
              "circle-stroke-width": 2,
              "circle-stroke-color": "#ffffff",
            },
          }}
        />
        {/* Label layer for point names */}
        <Layer
          layer={{
            id: "points-label",
            type: "symbol",
            source: "points",
            minzoom: 12,
            layout: {
              "text-field": ["get", "name"],
              "text-font": ["Open Sans Regular"],
              "text-size": 12,
              "text-offset": [0, 1.5],
              "text-anchor": "top",
            },
            paint: {
              "text-color": ["get", "color"],
              "text-halo-color": "#ffffff",
              "text-halo-width": 2,
            },
          }}
        />
      </Source>
    );
  },
} as OverlayDefinition;
