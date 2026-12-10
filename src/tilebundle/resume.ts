import db, { Download } from '../caches/indexeddb'
import { cacherPromise } from '../caches/cachingProtocol'
import { NZ_REGIONS } from './regions'
import { getBundleUrl, getBundleTileExt } from './download'
import { downloadBundleViaWorker } from '../caches/tileWorkerProtocol'
import { downloadViewportTiles } from './viewport'
import { polygonBbox, bboxesOverlap } from '../utils/bbox'

const PROGRESS_WRITE_INTERVAL_MS = 200

const activeDownloads = new Map<number, AbortController>()

// Hold a screen wake lock while any download is running, so the screen sleeping (and the browser
// then throttling or suspending the page) doesn't stall a multi-gigabyte download. Best-effort:
// unsupported browsers, or a request the browser refuses (e.g. battery saver), just go without.
// The browser drops the lock whenever the page is hidden, so it's re-requested on becoming visible.
let wakeLock: WakeLockSentinel | null = null

// Updates are chained so two overlapping calls (e.g. two downloads starting together) can't both
// see no lock, both request one, and leak the first.
let wakeLockUpdate = Promise.resolve()
function updateWakeLock(): void {
    wakeLockUpdate = wakeLockUpdate.then(syncWakeLock)
}

async function syncWakeLock(): Promise<void> {
    if (!('wakeLock' in navigator)) return
    const wanted = activeDownloads.size > 0 && document.visibilityState === 'visible'
    if (wanted && (!wakeLock || wakeLock.released)) {
        try {
            wakeLock = await navigator.wakeLock.request('screen')
        } catch {
            wakeLock = null
        }
    } else if (!wanted) {
        await releaseWakeLock()
    }
}

async function releaseWakeLock(): Promise<void> {
    const lock = wakeLock
    wakeLock = null
    await lock?.release().catch(() => {})
}

if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => { updateWakeLock() })
}

/**
 * Cancel a download, however it's currently running. If a runner is actively fetching it, this
 * aborts it — `runDownload`'s catch block then removes the record and any tiles it wrote. If the
 * record is just sitting at 'downloading' with no active runner (e.g. orphaned by a crash before
 * the auto-resumer picked it back up), there's nothing to abort, so it's removed directly instead —
 * otherwise cancelling such a download would silently do nothing.
 */
export async function cancelDownload(download: Download): Promise<void> {
    const controller = download.id != null ? activeDownloads.get(download.id) : undefined
    if (controller) {
        controller.abort()
    } else {
        await removeDownload(download)
    }
}

/**
 * Delete a download's record and, unless another download for the same layer covers overlapping
 * ground, the tiles it wrote too — so cancelling or removing one download never destroys tiles
 * that another download still relies on.
 *
 * The record is deleted first so the Downloads list (reactive on the DB) updates immediately —
 * the tile cleanup that follows can be a slow full-layer scan for a large download, and there's
 * no reason to make the user wait on it just to see the row disappear.
 */
export async function removeDownload(download: Download): Promise<void> {
    await db.deleteDownload(download)

    const bbox = polygonBbox(download.polygon)
    const others = await db.getDownloads()
    const overlapsAnother = others.some(d =>
        d.id !== download.id &&
        d.layerId === download.layerId &&
        bboxesOverlap(polygonBbox(d.polygon), bbox)
    )

    if (!overlapsAnother) {
        const [west, south, east, north] = bbox
        const cacher = await cacherPromise.then(r => r.default)
        await cacher.deleteTilesInBbox(download.layerId, west, south, east, north)
    }
}

