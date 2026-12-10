import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { namedFeatureDatasets } from "./namedFeatures";

// npm test runs from the repo root.
const publicPath = (url: string) => join(process.cwd(), "public", url);

test("every named-feature dataset exists and is a FeatureCollection of named features", () => {
  for (const [id, dataset] of Object.entries(namedFeatureDatasets)) {
    const path = publicPath(dataset.url);
    assert.ok(existsSync(path), `${id}: ${dataset.url} is missing`);
    const data = JSON.parse(readFileSync(path, "utf8"));
    assert.equal(data.type, "FeatureCollection", id);
    assert.ok(data.features.length > 0, `${id} is empty`);
    assert.ok(data.features.some((f: any) => f.properties?.name), `${id} has no named features`);
  }
});
