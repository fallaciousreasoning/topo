/**
 * Finds the indexable /place URL (see src/seo/urls.ts) for something open in
 * LocationSection, so sharing a hut / mountain / named place hands out a link
 * with a real page and preview card rather than a bare #hash map link.
 *
 * Matches against dist/seo/index.json (scripts/build-seo.ts) by exact name and
 * proximity - the app's own place data mostly has no source ids (search
 * results come from search.topos.nz). climbnz mountains are exact: their
 * climbnz node id is the page id.
 */
import type { IndexRow } from './records'
import { PlaceKind, placePath } from './urls'

/** Same-named features further apart than this are taken to be different
 * places. Generous because the app may hold a shape's bbox centre while the
 * index has the gazetteer point (a lake, say). */
const MATCH_KM = 5

let indexPromise: Promise<IndexRow[]> | undefined
const getIndex = () => {
    indexPromise ??= fetch('/seo/index.json')
        .then(r => {
            if (!r.ok) throw new Error(`seo index: ${r.status}`)
            return r.json() as Promise<IndexRow[]>
        })
        .catch(e => {
            indexPromise = undefined
            throw e
        })
    return indexPromise
}

const toRad = (d: number) => d * Math.PI / 180
const distanceKm = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const dLat = toRad(lat2 - lat1)
    const dLon = toRad(lon2 - lon1)
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
    return 6371 * 2 * Math.asin(Math.sqrt(a))
}

export const findPlaceUrl = async (place: {
    name: string,
    lat: number,
    lon: number,
    /** climbnz node id, when this is a climbnz mountain (Mountain.nid). */
    climbnzNid?: number,
    /** Prefer matches of this kind (e.g. 'hut' when the place is a hut). */
    kind?: PlaceKind,
}): Promise<string | null> => {
    // Labels from the mountains overlay carry a "(1234m)" suffix.
    const name = place.name.replace(/\s*\(\d+m\)\s*$/, '').trim()
    if (!name) return null

    if (place.climbnzNid !== undefined) return location.origin + placePath('mountain', String(place.climbnzNid), name)

    const rows = await getIndex().catch(() => null)
    if (!rows) return null

    let best: { row: IndexRow, km: number, preferred: boolean } | undefined
    for (const row of rows) {
        if (row[2] !== name && !row[6]?.includes(name)) continue
        const km = distanceKm(place.lat, place.lon, row[4], row[5])
        if (km > MATCH_KM) continue
        const preferred = !place.kind || row[0] === place.kind
        if (!best || (preferred && !best.preferred) || (preferred === best.preferred && km < best.km)) {
            best = { row, km, preferred }
        }
    }
    return best ? location.origin + placePath(best.row[0], best.row[1], best.row[2]) : null
}