/**
 * Run (or resume) a download to completion, updating its DB record as it progresses.
 *
 * Per-tile viewport downloads skip tiles already present in the cache, so an interrupted
 * download (e.g. by a page reload) picks back up close to where it left off rather than
 * re-fetching everything. Region bundle downloads resume via an HTTP Range request from the
 * last checkpointed byte offset (`download.resumeOffset`), so an interrupted multi-gigabyte
 * download doesn't have to restart from byte 0.
 *
 * If cancelled via `cancelDownload`, any tiles already written for it are deleted and the
 * download record itself is removed, rather than being left in an error state.
 *
 * A no-op if this download id is already running — callers like `ResumeDownloads` (which
 * re-resumes anything still marked 'downloading' on every mount, e.g. after a dev-mode HMR
 * remount while a download is in flight) can otherwise fire a second concurrent fetch for the
 * same id. `activeDownloads` would then just overwrite the first run's controller, orphaning it
 * with no way to cancel it — it keeps fetching and writing tiles in the background indefinitely.
 */
export async function runDownload(download: Download, onProgress?: (progress: number) => void): Promise<void> {
    if (download.id == null) throw new Error('Cannot run a download without an id')
    if (activeDownloads.has(download.id)) return

    const controller = new AbortController()
    activeDownloads.set(download.id, controller)
    updateWakeLock()

    console.log('[runDownload] starting:', {
        id: download.id, layerId: download.layerId, regionId: download.regionId,
        resumeOffset: download.resumeOffset, previousError: download.error,
    })

    // All incremental DB writes below build on this, rather than the original `download` snapshot,
    // so they don't stomp on each other's fields (e.g. a progress write undoing a checkpoint write).
    let current: Download = { ...download, status: 'downloading', error: undefined }
    await db.updateDownload(current)

    // Persisting progress/checkpoint state is best-effort and always reads the latest `current`
    // when it actually runs, so it's safe to drop a persist request that arrives while another is
    // still in flight rather than queueing it — on a slow/contended device (e.g. a phone under
    // thermal throttling), IndexedDB writes can take longer than the interval between progress
    // ticks, and without this guard each tick fires an unawaited `db.updateDownload` regardless of
    // whether earlier ones have resolved, so they pile up with no bound for the life of the download.
    let dbWriteInFlight = false
    const persistCurrent = () => {
        if (dbWriteInFlight) return
        dbWriteInFlight = true
        db.updateDownload(current).finally(() => { dbWriteInFlight = false })
    }

    let lastWriteTime = 0
    let lastBytes = 0
    const throttledProgress = (p: number, bytes: number) => {
        onProgress?.(p)
        lastBytes = bytes
        const now = Date.now()
        if (now - lastWriteTime > PROGRESS_WRITE_INTERVAL_MS) {
            lastWriteTime = now
            current = { ...current, progress: p, bytesDownloaded: bytes }
            persistCurrent()
        }
    }
    const persistCheckpoint = (offset: number) => {
        current = { ...current, resumeOffset: offset }
        persistCurrent()
    }

    try {
        let tilesWritten: number
        if (download.regionId !== null) {
            const region = NZ_REGIONS.find(r => r.id === download.regionId)
            if (!region) throw new Error(`Unknown region: ${download.regionId}`)
            tilesWritten = await downloadBundleViaWorker(
                getBundleUrl(download.layerId, region.code, download.maxZoom),
                download.layerId,
                getBundleTileExt(download.layerId),
                throttledProgress,
                controller.signal,
                download.resumeOffset ?? 0,
                persistCheckpoint,
            )
        } else {
            tilesWritten = await downloadViewportTiles(
                download.layerId,
                polygonBbox(download.polygon),
                download.minZoom,
                download.maxZoom,
                throttledProgress,
                controller.signal,
            )
        }
        current = { ...current, status: 'complete', progress: 1, tilesDownloaded: tilesWritten, bytesDownloaded: lastBytes, resumeOffset: 0 }
        await db.updateDownload(current)
    } catch (err) {
        if (controller.signal.aborted) {
            await removeDownload(download)
        } else {
            console.error('[runDownload] failed:', {
                id: download.id, layerId: download.layerId, regionId: download.regionId,
                resumeOffset: download.resumeOffset,
            }, err)
            current = { ...current, status: 'error', error: String(err) }
            await db.updateDownload(current)
        }
    } finally {
        activeDownloads.delete(download.id)
        updateWakeLock()
    }
}
