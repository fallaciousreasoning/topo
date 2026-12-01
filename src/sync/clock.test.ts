import { test } from "node:test";
import assert from "node:assert/strict";
import { HybridClock, compareClocks, parseClock } from "./clock";

test("ticks increase even when the wall clock stalls or goes backwards", () => {
  let now = 1000;
  const c = new HybridClock("dev", () => now);
  const a = c.tick();
  const b = c.tick();
  now = 500;
  const d = c.tick();
  assert.ok(compareClocks(b, a) > 0);
  assert.ok(compareClocks(d, b) > 0);
  assert.deepEqual(parseClock(d), { wall: 1000, counter: 2, device: "dev" });
});

test("observing a remote clock from the future pushes later local ticks past it", () => {
  const c = new HybridClock("aaa", () => 1000);
  const remote = new HybridClock("zzz", () => 5000).tick();
  c.observe(remote);
  assert.ok(compareClocks(c.tick(), remote) > 0);
});

test("device id breaks ties; missing clocks are oldest", () => {
  const a = new HybridClock("a", () => 1).tick();
  const b = new HybridClock("b", () => 1).tick();
  assert.ok(compareClocks(b, a) > 0);
  assert.ok(compareClocks(a, undefined) > 0);
  assert.equal(compareClocks(undefined, undefined), 0);
});

test("string order matches numeric order across base36 digit boundaries", () => {
  const early = new HybridClock("d", () => 35).tick();
  const late = new HybridClock("d", () => 36).tick();
  assert.ok(compareClocks(late, early) > 0);
  assert.ok(compareClocks(new HybridClock("d", () => Date.now()).tick(), late) > 0);
});
