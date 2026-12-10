import { test } from "node:test";
import assert from "node:assert/strict";
import { closestPlace, pointToPlace, terrainPosition } from "./nearest";
import type { Place } from "./place";

const peak: Place = { name: "Peak", lat: -43.5, lon: 170.1, type: "peak" };
// A square lake around (-43.6, 170.2), roughly 1.6km across
const lake: Place = {
  name: "Lake",
  lat: -43.6,
  lon: 170.2,
  type: "lake",
  bbox: [170.19, -43.61, 170.21, -43.59],
  geometry: {
    type: "Polygon",
    coordinates: [[[170.19, -43.61], [170.21, -43.61], [170.21, -43.59], [170.19, -43.59], [170.19, -43.61]]],
  },
};

test("closestPlace finds the nearest place within range", () => {
  assert.equal(closestPlace(-43.5001, 170.1001, [lake, peak], 0.1), peak);
  assert.equal(closestPlace(-43.51, 170.1, [lake, peak], 0.1), undefined);
});

test("closestPlace measures to a polygon's shape, not its centre", () => {
  // Inside the lake, ~700m from its centre
  assert.equal(closestPlace(-43.6, 170.209, [peak, lake], 0.1), lake);
});

test("closestPlace returns nothing for an empty list", () => {
  assert.equal(closestPlace(-43.5, 170.1, [], 0.1), undefined);
});

test("terrainPosition snaps to point places but not shapes", () => {
  assert.deepEqual(terrainPosition(peak, -43.5001, 170.1001), { lat: -43.5, lon: 170.1 });
  assert.deepEqual(terrainPosition(lake, -43.6, 170.209), { lat: -43.6, lon: 170.209 });
  assert.deepEqual(terrainPosition(null, 1, 2), { lat: 1, lon: 2 });
});

test("pointToPlace", () => {
  assert.deepEqual(pointToPlace({ id: 4, coordinates: [170.1, -43.5], tags: [] } as any), {
    name: "Untitled Point 4",
    lat: -43.5,
    lon: 170.1,
    type: "point",
  });
});
