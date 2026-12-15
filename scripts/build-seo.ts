/**
 * Post-build step (runs after `vite build`, see package.json): writes the data
 * the server-rendered /place pages need, plus the sitemap.
 *
 *   dist/seo/detail/<kind>-<n>.json  per-feature details, sharded by id
 *                                    (src/seo/urls.ts shardOf) so the page
 *                                    function only ever fetches one small file
 *   dist/seo/index.json              every indexed feature as a compact row,
 *                                    for "nearby" links
 *   dist/sitemap.xml                 sitemap index -> sitemap-<kind>[-n].xml
 *   dist/robots.txt
 *
 * With --dev, writes the same files into public/ instead (all gitignored), so
 * the Vite dev server (and so `vercel dev`) serves them - see `npm run dev:vercel`.
 *
 * Inputs: public/data/huts.json, public/data/places.json,
 * data/seo/places-text.json.gz (scripts/update_places.py) and the climbnz
 * mountains dataset (fetched, same URL the app uses).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { Hut } from '../src/data/huts'
import type { Mountain } from '../src/data/mountains'
import { DetailShard, Detail, HutDetail, IndexRow, LOCALITY_TYPES, MountainDetail, PlaceDetail } from '../src/seo/records'
import { hutbaggerSlug, hutId, PlaceKind, placePath, placeUrl, SHARD_COUNTS, shardOf } from '../src/seo/urls'

// Run from the repo root (npm scripts always are).
const ROOT = process.cwd()
const DEV = process.argv.includes('--dev')
const DIST = join(ROOT, DEV ? 'public' : 'dist')
const MOUNTAINS_URL = 'https://raw.githubusercontent.com/fallaciousreasoning/nz-mountains/main/mountains.json'

/** Max URLs per sitemap file is 50k - stay well under. */
const SITEMAP_CHUNK = 40_000

/** Gazetteer types worth a page of their own. Streams are 17k mostly-unnamed-
 * in-practice creeks - only named rivers get in (see isIndexedPlace). Marine,
 * administrative and infrastructure types (seamount, railway line, local
 * authority, ...) are left out entirely. */
const INDEXED_PLACE_TYPES = new Set([
    'peak', 'saddle', 'pass', 'ridge', 'range', 'spur', 'knoll', 'cliff', 'rock', 'pinnacle', 'crater', 'volcano',
    'caldera', 'escarpment', 'scarp', 'plateau', 'basin', 'valley', 'canyon', 'gap', 'flat', 'terrace', 'clearing',
    'glacier', 'ice feature', 'lake', 'pool', 'waterfall', 'spring', 'wetland', 'ramsar wetland', 'estuary', 'ford',
    'bay', 'beach', 'point', 'cape', 'peninsula', 'spit', 'island', 'cave', 'forest', 'bush',
    'national park', 'conservation park', 'scenic reserve', 'recreation reserve', 'historic reserve',
    'scientific reserve', 'nature reserve', 'ecological area', 'wilderness area', 'marine reserve',
    'historic site', 'trig station',
    'locality', 'town', 'village', 'city',
])

/** Mainland + Stewart Island + Chathams. Subantarctic islands, the
 * Kermadecs and Ross Dependency entries render but aren't indexed - the map
 * has little to show there. */
const inNZ = (lat: number, lon: number) =>
    (lat <= -34 && lat >= -47.5 && lon >= 166 && lon <= 179) ||
    (lat <= -43.5 && lat >= -44.5 && lon >= -177 && lon <= -176)

/** Within this distance a gazetteer peak is taken to be the same mountain as a climbnz page. */
const SAME_PEAK_KM = 0.3

const toRad = (d: number) => d * Math.PI / 180
const distanceKm = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const dLat = toRad(lat2 - lat1)
    const dLon = toRad(lon2 - lon1)
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
    return 6371 * 2 * Math.asin(Math.sqrt(a))
}

