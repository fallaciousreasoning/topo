import { useEffect, useState } from "react"
import { contourTiles, demOverlaySource } from "../layers/contours"
import linzAerial from "../layers/linzAerial"
import linzVector from "../layers/linzVector"
import topoRaster from "../layers/topoRaster"
import osm from "../layers/osm"
import openTopo from "../layers/openTopo"
import marine from "../layers/marine"

const SETTINGS_LOCAL_STORAGE_KEY = 'topos-settings'

export type CursorMode = 'always' | 'never' | 'automatic'
export type StatusBarMode = 'always' | 'never' | 'interacting'

interface Settings {
    cacheLayers: string[]
    cursorMode: CursorMode
    statusBarMode: StatusBarMode
    layerSettings: Record<string, Record<string, number>>
    /** Which overlays were showing the last time each base layer was active
     * (keyed by base layer id) - see LayersControl.tsx's basemap switcher,
     * which saves the outgoing base layer's current overlays here and
     * restores the incoming one's, so switching base layers back and forth
     * doesn't lose what you had showing on each. */
    overlaysByBasemap: Record<string, string[]>
    /** Tag ids hidden on the map on this device (see src/sync/tagVisibility.ts). */
    hiddenTags: string[]
    /** Shows layers/features marked `experimental` (e.g. the marine charts base map). */
    experimentalFeatures: boolean
}

const defaultSettings: Settings = {
    cacheLayers: [linzAerial.id, linzVector.id, topoRaster.id, osm.id, openTopo.id, demOverlaySource.id, marine.id],
    cursorMode: 'automatic',
    statusBarMode: 'always',
    layerSettings: {},
    overlaysByBasemap: {},
    hiddenTags: [],
    experimentalFeatures: false,
}

let cachedValue: Settings | undefined
const getSettings = (): Settings => {
    if (cachedValue) return cachedValue

    const customized = JSON.parse(localStorage.getItem(SETTINGS_LOCAL_STORAGE_KEY) ?? 'null')
    const loaded = {
        ...defaultSettings,
        ...customized,
    } as Settings

    cachedValue = loaded
    return loaded
}

type SettingsListener = (name: keyof Settings) => void
let listeners: SettingsListener[] = []

export const addListener = (callback: SettingsListener) => {
    listeners.push(callback)
}

export const removeListener = (callback: SettingsListener) => {
    const index = listeners.indexOf(callback)
    listeners.splice(index, 1);
}

export const getSetting = <T extends keyof Settings>(key: T) => {
    return getSettings()[key]
}

export const updateSettings = async (update: Partial<Settings>) => {
    const settings = getSettings()
    Object.assign(settings, update)

    for (const key in update) {
        for (const listener of listeners) {
            listener(key as any)
        }
    }

    localStorage.setItem(SETTINGS_LOCAL_STORAGE_KEY, JSON.stringify(settings))
}

export const useSetting = <T extends keyof Settings>(key: T) => {
    const [, setRerender] = useState(0)
    useEffect(() => {
        const listener: SettingsListener = setting => {
            if (setting !== key) return
            setRerender(r => r + 1)
        }
        addListener(listener)

        return () => {
            removeListener(listener)
        }
    }, [key])
    return getSetting(key)
}

export const getLayerSetting = (layerId: string, key: string, defaultValue: number): number => {
    return getSetting('layerSettings')[layerId]?.[key] ?? defaultValue
}

export const updateLayerSetting = (layerId: string, key: string, value: number) => {
    const current = getSetting('layerSettings')
    updateSettings({
        layerSettings: {
            ...current,
            [layerId]: { ...current[layerId], [key]: value },
        },
    })
}

export const useLayerSetting = (layerId: string, key: string, defaultValue: number): number => {
    const layerSettings = useSetting('layerSettings')
    return layerSettings[layerId]?.[key] ?? defaultValue
}

/** The overlays remembered for this base layer, or undefined if it's never been switched to before. */
export const getRememberedOverlays = (basemapId: string): string[] | undefined => {
    return getSetting('overlaysByBasemap')[basemapId]
}

export const rememberOverlaysForBasemap = (basemapId: string, overlayIds: string[]) => {
    const current = getSetting('overlaysByBasemap')
    updateSettings({
        overlaysByBasemap: { ...current, [basemapId]: overlayIds },
    })
}

/** Filters out `experimental` layers unless Experimental Features is turned on. */
export const useAvailableLayers = <T extends object>(layers: T[]): T[] => {
    const experimental = useSetting('experimentalFeatures')
    return experimental ? layers : layers.filter(l => !(l as { experimental?: boolean }).experimental)
}
