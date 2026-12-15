/**
 * Server-rendered /place/... pages (rewritten here by vercel.json).
 *
 * Everyone - crawlers and people alike - gets the same response: the app's
 * own index.html, with a real <title>/description/canonical/OG tags/JSON-LD
 * in the head and a plain-HTML summary of the feature in the body. The app
 * boots on top of it: src/seo/boot.ts reads the `topo-route` meta tag and
 * opens that place on the map, keeping this /place URL in the address bar,
 * and React then replaces the body. No user-agent sniffing, so there's nothing
 * to keep in sync with a list of bots.
 *
 * Data comes from the static files scripts/build-seo.ts writes into the same
 * deployment (fetched over HTTP, memoised per instance), so this function
 * stays tiny.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
    capitalise, Detail, DetailShard, hutCategory, IndexRow, LOCALITY_TYPES, lookupDetail, placeTypeLabel, routeFor, typeLabel,
} from '../src/seo/records'
import { parsePlacePath, PlaceKind, placePath, placeUrl, SITE_ORIGIN } from '../src/seo/urls'
import { legacyRouteToUrl } from '../src/routing/url'

type Request = IncomingMessage & { query?: Record<string, string | string[]> }

const NEARBY_KM = 15
const NEARBY_COUNT = 12

const cache = new Map<string, Promise<any>>()
const fetchCached = <T>(origin: string, path: string): Promise<T> => {
    const key = origin + path
    let promise = cache.get(key)
    if (!promise) {
        promise = fetch(key).then(r => {
            if (!r.ok) throw new Error(`${key}: ${r.status}`)
            return path.endsWith('.json') ? r.json() : r.text()
        })
        // Don't memoise failures.
        promise.catch(() => cache.delete(key))
        cache.set(key, promise)
    }
    return promise
}

const originOf = (req: Request) => {
    if (process.env.SEO_DATA_ORIGIN) return process.env.SEO_DATA_ORIGIN
    const host = req.headers['x-forwarded-host'] ?? req.headers.host
    const proto = req.headers['x-forwarded-proto'] ?? (/^(localhost|127\.0\.0\.1)(:|$)/.test(String(host)) ? 'http' : 'https')
    return `${proto}://${host}`
}

/** The path as requested - vercel.json passes it through as ?path=, falling back to the URL itself. */
const requestedPath = (req: Request) => {
    const fromQuery = req.query?.path ?? new URL(req.url ?? '/', 'http://x').searchParams.get('path')
    if (fromQuery) return '/place/' + (Array.isArray(fromQuery) ? fromQuery.join('/') : fromQuery)
    return new URL(req.url ?? '/', 'http://x').pathname
}

const lookup = (origin: string, kind: PlaceKind, id: string) =>
    lookupDetail(path => fetchCached<DetailShard>(origin, path), kind, id)

// ---------------------------------------------------------------------------
// Rendering

const esc = (s: unknown) => String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const toRad = (d: number) => d * Math.PI / 180
const distanceKm = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const dLat = toRad(lat2 - lat1)
    const dLon = toRad(lon2 - lon1)
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
    return 6371 * 2 * Math.asin(Math.sqrt(a))
}

/** Source text is plain text with newlines - one <p> per non-empty line. */
const paragraphs = (text?: string) => (text ?? '').split(/\n+/).map(l => l.trim()).filter(Boolean)
    .map(l => `<p>${esc(l)}</p>`).join('')

const firstLine = (text?: string) => text?.split(/\n/).map(l => l.trim()).find(Boolean)

