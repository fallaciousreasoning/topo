import { GeolocateControl, Map, NavigationControl, ScaleControl, setMaxParallelImageRequests, setWorkerUrl } from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import React, { useContext, useEffect } from "react";
import Terrain from "../layers/terrain";
import { useParams } from "../routing/router";
import { isLowEndDevice } from "../utils/device";

// maplibre-gl resolves its worker script relative to import.meta.url, which breaks once
// the library is bundled (Vite's dep pre-bundling in dev, Rollup's static analysis in
// prod both fail to carry the separate worker file along). Pin it explicitly instead.
setWorkerUrl(maplibreWorkerUrl);

// Low-end devices: keep fewer raster tile requests in flight (default 16). The rest wait in
// maplibre's queue, where they get cancelled for free if the user pans/zooms on before
// they're needed, instead of being fetched and decoded for a view that's already gone.
if (isLowEndDevice()) setMaxParallelImageRequests(6);

const style = {
  width: '100vw',
  height: '100vh',
  background: '#d0e6f4'
}

const Context = React.createContext<{ map: Map; styleLoaded: boolean }>({
  map: null!,
  styleLoaded: false,
});

export function useMap() {
  return useContext(Context)
}


export default function MapContext(props: React.PropsWithChildren) {
  const routeParams = useParams();

  const containerRef = React.useRef<HTMLDivElement>(null);
  const [map, setMap] = React.useState<Map>();
  const [styleLoaded, setStyleLoaded] = React.useState(false);

  // Initial setup
  useEffect(() => {
    const map = new Map({
      container: containerRef.current!,
      center: [routeParams.lon, routeParams.lat],
      zoom: routeParams.zoom,
      pitch: routeParams.pitch,
      style: {
        version: 8,
        glyphs: "https://basemaps.linz.govt.nz/v1/fonts/{fontstack}/{range}.pbf",
        sprite: "https://basemaps.linz.govt.nz/v1/sprites/topographic",
        sources: {},
        layers: []
      },
      scrollZoom: true,
      boxZoom: false,
      doubleClickZoom: true,
      dragPan: true,
      dragRotate: true,
      touchPitch: true,
      maxPitch: 75,
      attributionControl: false
    })
      .addControl(new ScaleControl({
        maxWidth: 150,
        unit: 'metric'
      }), 'bottom-left')
      .addControl(new GeolocateControl({
        trackUserLocation: true,
        showUserLocation: true,
        positionOptions: {
          enableHighAccuracy: true,
          maximumAge: 1800000 // Allow cached position up to 30 minutes old
        }
      }))
      .addControl(new NavigationControl({
        showCompass: true,
        visualizePitch: true
      }))

    const onStyleLoad = () => setStyleLoaded(true);

    // Check if style is already loaded
    if (map.isStyleLoaded()) {
      setStyleLoaded(true);
    } else {
      map.on('style.load', onStyleLoad);
    }

    setMap(map);
    ;(window as any).debugMap = map;

    return () => {
      map.off('style.load', onStyleLoad);
    };
  }, []);

  return <div ref={containerRef} style={style}>
    {map && styleLoaded && <Context.Provider value={{ map: map, styleLoaded }}>
      <Terrain />


      {props.children}
    </Context.Provider>}
  </div>
}
