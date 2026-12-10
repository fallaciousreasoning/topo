import { test } from "node:test";
import assert from "node:assert/strict";
import Supercluster from "supercluster";
import { peakClusterOptions, type PeakProperties } from "./peakClusters";

const peak = (name: string, elevation: number, lon: number, lat: number): GeoJSON.Feature<GeoJSON.Point, PeakProperties> => {
  const geometry: GeoJSON.Point = { type: "Point", coordinates: [lon, lat] };
  return { type: "Feature", geometry, properties: { name, elevation, geometry, source: "climbnz" } };
};

const clustersAt = (features: GeoJSON.Feature<GeoJSON.Point, PeakProperties>[], zoom: number) => {
  const index = new Supercluster(peakClusterOptions);
  index.load(features);
  return index.getClusters([-180, -85, 180, 85], zoom);
};

test("a cluster shows its highest peak, wherever it is in the data", () => {
  const peaks = [
    peak("Low", 1200, 170.1, -43.6),
    peak("Aoraki", 3724, 170.14, -43.59),
    peak("Middle", 2500, 170.12, -43.61),
    peak("Unknown", 0, 170.13, -43.6),
  ];
  for (const order of [peaks, [...peaks].reverse()]) {
    const [cluster] = clustersAt(order, 5);
    assert.equal(cluster.properties.cluster, true);
    assert.equal(cluster.properties.point_count, 4);
    assert.equal(cluster.properties.name, "Aoraki");
    assert.equal(cluster.properties.elevation, 3724);
    assert.deepEqual(cluster.properties.geometry.coordinates, [170.14, -43.59]);
  }
});

test("the highest peak wins across nested clusters", () => {
  // Two groups that cluster separately at mid zoom and together when zoomed out
  const peaks = [
    peak("A1", 1000, 170.0, -43.0),
    peak("A2", 1500, 170.01, -43.0),
    peak("B1", 2900, 170.6, -43.0),
    peak("B2", 900, 170.61, -43.0),
  ];
  const mid = clustersAt(peaks, 8).map((c) => c.properties.name).sort();
  assert.deepEqual(mid, ["A2", "B1"]);
  const [all] = clustersAt(peaks, 3);
  assert.equal(all.properties.name, "B1");
});

test("peaks with no known elevation keep the first one", () => {
  const [cluster] = clustersAt([peak("First", 0, 170, -43), peak("Second", 0, 170.001, -43)], 5);
  assert.equal(cluster.properties.name, "First");
});
