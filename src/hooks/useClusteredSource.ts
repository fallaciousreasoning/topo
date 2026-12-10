import { useEffect } from "react"
import Supercluster from "supercluster"
import type { GeoJSONSource } from "maplibre-gl"
import { useMap } from "../map/Map"

/**
 * Clusters point features client-side with Supercluster and keeps the GeoJSON source `sourceId`
 * filled with the clusters for the current zoom. Each feature must carry its own geometry in
 * `properties.geometry`: a cluster is drawn at its representative member's position (taken from
 * the reduced properties) rather than the cluster centroid.
 *
 * Clusters only change per integer zoom (and not at all past maxZoom, where every point is
 * unclustered), so this only reclusters when that clamped floor zoom changes, not on every frame
 * of a zoom animation.
 */
export function useClusteredSource(
    sourceId: string,
    features: GeoJSON.Feature<GeoJSON.Point>[] | undefined,
    options: Supercluster.Options<any, any> & { maxZoom: number },
) {
    const { map } = useMap()

    useEffect(() => {
        if (!features) return
        const cluster = new Supercluster(options)
        cluster.load(features)

        let lastZoom: number | undefined
        const update = () => {
            const zoom = Math.min(Math.floor(map.getZoom()), options.maxZoom + 1)
            if (zoom === lastZoom) return
            lastZoom = zoom
            const clusters = cluster.getClusters([-180, -85, 180, 85], zoom);
            (map.getSource(sourceId) as GeoJSONSource | undefined)?.setData({
                type: 'FeatureCollection',
                features: clusters.map(c => c.id ? { ...c, geometry: c.properties.geometry } : c),
            })
        }

        update()
        map.on('zoom', update)
        return () => { map.off('zoom', update) }
    }, [features])
}
