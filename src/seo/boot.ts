/**
 * Turns a /place/... URL (see src/seo/urls.ts) into the app's own hash route
 * before the router first reads it, so opening an indexed page lands on the
 * live map at that place, under the usual `/#page=location/...` URL.
 *
 * Normally the server-rendered page (api/place.ts) carries the route in a
 * `topo-route` meta tag, so this is synchronous. When the page came from the
 * service worker's cached app shell instead (offline), it's looked up from
 * the same detail files the server uses.
 */
import { Detail, DetailShard, routeFor } from './records'
import { detailPath, parsePlacePath } from './urls'

const VIEW_STORAGE_KEY = 'map-view-info' // see src/routing/router.tsx

/** The router fills params missing from the hash from localStorage only on
 * first load - a later hashchange falls back to defaults instead. Carry the
 * user's basemap and overlays over explicitly so a late route doesn't reset them. */
const withStoredView = (route: string) => {
    const params = new URLSearchParams(route)
    try {
        const stored = JSON.parse(localStorage.getItem(VIEW_STORAGE_KEY) ?? 'null')
        if (stored?.basemap) params.set('basemap', stored.basemap)
        if (Array.isArray(stored?.overlays)) params.set('overlays', stored.overlays.join(','))
    } catch { }
    return params.toString()
}

const resolve = async (kind: Parameters<typeof detailPath>[0], id: string): Promise<Detail | null> => {
    const shard: DetailShard = await fetch(detailPath(kind, id)).then(r => r.json())
    const target = shard.items[id] ? id : shard.aliases?.[id]
    if (!target) return null
    if (shard.items[target]) return shard.items[target]
    const aliased: DetailShard = await fetch(detailPath(kind, target)).then(r => r.json())
    return aliased.items[target] ?? null
}

export const applyPlacePath = () => {
    const ref = parsePlacePath(location.pathname)
    if (!ref) return

    const route = document.querySelector('meta[name="topo-route"]')?.getAttribute('content')
    if (route) {
        history.replaceState(null, '', '/#' + route)
        return
    }

    // Get off the /place URL straight away - the map opens wherever the user
    // last was, then flies to the place once it's resolved.
    history.replaceState(null, '', '/' + location.hash)
    resolve(ref.kind, ref.id)
        .then(detail => {
            if (detail) location.hash = withStoredView(routeFor(detail))
        })
        .catch(() => { /* offline and not cached - just stay on the map */ })
}
