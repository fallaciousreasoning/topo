import type { Syncable } from "../sync/syncable";

export interface Track extends Syncable {
  id?: number;
  name?: string;
  color?: string;
  tags?: string[];
  coordinates: [number, number][];
  elevations?: {
    percent: number;
    elevation: number;
  }[];
  routedSegments?: Record<string, [number, number][]>;
}
