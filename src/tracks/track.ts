import type { Syncable } from "../sync/syncable";

export interface Track extends Syncable {
  id?: number;
  name?: string;
  /** Plain text, plus markdown images - see utils/description.ts. */
  description?: string;
  color?: string;
  tags?: string[];
  coordinates: [number, number][];
  elevations?: {
    percent: number;
    elevation: number;
  }[];
  routedSegments?: Record<string, [number, number][]>;
}
