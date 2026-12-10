import { getElevation } from "./contours";
import { slopeAngleSource } from "./slopeAngle";

export interface Terrain {
    /** Metres, or null where there's no elevation data. */
    elevation: number | null;
    /** Degrees, or null where it couldn't be worked out. */
    slope: number | null;
}

/** Elevation and slope at a point, read from the DEM tiles at `zoom`. Never rejects. */
export const terrainAt = async (lat: number, lon: number, zoom: number, controller?: AbortController): Promise<Terrain> => {
    const [elevation, slope] = await Promise.all([
        getElevation([lat, lon], zoom, controller).catch(() => null),
        slopeAngleSource.calculatePointSlope(lat, lon, zoom).catch(() => null),
    ]);
    return { elevation, slope };
};
