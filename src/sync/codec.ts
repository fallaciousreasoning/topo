/**
 * Compact binary encoding of track/point payloads for sync. Output is gzipped and is what gets
 * encrypted, so compression must happen here (ciphertext doesn't compress).
 *
 * Layout before gzip:
 *   u8      format version (1)
 *   u8      kind (0 = point, 1 = track, 2 = collection metadata, 3 = tag record)
 *   varint  length of JSON metadata, then UTF-8 JSON (every field except track geometry)
 *   track only:
 *     varint  coordinate count, then that many zigzag-varint (dLon, dLat) pairs at 1e-7°
 *     varint  routed segment count, then per segment:
 *             varint segment index i (between coordinates i and i+1), varint length, deltas
 *
 * Coordinates are quantised to 1e-7° (~1 cm). routedSegments are keyed by exact coordinate
 * strings, so they're stored by segment index and their keys rebuilt from the decoded
 * coordinates; entries whose key matches no segment are stale and dropped.
 */

import type { Track } from "../tracks/track";
import type { Point } from "../tracks/point";

const VERSION = 1;
const KIND_POINT = 0;
const KIND_TRACK = 1;
const KIND_META = 2;
const KIND_TAG = 3;
const SCALE = 1e7;

type Coord = [number, number];
export type TrackPayload = Omit<Track, "id">;
export type PointPayload = Omit<Point, "id">;
export interface CollectionMeta {
  name?: string;
}
/** A tag, as synced between your own devices through the "everything" collection. */
export interface TagRecord {
  uid: string;
  id: string;
  name: string;
  key?: string;
  editSecret?: string;
  itemShare?: boolean;
}
export type Decoded =
  | { kind: "track"; item: TrackPayload }
  | { kind: "point"; item: PointPayload }
  | { kind: "meta"; item: CollectionMeta }
  | { kind: "tag"; item: TagRecord };

class Writer {
  #buf = new Uint8Array(1024);
  #len = 0;

  #grow(n: number) {
    if (this.#len + n <= this.#buf.length) return;
    let size = this.#buf.length * 2;
    while (size < this.#len + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.#buf.subarray(0, this.#len));
    this.#buf = next;
  }

  byte(b: number) {
    this.#grow(1);
    this.#buf[this.#len++] = b;
  }

  /** Unsigned varint. Uses arithmetic rather than bitwise ops so values above 2^31 work. */
  uvarint(v: number) {
    this.#grow(8);
    while (v >= 0x80) {
      this.#buf[this.#len++] = (v % 0x80) | 0x80;
      v = Math.floor(v / 0x80);
    }
    this.#buf[this.#len++] = v;
  }

  svarint(v: number) {
    this.uvarint(v >= 0 ? v * 2 : -v * 2 - 1);
  }

  bytes(b: Uint8Array) {
    this.#grow(b.length);
    this.#buf.set(b, this.#len);
    this.#len += b.length;
  }

  finish() {
    return this.#buf.slice(0, this.#len);
  }
}

class Reader {
  #pos = 0;
  constructor(private buf: Uint8Array) {}

