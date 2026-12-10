import { test } from "node:test";
import assert from "node:assert/strict";
import { dedupeByShape, featuresToPlaces, hasRealShape, type Place } from "./place";

const point = (name: string, lat: number, lon: number, type = "peak"): Place => ({ name, lat, lon, type });

test("hasRealShape is only true for a non-degenerate bbox", () => {
  assert.equal(hasRealShape(point("A", -43, 170)), false);
  assert.equal(hasRealShape({ ...point("A", -43, 170), bbox: [170, -43, 170, -43] }), false);
  assert.equal(hasRealShape({ ...point("A", -43, 170), bbox: [170, -43.1, 170.1, -43] }), true);
});

test("featuresToPlaces uses the bbox centre for polygons and the midpoint for lines", () => {
  const [lake, ridge] = featuresToPlaces([
    {
      type: "Feature",
      properties: { name: "Lake", type: "lake" },
      geometry: { type: "Polygon", coordinates: [[[170, -44], [172, -44], [172, -42], [170, -44]]] },
    },
    {
      type: "Feature",
      properties: { name: "Ridge" },
      // An L shape: the bbox centre (171, -43) is off the line; the midpoint (by distance - the
      // north-south leg is the longer one at this latitude) is on it.
      geometry: { type: "LineString", coordinates: [[170, -44], [172, -44], [172, -42]] },
    },
  ]);
  assert.deepEqual([lake.lat, lake.lon, lake.type, lake.bbox], [-43, 171, "lake", [170, -44, 172, -42]]);
  assert.equal(ridge.type, "place");
  assert.equal(ridge.lon, 172);
  assert.ok(ridge.lat > -44 && ridge.lat < -42, `${ridge.lat}`);
});

test("featuresToPlaces skips unnamed features", () => {
  assert.equal(featuresToPlaces([{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [170, -43] } }]).length, 0);
});

test("dedupeByShape prefers the shaped duplicate of a nearby same-named place", () => {
  const shaped: Place = { ...point("Lake Ohau", -44.25, 169.85, "lake"), bbox: [169.8, -44.3, 169.9, -44.2] };
  const result = dedupeByShape([point("Lake Ohau", -44.24, 169.86, "lake"), shaped]);
  assert.deepEqual(result, [shaped]);
});

test("dedupeByShape keeps the first of nearby unshaped duplicates", () => {
  const first = point("Lismore", -43.9, 171.5, "locality");
  const result = dedupeByShape([first, point("Lismore", -43.91, 171.51, "town")]);
  assert.deepEqual(result, [first]);
});

test("dedupeByShape keeps same-named places that are far apart", () => {
  const places = [point("Black Peak", -44.6, 168.9), point("Black Peak", -42.5, 172.6)];
  assert.equal(dedupeByShape(places).length, 2);
});
