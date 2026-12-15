import { getHuts } from "../data/huts";
import { loadMountains } from "../data/mountains";
import { withTimeout } from "../utils/timeout";
import { cachedJson } from "../data/json";
import { loadNamedFeatures, namedFeatureDatasets, type NamedFeatureDatasetId } from "../data/namedFeatures";
import db from "../caches/indexeddb";
import { dedupeByShape, featuresToPlaces, type Place } from "./place";
import { closestPlace, pointToPlace } from "./nearest";

const placesUrl = 'https://search.topos.nz/data/min_excluded_places.json'

const searchableDatasets = () => Object.entries(namedFeatureDatasets)
    .filter(([, dataset]) => dataset.search)
    .map(([id, dataset]) => async () => {
        const data = await loadNamedFeatures(id as NamedFeatureDatasetId)
        const filter = typeof dataset.search === 'function' ? dataset.search : () => true
        return featuresToPlaces(data.features.filter(filter))
    })

let placesPromise: Promise<Place[]> | undefined;

// Each source fails independently - offline, any one dataset missing from the service worker's
// cache used to reject the whole Promise.all, so every place lookup (e.g. tapping a peak for its
// route info) silently came back empty, even though the rest of the data was available.
const makePlacesPromise = async (sources: (() => Promise<Place[]>)[]) => {
    let anyFailed = false
    const results = await Promise.all(sources.map(s => s().catch(err => {
        console.warn('[getPlaces] source failed to load:', err)
        anyFailed = true
        return [] as Place[]
    })))
    // Don't memoize a partial result - retry the missing sources on the next lookup (e.g. once
    // back online) instead of being stuck without them for the rest of the session.
    if (anyFailed) placesPromise = undefined
    return dedupeByShape(results.flat())
}

export const getPlaces = () => {
    if (!placesPromise) {
        placesPromise = makePlacesPromise([
            () => getHuts().then(huts => huts.map((h): Place => ({ name: h.name, lat: h.lat, lon: h.lon, type: 'hut' }))),
            // loadMountains, not getMountains: a failed load must count as failed here, or the
            // place list would be memoized without any peaks for the rest of the session.
            () => loadMountains().then(mountains => Object.entries(mountains)
                .filter(([, m]) => m.latlng?.length && m.name)
                .map(([href, m]): Place => ({ name: m.name, lat: m.latlng![0], lon: m.latlng![1], type: 'peak', href }))),
            () => cachedJson<Place[]>(placesUrl),
            // The named-feature datasets with real line/polygon geometry (see
            // src/data/namedFeatures.ts) - not otherwise searchable at all.
            ...searchableDatasets(),
            // Note: NZ Land District region polygons (public/data/regions.json,
            // scripts/update_regions.py) deliberately aren't a source here - a
            // whole region is far too coarse to be a "place" in its own right
            // (a search result for it, or a long-press match), so it's kept
            // out of this general places pool entirely. See
            // src/search/regions.ts's findContainingRegion for the one thing
            // it's actually used for: annotating another place with the
            // region it falls within.
        ])
    }
    return placesPromise
}

/**
 * Finds a place purely by exact name, ignoring location entirely - unlike
 * closestPlace's proximity search (see src/search/nearest.ts), which is
 * unreliable for a large, irregular polygon: a dogleg lake's bbox centre
 * (used as its lat/lon - see featuresToPlaces) can be several km from its
 * own shoreline (Lake Wānaka's is ~1.9km outside it, Lake Ōhau's ~3km), well
 * past closestPlace's 100m threshold. Used specifically to recover a known
 * feature's real geometry (for SelectedShapeHighlight) once its name is
 * already known, not for identifying what's nearby in the first place.
 */
export const findPlaceByExactName = async (name: string): Promise<Place | undefined> => {
    const places = await getPlaces()
    return places.find(p => p.name === name)
}

/** The saved point or place within 100m of lat/lon, preferring saved points. */
export const findPlace = async (lat: number, lon: number) => {
    // Time-limited: IndexedDB can hang while another instance of the app blocks it (see withTimeout).
    const points = await withTimeout(db.getPoints(), 5000, [])
    const closestSavedPoint = closestPlace(lat, lon, points.map(pointToPlace), 0.1)
    if (closestSavedPoint) return closestSavedPoint

    return closestPlace(lat, lon, await getPlaces(), 0.1)
}