const KIND_LABELS: Record<string, string> = { hut: 'Hut', mountain: 'Mountain' }
const formatKm = (km: number) => km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`

const nearbyFor = (detail: Detail, rows: IndexRow[]) => {
    const near: { row: IndexRow, km: number }[] = []
    let locality: { row: IndexRow, km: number } | undefined
    for (const row of rows) {
        if (row[0] === detail.kind && row[1] === detail.id) continue
        // Cheap bounding-box reject before the real distance.
        if (Math.abs(row[4] - detail.lat) > 0.5 || Math.abs(row[5] - detail.lon) > 0.7) continue
        const km = distanceKm(detail.lat, detail.lon, row[4], row[5])
        if (row[0] === 'place' && LOCALITY_TYPES.has(row[3]) && (!locality || km < locality.km)) locality = { row, km }
        if (km <= NEARBY_KM) near.push({ row, km })
    }
    near.sort((a, b) => a.km - b.km)
    return { nearby: near.slice(0, NEARBY_COUNT), locality }
}

const summaryFor = (detail: Detail, locality?: string) => {
    const where = detail.kind === 'hut' ? [detail.area, detail.region].filter(Boolean).join(', ')
        : detail.kind === 'place' ? detail.district : undefined
    const near = locality ? `near ${locality}` : undefined

    if (detail.kind === 'hut') {
        const bits = [
            detail.bunks ? `${detail.bunks}-bunk` : undefined,
            detail.category ? hutCategory(detail.category).toLowerCase() : 'backcountry hut',
            where ? `in ${where}` : near,
        ].filter(Boolean).join(' ')
        const lead = detail.introduction ?? firstLine(detail.notes)
        const intro = lead ? ` ${lead}` : ''
        return `${detail.name} is a ${bits}.${intro} Location, facilities and topo map.`
    }
    if (detail.kind === 'mountain') {
        const height = detail.elevation ? ` (${detail.elevation}m)` : ''
        const routes = detail.routes.length ? ` ${detail.routes.length} climbing route${detail.routes.length === 1 ? '' : 's'} listed.` : ''
        const lead = firstLine(detail.description)
        return `${detail.name}${height}${near ? `, ${near}` : ''}.${routes}${lead ? ` ${lead}` : ''} Topo map, location and route information.`
    }
    const description = detail.description ? ` ${detail.description}` : ''
    return `${detail.name}: ${typeLabel(detail).toLowerCase()}${where ? ` in ${where}` : near ? ` ${near}` : ''}.${description} Topo map and location.`
}

const SCHEMA_TYPES: Record<string, string> = {
    peak: 'Mountain', lake: 'LakeBodyOfWater', stream: 'RiverBodyOfWater', beach: 'Beach',
    bay: 'BodyOfWater', 'national park': 'Park', 'conservation park': 'Park', waterfall: 'Landform',
    locality: 'Place', town: 'City', city: 'City', village: 'Place',
}

const jsonLd = (detail: Detail, url: string, description: string) => {
    const type = detail.kind === 'hut' ? 'Accommodation'
        : detail.kind === 'mountain' ? 'Mountain'
            : SCHEMA_TYPES[detail.type] ?? 'Place'
    const data: Record<string, unknown> = {
        '@context': 'https://schema.org',
        '@type': type,
        name: detail.name,
        description,
        url,
        geo: {
            '@type': 'GeoCoordinates',
            latitude: detail.lat,
            longitude: detail.lon,
            ...(detail.kind !== 'place' && detail.elevation ? { elevation: detail.elevation } : {}),
        },
    }
    if (detail.kind === 'hut' && detail.image) data.image = detail.image
    if (detail.kind === 'place') {
        const otherNames = [...(detail.altNames ?? []), ...(detail.formerNames ?? [])]
        if (otherNames.length) data.alternateName = otherNames
    }
    // Keep "</script>" (or any "<") inside a string from closing the tag.
    return JSON.stringify(data).replace(/</g, '\\u003c')
}

const facts = (detail: Detail): [string, string][] => {
    const rows: [string, string | number | undefined][] = []
    if (detail.kind === 'hut') {
        rows.push(
            ['Type', detail.category ? hutCategory(detail.category) : undefined],
            ['Bunks', detail.bunks],
            ['Elevation', detail.elevation ? `${detail.elevation} m` : undefined],
            ['Area', detail.area],
            ['Region', detail.region],
            ['Access', detail.access ? `${detail.access} from road end` : undefined],
            ['Booking', detail.bookable === undefined ? undefined : detail.bookable ? 'Bookings required' : 'No bookings (first come, first served)'],
            ['Status', detail.status === 'CLSD' ? 'Closed' : undefined],
            ['Facilities', detail.facilities?.join(', ')],
            ['Water', detail.waterSource],
            ['Topo50', detail.topo50],
        )
    } else if (detail.kind === 'mountain') {
        rows.push(['Elevation', detail.elevation ? `${detail.elevation} m` : undefined])
    } else {
        rows.push(
            ['Type', typeLabel(detail)],
            ['District', detail.district],
            ['Name status', detail.status],
        )
    }
    rows.push(['Coordinates', `${detail.lat.toFixed(5)}, ${detail.lon.toFixed(5)}`])
    return rows.filter((r): r is [string, string | number] => r[1] !== undefined && r[1] !== '')
        .map(([k, v]) => [k, String(v)])
}

const STYLE = `<style>
#seo{max-width:46rem;margin:0 auto;padding:1.5rem 1rem 3rem;font:16px/1.55 system-ui,sans-serif;color:#1f2933}
#seo a{color:#1d4ed8}#seo h1{font-size:1.8rem;margin:.25rem 0}#seo h2{font-size:1.15rem;margin:1.75rem 0 .5rem}
#seo .crumbs,#seo .sub,#seo footer{color:#52606d;font-size:.9rem}#seo dl{display:grid;grid-template-columns:max-content 1fr;gap:.25rem 1rem}
#seo h3{font-size:1rem;margin:1.25rem 0 .25rem}#seo dt{font-weight:600}#seo dd{margin:0}#seo .open{display:inline-block;margin:1rem 0;padding:.6rem 1rem;background:#1d4ed8;color:#fff;border-radius:.5rem;text-decoration:none}
#seo img{max-width:100%;border-radius:.5rem}#seo ul{padding-left:1.25rem}
@media (prefers-color-scheme:dark){body{background:#111827}#seo{color:#e5e7eb}#seo a{color:#93c5fd}#seo .open{background:#2563eb;color:#fff}#seo .crumbs,#seo .sub,#seo footer{color:#9ca3af}}
</style>`

const renderBody = (detail: Detail, route: string, nearby: { row: IndexRow, km: number }[], locality?: string) => {
    const section = detail.kind === 'hut' ? 'Huts' : detail.kind === 'mountain' ? 'Mountains' : 'Places'
    const sub = [
        typeLabel(detail),
        detail.kind !== 'place' && detail.elevation ? `${detail.elevation} m` : undefined,
        detail.kind === 'hut' ? detail.region : detail.kind === 'place' ? detail.district : undefined,
        locality ? `near ${locality}` : undefined,
    ].filter(Boolean).map(esc).join(' · ')

    const parts: string[] = []
    parts.push(`<nav class="crumbs"><a href="/">NZ Topo</a> › ${section}</nav>`)
    parts.push(`<h1>${esc(detail.name)}</h1>`)
    parts.push(`<p class="sub">${sub}</p>`)
    // For anyone without JavaScript (with it, this page already is the map) - the same place as a
    // plain map location, which isn't a page worth crawling.
    parts.push(`<a class="open" href="${esc(legacyRouteToUrl(route))}" rel="nofollow">Open ${esc(detail.name)} on the topo map</a>`)

    if (detail.kind === 'hut') {
        if (detail.image) parts.push(`<img src="${esc(detail.image)}" alt="${esc(detail.name)}" loading="lazy">`)
        if (detail.introduction) parts.push(paragraphs(detail.introduction))
        if (detail.notes) parts.push(`<h2>Notes</h2>${paragraphs(detail.notes)}`)
    }
    if (detail.kind === 'mountain') {
        if (detail.description) parts.push(paragraphs(detail.description))
        if (detail.access) parts.push(`<h2>Access</h2>${paragraphs(detail.access)}`)
    }
    if (detail.kind === 'place') {
        const aka = [...(detail.altNames ?? []), ...(detail.formerNames ?? []).map(n => `${n} (former name)`)]
        if (aka.length) parts.push(`<p class="sub">Also known as ${aka.map(esc).join(', ')}</p>`)
        if (detail.description) parts.push(`<p>${esc(detail.description)}</p>`)
        if (detail.origin) parts.push(`<h2>Name origin</h2><p>${esc(detail.origin)}</p>`)
    }

    parts.push(`<h2>Details</h2><dl>${facts(detail).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`)

    if (detail.kind === 'mountain' && detail.routes.length) {
        parts.push(`<h2>Climbing routes</h2>${detail.routes.map(r => {
            const meta = [r.grade && `Grade ${r.grade}`, r.length].filter(Boolean).map(esc).join(' · ')
            const title = r.url ? `<a href="${esc(r.url)}" rel="nofollow">${esc(r.name)}</a>` : esc(r.name)
            return `<section><h3>${title}</h3>${meta ? `<p class="sub">${meta}</p>` : ''}` +
                `${paragraphs(r.description)}${r.ascent ? `<p class="sub">${esc(r.ascent)}</p>` : ''}</section>`
        }).join('')}`)
    }

    if (nearby.length) {
        parts.push(`<h2>Nearby</h2><ul>${nearby.map(({ row, km }) => {
            const [kind, id, name, type] = row
            return `<li><a href="${esc(placePath(kind, id, name))}">${esc(name)}</a> · ${esc(KIND_LABELS[kind] ?? placeTypeLabel(type, name))}, ${formatKm(km)}</li>`
        }).join('')}</ul>`)
    }

    const sources: string[] = []
    if (detail.kind === 'hut') {
        if (detail.docUrl) sources.push(`<a href="${esc(detail.docUrl)}" rel="nofollow">Department of Conservation</a> (CC BY 4.0)`)
        if (detail.hutbaggerUrl) sources.push(`notes from <a href="${esc(detail.hutbaggerUrl)}" rel="nofollow">Hut Bagger</a>`)
    } else if (detail.kind === 'mountain') {
        sources.push(`descriptions and routes from <a href="${esc(detail.climbnzUrl)}" rel="nofollow">ClimbNZ</a>`)
    } else {
        sources.push('New Zealand Gazetteer, <a href="https://data.linz.govt.nz/layer/51681" rel="nofollow">LINZ</a> (CC BY 4.0)')
    }
    parts.push(`<footer><p>Source: ${sources.join(' · ')}.</p></footer>`)

    return `${STYLE}<main id="seo">${parts.join('\n')}</main>`
}

const renderHead = (detail: Detail, url: string, canonicalUrl: string, route: string, description: string, indexed: boolean, imageUrl: string) => {
    const title = `${detail.name} · ${typeLabel(detail)} · NZ Topo`
    const tags = [
        `<title>${esc(title)}</title>`,
        `<meta name="description" content="${esc(description)}">`,
        `<link rel="canonical" href="${esc(canonicalUrl)}">`,
        `<meta name="topo-route" content="${esc(route)}">`,
        `<meta property="og:type" content="website">`,
        `<meta property="og:site_name" content="NZ Topo">`,
        `<meta property="og:title" content="${esc(detail.name)}">`,
        `<meta property="og:description" content="${esc(description)}">`,
        `<meta property="og:url" content="${esc(canonicalUrl)}">`,
        // Map card rendered by api/og/index.ts.
        `<meta property="og:image" content="${esc(imageUrl)}">`,
        `<meta property="og:image:type" content="image/jpeg">`,
        `<meta property="og:image:width" content="1200">`,
        `<meta property="og:image:height" content="630">`,
        `<meta property="og:image:alt" content="${esc(`Topo map of ${detail.name}`)}">`,
        `<meta name="twitter:card" content="summary_large_image">`,
        `<meta name="twitter:title" content="${esc(detail.name)}">`,
        `<meta name="twitter:description" content="${esc(description)}">`,
        `<meta name="twitter:image" content="${esc(imageUrl)}">`,
        // A duplicate (canonical points elsewhere) relies on the canonical alone -
        // Google advises against combining it with noindex.
        indexed || detail.canonical ? '' : `<meta name="robots" content="noindex, follow">`,
        `<script type="application/ld+json">${jsonLd(detail, url, description)}</script>`,
    ]
    return tags.filter(Boolean).join('\n\t')
}

const inject = (shell: string, head: string, body: string) => shell
    // The Vite dev server's index.html (under `vercel dev`) loads the app by a
    // relative path, which would resolve against /place/... - make it absolute.
    .replace(/src=(['"])\.\/src\//g, 'src=$1/src/')
    // Drop the shell's own generic title/description - replaced by `head`.
    .replace(/<title>[\s\S]*?<\/title>/, '')
    .replace(/<meta\s+name="description"[\s\S]*?>/, '')
    .replace('</head>', `\t${head}\n</head>`)
    .replace(/<body>\s*<\/body>/, `<body>\n${body}\n</body>`)

const truncate = (s: string, max = 300) => s.length <= max ? s : s.slice(0, s.lastIndexOf(' ', max - 1)) + '…'

// ---------------------------------------------------------------------------

const send = (res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}) => {
    res.statusCode = status
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v)
    res.end(body)
}

// Browsers always revalidate (the HTML references hashed assets, which a new
// deploy replaces); Vercel's CDN keeps it for a week - every deploy purges it.
const CACHE_HEADERS = {
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'Vercel-CDN-Cache-Control': 'max-age=604800, stale-while-revalidate=86400',
}

export default async function handler(req: Request, res: ServerResponse) {
    const origin = originOf(req)
    const path = requestedPath(req)
    const ref = parsePlacePath(path)

    let shell: string
    try {
        shell = await fetchCached<string>(origin, '/index.html')
    } catch (e) {
        console.error(e)
        return send(res, 302, '', { Location: '/' })
    }

    const notFound = () => send(res, 404, shell.replace('</head>', '\t<meta name="robots" content="noindex">\n</head>'), {
        'Content-Type': 'text/html; charset=utf-8',
        ...CACHE_HEADERS,
    })

    if (!ref) return notFound()

    let detail: Detail | null
    let rows: IndexRow[]
    try {
        [detail, rows] = await Promise.all([
            lookup(origin, ref.kind, ref.id),
            fetchCached<IndexRow[]>(origin, '/seo/index.json'),
        ])
    } catch (e) {
        console.error(e)
        return send(res, 503, shell, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    }
    if (!detail) return notFound()

    // Wrong/missing slug, or a hut reached by its hutbagger alias.
    const ownPath = placePath(detail.kind, detail.id, detail.name)
    if (ownPath !== path.replace(/\/+$/, '')) {
        return send(res, 301, '', { Location: ownPath, ...CACHE_HEADERS })
    }

    const { nearby, locality } = nearbyFor(detail, rows)
    const localityName = locality && locality.km < 30 ? locality.row[2] : undefined
    const url = placeUrl(detail.kind, detail.id, detail.name)
    const canonicalUrl = detail.canonical ? SITE_ORIGIN + detail.canonical : url
    const route = routeFor(detail)
    const description = truncate(summaryFor(detail, localityName))

    const html = inject(
        shell,
        // The request's own origin rather than SITE_ORIGIN, so previews (and
        // `vercel dev`) get cards from their own deployment.
        renderHead(detail, url, canonicalUrl, route, description, detail.indexed, `${origin}/og${ownPath}`),
        renderBody(detail, route, nearby, localityName),
    )
    send(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8', ...CACHE_HEADERS })
}
