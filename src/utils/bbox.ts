/** [west, south, east, north] in degrees. */
export type Bbox = [number, number, number, number]

/** Bounding box of a list of [lng, lat] coordinates, or null when there are none. A plain loop
 * rather than Math.min(...coords): a long GPX track can have enough points to blow the argument
 * limit of a spread call. */
export function coordsBbox(coords: Iterable<GeoJSON.Position>): Bbox | null {
    let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity]
    for (const [x, y] of coords) {
        if (x < west) west = x
        if (x > east) east = x
        if (y < south) south = y
        if (y > north) north = y
    }
    return west === Infinity ? null : [west, south, east, north]
}

function* positions(geometry: GeoJSON.Geometry): Generator<GeoJSON.Position> {
    switch (geometry.type) {
        case 'Point': yield geometry.coordinates; break
        case 'MultiPoint':
        case 'LineString': yield* geometry.coordinates; break
        case 'MultiLineString':
        case 'Polygon': for (const line of geometry.coordinates) yield* line; break
        case 'MultiPolygon': for (const polygon of geometry.coordinates) for (const ring of polygon) yield* ring; break
        case 'GeometryCollection': for (const g of geometry.geometries) yield* positions(g); break
    }
}

/** Bounding box of any GeoJSON geometry - a degenerate (zero-area) box for a Point. */
export function geometryBbox(geometry: GeoJSON.Geometry): Bbox | null {
    return coordsBbox(positions(geometry))
}

/** True if bbox A fully contains bbox B */
export function bboxContains([aW, aS, aE, aN]: Bbox, [bW, bS, bE, bN]: Bbox) {
    return aW <= bW && aE >= bE && aS <= bS && aN >= bN
}

/** True if two bboxes overlap at all (not just one fully containing the other). */
export function bboxesOverlap([aW, aS, aE, aN]: Bbox, [bW, bS, bE, bN]: Bbox) {
    return aW < bE && aE > bW && aS < bN && aN > bS
}

/** Bounding box of a (non-empty) polygon ring, e.g. a download area. */
export const polygonBbox = (polygon: [number, number][]): Bbox => coordsBbox(polygon) ?? [0, 0, 0, 0]
