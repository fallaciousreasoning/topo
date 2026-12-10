import type Supercluster from "supercluster"

export interface PeakProperties {
    name: string
    /** Metres; 0 when unknown (gazetteer-only peaks). */
    elevation: number
    /** The peak's own position - a cluster is drawn here rather than at its centroid. */
    geometry: GeoJSON.Point
    source: 'climbnz' | 'gazetteer'
    /** climbnz link, for climbnz peaks. */
    id?: string
}

/**
 * Clusters peaks so each cluster shows its highest peak: Supercluster seeds a cluster with a copy
 * of its first member's properties and folds the rest in with `reduce`, so taking over a higher
 * member's properties (name, elevation, position, ...) leaves the cluster as its highest peak.
 * Ties, and peaks with no known elevation, keep whichever came first.
 */
export const peakClusterOptions = {
    maxZoom: 10,
    reduce: (cluster: PeakProperties, peak: PeakProperties) => {
        if (peak.elevation > cluster.elevation) Object.assign(cluster, peak)
    },
} satisfies Supercluster.Options<PeakProperties, PeakProperties>
