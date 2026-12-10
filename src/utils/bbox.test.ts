import { test } from "node:test";
import assert from "node:assert/strict";
import { bboxContains, bboxesOverlap, coordsBbox, geometryBbox, polygonBbox } from "./bbox";

test("coordsBbox spans every coordinate", () => {
  assert.deepEqual(coordsBbox([[170, -43], [171, -44], [170.5, -42]]), [170, -44, 171, -42]);
});

test("coordsBbox is null with no coordinates", () => {
  assert.equal(coordsBbox([]), null);
});

test("coordsBbox handles more points than a spread call allows", () => {
  const coords = Array.from({ length: 300_000 }, (_, i) => [170 + i / 1e6, -43] as [number, number]);
  assert.deepEqual(coordsBbox(coords), [170, -43, 170 + 299_999 / 1e6, -43]);
});

test("geometryBbox of a point is a zero-area box", () => {
  assert.deepEqual(geometryBbox({ type: "Point", coordinates: [170, -43] }), [170, -43, 170, -43]);
});

test("geometryBbox covers every part of multi geometries", () => {
  assert.deepEqual(
    geometryBbox({ type: "MultiLineString", coordinates: [[[170, -43], [171, -43]], [[172, -45], [172, -44]]] }),
    [170, -45, 172, -43],
  );
  assert.deepEqual(
    geometryBbox({
      type: "MultiPolygon",
      coordinates: [
        [[[170, -43], [171, -43], [171, -44], [170, -43]]],
        [[[175, -40], [176, -40], [176, -41], [175, -40]]],
      ],
    }),
    [170, -44, 176, -40],
  );
});

test("polygonBbox", () => {
  assert.deepEqual(polygonBbox([[1, 2], [3, 4], [2, 0]]), [1, 0, 3, 4]);
});

test("bboxContains and bboxesOverlap", () => {
  assert.equal(bboxContains([0, 0, 10, 10], [1, 1, 2, 2]), true);
  assert.equal(bboxContains([0, 0, 10, 10], [5, 5, 11, 6]), false);
  assert.equal(bboxesOverlap([0, 0, 10, 10], [5, 5, 11, 6]), true);
  assert.equal(bboxesOverlap([0, 0, 10, 10], [10, 0, 12, 10]), false);
});
