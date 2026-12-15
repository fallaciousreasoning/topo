/**
 * Open Graph card for a /place page: /og/place/... (rewritten here by
 * vercel.json) -> a 1200x630 PNG of the LINZ topo map centred on the place,
 * with a marker and the name / summary over it. api/place.ts points each
 * page's og:image / twitter:image here.
 *
 * Built with @vercel/og (Satori): the map is just the covering topo tiles laid
 * out as absolutely positioned <img>s, which Satori fetches and composites.
 * Re-encoded as JPEG: a topo map is ~1.8MB as PNG, too big for some link
 * previews (WhatsApp), and ~10x smaller as JPEG.
 */
import { ImageResponse } from '@vercel/og'
import sharp from 'sharp'
// This one function is an ES module (see package.json here), as @vercel/og is ESM-only and
// Vercel's runtime won't require() it from CommonJS. The src/ modules still
// compile to CommonJS, so their imports need explicit .js extensions.
import type { Detail, DetailShard } from '../../src/seo/records.js'
import { lookupDetail, typeLabel, zoomFor } from '../../src/seo/records.js'
import { parsePlacePath } from '../../src/seo/urls.js'

// Same public key as src/layers/config.ts - not imported from there, as that
// module pulls in maplibre-gl.
const LINZ_BASEMAPS_KEY = 'd01fbtg0ar3v159zx4e0ajt0n09'

const WIDTH = 1200
const HEIGHT = 630
/** Where the place sits on the card - above centre, clear of the caption. */
const MARKER_X = WIDTH / 2
const MARKER_Y = 250
const TILE = 256

const tileUrl = (z: number, x: number, y: number) => {
    // Same LINZ layers the app's topo basemap uses (src/layers/topoRaster.ts):
    // Topo50 up close, Topo250 for big features.
    const layer = z >= 12 ? 'nz-topo50-new-zealand-mainland-gridless' : 'nz-topo250-new-zealand-mainland-gridless'
    return `https://basemaps.linz.govt.nz/v1/tiles/${layer}/WebMercatorQuad/${z}/${x}/${y}.jpeg?api=${LINZ_BASEMAPS_KEY}`
}

/** Card zoom: a little wider than the map opens at, so there's context around the marker. */
const cardZoom = (detail: Detail) => zoomFor(detail) >= 14 ? 14 : 11

const worldPixel = (lat: number, lon: number, z: number) => {
    const size = TILE * 2 ** z
    const sin = Math.sin(lat * Math.PI / 180)
    return {
        x: (lon + 180) / 360 * size,
        y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
    }
}

type Node = { type: string, props: Record<string, unknown> }
const h = (type: string, props: Record<string, unknown>, ...children: (Node | string | false | undefined)[]): Node => {
    const kids = children.filter(c => c !== false && c !== undefined)
    return { type, props: { ...props, children: kids.length === 0 ? undefined : kids.length === 1 ? kids[0] : kids } }
}

const mapTiles = (detail: Detail) => {
    const z = cardZoom(detail)
    const centre = worldPixel(detail.lat, detail.lon, z)
    const x0 = centre.x - MARKER_X
    const y0 = centre.y - MARKER_Y
    const tiles: Node[] = []
    for (let ty = Math.floor(y0 / TILE); ty * TILE < y0 + HEIGHT; ty++) {
        for (let tx = Math.floor(x0 / TILE); tx * TILE < x0 + WIDTH; tx++) {
            tiles.push(h('img', {
                src: tileUrl(z, tx, ty),
                width: TILE,
                height: TILE,
                style: { position: 'absolute', left: Math.round(tx * TILE - x0), top: Math.round(ty * TILE - y0) },
            }))
        }
    }
    return tiles
}

const subtitleFor = (detail: Detail) => [
    typeLabel(detail),
    detail.kind !== 'place' && detail.elevation ? `${detail.elevation} m` : undefined,
    detail.kind === 'hut' ? detail.region : detail.kind === 'place' ? detail.district : undefined,
].filter(Boolean).join('  ·  ')

