import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeTrack, encodePoint, decode } from "./codec";

const q = (v: number) => Math.round(v * 1e7) / 1e7;

test("track round-trips at 1e-7 precision with metadata", async () => {
  const coordinates: [number, number][] = [
    [171.564621, -42.946008],
    [171.5647, -42.9461],
    [-179.9999999, 89.9999999],
    [179.9999999, -89.9999999],
  ];
  const { kind, item } = await decode(
    await encodeTrack({ name: "Arthur's Pass ✓", color: "#ff0000", tags: ["a", "b"], coordinates }),
  );
  assert.equal(kind, "track");
  assert.deepEqual(item, { name: "Arthur's Pass ✓", color: "#ff0000", tags: ["a", "b"], coordinates });
});

test("routed segment keys are rebuilt from quantised coordinates; stale keys dropped", async () => {
  const a: [number, number] = [171.12345678912, -42.98765432198];
  const b: [number, number] = [171.2, -42.9];
  const c: [number, number] = [171.3, -42.8];
  const routed: [number, number][] = [a, [171.15, -42.95], b];
  const { item } = await decode(
    await encodeTrack({
      coordinates: [a, b, c],
      routedSegments: {
        [`${a[0]},${a[1]}:${b[0]},${b[1]}`]: routed,
        "1,2:3,4": [[1, 2], [3, 4]],
      },
    }),
  );
  const qa: [number, number] = [q(a[0]), q(a[1])];
  const track = item as { coordinates: [number, number][]; routedSegments?: Record<string, unknown> };
  assert.deepEqual(track.coordinates[0], qa);
  assert.deepEqual(Object.keys(track.routedSegments!), [`${qa[0]},${qa[1]}:${b[0]},${b[1]}`]);
  assert.deepEqual(track.routedSegments![Object.keys(track.routedSegments!)[0]], [qa, [171.15, -42.95], b]);
});

test("empty track", async () => {
  const { item } = await decode(await encodeTrack({ coordinates: [] }));
  assert.deepEqual(item, { coordinates: [] });
});

test("point round-trips losslessly", async () => {
  const point = {
    name: "Hut",
    coordinates: [171.123456789123, -42.1] as [number, number],
    tags: ["hut"],
    description: "multi\nline",
    color: "#3b82f6",
  };
  const { kind, item } = await decode(await encodePoint(point));
  assert.equal(kind, "point");
  assert.deepEqual(item, point);
});

test("local id and undefined fields are not encoded", async () => {
  const { item } = await decode(await encodeTrack({ id: 5, coordinates: [], name: undefined } as never));
  assert.deepEqual(item, { coordinates: [] });
});
