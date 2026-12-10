import { LINZ_BASEMAPS_KEY } from "./config";
import { BaseLayerDefinition } from "./config";

export default {
    id: 'marine',
    name: 'Marine Charts',
    type: 'base',
    cacheable: true,
    experimental: true,
    description: "LINZ marine nautical charts",
    sources: {
        'marine': {
            type: 'raster',
            tiles: [
                `https://basemaps.linz.govt.nz/v1/tiles/charts/WebMercatorQuad/{z}/{x}/{y}.webp?api=${LINZ_BASEMAPS_KEY}`
            ],
            tileSize: 256,
            // Port/harbour plans run out of new detail around z17 (see
            // scripts/download_marine_charts.py); overzoom past that rather than fetch upsampled tiles.
            maxzoom: 17,
        }
    },
    layers: [
        {
            id: 'marine',
            type: 'raster',
            source: 'marine',
        }
    ]
} as BaseLayerDefinition
