import React from "react";
import { useClusteredSource } from "../hooks/useClusteredSource";
import { useLayerHandler } from "../hooks/useLayerClickHandler";
import { usePromise } from "../hooks/usePromise";
import { useRouteUpdater } from "../routing/router";
import { OverlayDefinition } from "./config";
import { getHuts } from "../data/huts";
import Source from "../map/Source";
import Layer from "../map/Layer";
import { locationPage } from "../routing/routes";

const getHutsGeoJson = async () => {
    const huts = await getHuts()
    const geojson: GeoJSON.GeoJSON = {
        type: 'FeatureCollection',
        features: huts.map(h => {
            const geometry = {
                type: 'Point' as const,
                coordinates: [h.lon, h.lat]
            }
            return {
                type: 'Feature' as const,
                geometry,
                properties: { message: h.name, geometry }
            }
        })
    }
    return geojson
}

const CLUSTER_OPTIONS = { maxZoom: 11, reduce: () => {} }

export default {
    id: 'huts',
    name: 'Huts',
    description: 'NZ Backcountry Huts',
    type: 'overlay',
    cacheable: false,
    source: () => {
        const { result } = usePromise(getHutsGeoJson, [])
        const updateRoute = useRouteUpdater()

        useClusteredSource('huts', result?.features as GeoJSON.Feature<GeoJSON.Point>[] | undefined, CLUSTER_OPTIONS)

        useLayerHandler('click', 'huts-point', e => {
            const hutFeature = e.features?.[0]
            if (!hutFeature) return
            const hutName = hutFeature.properties?.message
            if (!hutName) return
            const point = hutFeature.geometry as GeoJSON.Point
            updateRoute({
                page: locationPage(point.coordinates[1], point.coordinates[0], hutName)
            })
        })

        if (!result) return null
        return <Source id="huts" spec={{ type: 'geojson', data: { type: 'FeatureCollection', features: [] } }}>
            <Layer layer={{
                id: 'huts-point',
                type: 'circle',
                source: 'huts',
                paint: { 'circle-color': 'transparent', 'circle-radius': 15 }
            }} />
            <Layer layer={{
                id: 'huts-point-icon',
                type: 'symbol',
                source: 'huts',
                layout: { 'icon-image': 'building_pnt_hut' }
            }} />
        </Source>
    }
} as OverlayDefinition
