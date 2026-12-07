// Device/connection capability checks. Safe to import from workers as well as the main
// thread: everything here only touches `navigator`, which both expose.

interface NetworkInformation {
    saveData: boolean,
    effectiveType: 'slow-2g' | '2g' | '3g' | '4g',
}

/**
 * Rough "this is a cheap phone" heuristic: few cores or little RAM. `deviceMemory` is
 * Chromium-only (and capped at 8), `hardwareConcurrency` is everywhere - either one
 * reporting low is enough.
 */
export function isLowEndDevice(): boolean {
    const nav = navigator as Navigator & { deviceMemory?: number }
    if (nav.deviceMemory !== undefined && nav.deviceMemory <= 4) return true
    if (nav.hardwareConcurrency !== undefined && nav.hardwareConcurrency <= 4) return true
    return false
}

export function hasGoodConnection(): boolean {
    const connection: NetworkInformation | undefined = (navigator as any).connection
    if (!connection) return true
    return !connection.saveData && connection.effectiveType === '4g'
}

/**
 * Whether tile loads should race the offline cache against the network (fastest wins) rather
 * than checking the cache first. Racing shaves latency off cache hits on fast devices, but it
 * means every cached tile is still downloaded too - wasted bandwidth, decode and CPU that low-end
 * devices and poor connections can't afford.
 */
export function shouldRaceCacheAndNetwork(): boolean {
    return hasGoodConnection() && !isLowEndDevice()
}
