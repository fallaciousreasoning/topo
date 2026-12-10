import * as React from 'react'
import Control from './Control'
import { baseLayers, overlays, defaultOverlaysForBasemap, PER_BASEMAP_OVERLAY_IDS } from '../layers/layerDefinition'
import { useParams, useRouteUpdater } from '../routing/router'
import { useMap } from '../map/Map'
import { getRememberedOverlays, rememberOverlaysForBasemap, useAvailableLayers } from '../utils/settings'
import OpacityDialog, { getOpacity } from './OpacityDialog'

export default function LayersControl() {
    const routeParams = useParams()
    const updateParams = useRouteUpdater()
    const menuRef = React.useRef<HTMLDivElement>(null)
    const { map } = useMap()
    const availableBaseLayers = useAvailableLayers(baseLayers)

    const [open, setOpen] = React.useState(false)
    const [opacityDialog, setOpacityDialog] = React.useState<{ layerId: string, layerName: string, defaultOpacity: number } | null>(null)
    const toggleOverlay = (overlayId: string, checked: boolean) => {
        if (checked) {
            updateParams({
                overlays: [...routeParams.overlays, overlayId]
            })
        } else {
            updateParams({
                overlays: routeParams.overlays.filter(r => r !== overlayId)
            })
        }
    }

    // Only PER_BASEMAP_OVERLAY_IDS (contours, hillshade, place names) are
    // remembered per base layer - switching remembers what was showing for
    // just those on the one we're leaving (so coming back to it later
    // restores it), and either restores or picks a sensible default for just
    // those on the one we're switching to (see defaultOverlaysForBasemap).
    // Every other overlay (huts, mountains, tracks, hunting, ...) is shared
    // - left exactly as it was, not reset or restored by the switch at all.
    const selectBasemap = (basemapId: string) => {
        if (basemapId === routeParams.basemap) return

        const isPerBasemap = (id: string) => PER_BASEMAP_OVERLAY_IDS.includes(id)
        const sharedOverlays = routeParams.overlays.filter(id => !isPerBasemap(id))
        const outgoingTracked = routeParams.overlays.filter(isPerBasemap)

        rememberOverlaysForBasemap(routeParams.basemap, outgoingTracked)
        const incomingTracked = getRememberedOverlays(basemapId)
            ?? defaultOverlaysForBasemap(basemapId).filter(isPerBasemap)

        updateParams({ basemap: basemapId, overlays: [...sharedOverlays, ...incomingTracked] })
    }

    const handleOpacityChange = (layerId: string, opacity: number) => {
        if (!map) return

        // Update different layer types based on the layer ID
        if (layerId === 'hillshade') {
            if (map.getLayer('hillshade')) {
                map.setPaintProperty('hillshade', 'hillshade-opacity' as any, opacity)
            }
        } else if (layerId === 'contour-source') {
            if (map.getLayer('contour-lines')) {
                map.setPaintProperty('contour-lines', 'line-opacity', opacity)
            }
            if (map.getLayer('contour-labels')) {
                map.setPaintProperty('contour-labels', 'text-opacity', opacity)
            }
        } else if (layerId === 'slope-angle') {
            if (map.getLayer('slope-angle')) {
                map.setPaintProperty('slope-angle', 'raster-opacity', opacity)
            }
        } else if (layerId === 'utm-grid') {
            if (map.getLayer('utm-grid-lines')) {
                map.setPaintProperty('utm-grid-lines', 'line-opacity', opacity)
            }
        }
    }

    const openOpacityDialog = (layerId: string, layerName: string, defaultOpacity: number) => {
        setOpacityDialog({ layerId, layerName, defaultOpacity })
        setOpen(false) // Close the layers menu when opening opacity dialog
    }

    const closeOpacityDialog = () => {
        setOpacityDialog(null)
    }

    // Apply stored opacity values when layers are loaded
    React.useEffect(() => {
        if (!map) return
        
        const applyStoredOpacities = () => {
            overlays.forEach(overlay => {
                if (overlay.defaultOpacity !== undefined && routeParams.overlays.includes(overlay.id)) {
                    const opacity = getOpacity(overlay.id, overlay.defaultOpacity)
                    handleOpacityChange(overlay.id, opacity)
                }
            })
        }
        
        // Apply opacities after a short delay to ensure layers are loaded
        const timeoutId = setTimeout(applyStoredOpacities, 100)
        return () => clearTimeout(timeoutId)
    }, [map, routeParams.overlays])

    React.useLayoutEffect(() => {
        if (!open) return

        const handler = (e: MouseEvent) => {
            if (!e.composedPath().includes(menuRef.current!))
                setOpen(false)
        }
        document.addEventListener('click',  handler)
        return () => {
            document.removeEventListener('click', handler)
        }
    }, [open])

    return <Control position='top-right'>
        <div className='relative inline' ref={menuRef}>
            {open && <div className='absolute top-0 bg-white right-1 w-52 z-10 shadow rounded border-gray-300 border p-2'>
                <div>
                    <h4 className='text-foreground font-bold'>Base Maps</h4>
                    <ul>
                        {availableBaseLayers.map(m => <li key={m.id}>
                            <label className='flex items-center gap-1'>
                                <input type="radio" value={m.id} checked={routeParams.basemap === m.id} onChange={() => selectBasemap(m.id)} />
                                {m.name}
                            </label>
                        </li>)}
                    </ul>
                </div>
                <hr className='my-2' />
                <div>
                    <h4 className='text-foreground font-bold'>
                        Overlays
                    </h4>
                    <ul>
                        {overlays.map(m => <li key={m.id}>
                            <div className="flex items-center justify-between gap-2">
                                <label className='flex items-center gap-1 flex-1'>
                                    <input type="checkbox" checked={routeParams.overlays.includes(m.id)} onChange={e => toggleOverlay(m.id, e.target.checked)} />
                                    {m.name}
                                </label>
                                {m.defaultOpacity !== undefined && routeParams.overlays.includes(m.id) && (
                                    <button
                                        onClick={() => openOpacityDialog(m.id, m.name, m.defaultOpacity!)}
                                        className="text-blue-600 hover:text-blue-800 hover:underline text-xs cursor-pointer !bg-transparent !p-0 !h-auto"
                                        title={`Adjust ${m.name} opacity`}
                                    >
                                        {Math.round(getOpacity(m.id, m.defaultOpacity) * 100)}%
                                    </button>
                                )}
                            </div>
                            {m.legend && routeParams.overlays.includes(m.id) && (
                                <div className="mt-1 mr-1">
                                    <div
                                        className="h-2 rounded"
                                        style={{ background: m.legend.gradient }}
                                        title={m.name}
                                    />
                                    <div className="relative h-3 text-[10px] text-gray-500">
                                        {m.legend.stops.map(stop => (
                                            <span
                                                key={stop.label}
                                                className="absolute top-0"
                                                style={{
                                                    left: `${stop.position}%`,
                                                    transform: stop.position === 0
                                                        ? 'none'
                                                        : stop.position === 100
                                                            ? 'translateX(-100%)'
                                                            : 'translateX(-50%)'
                                                }}
                                            >
                                                {stop.label}
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </li>)}
                    </ul>
                </div>
            </div>}
        </div>
        <button className='relative' type='button' onClick={(e) => {
            setOpen(o => !o)
            e.stopPropagation()
        }}>
            ↔️
        </button>
        
        {opacityDialog && (
            <OpacityDialog
                layerId={opacityDialog.layerId}
                layerName={opacityDialog.layerName}
                defaultOpacity={opacityDialog.defaultOpacity}
                isOpen={true}
                onClose={closeOpacityDialog}
                onOpacityChange={(opacity) => handleOpacityChange(opacityDialog.layerId, opacity)}
            />
        )}
    </Control>
}