const card = (detail: Detail, withMap: boolean) => h('div', {
    style: {
        width: WIDTH, height: HEIGHT, display: 'flex', position: 'relative',
        backgroundColor: '#e8ecd9', fontFamily: 'Inter, "Inter Ext"', color: '#fff',
    },
},
    ...(withMap ? mapTiles(detail) : []),
    // Marker: white-ringed dot with a soft shadow ring, like a map pin from above.
    h('div', {
        style: {
            position: 'absolute', left: MARKER_X - 22, top: MARKER_Y - 22, width: 44, height: 44,
            borderRadius: 22, backgroundColor: 'rgba(220, 38, 38, 0.25)', display: 'flex',
            alignItems: 'center', justifyContent: 'center',
        },
    }, h('div', {
        style: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#dc2626', border: '4px solid #fff' },
    })),
    // Caption over a gradient so it reads on any part of the map.
    h('div', {
        style: {
            position: 'absolute', left: 0, right: 0, bottom: 0, height: 300, display: 'flex',
            flexDirection: 'column', justifyContent: 'flex-end', padding: '0 56px 44px',
            backgroundImage: 'linear-gradient(to bottom, rgba(17,24,39,0), rgba(17,24,39,0.88) 55%)',
        },
    },
        h('div', {
            style: {
                fontSize: detail.name.length > 32 ? 52 : 68, fontWeight: 700, lineHeight: 1.1,
                display: 'block', lineClamp: 2,
            },
        }, detail.name),
        h('div', { style: { fontSize: 30, marginTop: 14, color: '#e5e7eb' } }, subtitleFor(detail)),
    ),
    // Branding, top left.
    h('div', {
        style: {
            position: 'absolute', left: 40, top: 36, display: 'flex', alignItems: 'center',
            padding: '10px 20px', borderRadius: 999, backgroundColor: 'rgba(17,24,39,0.78)',
            fontSize: 26, fontWeight: 700,
        },
    }, 'NZ Topo · topos.nz'),
    withMap && h('div', {
        style: {
            position: 'absolute', right: 0, top: 0, padding: '4px 10px', fontSize: 16,
            color: '#374151', backgroundColor: 'rgba(255,255,255,0.75)', borderBottomLeftRadius: 8,
        },
    }, 'Map: LINZ, CC BY 4.0'),
)

// Inter, from Fontsource via jsDelivr (Satori needs woff/ttf, not woff2).
// latin-ext covers macrons (ā, ō, ...) in te reo place names.
const FONT_BASE = 'https://cdn.jsdelivr.net/npm/@fontsource/inter@5.0.16/files'
let fontsPromise: Promise<{ name: string, data: ArrayBuffer, weight: 400 | 700, style: 'normal' }[]> | undefined
const loadFonts = () => {
    fontsPromise ??= Promise.all(
        ([400, 700] as const).flatMap(weight => ['latin', 'latin-ext'].map(async subset => ({
            // Separate family names - Satori keeps one font per name+weight,
            // so sharing a name would drop one subset.
            name: subset === 'latin' ? 'Inter' : 'Inter Ext',
            weight,
            style: 'normal' as const,
            data: await fetch(`${FONT_BASE}/inter-${subset}-${weight}-normal.woff`).then(r => {
                if (!r.ok) throw new Error(`font ${subset} ${weight}: ${r.status}`)
                return r.arrayBuffer()
            }),
        }))),
    ).catch(e => {
        fontsPromise = undefined
        throw e
    })
    return fontsPromise
}

const CACHE_HEADERS = {
    'Cache-Control': 'public, max-age=86400',
    'Vercel-CDN-Cache-Control': 'max-age=604800, stale-while-revalidate=86400',
}

const render = async (detail: Detail, withMap: boolean) => {
    const image = new ImageResponse(card(detail, withMap) as any, {
        width: WIDTH,
        height: HEIGHT,
        fonts: await loadFonts(),
    })
    // ImageResponse renders lazily, as the body streams - reading it here also
    // means a failed tile fetch surfaces now, where it can still fall back.
    const png = Buffer.from(await image.arrayBuffer())
    const jpeg = await sharp(png).jpeg({ quality: 82, mozjpeg: true }).toBuffer()
    return new Response(new Uint8Array(jpeg), { headers: { 'Content-Type': 'image/jpeg', ...CACHE_HEADERS } })
}

// Node runtime, web-standard handler. (@vercel/og 1.x's edge build doesn't
// bundle under Vercel's edge builder - it imports node's "module".)
export async function GET(req: Request) {
    const url = new URL(req.url)
    const pathParam = url.searchParams.get('path')
    const ref = parsePlacePath(pathParam ? '/place/' + pathParam : url.pathname.replace(/^\/og/, ''))
    if (!ref) return new Response('Not found', { status: 404 })

    const origin = process.env.SEO_DATA_ORIGIN ?? url.origin
    const fetchShard = (path: string) => fetch(origin + path).then(r => {
        if (!r.ok) throw new Error(`${path}: ${r.status}`)
        return r.json() as Promise<DetailShard>
    })

    const detail = await lookupDetail(fetchShard, ref.kind, ref.id).catch(() => null)
    if (!detail) return new Response('Not found', { status: 404 })

    try {
        return await render(detail, true)
    } catch (e) {
        console.error('og: map render failed, falling back to plain card', e)
        return render(detail, false)
    }
}

// Link previews built on the sender's phone (Messenger's encrypted chats, and
// similar) check the image with HEAD before fetching it, and drop it on a 405.
// Same status and headers as GET, with the real Content-Length but no body.
export async function HEAD(req: Request) {
    const res = await GET(req)
    const body = await res.arrayBuffer()
    const headers = new Headers(res.headers)
    headers.set('Content-Length', String(body.byteLength))
    return new Response(null, { status: res.status, headers })
}
