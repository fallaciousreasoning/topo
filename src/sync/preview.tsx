/**
 * Previewing a share link (#share=..., view or edit): the items are fetched and decrypted, drawn on the map in
 * a temporary layer and zoomed to, without saving anything. "Add to my map" subscribes as usual.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { GeoJSONSource, LngLatBoundsLike } from "maplibre-gl";
import { useMap } from "../map/Map";
import Source from "../map/Source";
import Layer from "../map/Layer";
import { buildFullCoordinates } from "../tracks/trackUtils";
import { useParams } from "../routing/router";
import { SyncHttpError } from "./api";
import type { Peeked } from "./engine";
import type { ShareLink } from "./links";
import { syncEngine } from "./index";

export type PreviewState =
  | { status: "loading"; link: ShareLink; token: number }
  | { status: "ready"; link: ShareLink; token: number; data: Peeked }
  | { status: "error"; link: ShareLink; token: number; error: string };

const STORAGE_KEY = "sync.preview";
let state: PreviewState | null = null;
let token = 0;
const listeners = new Set<() => void>();

function set(next: PreviewState | null) {
  state = next;
  listeners.forEach((l) => l());
}

export function openPreview(link: ShareLink) {
  const mine = ++token;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(link)); // survives a reload, never the URL
  } catch {}
  set({ status: "loading", link, token: mine });
  syncEngine
    .peek(link)
    .then((data) => {
      if (token !== mine) return;
      if (data.tracks.length + data.points.length === 0) {
        set({ status: "error", link, token: mine, error: "There's nothing in this link any more." });
      } else set({ status: "ready", link, token: mine, data });
    })
    .catch((e) => {
      if (token !== mine) return;
      const error =
        e instanceof SyncHttpError && e.status === 404
          ? "This link doesn't work any more. It may have been deleted, or its links replaced."
          : `Couldn't load it: ${(e as Error).message}`;
      set({ status: "error", link, token: mine, error });
    });
}

export function closePreview() {
  token++;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {}
  set(null);
}

/** The current preview; resumes one from sessionStorage after a reload. */
export function usePreview() {
  const [value, setValue] = useState(state);
  useEffect(() => {
    const l = () => setValue(state);
    listeners.add(l);
    if (!state) {
      try {
        const saved = sessionStorage.getItem(STORAGE_KEY);
        if (saved) openPreview(JSON.parse(saved));
      } catch {}
    }
    return () => void listeners.delete(l);
  }, []);
  return value;
}

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function previewGeoJSON(data: Peeked | undefined): GeoJSON.FeatureCollection {
  if (!data) return EMPTY;
  return {
    type: "FeatureCollection",
    features: [
      ...data.tracks
        .filter((t) => t.coordinates.length >= 2)
        .map((t) => ({
          type: "Feature" as const,
          geometry: { type: "LineString" as const, coordinates: buildFullCoordinates(t) },
          properties: { color: t.color ?? "#3b82f6", name: t.name ?? "" },
        })),
      ...data.points.map((p) => ({
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: p.coordinates },
        properties: { color: p.color ?? "#3b82f6", name: p.name ?? "" },
      })),
    ],
  };
}

export function previewBounds(data: Peeked): LngLatBoundsLike | null {
  const coords = [...data.tracks.flatMap((t) => buildFullCoordinates(t)), ...data.points.map((p) => p.coordinates)];
  if (coords.length === 0) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lng, lat] of coords) {
    w = Math.min(w, lng); e = Math.max(e, lng); s = Math.min(s, lat); n = Math.max(n, lat);
  }
  return [w, s, e, n];
}

/** Zooms the map to the preview. A single point gets a sensible zoom rather than a max zoom-in. */
export function useFocusPreview() {
  const { map } = useMap();
  return (data: Peeked) => {
    const bounds = previewBounds(data);
    if (!bounds) return;
    map.fitBounds(bounds, { padding: 80, maxZoom: 14, duration: 800 });
  };
}

/** The temporary map layer. Always mounted; empty unless a preview is open. */
export function PreviewLayer() {
  const { map } = useMap();
  const preview = usePreview();
  const focus = useFocusPreview();
  const focused = useRef(-1);
  // Only drawn while the preview page is open; navigating away hides it, coming back shows it.
  const onPage = useParams().page === "preview";
  const data = onPage && preview?.status === "ready" ? preview.data : undefined;
  const geojson = useMemo(() => previewGeoJSON(data), [data]);

  useEffect(() => {
    (map.getSource("share-preview") as GeoJSONSource | undefined)?.setData(geojson);
    if (onPage && preview?.status === "ready" && focused.current !== preview.token) {
      focused.current = preview.token;
      focus(preview.data);
    }
  }, [map, geojson, preview, onPage]);

  return (
    <Source id="share-preview" spec={{ type: "geojson", data: EMPTY }}>
      <Layer
        layer={{
          id: "share-preview-casing",
          type: "line",
          source: "share-preview",
          filter: ["==", ["geometry-type"], "LineString"],
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#ffffff", "line-width": 8, "line-opacity": 0.9 },
        }}
      />
      <Layer
        layer={{
          id: "share-preview-line",
          type: "line",
          source: "share-preview",
          filter: ["==", ["geometry-type"], "LineString"],
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": ["get", "color"], "line-width": 4 },
        }}
      />
      <Layer
        layer={{
          id: "share-preview-point",
          type: "circle",
          source: "share-preview",
          filter: ["==", ["geometry-type"], "Point"],
          paint: {
            "circle-radius": 8,
            "circle-color": ["get", "color"],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 3,
          },
        }}
      />
    </Source>
  );
}
