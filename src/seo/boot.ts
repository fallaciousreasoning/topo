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
import { DetailShard, lookupDetail, routeFor } from './records'
import { parsePlacePath } from './urls'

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

/** Search engine crawlers that run JavaScript. Explicit names rather than a
 * generic /bot/ - that would also catch real phones (e.g. Cubot handsets). */
const CRAWLER_UA = /googlebot|google-inspectiontool|googleother|storebot-google|adsbot-google|mediapartners-google|bingbot|adidxbot|bingpreview|msnbot|duckduckbot|yandex(bot)?|baiduspider|applebot|slurp|petalbot|seznambot|naverbot|yeti\/|sogou|ahrefsbot|semrushbot|mj12bot|dotbot|rogerbot|screaming frog/i

export const isCrawler = () => CRAWLER_UA.test(navigator.userAgent)

/**
 * Returns 'static' when the server-rendered page should be left as it is: a
 * crawler that renders JavaScript would otherwise see the URL change to
 * `/#...` and the content replaced by the map - which reads as a redirect to
 * the home page. Decided here rather than on the server so the CDN can keep
 * serving one cached copy of each page to everyone.
 */
export const applyPlacePath = (): 'static' | undefined => {
    const ref = parsePlacePath(location.pathname)
    if (!ref) return

    const route = document.querySelector('meta[name="topo-route"]')?.getAttribute('content')
    if (route && isCrawler()) return 'static'
    if (route) {
        history.replaceState(null, '', '/#' + route)
        return
    }

    // Get off the /place URL straight away - the map opens wherever the user
    // last was, then flies to the place once it's resolved.
    history.replaceState(null, '', '/' + location.hash)
    lookupDetail(path => fetch(path).then(r => r.json() as Promise<DetailShard>), ref.kind, ref.id)
        .then(detail => {
            if (detail) location.hash = withStoredView(routeFor(detail))
        })
        .catch(() => { /* offline and not cached - just stay on the map */ })
}
