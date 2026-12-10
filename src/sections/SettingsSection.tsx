import React, { useState } from "react";
import Section from "./Section";
import Checkbox from "../components/Checkbox";
import { friendlyBytes } from "../utils/bytes";
import { baseLayers, overlays } from "../layers/layerDefinition";
import Card from "../components/Card";
import { updateLayerSetting, updateSettings, useAvailableLayers, useLayerSetting, useSetting, type CursorMode, type StatusBarMode } from "../utils/settings";
import { useParams, useRouteUpdater } from "../routing/router";
import { usePromise } from "../hooks/usePromise";
import { cacherPromise } from "../caches/cachingProtocol";
import { demOverlaySource } from "../layers/contours";
import Button from "../components/Button";
import type { LayerSettingDescriptor, LayerShared } from "../layers/config";
import ImportGPXButton from "../components/ImportGPXButton";
import { exportGPX, downloadGPX } from "../utils/exportGPX";
import db from "../caches/indexeddb";
import { downloadHunting, clearHuntingCache, getHuntingCacheSize, getHuntingDownloadSize } from "../layers/hunting";
import { clearImageCache, getImageCacheInfo } from "../caches/imageCache";

function LayerSettingControl({ layerId, settingKey, descriptor }: { layerId: string, settingKey: string, descriptor: LayerSettingDescriptor }) {
    const value = useLayerSetting(layerId, settingKey, descriptor.default)
    return (
        <>
            <hr className="my-2" />
            <div className="text-xs">
                <div className="flex justify-between items-center">
                    <label className="font-medium">{descriptor.label}</label>
                    <span className="text-gray-500">{Math.round(value * 100)}%</span>
                </div>
                {descriptor.description && <div className="text-gray-500 italic mb-1">{descriptor.description}</div>}
                <input
                    type="range"
                    min={descriptor.min}
                    max={descriptor.max}
                    step={descriptor.step}
                    value={value}
                    onChange={e => updateLayerSetting(layerId, settingKey, parseFloat(e.target.value))}
                    className="w-full"
                />
            </div>
            <hr className="my-2" />
        </>
    )
}

const cacheableLayers: LayerShared[] = [
    ...baseLayers,
    demOverlaySource,
    ...overlays,
].filter(c => c.cacheable)

const experimentalCacheableIds = cacheableLayers
    .filter(l => (l as { experimental?: boolean }).experimental)
    .map(l => l.id)

