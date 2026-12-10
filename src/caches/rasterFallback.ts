// Shared by cachingProtocol.ts (main thread) and compositeWorker.ts (worker) so that a
// missing raster tile (cache miss + network failure) can fall back to a cropped, upscaled
// slice of an ancestor tile instead of leaving a hole in the map. See vectorFallback.ts for
// the equivalent (geometry clip + rescale, run in a worker) for vector tiles.

import { parentUrl, parseTileUrl } from './tileUrl'

export function isRasterUrl(url: string): boolean {
    return /\.(png|jpe?g|webp|avif)(?:\?|$)/i.test(url)
}

async function cropQuadrant(data: ArrayBuffer, right: boolean, bottom: boolean): Promise<ArrayBuffer> {
    const bitmap = await createImageBitmap(new Blob([data]))
    const { width, height } = bitmap
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(
        bitmap,
        right ? width / 2 : 0, bottom ? height / 2 : 0, width / 2, height / 2,
        0, 0, width, height,
    )
    bitmap.close()
    const blob = await canvas.convertToBlob()
    return blob.arrayBuffer()
}

/**
 * Layers where the server answers zooms past the end of its data with a blank, single-colour
 * tile rather than a 204/404. LINZ's marine charts do this (solid white) past the deepest chart
 * covering a spot - e.g. Lyttelton from z15 - so without this, zooming in past a chart's scale
 * goes white instead of overzooming the chart. See scripts/download_marine_charts.py.
 */
const BLANK_MEANS_MISSING = new Set(['marine'])

/** Blank tiles are tiny (~180-200 bytes of webp), so only decode tiles under this size to check. */
const MAX_BLANK_TILE_BYTES = 400

async function isBlankTile(data: ArrayBuffer): Promise<boolean> {
    if (data.byteLength > MAX_BLANK_TILE_BYTES) return false
    try {
        const bitmap = await createImageBitmap(new Blob([data]))
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(bitmap, 0, 0)
        bitmap.close()
        const pixels = new Uint32Array(ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer)
        const first = pixels[0]
        for (let i = 1; i < pixels.length; i++) {
            if (pixels[i] !== first) return false
        }
        return true
    } catch {
        return false
    }
}

/**
 * Loads a raster tile, falling back to a cropped slice of the tile one zoom level up (and so
 * on, up to z0) if `fetchExact` can't produce the tile directly. `fetchExact` is expected to
 * check the cache and then the network for the given url and return null if both fail.
 */
export async function loadRasterTileWithFallback(
    url: string,
    fetchExact: (url: string) => Promise<ArrayBuffer | null>,
    layer?: string,
): Promise<ArrayBuffer | null> {
    const direct = await fetchExact(url)
    // A 0-byte response (HTTP 204, no data at this exact tile) is truthy but not usable -
    // treat it the same as a failed fetch so we still try ancestors instead of rendering blank.
    // Same for a blank tile on a layer that pads past its data with them (see BLANK_MEANS_MISSING).
    if (direct && direct.byteLength > 0 &&
        !(layer && BLANK_MEANS_MISSING.has(layer) && await isBlankTile(direct))) return direct

    const coords = parseTileUrl(url)
    if (!coords || coords.z <= 0) return null

    const parentData = await loadRasterTileWithFallback(parentUrl(url, coords), fetchExact, layer)
    if (!parentData) return null

    return cropQuadrant(parentData, (coords.x & 1) === 1, (coords.y & 1) === 1)
}
