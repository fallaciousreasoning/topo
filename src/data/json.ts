const cache = new Map<string, Promise<unknown>>()

/**
 * Fetches and parses a JSON file once per session, shared by everything that asks for the same
 * URL (e.g. a map layer and search both reading /data/landforms.json). A failed load isn't
 * remembered, so the next call retries - e.g. once back online - instead of staying broken for
 * the rest of the session.
 */
export function cachedJson<T>(url: string): Promise<T> {
    let promise = cache.get(url) as Promise<T> | undefined
    if (!promise) {
        promise = fetch(url).then(r => {
            if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`)
            return r.json() as Promise<T>
        })
        promise.catch(() => cache.delete(url))
        cache.set(url, promise)
    }
    return promise
}

/** Forgets every cached response - for tests. */
export const clearJsonCache = () => cache.clear()
