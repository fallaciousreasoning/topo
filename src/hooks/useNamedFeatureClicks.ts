import { useCallback } from "react"
import type { MapLayerMouseEvent } from "maplibre-gl"
import { useLayerHandler, usePointerCursor } from "./useLayerClickHandler"
import { useRouteUpdater } from "../routing/router"
import { locationPage } from "../routing/routes"

/**
 * Makes a named-feature layer's features open their location page when clicked, with a pointer
 * cursor over them. `areas` are polygon/line layers, opened where they were clicked; `points` are
 * point layers (e.g. gazetteer-only features with no real shape), opened at the point itself.
 */
export function useNamedFeatureClicks({ areas = [], points = [] }: { areas?: string[], points?: string[] }) {
    const updateRoute = useRouteUpdater()

    const openArea = useCallback((e: MapLayerMouseEvent) => {
        const name = e.features?.[0]?.properties?.name
        if (!name) return
        updateRoute({ page: locationPage(e.lngLat.lat, e.lngLat.lng, name) })
    }, [updateRoute])

    const openPoint = useCallback((e: MapLayerMouseEvent) => {
        const feature = e.features?.[0]
        const name = feature?.properties?.name
        if (!name || feature.geometry.type !== 'Point') return
        const [lng, lat] = feature.geometry.coordinates
        updateRoute({ page: locationPage(lat, lng, name) })
    }, [updateRoute])

    useLayerHandler('click', areas, openArea)
    useLayerHandler('click', points, openPoint)
    usePointerCursor([...areas, ...points])
}
