import * as React from "react";
import { useEffect, useState } from "react";
import type { OverlayDefinition } from "./config";
import Layer from '../map/Layer'
import Source from '../map/Source'
import { useMap } from "../map/Map";
import proj4 from 'proj4'
import type { FeatureCollection, Feature, LineString } from 'geojson'
import type { GeoJSONSource } from 'maplibre-gl'

const minZoom = 9
const bigGridZoom = 11.5

// Zoom 9-11.5: 10km grid, above that: 1km grid
const gridInterval = (zoom: number) => zoom < bigGridZoom ? 10000 : 1000

// Function to generate grid lines for the current viewport
function generateGridGeoJSON(bounds: [[number, number], [number, number]], zoom: number): FeatureCollection<LineString> {
    const [[west, south], [east, north]] = bounds;

    const interval = gridInterval(zoom);

    // Convert bounds to NZTM (EPSG:2193)
    const [xMin, yMin] = proj4('EPSG:4326', 'EPSG:2193', [west, south]);
    const [xMax, yMax] = proj4('EPSG:4326', 'EPSG:2193', [east, north]);

    // Round to grid boundaries
    const gridXMin = Math.floor(xMin / interval) * interval;
    const gridXMax = Math.ceil(xMax / interval) * interval;
    const gridYMin = Math.floor(yMin / interval) * interval;
    const gridYMax = Math.ceil(yMax / interval) * interval;

    const lineFeatures: Feature<LineString>[] = [];

    // Generate vertical lines (constant easting)
    for (let x = gridXMin; x <= gridXMax; x += interval) {
        const [startLng, startLat] = proj4('EPSG:2193', 'EPSG:4326', [x, gridYMin]);
        const [endLng, endLat] = proj4('EPSG:2193', 'EPSG:4326', [x, gridYMax]);

        lineFeatures.push({
            type: 'Feature',
            geometry: {
                type: 'LineString',
                coordinates: [[startLng, startLat], [endLng, endLat]]
            },
            properties: {
                type: 'vertical',
                value: x
            }
        });
    }

    // Generate horizontal lines (constant northing)
    for (let y = gridYMin; y <= gridYMax; y += interval) {
        const [startLng, startLat] = proj4('EPSG:2193', 'EPSG:4326', [gridXMin, y]);
        const [endLng, endLat] = proj4('EPSG:2193', 'EPSG:4326', [gridXMax, y]);

        lineFeatures.push({
            type: 'Feature',
            geometry: {
                type: 'LineString',
                coordinates: [[startLng, startLat], [endLng, endLat]]
            },
            properties: {
                type: 'horizontal',
                value: y
            }
        });
    }

    return {
        type: 'FeatureCollection',
        features: lineFeatures
    };
}

// Component that dynamically updates the grid
function UTMGridComponent() {
    const { map } = useMap();
    const [isVisible, setIsVisible] = useState(false);

    useEffect(() => {
        if (!map) return;

        // The grid is generated for the viewport padded by a whole viewport on every side, and
        // only regenerated once the view leaves that area (or the grid interval changes). Panning
        // therefore reveals lines that already exist - no waiting on a regeneration - while the
        // usual case (a move within the padded area) costs nothing, instead of re-projecting and
        // re-sending the whole grid to the worker on every frame.
        let covered: { west: number, south: number, east: number, north: number, interval: number } | undefined;
        let coveredSource: unknown;

        const updateGrid = () => {
            const zoom = map.getZoom();

            // Only show grid at zoom level 8 and above
            if (zoom < minZoom) {
                setIsVisible(false);
                covered = undefined;
                return;
            }

            setIsVisible(true);

            const linesSource = map.getSource('utm-grid-lines');
            if (!linesSource || linesSource.type !== 'geojson') return;

            const bounds = map.getBounds();
            const west = bounds.getWest();
            const south = bounds.getSouth();
            const east = bounds.getEast();
            const north = bounds.getNorth();
            const interval = gridInterval(zoom);

            // A re-added source (overlay toggled off and on) starts empty, so always fill it.
            const stillCovered = covered
                && coveredSource === linesSource
                && covered.interval === interval
                && west >= covered.west && east <= covered.east
                && south >= covered.south && north <= covered.north;
            if (stillCovered) return;

            const width = east - west;
            const height = north - south;
            covered = {
                west: west - width,
                south: Math.max(-85, south - height),
                east: east + width,
                north: Math.min(85, north + height),
                interval,
            };
            coveredSource = linesSource;

            (linesSource as GeoJSONSource).setData(generateGridGeoJSON(
                [[covered.west, covered.south], [covered.east, covered.north]],
                zoom
            ));
        };

        // Wait for sources to be added
        const onStyleData = () => {
            if (map.getSource('utm-grid-lines')) {
                updateGrid();
            }
        };

        // 'move' fires for zooms too, so it covers both.
        map.on('styledata', onStyleData);
        map.on('move', updateGrid);

        updateGrid();

        return () => {
            map.off('styledata', onStyleData);
            map.off('move', updateGrid);
        };
    }, [map]);

    if (!isVisible) return null;

    return (
        <Source id='utm-grid-lines' spec={{
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] }
        }}>
            <Layer layer={{
                id: 'utm-grid-lines',
                type: 'line',
                source: 'utm-grid-lines',
                paint: {
                    "line-color": "#0066cc",
                    "line-width": 1.5,
                }
            }} />
        </Source>
    );
}

export default {
    id: 'utm-grid',
    name: 'UTM Grid',
    description: '1km UTM grid in NZTM (EPSG:2193) coordinates',
    type: 'overlay',
    cacheable: false,
    defaultOpacity: 0.7,
    source: <UTMGridComponent />
} as OverlayDefinition;