export default function SettingsSection() {
    const cacheLayers = useSetting('cacheLayers')
    const cursorMode = useSetting('cursorMode')
    const statusBarMode = useSetting('statusBarMode')
    const experimentalFeatures = useSetting('experimentalFeatures')
    const visibleCacheableLayers = useAvailableLayers(cacheableLayers)
    const routeParams = useParams()
    const updateRoute = useRouteUpdater()
    const { result: sizes, loading: sizesLoading } = usePromise(() => cacherPromise.then(c => c.default.getLayerSizes()), [])

    const [huntingRev, setHuntingRev] = useState(0)
    const { result: huntingCacheSize, loading: huntingCacheLoading } = usePromise(getHuntingCacheSize, [huntingRev])
    const { result: huntingDownloadSize } = usePromise(getHuntingDownloadSize, [])
    const [huntingDownloading, setHuntingDownloading] = useState(false)

    const [imagesRev, setImagesRev] = useState(0)
    const { result: imageCache, loading: imageCacheLoading } = usePromise(getImageCacheInfo, [imagesRev])
    const handleClearImages = async () => {
        await clearImageCache()
        setImagesRev(r => r + 1)
    }

    const handleDownloadHunting = async () => {
        setHuntingDownloading(true)
        try {
            await downloadHunting()
            setHuntingRev(r => r + 1)
        } finally {
            setHuntingDownloading(false)
        }
    }

    const handleDeleteHunting = async () => {
        await clearHuntingCache()
        setHuntingRev(r => r + 1)
        if (routeParams.overlays.includes('hunting')) {
            updateRoute({ overlays: routeParams.overlays.filter(id => id !== 'hunting') })
        }
    }

    const handleExport = async () => {
        const [tracks, points, tags] = await Promise.all([db.getTracks(), db.getPoints(), db.getTags()])
        if (tracks.length === 0 && points.length === 0) {
            alert('No tracks or points to export.')
            return
        }
        const names = new Map(tags.filter(t => !t.everything).map(t => [t.id, t.name]))
        downloadGPX(exportGPX(tracks, points, id => names.get(id)))
    }

    return <Section page="settings" exact closable title="Settings">
        <div>
            <h4 className="mt-2 font-semibold text-base">Cursor & Distance Line</h4>
            <Card>
                <h5 className="font-semibold">Display Mode</h5>
                <div className="text-gray-500 italic mb-2">Controls when the center crosshair and distance line to your location are shown</div>
                <div className="flex flex-col gap-2">
                    {(['always', 'automatic', 'never'] as CursorMode[]).map(mode => (
                        <label key={mode} className="flex items-center gap-2 cursor-pointer">
                            <input
                                type="radio"
                                name="cursorMode"
                                value={mode}
                                checked={cursorMode === mode}
                                onChange={() => updateSettings({ cursorMode: mode })}
                                className="w-4 h-4"
                            />
                            <span className="capitalize">{mode}</span>
                            {mode === 'automatic' && <span className="text-gray-500 text-sm">(show when interacting with map)</span>}
                        </label>
                    ))}
                </div>
            </Card>

            <h4 className="mt-4 font-semibold text-base">Status Bar</h4>
            <Card>
                <h5 className="font-semibold">Display Mode</h5>
                <div className="text-gray-500 italic mb-2">Controls when the status bar at the bottom of the map is shown</div>
                <div className="flex flex-col gap-2">
                    {(['always', 'interacting', 'never'] as StatusBarMode[]).map(mode => (
                        <label key={mode} className="flex items-center gap-2 cursor-pointer">
                            <input
                                type="radio"
                                name="statusBarMode"
                                value={mode}
                                checked={statusBarMode === mode}
                                onChange={() => updateSettings({ statusBarMode: mode })}
                                className="w-4 h-4"
                            />
                            <span className="capitalize">{mode}</span>
                            {mode === 'interacting' && <span className="text-gray-500 text-sm">(show when interacting with map)</span>}
                        </label>
                    ))}
                </div>
            </Card>

            <h4 className="mt-4 font-semibold text-base">Tracks & Points</h4>
            <div className="flex flex-col gap-2">
                <ImportGPXButton />
                <Button onClick={handleExport}>Export GPX</Button>
            </div>

            <h4 className="mt-4 font-semibold text-base">Layer Data</h4>
            <div className="flex flex-col gap-2 my-1">
                <Card>
                    <h5 className="font-semibold">Hunting Areas</h5>
                    <div className="text-gray-500 italic mb-2">DOC Recreational Hunting Permit Areas</div>
                    {huntingCacheLoading
                        ? <span className="inline-block w-3 h-3 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin" />
                        : huntingCacheSize !== null
                            ? <>
                                <div className="text-sm mb-2">Downloaded · {friendlyBytes(huntingCacheSize)}</div>
                                <Button onClick={handleDeleteHunting}>Delete</Button>
                              </>
                            : <Button onClick={handleDownloadHunting} disabled={huntingDownloading}>
                                {huntingDownloading ? 'Downloading…' : huntingDownloadSize != null ? `Download (${friendlyBytes(huntingDownloadSize)})` : 'Download'}
                              </Button>
                    }
                </Card>
            </div>

            <h4 className="mt-4 font-semibold text-base">Photos</h4>
            <div className="flex flex-col gap-2 my-1">
                <Card>
                    <div className="text-gray-500 italic mb-2">Hut, mountain, route and point photos you've viewed are kept so they show offline</div>
                    {imageCacheLoading
                        ? <span className="inline-block w-3 h-3 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin" />
                        : <>
                            <div className="text-sm mb-2">
                                {imageCache?.count
                                    ? `${imageCache.count} photo${imageCache.count === 1 ? '' : 's'} · ${friendlyBytes(imageCache.bytes)}`
                                    : 'No photos saved'}
                            </div>
                            {!!imageCache?.count && <Button onClick={handleClearImages}>Clear photos</Button>}
                          </>
                    }
                </Card>
            </div>

            <h4 className="mt-4 font-semibold text-base">Layers</h4>
            <div className="flex flex-col gap-2 my-1">
                {visibleCacheableLayers.map(layer => <Card key={layer.id}>
                    <h5 className="font-semibold">{layer.name}</h5>
                    <div className="text-gray-500 italic">{layer.description}</div>
                    {layer.settings && Object.entries(layer.settings).map(([key, descriptor]) => (
                        <LayerSettingControl key={key} layerId={layer.id} settingKey={key} descriptor={descriptor} />
                    ))}
                    <Checkbox
                        checked={cacheLayers.includes(layer.id)}
                        onChange={(checked) => {
                            const newLayers = checked ? [...cacheLayers, layer.id] : cacheLayers.filter(c => c !== layer.id)
                            updateSettings({ cacheLayers: newLayers })
                        }}>
                        Cache viewed tiles
                    </Checkbox>
                    <div>
                        Currently using {sizesLoading
                            ? <span className="inline-block w-3 h-3 border-2 border-gray-300 border-t-gray-600 rounded-full animate-spin align-middle" />
                            : friendlyBytes((sizes ?? {})[layer.id] ?? 0)
                        } of storage.
                    </div>
                    {!!(sizes ?? {})[layer.id] && <Button
                        onClick={() => {
                            if (
                                window.confirm(
                                    `Are you sure you want to delete the tiles for ${layer.name}? They will not be available offline.`
                                )
                            ) {
                                cacherPromise.then(c => c.default.clearLayer(layer.id))
                            }
                        }}>
                        Delete Tiles
                    </Button>}
                </Card>)}
            </div>

            <h4 className="mt-4 font-semibold text-base">Experimental Features</h4>
            <Card>
                <div className="text-gray-500 italic mb-2">Unfinished features that may change, break or be removed</div>
                <Checkbox checked={experimentalFeatures} onChange={checked => updateSettings(checked
                    // Experimental layers default to caching viewed tiles - but anyone who's changed a
                    // setting before has their own saved cacheLayers, which won't pick up the new
                    // default, so add them when experimental features are switched on.
                    ? { experimentalFeatures: true, cacheLayers: [...new Set([...cacheLayers, ...experimentalCacheableIds])] }
                    : { experimentalFeatures: false })}>
                    Enable experimental features
                </Checkbox>
            </Card>
        </div>
    </Section>
}
