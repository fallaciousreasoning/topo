// Shared fuzzy-ish text matching for search (geocode.ts) and the tracks/points list filters.

// Many NZ place names carry macrons (Wānaka, Tītahi, Pōneke, ...), but most
// people don't bother typing them - normalize both sides so "wanaka" still
// matches "Lake Wānaka".
export const stripDiacritics = (value: string) =>
    value.normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Lowercased, diacritic-free, whitespace-split query words. */
export const queryParts = (query: string) =>
    stripDiacritics(query.toLowerCase()).split(/\s+/).filter(p => p)

/**
 * Ranks how well `text` matches every word in `parts` (from queryParts). 0 means at least one
 * word doesn't appear; higher is better - words near the start and in query order rank higher.
 */
export const matchRank = (parts: string[], text: string) => {
    const lower = stripDiacritics(text.toLowerCase());
    let rank = 0
    let lastMatchIndex: number | undefined = undefined

    for (const part of parts) {
        const matchIndex = lower.indexOf(part)
        if (matchIndex === -1) return 0

        // If this is the first part, rank it higher if its at the start than if its somewhere else.
        if (lastMatchIndex === undefined) {
            rank += (matchIndex === 0
                ? 1
                : 1 / matchIndex)
        } else {
            const numerator = matchIndex <= lastMatchIndex ? 0.5 : 1
            rank += numerator / Math.abs(matchIndex - lastMatchIndex)
        }
    }
    return rank
}

/**
 * Whether every query word appears somewhere across `texts` (each word may match a different
 * text - e.g. "tongariro shared" matches a track named Tongariro tagged "shared"). An empty query
 * matches everything.
 */
export const matchesAll = (parts: string[], texts: (string | undefined)[]) => {
    const haystack = texts
        .filter((t): t is string => !!t)
        .map(t => stripDiacritics(t.toLowerCase()))
    return parts.every(part => haystack.some(h => h.includes(part)))
}
