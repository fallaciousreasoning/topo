// Web Worker: fetches the topo + hillshade tile images and composites them, off the
// main thread. Mirrors the fetch/cache-race logic that used to live inline in
// compositeProtocol.ts (see cachingProtocol.ts for the main-thread equivalent used by
// other layers), but can't reuse that module directly because it pulls in
// localStorage-backed settings and layer definitions that don't exist in a worker.

// Static import (not dynamic): vite bundles worker entries as a single iife chunk by
// default in this project, which can't be code-split, so a dynamic import() here would
// fail the build.
import cacher from './opfs'
import { isRasterUrl, loadRasterTileWithFallback } from './rasterFallback'
import { DEM_HILLSHADE_FALLBACK, renderHillshadeFromCachedDem } from './demHillshade'
import { parseTileUrl } from './tileUrl'
import { shouldRaceCacheAndNetwork } from '../utils/device'

export interface CompositeRequest {
    type: 'COMPOSITE_TILE'
    id: string
    blendMode: GlobalCompositeOperation
    alpha: number
    urls: string[]
    /** Parallel to `urls`: whether the app cache is enabled for that url's layer. */
    cacheFlags: boolean[]
}

export interface AbortRequest {
    type: 'ABORT_TILE'
    id: string
}

export interface CompositeResponse {
    type: 'COMPOSITE_COMPLETE'
    id: string
    data: ArrayBuffer | null
}

// Races a set of promises and resolves with the first non-null value, or null once all
// of them have settled without producing one. (Same behaviour as cachingProtocol.ts.)
function firstNonNull<T>(promises: Promise<T | null>[]): Promise<T | null> {
    return new Promise(resolve => {
        let remaining = promises.length
        for (const promise of promises) {
            promise.then(value => {
                if (value != null) {
                    resolve(value)
                } else if (--remaining === 0) {
                    resolve(null)
                }
            }).catch(() => {
                if (--remaining === 0) resolve(null)
            })
        }
    })
}

async function fetchTile(url: string, shouldCache: boolean, signal: AbortSignal): Promise<ArrayBuffer | null> {
    if (url.startsWith('maybe-cache://')) {
        const [hostPathAndQuery, layer] = url.slice('maybe-cache://'.length).split('#')

        const fetchExact = async (u: string): Promise<ArrayBuffer | null> => {
            const fetchFromNetwork = async (): Promise<ArrayBuffer | null> => {
                try {
                    const res = await fetch('https://' + u, { signal })
                    const data = await res.arrayBuffer()
                    if (shouldCache && layer) cacher.saveTile(layer, u, new Blob([data]))
                    return data
                } catch {
                    return null
                }
            }

            const loadCached = () => cacher.loadTile(layer, u)
                .then(blob => blob && new Response(blob).arrayBuffer())

            if (shouldRaceCacheAndNetwork()) {
                return firstNonNull([loadCached(), fetchFromNetwork()])
            }

            // Low-end device or poor connection: only hit the network on a cache miss.
            const cached = await loadCached().catch(() => null)
            return cached ?? fetchFromNetwork()
        }

        return isRasterUrl(hostPathAndQuery)
            ? loadRasterTileWithFallback(hostPathAndQuery, fetchExact)
            : fetchExact(hostPathAndQuery)
    }

    try {
        const res = await fetch(url, { signal })
        if (!res.ok) return null
        const data = await res.arrayBuffer()
        // A 204 (no data at this tile) can't be decoded - treat it as missing.
        return data.byteLength > 0 ? data : null
    } catch {
        return null
    }
}

// Loads one layer of the composite as a bitmap. A url marked DEM_HILLSHADE_FALLBACK (the
// live-only LINZ hillshade) is rendered from cached elevation data when it can't be fetched,
// which is what keeps the raster topo maps shaded offline.
async function loadLayer(url: string, shouldCache: boolean, signal: AbortSignal): Promise<ImageBitmap | null> {
    const buffer = await fetchTile(url, shouldCache, signal)
    if (buffer) {
        try {
            return await createImageBitmap(new Blob([buffer]))
        } catch {
            // undecodable - fall through to the DEM fallback, if any
        }
    }
    if (signal.aborted || !url.endsWith(DEM_HILLSHADE_FALLBACK)) return null
    const coords = parseTileUrl(url)
    if (!coords) return null
    return renderHillshadeFromCachedDem(coords.z, coords.x, coords.y).catch(() => null)
}

const controllers = new Map<string, AbortController>()

self.addEventListener('message', async (event: MessageEvent<CompositeRequest | AbortRequest>) => {
    const message = event.data

    if (message.type === 'ABORT_TILE') {
        controllers.get(message.id)?.abort()
        controllers.delete(message.id)
        return
    }

    const { id, blendMode, alpha, urls, cacheFlags } = message
    const controller = new AbortController()
    controllers.set(id, controller)

    const respond = (data: ArrayBuffer | null) => {
        controllers.delete(id)
        const response: CompositeResponse = { type: 'COMPOSITE_COMPLETE', id, data }
        if (data) {
            self.postMessage(response, [data])
        } else {
            self.postMessage(response)
        }
    }

    try {
        const activeUrls = alpha === 0 ? urls.slice(0, 1) : urls
        const bitmaps = await Promise.all(activeUrls.map((u, i) => loadLayer(u, cacheFlags[i], controller.signal)))

        if (controller.signal.aborted) {
            bitmaps.forEach(b => b?.close())
            return
        }

        const canvas = new OffscreenCanvas(256, 256)
        const ctx = canvas.getContext('2d')!
        ctx.clearRect(0, 0, canvas.width, canvas.height)

        for (let i = 0; i < bitmaps.length; i++) {
            const bitmap = bitmaps[i]
            if (!bitmap) continue
            if (i === 0) {
                ctx.globalCompositeOperation = 'source-over'
                ctx.globalAlpha = 1
            } else {
                ctx.globalCompositeOperation = blendMode
                ctx.globalAlpha = alpha
            }
            ctx.drawImage(bitmap, 0, 0)
            bitmap.close()
        }

        if (controller.signal.aborted) return

        const blob = await canvas.convertToBlob()
        respond(await blob.arrayBuffer())
    } catch {
        if (!controller.signal.aborted) respond(null)
    }
})
