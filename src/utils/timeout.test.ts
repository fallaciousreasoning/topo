import { test } from "node:test";
import assert from "node:assert/strict";
import { withTimeout } from "./timeout";

test("withTimeout resolves with the value when it settles in time", async () => {
  assert.equal(await withTimeout(Promise.resolve(1), 50, null), 1);
});

test("withTimeout falls back when the promise hangs", async () => {
  assert.equal(await withTimeout(new Promise(() => {}), 10, "fallback"), "fallback");
});

test("withTimeout falls back when the promise rejects", async () => {
  assert.equal(await withTimeout(Promise.reject(new Error("nope")), 50, null), null);
});
