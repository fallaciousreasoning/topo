// Builders and parsers for the `page` route param, so the format of each page's path lives in one
// place. Pure (no React) so it can be unit tested and used outside components.

/** The page for a map location, optionally labelled with a place name. */
export const locationPage = (lat: number | string, lon: number | string, name?: string | null) =>
    name ? `location/${lat}/${lon}/${encodeURIComponent(name)}` : `location/${lat}/${lon}`

export const pointPage = (id: number | string) => `point/${id}`
export const trackPage = (id: number | string) => `track/${id}`
export const tagPage = (id: string) => `tag/${id}`

export type PageParams = Record<string, string | undefined>

/**
 * Matches `page` against a pattern like `location/:lat/:lng/:name?`. Returns the (URI-decoded)
 * params, or null when it doesn't match. `:param?` may be missing; without `exact`, the page may
 * also have extra trailing segments.
 */
export function matchPage(page: string | null | undefined, pattern: string, exact = false): PageParams | null {
    if (!page) return null

    const patternParts = pattern.split("/")
    const pageParts = page.split("/")
    if (exact && pageParts.length !== patternParts.length) return null

    const params: PageParams = {}
    for (let i = 0; i < patternParts.length; ++i) {
        const patternPart = patternParts[i]
        const pagePart = pageParts[i]

        if (patternPart.startsWith(":")) {
            const optional = patternPart.endsWith("?")
            if (!pagePart && !optional) return null
            params[patternPart.slice(1, optional ? -1 : undefined)] = pagePart ? safeDecode(pagePart) : undefined
            continue
        }

        if (patternPart !== pagePart) return null
    }
    return params
}

const safeDecode = (part: string) => {
    try {
        return decodeURIComponent(part)
    } catch {
        return part
    }
}

export interface LocationPage {
    lat: number
    lon: number
    name?: string
}

/** The coordinates (and name) of a `location/...` page, or null for any other page. */
export function parseLocationPage(page: string | null | undefined): LocationPage | null {
    const match = matchPage(page, "location/:lat/:lon/:name?")
    if (!match) return null
    const lat = parseFloat(match.lat!)
    const lon = parseFloat(match.lon!)
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
    return { lat, lon, name: match.name }
}

/** The id from a `<kind>/<id>` page (e.g. `track/12`), or null for any other page. */
export function pageId(page: string | null | undefined, kind: "point" | "track" | "tag"): string | null {
    return matchPage(page, `${kind}/:id`)?.id ?? null
}

/** Like pageId, for the numeric ids of points and tracks. */
export function numericPageId(page: string | null | undefined, kind: "point" | "track"): number | null {
    const id = parseInt(pageId(page, kind) ?? "")
    return Number.isNaN(id) ? null : id
}