const round = (n: number, dp = 6) => Math.round(n * 10 ** dp) / 10 ** dp

interface PlaceRecord { name: string, lat: number, lon: number, type: string, id: number, featId: number }
interface PlaceText { status?: string, district?: string, description?: string, origin?: string }

const readJson = async <T>(path: string): Promise<T> => JSON.parse(await readFile(path, 'utf8'))

const buildHuts = (huts: Hut[]) => {
    const details: HutDetail[] = []
    const aliases: [string, string][] = []
    for (const hut of huts) {
        const id = hutId(hut)
        if (!id) continue
        const lat = Number(hut.lat)
        const lon = Number(hut.lon)
        details.push({
            kind: 'hut',
            id,
            name: hut.name,
            lat: round(lat),
            lon: round(lon),
            indexed: inNZ(lat, lon),
            category: hut.hutCategory,
            bunks: hut.numberOfBunks,
            region: hut.region,
            area: hut.place,
            elevation: hut.elevationM,
            status: hut.status,
            bookable: hut.bookable,
            access: hut.proximityToRoadEnd,
            introduction: hut.introduction,
            notes: hut.hutbaggerNotes,
            waterSource: hut.hutbaggerWaterSource,
            image: hut.introductionThumbnail,
            facilities: hut.facilities ?? hut.hutbaggerAmenities,
            docUrl: hut.staticLink,
            hutbaggerUrl: hut.hutbaggerUrl,
            topo50: hut.topo50Ref,
        })
        const slug = hutbaggerSlug(hut.hutbaggerUrl)
        if (slug && slug !== id) aliases.push([slug, id])
    }
    return { details, aliases }
}

const buildMountains = (mountains: Record<string, Mountain>) => {
    const details: MountainDetail[] = []
    for (const mountain of Object.values(mountains)) {
        if (mountain.nid === undefined || mountain.nid === null || !mountain.latlng) continue
        const id = String(mountain.nid)
        const lat = Number(mountain.latlng[0])
        const lon = Number(mountain.latlng[1])
        if (isNaN(lat) || isNaN(lon)) continue
        const hasContent = mountain.routes.length > 0 || !!mountain.description
        // climbnz has plenty of "Pt 1426"-style placeholder entries with no
        // route info - not worth indexing on their own.
        const isPlaceholder = /^pt\.?\s*\d/i.test(mountain.name)
        details.push({
            kind: 'mountain',
            id,
            name: mountain.name,
            lat: round(lat),
            lon: round(lon),
            indexed: inNZ(lat, lon) && (hasContent || !isPlaceholder),
            elevation: parseInt(mountain.altitude) || undefined,
            description: mountain.description || undefined,
            access: mountain.access || undefined,
            routes: mountain.routes.map(r => ({
                name: r.name,
                grade: r.grade || undefined,
                length: r.length || undefined,
                description: r.description || undefined,
                ascent: r.ascent || undefined,
                url: r.link || undefined,
            })),
            climbnzUrl: mountain.link,
        })
    }
    return details
}

/** Simple lat/lon grid so the same-peak check isn't 9k x 1.7k comparisons. */
const makeGrid = <T extends { lat: number, lon: number }>(items: T[], cellDeg = 0.05) => {
    const cells = new Map<string, T[]>()
    const key = (lat: number, lon: number) => `${Math.floor(lat / cellDeg)},${Math.floor(lon / cellDeg)}`
    for (const item of items) {
        const k = key(item.lat, item.lon)
        const cell = cells.get(k)
        if (cell) cell.push(item)
        else cells.set(k, [item])
    }
    return {
        near(lat: number, lon: number) {
            const result: T[] = []
            const cy = Math.floor(lat / cellDeg)
            const cx = Math.floor(lon / cellDeg)
            for (let dy = -1; dy <= 1; dy++)
                for (let dx = -1; dx <= 1; dx++)
                    result.push(...(cells.get(`${cy + dy},${cx + dx}`) ?? []))
            return result
        },
    }
}

