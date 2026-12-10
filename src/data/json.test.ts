import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { cachedJson, clearJsonCache } from "./json";

const realFetch = globalThis.fetch;
let calls: string[] = [];
let fail = false;

beforeEach(() => {
  clearJsonCache();
  calls = [];
  fail = false;
  globalThis.fetch = (async (url: string) => {
    calls.push(url);
    if (fail) throw new Error("offline");
    return new Response(JSON.stringify({ url }), { status: url.includes("missing") ? 404 : 200 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

test("each URL is fetched once and shared", async () => {
  const [a, b] = await Promise.all([cachedJson("/data/a.json"), cachedJson("/data/a.json")]);
  assert.deepEqual(a, { url: "/data/a.json" });
  assert.equal(a, b);
  await cachedJson("/data/b.json");
  assert.deepEqual(calls, ["/data/a.json", "/data/b.json"]);
});

test("a failed load is retried on the next call", async () => {
  fail = true;
  await assert.rejects(cachedJson("/data/a.json"));
  fail = false;
  assert.deepEqual(await cachedJson("/data/a.json"), { url: "/data/a.json" });
  assert.equal(calls.length, 2);
});

test("HTTP errors reject (and are retried)", async () => {
  await assert.rejects(cachedJson("/data/missing.json"), /404/);
  await assert.rejects(cachedJson("/data/missing.json"), /404/);
  assert.equal(calls.length, 2);
});
