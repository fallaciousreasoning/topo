import { convertNZMGReferenceToLatLng, convertTopo50ReferenceToLatLng } from '../utils/mapReference';
import { getPlaces, type Place } from './places';
import db from '../caches/indexeddb';
import { matchRank, matchesAll, queryParts } from './textMatch';
import { buildFullCoordinates } from '../tracks/trackUtils';
import { getLineMidpoint } from '../utils/distance';
import { descriptionText } from '../utils/description';

const searchNzPlaces = async (query: string, maxResults = 100): Promise<Place[]> => {
    const lowerQueryParts = queryParts(query)
    if (!lowerQueryParts.length) return []

    const places = await getPlaces()

    const results: Place[] = []
    for (const place of places) {
        const match = matchRank(lowerQueryParts, place.name)
        if (match === 0) continue

        results.push(place)
        if (results.length >= maxResults) break
    }
    return results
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
// match either), and opened on their own page rather than as a bare location.
const searchPoints = async (query: string, maxResults = 100): Promise<Place[]> => {
    const parts = queryParts(query)
    if (!parts.length) return []

    const points = await db.getPoints()

    const results: Place[] = []
    for (const point of points) {
        const name = point.name ?? `Untitled Point ${point.id}`
        if (!matchesAll(parts, [name, point.description && descriptionText(point.description)])) continue

        results.push({
            name,
            lat: point.coordinates[1].toString(),
            lon: point.coordinates[0].toString(),
            type: 'point',
            page: `point/${point.id}`,
        })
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
        const name = track.name ?? `Untitled Track ${track.id}`
        if (!matchesAll(parts, [name])) continue

        const coords = buildFullCoordinates(track)
        if (!coords.length) continue
        // A plain loop rather than Math.min(...coords): a long imported GPX track can have
        // enough points to blow the argument limit of a spread call.
        let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity]
        for (const [x, y] of coords) {
            if (x < west) west = x
            if (x > east) east = x
            if (y < south) south = y
            if (y > north) north = y
        }
        const [lon, lat] = getLineMidpoint(coords)

        results.push({
            name,
            lat: lat.toString(),
            lon: lon.toString(),
            type: 'track',
            // Fit the whole track on selection (see SearchSection), not just its midpoint.
            bbox: [west, south, east, north],
            page: `track/${track.id}`,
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
