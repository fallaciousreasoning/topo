/**
 * Opens a /place/... URL (see src/seo/urls.ts) as the live map at that place, before the router
 * first reads the URL. The /place URL stays in the address bar: it's registered as an alias for
 * the `location/...` page clicking that place on the map opens (see pageAliases in
 * src/routing/router.tsx), and the place's map view goes in the query.
 *
 * Normally the server-rendered page (api/place.ts) carries the route in a `topo-route` meta tag,
 * so this is synchronous. When the page came from the service worker's cached app shell instead
 * (offline), it's looked up from the same detail files the server uses.
 */
import { pageAliases, pageTitles } from '../routing/router'
import { readUrl } from '../routing/url'
import { DetailShard, lookupDetail, routeFor } from './records'
import { parsePlacePath } from './urls'

/** Search engine crawlers that run JavaScript. Explicit names rather than a
 * generic /bot/ - that would also catch real phones (e.g. Cubot handsets). */
const CRAWLER_UA = /googlebot|google-inspectiontool|googleother|storebot-google|adsbot-google|mediapartners-google|bingbot|adidxbot|bingpreview|msnbot|duckduckbot|yandex(bot)?|baiduspider|applebot|slurp|petalbot|seznambot|naverbot|yeti\/|sogou|ahrefsbot|semrushbot|mj12bot|dotbot|rogerbot|screaming frog/i

export const isCrawler = () => CRAWLER_UA.test(navigator.userAgent)

/**
 * Points the URL at `route` (the old hash-param form, as routeFor() and the meta tag give it)
 * while keeping the /place path: registers the alias, and fills in the place's lat/lon/zoom
 * unless the URL already says where to look (a link copied after panning around).
 */
const showPlace = (route: string, path: string, force = false) => {
    const { params } = readUrl(new URL('/#' + route, location.origin))
    if (!params.page) return
    pageAliases.set(params.page, path)

    const search = new URLSearchParams(location.search)
    if (force || !search.has('lat') || !search.has('lon')) {
        for (const key of ['lat', 'lon', 'zoom'] as const) {
            if (params[key] !== undefined) search.set(key, String(params[key]))
        }
    }
    history.replaceState(history.state, '', path + '?' + search.toString() + location.hash)
}

/**
 * Returns 'static' when the server-rendered page should be left as it is: a crawler that renders
 * JavaScript would otherwise see the content replaced by the map, and index that instead of the
 * place's page. Decided here rather than on the server so the CDN can keep serving one cached
 * copy of each page to everyone.
 */
export const applyPlacePath = (): 'static' | undefined => {
    const ref = parsePlacePath(location.pathname)
    if (!ref) return

    const route = document.querySelector('meta[name="topo-route"]')?.getAttribute('content')
    if (route && isCrawler()) return 'static'
    if (route) {
        showPlace(route, location.pathname)
        // Keep the server-rendered title for as long as this place is what's open.
        const page = readUrl(new URL('/#' + route, location.origin)).params.page
        if (page) pageTitles.set(page, document.title)
        return
    }

    // No server-rendered page (offline) - the map opens wherever the user last was, then flies to
    // the place once it's resolved. The router picks the new URL up on popstate.
    const placePath = location.pathname
    history.replaceState(history.state, '', '/' + location.search + location.hash)
    lookupDetail(path => fetch(path).then(r => r.json() as Promise<DetailShard>), ref.kind, ref.id)
        .then(detail => {
            // Unless the user has already opened something else.
            if (!detail || location.pathname !== '/') return
            showPlace(routeFor(detail), placePath, true)
            dispatchEvent(new PopStateEvent('popstate'))
        })
        .catch(() => { /* offline and not cached - just stay on the map */ })
}
