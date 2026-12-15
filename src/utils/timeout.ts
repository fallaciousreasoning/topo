/**
 * `promise`, or `fallback` if it hasn't settled within `ms`. For lookups that can hang rather than
 * fail - e.g. IndexedDB while another instance of the app (a frozen background PWA) blocks the
 * database from opening, or a stalled fetch - so one stuck source can't hold up everything else.
 */
export const withTimeout = <T, F>(promise: Promise<T>, ms: number, fallback: F): Promise<T | F> =>
    new Promise(resolve => {
        const timer = setTimeout(() => resolve(fallback), ms)
        promise.then(
            value => { clearTimeout(timer); resolve(value) },
            () => { clearTimeout(timer); resolve(fallback) },
        )
    })