const isSuperseded = (status?: string) => /Replaced|Discontinued/.test(status ?? '')

/** Which of a feature's names its page goes by: official first, then any
 * current unofficial name, then replaced/discontinued ones. */
const nameRank = (status?: string) =>
    isSuperseded(status) ? 2 : status?.startsWith('Official') ? 0 : 1

const buildPlaces = (places: PlaceRecord[], texts: Record<string, PlaceText>, mountains: MountainDetail[]) => {
    // Only climbnz pages that are themselves indexed can stand in for a
    // gazetteer peak - otherwise a named peak (Mount Kirk) sitting on a
    // placeholder climbnz entry ("Pt 1436") ends up with no indexed page at all.
    const mountainGrid = makeGrid(mountains.filter(m => m.indexed))

    // One page per feature (feat_id), not per name record - see
    // update_places.py. The page takes the feature's current name.
    const byFeature = new Map<number, PlaceRecord[]>()
    for (const place of places) {
        if (place.featId === undefined || place.featId === null) continue
        const names = byFeature.get(place.featId)
        if (names) names.push(place)
        else byFeature.set(place.featId, [place])
    }

    const details: PlaceDetail[] = []
    for (const [featId, records] of byFeature) {
        const ranked = [...records].sort((a, b) =>
            nameRank(texts[String(a.id)]?.status) - nameRank(texts[String(b.id)]?.status))
        const place = ranked[0]
        const id = String(featId)
        const ownText = texts[String(place.id)] ?? {}
        // Fall back to another name record's text when the current one has none.
        const text: PlaceText = {
            ...ownText,
            description: ownText.description ?? ranked.map(r => texts[String(r.id)]?.description).find(Boolean),
            district: ownText.district ?? ranked.map(r => texts[String(r.id)]?.district).find(Boolean),
        }
        const otherNames = ranked.slice(1).filter(r => r.name.trim() !== place.name.trim())
        const altNames = [...new Set(otherNames.filter(r => !isSuperseded(texts[String(r.id)]?.status)).map(r => r.name.trim()))]
        const formerNames = [...new Set(otherNames.filter(r => isSuperseded(texts[String(r.id)]?.status)).map(r => r.name.trim()))]
        const lat = Number(place.lat)
        const lon = Number(place.lon)

        let canonical: string | undefined
        if (place.type === 'peak') {
            const same = mountainGrid.near(lat, lon)
                .find(m => distanceKm(lat, lon, m.lat, m.lon) < SAME_PEAK_KM)
            if (same) canonical = placePath('mountain', same.id, same.name)
        }

        const typeIndexed = INDEXED_PLACE_TYPES.has(place.type) ||
            (place.type === 'stream' && / River$/.test(place.name))
        const superseded = isSuperseded(text.status)

        details.push({
            kind: 'place',
            id,
            name: place.name,
            lat: round(lat),
            lon: round(lon),
            type: place.type,
            indexed: typeIndexed && !superseded && !canonical && inNZ(lat, lon),
            canonical,
            ...text,
            altNames: altNames.length ? altNames : undefined,
            formerNames: formerNames.length ? formerNames : undefined,
        })
    }
    return details
}

