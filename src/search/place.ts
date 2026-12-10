// Places: anything with a name and a position that search results and "what's here?" lookups can
// point at. Pure - the loading lives in places.ts.

import { getDistance, getLineMidpoint } from "../utils/distance";
import { geometryBbox } from "../utils/bbox";

export interface Place {
    name: string,
    lat: number,
    lon: number,
    type: string,
    /** climbnz link of a mountain from getMountains (its key there). */
    href?: string,
    /** [west, south, east, north] - present when the place has real line/polygon
     * geometry (not just a point), so selecting it can fit the map to its
     * actual extent instead of just flying to a single coordinate. */
    bbox?: [number, number, number, number],
    /** Real line/polygon geometry, when available - lets closestPlace (see
     * src/search/nearest.ts) measure distance to the actual shape (0 if
     * inside a polygon) rather than only ever to lat/lon, which is just a
     * bbox centre for these and can be well outside the real shape for an
     * irregular one. */
    geometry?: GeoJSON.Geometry,
    /** Route page to open on selection instead of a plain location page - set for the
     * user's own tracks (`track/<id>`). */
    page?: string,
}

/** Whether a place's bbox is a real extent (line/polygon), not just a
 * degenerate point-sized box. */
export const hasRealShape = (place: Place) => {
    if (!place.bbox) return false
    const [west, south, east, north] = place.bbox
    return west !== east || south !== north
}

const DUPLICATE_RADIUS_KM = 5

/**
 * The same real-world feature (a lake, a reserve, ...) often appears twice -
 * once as a plain point from the remote gazetteer index (placesUrl), and
 * once with real polygon/line geometry from a local overlay dataset (see
 * featuresToPlaces) - or, now that featuresToPlaces also feeds
 * OSM-sourced point-only data (localities.json), twice as a plain point from
 * two different sources with no shape at all (e.g. "Lismore" from both
 * placesUrl and OSM). Left alone, both show up as identically-named search
 * results, and picking the wrong one silently loses the "zoom to fit"
 * behaviour in SearchSection.tsx (it has no bbox to fit to). Collapse
 * same-named, nearby places down to whichever has real shape data - or, if
 * none of them do, down to just the first one.
 *
 * Grouping by exact name first (cheap, via a Map) keeps this to a handful of
 * comparisons per name rather than comparing all ~70k places pairwise - two
 * different real-world features sharing an exact name (e.g. two distinct
 * "Black Peak"s) are common, so proximity still needs to be checked within
 * each name group rather than just collapsing every match.
 */
export const dedupeByShape = (places: Place[]): Place[] => {
    const byName = new Map<string, Place[]>()
    for (const place of places) {
        const group = byName.get(place.name)
        if (group) group.push(place)
        else byName.set(place.name, [place])
    }

    const result: Place[] = []
    for (const group of byName.values()) {
        if (group.length === 1) {
            result.push(...group)
            continue
        }
        const shaped = group.filter(hasRealShape)
        result.push(...shaped)

        const unshaped = group.filter(place => {
            if (hasRealShape(place)) return false
            return !shaped.some(s => getDistance(
                place.lat, place.lon, s.lat, s.lon,
            ) < DUPLICATE_RADIUS_KM)
        })
        // None of these have shape data to prefer between - same
        // nearby-and-same-name collapse as above, just against each other
        // instead of against `shaped`, keeping whichever was encountered first.
        const keptUnshaped: Place[] = []
        for (const place of unshaped) {
            const isDuplicate = keptUnshaped.some(k => getDistance(
                place.lat, place.lon, k.lat, k.lon,
            ) < DUPLICATE_RADIUS_KM)
            if (!isDuplicate) keptUnshaped.push(place)
        }
        result.push(...keptUnshaped)
    }
    return result
}

/** A named-feature dataset's features as Places, using each feature's real geometry for its bbox
 * rather than treating it as a bare point - so e.g. selecting "Fiordland National Park" or "Lake
 * Taupō" fits the map to its actual shape instead of just recentring on a coordinate. Features
 * with no name are skipped. */
export const featuresToPlaces = (features: GeoJSON.Feature[]): Place[] => features
    .filter(f => f.properties?.name)
    .map(f => {
        const [west, south, east, north] = geometryBbox(f.geometry) ?? [0, 0, 0, 0]
        // A bbox centre can land well off a bent/hooked line (a ridge
        // doubling back on itself, say) - use the point actually halfway
        // along the line's length instead, so the pin sits on the line.
        const [lon, lat] = f.geometry.type === 'LineString'
            ? getLineMidpoint(f.geometry.coordinates as [number, number][])
            : [(west + east) / 2, (south + north) / 2]
        return {
            name: f.properties!.name,
            lat,
            lon,
            type: f.properties!.type ?? 'place',
            bbox: [west, south, east, north],
            geometry: f.geometry,
        }
    })
