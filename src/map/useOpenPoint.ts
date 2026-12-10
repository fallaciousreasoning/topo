import { useMap } from "./Map";
import { useRouteUpdater } from "../routing/router";
import { locationPage } from "../routing/routes";

/**
 * Opens a saved point from a list: flies the map to it (as a shared-link preview focuses its
 * items) and shows its map view, which has the edit button.
 */
export function useOpenPoint() {
  const { map } = useMap();
  const updateRoute = useRouteUpdater();
  return (point: { coordinates: [number, number]; name?: string }) => {
    const [lon, lat] = point.coordinates;
    map.fitBounds([[lon, lat], [lon, lat]], { padding: 80, maxZoom: 14, duration: 800 });
    updateRoute({ page: locationPage(lat, lon, point.name) });
  };
}
