// Offline stand-in for LINZ's pre-rendered hillshade tiles (the geographx layer the raster
// topo maps are colour-burned with in compositeWorker.ts). Those tiles are only ever fetched
// live, so offline the topo maps lost their shading. The elevation (DEM) tiles, though, are
// downloadable from the Downloads page and cached as they're viewed, so when the real
// hillshade tile can't be had this renders an equivalent one from whatever DEM tile (or
// ancestor of it) is in the cache. Runs inside compositeWorker.ts, so must stay worker-safe.

import cacher from './opfs'

/**
 * Appended (as a url fragment) to a composite layer's hillshade url to have compositeWorker.ts
 * fall back to renderHillshadeFromCachedDem when the tile can't be fetched.
 */
export const DEM_HILLSHADE_FALLBACK = '#dem-hillshade-fallback'

/** OPFS cache layer the DEM tiles live under - see demSource.ts / contours.tsx. */
const DEM_LAYER = 'dem'

// Fitted against LINZ's geographx tiles, which are pure black with an alpha of roughly
// 200 * (1 - lambertian shade) for a sun in the north-west at 65 degrees, capped at 64.
const AZIMUTH = 315 * Math.PI / 180
const ALTITUDE = 65 * Math.PI / 180
const ALPHA_SCALE = 200
const MAX_ALPHA = 64

const EARTH_CIRCUMFERENCE = 40075016.686

interface DemTile {
    z: number
    x: number
    y: number
    size: number
    elevations: Float32Array
}

async function decodeDem(blob: Blob, z: number, x: number, y: number): Promise<DemTile | null> {
    const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
    const size = bitmap.width
    const canvas = new OffscreenCanvas(size, size)
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    const rgba = ctx.getImageData(0, 0, size, size).data
    const elevations = new Float32Array(size * size)
    for (let i = 0; i < elevations.length; i++) {
        // Mapbox terrain-rgb encoding (see demSource.ts).
        elevations[i] = -10000 + (rgba[i * 4] * 65536 + rgba[i * 4 + 1] * 256 + rgba[i * 4 + 2]) * 0.1
    }
    return { z, x, y, size, elevations }
}

/** The cached DEM tile at z/x/y, or failing that its nearest cached ancestor. */
async function loadCachedDem(z: number, x: number, y: number): Promise<DemTile | null> {
    for (let dz = 0; dz <= z; dz++) {
        const az = z - dz, ax = x >> dz, ay = y >> dz
        const blob = await cacher.loadTile(DEM_LAYER, `/${az}/${ax}/${ay}.png`).catch(() => null)
        // A 0-byte tile is a cached 204 (no data there) - keep looking further up.
        if (!blob || blob.size === 0) continue
        try {
            const tile = await decodeDem(blob, az, ax, ay)
            if (tile) return tile
        } catch {
            // corrupt tile - try an ancestor instead
        }
    }
    return null
}

/**
 * Renders a hillshade tile (same look as LINZ's geographx tiles) for z/x/y from cached DEM
 * data, or returns null if there's no DEM data cached for anywhere covering this tile.
 */
export async function renderHillshadeFromCachedDem(z: number, x: number, y: number, outSize = 256): Promise<ImageBitmap | null> {
    const dem = await loadCachedDem(z, x, y)
    if (!dem) return null

    // Where this tile sits inside the (possibly lower-zoom) DEM tile, in DEM pixels.
    const scale = 1 << (z - dem.z)
    const demPxPerOut = dem.size / scale / outSize
    const originX = (x - dem.x * scale) * dem.size / scale
    const originY = (y - dem.y * scale) * dem.size / scale

    // Bilinearly sample elevations at each output pixel centre, plus a 1px border so the
    // gradient is defined at the tile edges (clamped at the edge of the DEM tile itself).
    const w = outSize + 2
    const grid = new Float32Array(w * w)
    const max = dem.size - 1
    const e = dem.elevations
    for (let j = 0; j < w; j++) {
        const sy = Math.min(max, Math.max(0, originY + (j - 0.5) * demPxPerOut - 0.5))
        const y0 = Math.floor(sy), y1 = Math.min(max, y0 + 1), fy = sy - y0
        for (let i = 0; i < w; i++) {
            const sx = Math.min(max, Math.max(0, originX + (i - 0.5) * demPxPerOut - 0.5))
            const x0 = Math.floor(sx), x1 = Math.min(max, x0 + 1), fx = sx - x0
            const top = e[y0 * dem.size + x0] * (1 - fx) + e[y0 * dem.size + x1] * fx
            const bottom = e[y1 * dem.size + x0] * (1 - fx) + e[y1 * dem.size + x1] * fx
            grid[j * w + i] = top * (1 - fy) + bottom * fy
        }
    }

    const n = Math.PI * (1 - 2 * (y + 0.5) / (1 << z))
    const lat = Math.atan(Math.sinh(n))
    const metresPerPx = EARTH_CIRCUMFERENCE * Math.cos(lat) / (outSize * (1 << z))

    const lx = Math.sin(AZIMUTH) * Math.cos(ALTITUDE)
    const ly = Math.cos(AZIMUTH) * Math.cos(ALTITUDE)
    const lz = Math.sin(ALTITUDE)

    const image = new ImageData(outSize, outSize)
    const out = image.data
    for (let j = 0; j < outSize; j++) {
        for (let i = 0; i < outSize; i++) {
            const c = (j + 1) * w + (i + 1)
            // Image y runs south, so the surface normal is (-dz/dx, +dz/dy_image, 1).
            const dzdx = (grid[c + 1] - grid[c - 1]) / (2 * metresPerPx)
            const dzdy = (grid[c + w] - grid[c - w]) / (2 * metresPerPx)
            const shade = (-dzdx * lx + dzdy * ly + lz) / Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1)
            // RGB stays 0 (black); only alpha carries the shadow.
            out[(j * outSize + i) * 4 + 3] = Math.min(MAX_ALPHA, Math.max(0, ALPHA_SCALE * (1 - shade)))
        }
    }

    return createImageBitmap(image)
}
