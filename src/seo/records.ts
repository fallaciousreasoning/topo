/**
 * Shapes of the files scripts/build-seo.ts writes to dist/seo/, read by
 * api/place.ts (to render pages) and src/seo/boot.ts (to turn a /place URL
 * into the app's hash route when the page came from the service worker's
 * cached shell instead).
 */
import { detailPath, locationRoute, PlaceKind, peakLabel } from './urls'

interface BaseDetail {
    name: string
    lat: number
    lon: number
    /** URL path of the canonical page for this feature, when it isn't this one
     * (a gazetteer peak that's the same mountain as a climbnz page). */
    canonical?: string
    /** Listed in the sitemap and offered as a "nearby" link. Thin or out-of-area
     * entries still render (so links work) but aren't promoted. */
    indexed: boolean
}

export interface HutDetail extends BaseDetail {
    kind: 'hut'
    id: string
    category?: string
    bunks?: number
    region?: string
    area?: string
    elevation?: number
    status?: string
    bookable?: boolean
    access?: string
    introduction?: string
    /** Hut Bagger's history/notes text. */
    notes?: string
    waterSource?: string
    image?: string
    facilities?: string[]
    docUrl?: string
    hutbaggerUrl?: string
    topo50?: string
}

export interface MountainDetail extends BaseDetail {
    kind: 'mountain'
    id: string
    elevation?: number
    description?: string
    access?: string
    routes: { name: string, grade?: string, length?: string, description?: string, ascent?: string, url?: string }[]
    climbnzUrl: string
}

export interface PlaceDetail extends BaseDetail {
    kind: 'place'
    id: string
    type: string
    status?: string
    district?: string
    description?: string
    origin?: string
    /** The feature's other current names (alternative / te reo / dual). */
    altNames?: string[]
    /** Names it used to go by (LINZ "Replaced" / "Discontinued"). */
    formerNames?: string[]
}

export type Detail = HutDetail | MountainDetail | PlaceDetail

/** One shard file: id -> detail. Huts also map their hutbagger slug to the
 * DOC id via `aliases`, so either form of the URL resolves. */
export interface DetailShard {
    items: Record<string, Detail>
    aliases?: Record<string, string>
}

/** dist/seo/index.json - every indexed feature, for "nearby" links and the
 * nearest-locality line. Rows are [kind, id, name, type, lat, lon], plus the
 * feature's other names when it has any (src/seo/placeLink.ts matches on them). */
export type IndexRow = [PlaceKind, string, string, string, number, number, string[]?]

export const LOCALITY_TYPES = new Set(['locality', 'town', 'village', 'city', 'suburb'])

export const zoomFor = (detail: Detail) => {
    if (detail.kind !== 'place') return 14
    switch (detail.type) {
        case 'national park':
        case 'conservation park':
        case 'forest':
        case 'range':
        case 'island':
        case 'lake':
        case 'city':
        case 'town':
        case 'stream':
            return 12
        default:
            return 14
    }
}

/** The label LocationSection is opened with - for a mountain, the same
 * "Name (1234m)" the overlay click produces. */
export const routeLabel = (detail: Detail) =>
    detail.kind === 'mountain' ? peakLabel(detail.name, detail.elevation) : detail.name

export const routeFor = (detail: Detail) =>
    locationRoute(detail.lat, detail.lon, routeLabel(detail), zoomFor(detail))

/** Finds a feature in the detail shards, following a hut's hutbagger-slug alias. */
export const lookupDetail = async (
    fetchShard: (path: string) => Promise<DetailShard>,
    kind: PlaceKind,
    id: string,
): Promise<Detail | null> => {
    const shard = await fetchShard(detailPath(kind, id))
    if (shard.items[id]) return shard.items[id]
    const alias = shard.aliases?.[id]
    if (!alias) return null
    const target = await fetchShard(detailPath(kind, alias))
    return target.items[alias] ?? null
}

export const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** DOC categories are mostly bare adjectives ("Serviced", "Standard") - make them read as a noun. */
export const hutCategory = (category?: string) => {
    if (!category) return 'Hut'
    return /hut|shelter|biv|lodge|camp|bunkroom|house|cottage/i.test(category) ? category : `${category} hut`
}

export const placeTypeLabel = (type: string, name: string) =>
    type === 'stream' && / River$/.test(name) ? 'River' : capitalise(type)

export const typeLabel = (detail: Detail) => {
    if (detail.kind === 'hut') return hutCategory(detail.category)
    if (detail.kind === 'mountain') return 'Mountain'
    return placeTypeLabel(detail.type, detail.name)
}
