/**
 * Shared by the client (src/seo/boot.ts), the build step (scripts/build-seo.ts)
 * and the page renderer (api/place.ts): how a hut / mountain / gazetteer place
 * maps to its real, indexable URL, and how that URL maps back to the app's
 * hash route.
 *
 * Every id is the source's own:
 *   /place/hut/100062554/woolshed-creek-hut   DOC assetId (+ readable slug)
 *   /place/hut/shutes-hut                     hutbagger slug (huts DOC doesn't list)
 *   /place/mountain/nz/si/.../red-hill        climbnz page path (already readable)
 *   /place/5087/mount-richards                LINZ gazetteer name_id (+ slug)
 *
 * Trailing slugs are cosmetic - lookups go by id alone, and a wrong/missing
 * slug redirects to the canonical URL. The kind segment is there because the
 * id spaces collide (DOC asset ids and LINZ name ids are both plain integers).
 */

export const SITE_ORIGIN = 'https://topos.nz'

export type PlaceKind = 'hut' | 'mountain' | 'place'

export interface PlaceRef {
    kind: PlaceKind
    id: string
    /** Whatever followed the id in the requested path, if anything. */
    slug?: string
}

export const slugify = (name: string) =>
    name
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '') // ā -> a
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')

const HUTBAGGER_PREFIX = 'https://hutbagger.co.nz/huts/'
const CLIMBNZ_PREFIX = 'https://climbnz.org.nz/'

export const hutbaggerSlug = (hutbaggerUrl?: string) =>
    hutbaggerUrl?.startsWith(HUTBAGGER_PREFIX) ? hutbaggerUrl.slice(HUTBAGGER_PREFIX.length) : undefined

/** DOC asset id when DOC lists the hut (stable government id), otherwise the hutbagger slug. */
export const hutId = (hut: { assetId?: number, hutbaggerUrl?: string }) =>
    hut.assetId !== undefined ? String(hut.assetId) : hutbaggerSlug(hut.hutbaggerUrl)

export const mountainId = (link: string) =>
    link.startsWith(CLIMBNZ_PREFIX) ? link.slice(CLIMBNZ_PREFIX.length).replace(/\/+$/, '') : undefined

export const placePath = (kind: PlaceKind, id: string, name: string) => {
    switch (kind) {
        case 'hut':
            // hutbagger slugs are already the name - don't repeat it.
            return /^\d+$/.test(id) ? `/place/hut/${id}/${slugify(name)}` : `/place/hut/${id}`
        case 'mountain':
            return `/place/mountain/${id}`
        case 'place':
            return `/place/${id}/${slugify(name)}`
    }
}

export const placeUrl = (kind: PlaceKind, id: string, name: string) => SITE_ORIGIN + placePath(kind, id, name)

const SEGMENT = /^[a-z0-9-]+$/

export const parsePlacePath = (pathname: string): PlaceRef | null => {
    const parts = pathname.replace(/^\/+|\/+$/g, '').split('/')
    if (parts[0] !== 'place') return null
    if (!parts.slice(1).every(p => SEGMENT.test(p))) return null

    if (parts[1] === 'hut' && parts.length >= 3 && parts.length <= 4) {
        return { kind: 'hut', id: parts[2], slug: parts[3] }
    }
    if (parts[1] === 'mountain' && parts.length >= 3) {
        return { kind: 'mountain', id: parts.slice(2).join('/') }
    }
    if (/^\d+$/.test(parts[1] ?? '') && parts.length <= 3) {
        return { kind: 'place', id: parts[1], slug: parts[2] }
    }
    return null
}

/** Shards for the per-kind detail files (dist/seo/detail/<kind>-<n>.json). */
export const SHARD_COUNTS: Record<PlaceKind, number> = { hut: 16, mountain: 16, place: 128 }

/** FNV-1a - only needs to be stable between the build step and readers. */
export const shardOf = (kind: PlaceKind, id: string) => {
    let hash = 0x811c9dc5
    for (let i = 0; i < id.length; i++) {
        hash ^= id.charCodeAt(i)
        hash = Math.imul(hash, 0x01000193)
    }
    return (hash >>> 0) % SHARD_COUNTS[kind]
}

export const detailPath = (kind: PlaceKind, id: string) => `/seo/detail/${kind}-${shardOf(kind, id)}.json`

/** Same "(1234m)" label the mountains overlay uses when a peak is clicked. */
export const peakLabel = (name: string, elevation?: number) =>
    elevation && elevation > 0 ? `${name} (${elevation}m)` : name

/** The hash route (without '#') that opens this location in the app - the same
 * `page=location/...` route clicking it on the map produces. */
export const locationRoute = (lat: number, lon: number, label: string, zoom = 14) => {
    const params = new URLSearchParams()
    params.set('lat', String(lat))
    params.set('lon', String(lon))
    params.set('zoom', String(zoom))
    params.set('page', `location/${lat}/${lon}/${encodeURIComponent(label)}`)
    return params.toString()
}
