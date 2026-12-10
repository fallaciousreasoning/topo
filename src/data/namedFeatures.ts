// The named-feature datasets in public/data (see public/data/README.md): each one is drawn by a
// layer in src/layers (all toggled together as "Place Names", see placeNames.tsx) and, when
// `search` says so, is also a source of search results and "what's here?" lookups (see
// src/search/places.ts). Adding a dataset: add it here, then add a layer to draw it.

import { cachedJson } from "./json"

export interface NamedFeatureDataset {
    url: string
    /** Whether its features are search results/lookups. A function picks which features are. */
    search: boolean | ((feature: GeoJSON.Feature) => boolean)
}

// Order matters for search: earlier datasets win ties in results, and among same-named nearby
// points (see dedupeByShape in src/search/place.ts).
export const namedFeatureDatasets = {
    protectedAreas: { url: '/data/protectedAreas.json', search: true },
    waterFeatures: { url: '/data/waterFeatures.json', search: true },
    landforms: { url: '/data/landforms.json', search: true },
    geologicalFeatures: { url: '/data/geologicalFeatures.json', search: true },
    glaciers: { url: '/data/glaciers.json', search: true },
    ridges: { url: '/data/ridges.json', search: true },
    // The search index (search.topos.nz) already carries the ~3500 gazetteer localities (small
    // settlements etc) - only add the OSM-sourced ones, or each of those would show up twice.
    // This is what makes community-mapped-only names (e.g. "Mount Potts Ski Field", a heli-ski
    // area with no NZGB Gazetteer entry) searchable at all.
    localities: { url: '/data/localities.json', search: f => f.properties?.source === 'osm' },
    valleys: { url: '/data/valleys.json', search: false },
    waterways: { url: '/data/waterways.json', search: false },
} satisfies Record<string, NamedFeatureDataset>

export type NamedFeatureDatasetId = keyof typeof namedFeatureDatasets

export const loadNamedFeatures = (id: NamedFeatureDatasetId) =>
    cachedJson<GeoJSON.FeatureCollection>(namedFeatureDatasets[id].url)
