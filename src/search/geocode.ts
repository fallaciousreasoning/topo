import { convertNZMGReferenceToLatLng, convertTopo50ReferenceToLatLng } from '../utils/mapReference';
import { getPlaces } from './places';
import type { Place } from './place';
import { pointToPlace } from './nearest';
import db from '../caches/indexeddb';
import { bestMatches, matchesAll, queryParts } from './textMatch';
import { buildFullCoordinates } from '../tracks/trackUtils';
import { getLineMidpoint } from '../utils/distance';
import { coordsBbox } from '../utils/bbox';
import { descriptionText } from '../utils/description';
import { trackPage } from "../routing/routes";
import { pointName, trackName } from "../tracks/itemDisplay";

const searchNzPlaces = async (query: string, maxResults = 100): Promise<Place[]> => {
    const lowerQueryParts = queryParts(query)
    if (!lowerQueryParts.length) return []

    // Best matches first - not just the first ones in the data, or "aoraki" could list a dozen
    // places that merely contain the word ahead of Aoraki itself.
    return bestMatches(await getPlaces(), lowerQueryParts, p => p.name, maxResults)
}

const searchMapReferences = async (query: string): Promise<Place[]> => {
    // Try Topo50 (NZTM) first, then NZMG
    const ref = convertTopo50ReferenceToLatLng(query) ?? convertNZMGReferenceToLatLng(query)
    return [ref].filter(r => r).map(([lat, lon]) => ({
        name: query,
        lat,
        lon,
        type: 'map-ref'
    }))
}

// The user's own points and tracks. Matched on name and description (each query word can
// match either). Points open their map view (which has the edit button); tracks open their page.
const searchPoints = async (query: string, maxResults = 100): Promise<Place[]> => {
    const parts = queryParts(query)
    if (!parts.length) return []

    const points = await db.getPoints()

    const results: Place[] = []
    for (const point of points) {
        if (!matchesAll(parts, [pointName(point), point.description && descriptionText(point.description)])) continue

        results.push(pointToPlace(point))
        if (results.length >= maxResults) break
    }
    return results
}

const searchTracks = async (query: string, maxResults = 100): Promise<Place[]> => {
    const parts = queryParts(query)
    if (!parts.length) return []

    const tracks = await db.getTracks()

    const results: Place[] = []
    for (const track of tracks) {
        const name = trackName(track)
        if (!matchesAll(parts, [name, track.description && descriptionText(track.description)])) continue

        const coords = buildFullCoordinates(track)
        if (!coords.length) continue
        const [west, south, east, north] = coordsBbox(coords)!
        const [lon, lat] = getLineMidpoint(coords)

        results.push({
            name,
            lat,
            lon,
            type: 'track',
            // Fit the whole track on selection (see SearchSection), not just its midpoint.
            bbox: [west, south, east, north],
            page: trackPage(track.id!),
        })
        if (results.length >= maxResults) break
    }
    return results
}

// Each source already caps itself at 100, but combined (points + NZ places +
// map references) that can still add up to several hundred rows - cap the
// combined list too, so SearchSection isn't rendering an enormous list for a
// broad query.
const MAX_RESULTS = 100

export default async (query: string, sources = [searchPoints, searchTracks, searchNzPlaces, searchMapReferences]): Promise<Place[]> => {
    const results = await Promise.all(sources.map(s => s(query)));
    return results.reduce((prev, next) => [...prev, ...next], []).slice(0, MAX_RESULTS)
}
