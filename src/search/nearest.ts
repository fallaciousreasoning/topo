import { getDistance, distanceToGeometry } from "../utils/distance";
import { hasRealShape, type Place } from "./place";
import type { Point } from "../tracks/point";
import { pointName } from "../tracks/itemDisplay";

export const closestPlace = (
  lat: number,
  lon: number,
  places: Place[],
  maxDistance: number,
) => {
  let minDistance = -1;
  let closest: Place | undefined;

  for (const place of places) {
    // Places with real line/polygon geometry (see src/search/places.ts) are
    // measured against their actual shape - 0 if lat/lon falls inside a
    // polygon, or the distance to the nearest edge/point otherwise - rather
    // than against a bbox-centre point that can be well away from the shape
    // itself for an irregular feature (e.g. a dogleg lake).
    const distance = place.geometry
      ? distanceToGeometry(lat, lon, place.geometry)
      : getDistance(lat, lon, place.lat, place.lon);
    if (distance < minDistance || !closest) {
      minDistance = distance;
      closest = place;
    }
  }

  if (minDistance < maxDistance) {
    return closest;
  }
  return undefined;
};

/** A saved point as a search/lookup Place. */
export const pointToPlace = (point: Point): Place => ({
  name: pointName(point),
  lat: point.coordinates[1],
  lon: point.coordinates[0],
  type: "point",
});

/**
 * Where to read elevation/slope for `place`, found at lat/lon: the place's own position when it's
 * a real point (a peak, a hut, ...), otherwise lat/lon itself - a place with line/polygon geometry
 * (a lake, a track, ...) has a bbox-centre lat/lon that can be well away from where was pressed.
 */
export const terrainPosition = (place: Place | null | undefined, lat: number, lon: number) =>
  place && !hasRealShape(place) ? { lat: place.lat, lon: place.lon } : { lat, lon };