  byte() {
    if (this.#pos >= this.buf.length) throw new Error("codec: unexpected end of data");
    return this.buf[this.#pos++];
  }

  uvarint() {
    let v = 0;
    let mul = 1;
    for (;;) {
      const b = this.byte();
      v += (b & 0x7f) * mul;
      if (b < 0x80) return v;
      mul *= 0x80;
    }
  }

  svarint() {
    const z = this.uvarint();
    return z % 2 === 0 ? z / 2 : -(z + 1) / 2;
  }

  bytes(n: number) {
    if (this.#pos + n > this.buf.length) throw new Error("codec: unexpected end of data");
    const out = this.buf.subarray(this.#pos, this.#pos + n);
    this.#pos += n;
    return out;
  }
}

/** Delta state shared across all coordinate runs in one item. */
class CoordWriter {
  #lon = 0;
  #lat = 0;
  constructor(private w: Writer) {}

  run(coords: Coord[]) {
    this.w.uvarint(coords.length);
    for (const [lon, lat] of coords) {
      const qLon = Math.round(lon * SCALE);
      const qLat = Math.round(lat * SCALE);
      this.w.svarint(qLon - this.#lon);
      this.w.svarint(qLat - this.#lat);
      this.#lon = qLon;
      this.#lat = qLat;
    }
  }
}

class CoordReader {
  #lon = 0;
  #lat = 0;
  constructor(private r: Reader) {}

  run(): Coord[] {
    const n = this.r.uvarint();
    const out: Coord[] = new Array(n);
    for (let i = 0; i < n; i++) {
      this.#lon += this.r.svarint();
      this.#lat += this.r.svarint();
      out[i] = [this.#lon / SCALE, this.#lat / SCALE];
    }
    return out;
  }
}

function segKey(a: Coord, b: Coord): string {
  return `${a[0]},${a[1]}:${b[0]},${b[1]}`;
}

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Blob([data]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

const text = { enc: new TextEncoder(), dec: new TextDecoder() };

export async function encodeTrack(track: TrackPayload): Promise<Uint8Array> {
  const { coordinates, routedSegments, ...meta } = track;
  delete (meta as { id?: number }).id;
  const w = new Writer();
  w.byte(VERSION);
  w.byte(KIND_TRACK);
  const json = text.enc.encode(JSON.stringify(meta));
  w.uvarint(json.length);
  w.bytes(json);

  const cw = new CoordWriter(w);
  cw.run(coordinates);

  // Map each routed segment to the first segment index whose key matches; drop stale entries.
  const segs: [number, Coord[]][] = [];
  if (routedSegments) {
    const seen = new Set<string>();
    for (let i = 0; i < coordinates.length - 1; i++) {
      const key = segKey(coordinates[i], coordinates[i + 1]);
      const routed = routedSegments[key];
      if (routed && !seen.has(key)) {
        seen.add(key);
        segs.push([i, routed]);
      }
    }
  }
  w.uvarint(segs.length);
  for (const [i, routed] of segs) {
    w.uvarint(i);
    cw.run(routed);
  }
  return pipe(w.finish(), new CompressionStream("gzip"));
}

function encodeJsonOnly(kind: number, value: object) {
  const w = new Writer();
  w.byte(VERSION);
  w.byte(kind);
  const json = text.enc.encode(JSON.stringify(value));
  w.uvarint(json.length);
  w.bytes(json);
  return pipe(w.finish(), new CompressionStream("gzip"));
}

export async function encodePoint(point: PointPayload): Promise<Uint8Array> {
  const meta = { ...point } as PointPayload & { id?: number };
  delete meta.id;
  return encodeJsonOnly(KIND_POINT, meta);
}

export async function encodeCollectionMeta(meta: CollectionMeta): Promise<Uint8Array> {
  return encodeJsonOnly(KIND_META, meta);
}

export async function encodeTagRecord(tag: TagRecord): Promise<Uint8Array> {
  return encodeJsonOnly(KIND_TAG, tag);
}

export async function decode(data: Uint8Array): Promise<Decoded> {
  const r = new Reader(await pipe(data, new DecompressionStream("gzip")));
  const version = r.byte();
  if (version !== VERSION) throw new Error(`codec: unsupported version ${version}`);
  const kind = r.byte();
  const meta = JSON.parse(text.dec.decode(r.bytes(r.uvarint())));

  if (kind === KIND_POINT) return { kind: "point", item: meta };
  if (kind === KIND_META) return { kind: "meta", item: meta };
  if (kind === KIND_TAG) return { kind: "tag", item: meta };
  if (kind !== KIND_TRACK) throw new Error(`codec: unknown kind ${kind}`);

  const cr = new CoordReader(r);
  const coordinates = cr.run();
  const segCount = r.uvarint();
  const item: TrackPayload = { ...meta, coordinates };
  if (segCount > 0) {
    const routedSegments: Record<string, Coord[]> = {};
    for (let s = 0; s < segCount; s++) {
      const i = r.uvarint();
      const routed = cr.run();
      if (i + 1 >= coordinates.length) throw new Error("codec: routed segment out of range");
      routedSegments[segKey(coordinates[i], coordinates[i + 1])] = routed;
    }
    item.routedSegments = routedSegments;
  }
  return { kind: "track", item };
}
