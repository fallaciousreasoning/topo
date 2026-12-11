import * as React from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { GeoJSONSource } from 'maplibre-gl'
import db from '../caches/indexeddb'
import { useParams, useRouteUpdater } from '../routing/router'
import { buildFullCoordinates } from '../tracks/trackUtils'
import { useMap } from '../map/Map'
import { useLayerHandler, usePointerCursor } from '../hooks/useLayerClickHandler'
import Source from '../map/Source'
import Layer from '../map/Layer'
import { useIsItemVisible } from '../sync/tagVisibility'
import { OverlayDefinition } from './config'
import { trackPage } from "../routing/routes";
import { DEFAULT_ITEM_COLOR } from "../tracks/itemDisplay";

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

const HIT_LAYER = 'user-tracks-hit'
/** Pixels - the drawn line is 3px, which is hard to hit, especially with a finger. */
const HIT_WIDTH = 16

function TracksLayer() {
  const { map } = useMap()
  const { editingFeature } = useParams()
  const updateRoute = useRouteUpdater()
  const tracks = useLiveQuery(() => db.getTracks(), []) ?? []
  const isVisible = useIsItemVisible()

  const geojson = React.useMemo(() => {
    if (editingFeature) return EMPTY
    const features = tracks
      .filter(t => t.coordinates.length >= 2 && isVisible(t.tags))
      .map(t => ({
        type: 'Feature' as const,
        geometry: {
          type: 'LineString' as const,
          coordinates: buildFullCoordinates(t),
        },
        properties: { id: t.id, name: t.name ?? `Track ${t.id}`, color: t.color ?? DEFAULT_ITEM_COLOR },
      }))
    return { type: 'FeatureCollection' as const, features }
  }, [tracks, editingFeature, isVisible])

  React.useEffect(() => {
    const source = map.getSource('user-tracks') as GeoJSONSource | undefined
    source?.setData(geojson)
  }, [map, geojson])

  useLayerHandler('click', HIT_LAYER, React.useCallback(e => {
    const id = e.features?.[0]?.properties?.id
    if (id != null) updateRoute({ page: trackPage(id) })
  }, [updateRoute]))
  usePointerCursor(HIT_LAYER)

  return (
    <Source id="user-tracks" spec={{ type: 'geojson', data: EMPTY }}>
      <Layer
        layer={{
          id: 'user-tracks-line',
          type: 'line',
          source: 'user-tracks',
          paint: {
            'line-color': ['get', 'color'],
            'line-width': 3,
            'line-opacity': 0.6,
          },
        }}
      />
      {/* Invisible and wider than the drawn line, so a track is easy to tap */}
      <Layer
        layer={{
          id: HIT_LAYER,
          type: 'line',
          source: 'user-tracks',
          paint: {
            'line-color': '#000',
            'line-width': HIT_WIDTH,
            'line-opacity': 0,
          },
        }}
      />
    </Source>
  )
}

export default {
  id: 'user-tracks',
  name: 'Tracks',
  description: 'Your saved tracks',
  type: 'overlay',
  cacheable: false,
  source: TracksLayer,
} as OverlayDefinition