const writeShards = async (kind: PlaceKind, details: Detail[], aliases: [string, string][] = []) => {
    const shards: DetailShard[] = Array.from({ length: SHARD_COUNTS[kind] }, () => ({ items: {} }))
    for (const detail of details) {
        const shard = shards[shardOf(kind, detail.id)]
        if (shard.items[detail.id]) console.warn(`  duplicate ${kind} id ${detail.id} (${detail.name}) - keeping the first`)
        else shard.items[detail.id] = detail
    }
    for (const [alias, id] of aliases) {
        const shard = shards[shardOf(kind, alias)]
        // A real hut id always wins over an alias.
        if (shard.items[alias]) continue
        shard.aliases ??= {}
        shard.aliases[alias] = id
    }
    await Promise.all(shards.map((shard, n) =>
        writeFile(join(DIST, 'seo', 'detail', `${kind}-${n}.json`), JSON.stringify(shard))))
}

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const writeSitemaps = async (groups: [string, Detail[]][]) => {
    const files: string[] = []
    for (const [name, details] of groups) {
        const urls = details.filter(d => d.indexed).map(d => placeUrl(d.kind, d.id, d.name))
        for (let i = 0; i < urls.length; i += SITEMAP_CHUNK) {
            const file = urls.length > SITEMAP_CHUNK ? `sitemap-${name}-${i / SITEMAP_CHUNK + 1}.xml` : `sitemap-${name}.xml`
            const body = urls.slice(i, i + SITEMAP_CHUNK).map(u => `<url><loc>${xmlEscape(u)}</loc></url>`).join('\n')
            await writeFile(join(DIST, file),
                `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`)
            files.push(file)
        }
        console.log(`  ${name}: ${urls.length} of ${details.length} in sitemap`)
    }
    const index = files.map(f => `<sitemap><loc>https://topos.nz/${f}</loc></sitemap>`).join('\n')
    await writeFile(join(DIST, 'sitemap.xml'),
        `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<sitemap><loc>https://topos.nz/sitemap-pages.xml</loc></sitemap>\n${index}\n</sitemapindex>\n`)
    await writeFile(join(DIST, 'sitemap-pages.xml'),
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<url><loc>https://topos.nz/</loc></url>\n</urlset>\n`)
}

const main = async () => {
    console.log('Building SEO data...')
    const [huts, places, textsGz, mountains] = await Promise.all([
        readJson<Hut[]>(join(ROOT, 'public/data/huts.json')),
        readJson<PlaceRecord[]>(join(ROOT, 'public/data/places.json')),
        readFile(join(ROOT, 'data/seo/places-text.json.gz')),
        fetch(MOUNTAINS_URL).then(r => {
            if (!r.ok) throw new Error(`Fetching ${MOUNTAINS_URL} failed: ${r.status}`)
            return r.json() as Promise<Record<string, Mountain>>
        }),
    ])
    const texts: Record<string, PlaceText> = JSON.parse(gunzipSync(textsGz).toString('utf8'))

    const hutResult = buildHuts(huts)
    const mountainDetails = buildMountains(mountains)
    const placeDetails = buildPlaces(places, texts, mountainDetails)

    await mkdir(join(DIST, 'seo', 'detail'), { recursive: true })
    await writeShards('hut', hutResult.details, hutResult.aliases)
    await writeShards('mountain', mountainDetails)
    await writeShards('place', placeDetails)

    // Indexed features for "nearby" links, plus every locality (indexed or
    // not) for the "near <town>" line.
    const all: Detail[] = [...hutResult.details, ...mountainDetails, ...placeDetails]
    const rows: IndexRow[] = all
        .filter(d => d.indexed || (d.kind === 'place' && LOCALITY_TYPES.has(d.type) && !d.canonical))
        .map(d => {
            const row: IndexRow = [d.kind, d.id, d.name, d.kind === 'place' ? d.type : d.kind, round(d.lat, 5), round(d.lon, 5)]
            const otherNames = d.kind === 'place' ? [...(d.altNames ?? []), ...(d.formerNames ?? [])] : []
            if (otherNames.length) row.push(otherNames)
            return row
        })
    await writeFile(join(DIST, 'seo', 'index.json'), JSON.stringify(rows))
    console.log(`  index: ${rows.length} rows`)

    await writeSitemaps([['huts', hutResult.details], ['mountains', mountainDetails], ['places', placeDetails]])
    await writeFile(join(DIST, 'robots.txt'),
        'User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /seo/\nDisallow: /location/\n\nSitemap: https://topos.nz/sitemap.xml\n')
    console.log('Done.')
}

main().catch(e => {
    console.error(e)
    process.exit(1)
})
