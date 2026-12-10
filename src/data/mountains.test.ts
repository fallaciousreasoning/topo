import { test } from "node:test";
import assert from "node:assert/strict";
import { clearJsonCache } from "./json";
import { getMountains } from "./mountains";

test("getMountains turns mountains.json's string coordinates into numbers", async () => {
  const realFetch = globalThis.fetch;
  const sub = { name: "Low Peak", latlng: ["-43.609", "170.139"], places: [] };
  const data = { aoraki: { name: "Aoraki", altitude: "3724m", latlng: ["-43.5955671", "170.14219572"], places: [sub] } };
  globalThis.fetch = (async () => new Response(JSON.stringify(data))) as typeof fetch;
  try {
    clearJsonCache();
    const mountains = await getMountains();
    assert.deepEqual(mountains.aoraki.latlng, [-43.5955671, 170.14219572]);
    assert.deepEqual(mountains.aoraki.places[0].latlng, [-43.609, 170.139]);
    // Repeat calls share the (already converted) data
    assert.equal(await getMountains(), mountains);
  } finally {
    globalThis.fetch = realFetch;
    clearJsonCache();
  }
});
