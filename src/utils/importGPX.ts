import { parseGPXFull, GPXParseResult } from "../tracks/gpxParser";
import db from "../caches/indexeddb";

/**
 * Imports tracks and points from a GPX file
 * @param file The GPX file to import
 * @returns Object containing arrays of Track and Point objects
 * @throws Error if the file cannot be read or parsed
 */
export async function importGPXFile(file: File): Promise<GPXParseResult> {
  const text = await file.text();
  return parseGPXFull(text);
}

/** The tag every imported item gets: the file's name without its extension. */
export function importTagName(fileName: string): string {
  return fileName.replace(/\.gpx$/i, "").trim() || "Imported";
}

/**
 * Imports a GPX file and persists the resulting tracks/points to the database. Everything in the
 * file is tagged with the file's name (re-importing reuses that tag); waypoint <type>s become tags too.
 * @returns A human readable summary of what was imported, e.g. "2 track(s) and 1 point(s)"
 */
export async function importAndSaveGPXFile(file: File): Promise<string> {
  const result = await importGPXFile(file);
  const fileTag = await db.tagForName(importTagName(file.name));
  for (const track of result.tracks) {
    const saved = await db.updateTrack(track);
    await db.addTag("track", saved.id!, fileTag.id);
  }
  for (const point of result.points) {
    // The parser gives tag names (from <type>); the store keeps tag ids, set via addTag.
    const saved = await db.updatePoint({ ...point, tags: [] });
    await db.addTag("point", saved.id!, fileTag.id);
    for (const name of point.tags) await db.addTagByName("point", saved.id!, name);
  }

  const parts = [];
  if (result.tracks.length > 0) parts.push(`${result.tracks.length} track(s)`);
  if (result.points.length > 0) parts.push(`${result.points.length} point(s)`);
  return parts.join(' and ');
}
