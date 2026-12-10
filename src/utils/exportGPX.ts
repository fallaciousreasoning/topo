import { Track } from "../tracks/track";
import { Point } from "../tracks/point";
import { buildFullCoordinates } from "../tracks/trackUtils";
import { nearestGarminColorName } from "./gpxColors";

function escapeXml(str: string): string {
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;')
}

/**
 * @param tagName maps a tag id to its name; a point's first tag (other than the hidden device-sync
 *   tag, which has no name here) is written as its GPX <type>.
 */
export function exportGPX(tracks: Track[], points: Point[], tagName: (id: string) => string | undefined = () => undefined): string {
    const lines: string[] = []
    lines.push('<?xml version="1.0" encoding="UTF-8"?>')
    lines.push('<gpx version="1.1" creator="NZ Topo" xmlns="http://www.topografix.com/GPX/1/1"')
    lines.push('  xmlns:gpxx="http://www.garmin.com/xmlschemas/GpxExtensions/v3"')
    lines.push('  xmlns:gpx_style="http://www.topografix.com/GPX/gpx_style/0.2"')
    lines.push('  xmlns:osmand="https://osmand.net/docs/technical/osmand-file-formats/osmand-gpx">')

    for (const track of tracks) {
        lines.push('  <trk>')
        if (track.name) lines.push(`    <name>${escapeXml(track.name)}</name>`)
        if (track.description) lines.push(`    <desc>${escapeXml(track.description)}</desc>`)
        if (track.color) {
            lines.push('    <extensions>')
            lines.push('      <gpxx:TrackExtension>')
            lines.push(`        <gpxx:DisplayColor>${nearestGarminColorName(track.color)}</gpxx:DisplayColor>`)
            lines.push('      </gpxx:TrackExtension>')
            lines.push('      <gpx_style:line>')
            lines.push(`        <gpx_style:color>${track.color.replace('#', '')}</gpx_style:color>`)
            lines.push('      </gpx_style:line>')
            lines.push('    </extensions>')
        }
        lines.push('    <trkseg>')
        for (const [lng, lat] of buildFullCoordinates(track)) {
            lines.push(`      <trkpt lat="${lat}" lon="${lng}"/>`)
        }
        lines.push('    </trkseg>')
        lines.push('  </trk>')
    }

    for (const point of points) {
        const [lng, lat] = point.coordinates
        lines.push(`  <wpt lat="${lat}" lon="${lng}">`)
        if (point.name) lines.push(`    <name>${escapeXml(point.name)}</name>`)
        if (point.description) lines.push(`    <desc>${escapeXml(point.description)}</desc>`)
        const type = point.tags.map(tagName).find(Boolean)
        if (type) lines.push(`    <type>${escapeXml(type)}</type>`)
        // GPX has no standard waypoint color; OsmAnd's extension is the most widely read.
        if (point.color) lines.push(`    <extensions><osmand:color>${point.color}</osmand:color></extensions>`)
        lines.push('  </wpt>')
    }

    lines.push('</gpx>')
    return lines.join('\n')
}

export function downloadGPX(gpx: string, filename = 'export.gpx') {
    const blob = new Blob([gpx], { type: 'application/gpx+xml' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
}
