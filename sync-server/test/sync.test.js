// Integration tests: runs the Worker under `wrangler dev` against a throwaway local D1.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const PORT = 8799;
const BASE = `http://127.0.0.1:${PORT}`;
const persist = mkdtempSync(join(tmpdir(), "topo-sync-test-"));
const wrangler = join(import.meta.dirname, "..", "node_modules", ".bin", "wrangler");
const cwd = join(import.meta.dirname, "..");
let server;

before(async () => {
  execFileSync(wrangler, ["d1", "migrations", "apply", "topo-sync", "--local", "--persist-to", persist], {
    cwd,
    stdio: "ignore",
    env: { ...process.env, CI: "1" },
  });
  // Tombstones older than ~0.9s are purgeable, so the purge test needn't wait 90 days.
  const args = ["dev", "--port", String(PORT), "--persist-to", persist, "--ip", "127.0.0.1"];
  args.push("--test-scheduled", "--var", "TOMBSTONE_DAYS:0.00001", "--var", "DISABLE_RATE_LIMITS:1");
  server = spawn(wrangler, args, {
    cwd,
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${BASE}/health`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("wrangler dev did not start");
});

after(() => {
  server?.kill();
  rmSync(persist, { recursive: true, force: true });
});

const b64url = (n) => randomBytes(n).toString("base64url");
const clock = (wall, counter = 0, device = "aa") =>
  `${wall.toString(36).padStart(9, "0")}-${counter.toString(36).padStart(4, "0")}-${device}`;
const blob = (s) => Buffer.from(s).toString("base64");

async function newCollection() {
  const c = { id: b64url(16), readToken: b64url(32), editToken: b64url(32) };
  const res = await fetch(`${BASE}/collections`, { method: "POST", body: JSON.stringify(c) });
  assert.equal(res.status, 201);
  return c;
}

async function sync(c, token, body) {
  const res = await fetch(`${BASE}/collections/${c.id}/sync`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

test("edit token pushes, read token pulls the ciphertext back", async () => {
  const c = await newCollection();
  const push = await sync(c, c.editToken, {
    cursor: 0,
    changes: [{ rid: "r1", clock: clock(1000), deleted: false, data: blob("hello") }],
  });
  assert.equal(push.status, 200);
  assert.equal(push.body.role, "edit");

  const pull = await sync(c, c.readToken, { cursor: 0 });
  assert.equal(pull.body.role, "read");
  assert.equal(pull.body.changes.length, 1);
  assert.equal(Buffer.from(pull.body.changes[0].data, "base64").toString(), "hello");
  assert.ok(pull.body.cursor > 0);

  const again = await sync(c, c.readToken, { cursor: pull.body.cursor });
  assert.deepEqual(again.body.changes, []);
});

test("read token cannot push; wrong token and unknown collection are 404", async () => {
  const c = await newCollection();
  const denied = await sync(c, c.readToken, {
    cursor: 0,
    changes: [{ rid: "r1", clock: clock(1), deleted: false, data: blob("x") }],
  });
  assert.equal(denied.status, 403);
  assert.equal((await sync(c, b64url(32), { cursor: 0 })).status, 404);
  assert.equal((await sync({ id: b64url(16) }, c.editToken, { cursor: 0 })).status, 404);
});

test("last write wins by clock, regardless of arrival order", async () => {
  const c = await newCollection();
  await sync(c, c.editToken, { changes: [{ rid: "r", clock: clock(2000), deleted: false, data: blob("new") }] });
  await sync(c, c.editToken, { changes: [{ rid: "r", clock: clock(1000), deleted: false, data: blob("old") }] });
  const pull = await sync(c, c.readToken, { cursor: 0 });
  assert.equal(pull.body.changes.length, 1);
  assert.equal(Buffer.from(pull.body.changes[0].data, "base64").toString(), "new");

  // Same wall time: device id breaks the tie.
  await sync(c, c.editToken, { changes: [{ rid: "r", clock: clock(2000, 0, "bb"), deleted: false, data: blob("bb") }] });
  const pull2 = await sync(c, c.readToken, { cursor: 0 });
  assert.equal(Buffer.from(pull2.body.changes[0].data, "base64").toString(), "bb");
});

test("tombstones sync as deletes and carry no data", async () => {
  const c = await newCollection();
  await sync(c, c.editToken, { changes: [{ rid: "r", clock: clock(1), deleted: false, data: blob("x") }] });
  const { body: first } = await sync(c, c.readToken, { cursor: 0 });
  await sync(c, c.editToken, { changes: [{ rid: "r", clock: clock(2), deleted: true }] });
  const { body } = await sync(c, c.readToken, { cursor: first.cursor });
  assert.deepEqual(body.changes.map(({ seq, ...rest }) => rest), [{ rid: "r", clock: clock(2), deleted: true }]);
});

test("pulls page through large collections", async () => {
  const c = await newCollection();
  for (let batch = 0; batch < 3; batch++) {
    const changes = Array.from({ length: 200 }, (_, i) => ({
      rid: `r${batch}-${i}`,
      clock: clock(1),
      deleted: false,
      data: blob(`item ${batch}-${i}`),
    }));
    assert.equal((await sync(c, c.editToken, { changes })).status, 200);
  }
  let cursor = 0;
  const seen = new Set();
  for (;;) {
    const { body } = await sync(c, c.readToken, { cursor });
    body.changes.forEach((ch) => seen.add(ch.rid));
    cursor = body.cursor;
    if (!body.more) break;
  }
  assert.equal(seen.size, 600);
});

test("a 1 MB item round-trips", async () => {
  const c = await newCollection();
  const data = randomBytes(1024 * 1024).toString("base64");
  assert.equal((await sync(c, c.editToken, { changes: [{ rid: "big", clock: clock(1), deleted: false, data }] })).status, 200);
  const { body } = await sync(c, c.readToken, { cursor: 0 });
  assert.equal(body.changes[0].data, data);
});

test("rejects bad input", async () => {
  const c = await newCollection();
  const bad = async (changes) => (await sync(c, c.editToken, { changes })).status;
  assert.equal(await bad([{ rid: "r", clock: "nope", deleted: false, data: blob("x") }]), 400);
  assert.equal(await bad([{ rid: "r", clock: clock(1), deleted: false }]), 400);
  assert.equal(await bad([{ rid: "has space", clock: clock(1), deleted: true }]), 400);
  assert.equal(await bad([{ rid: "r", clock: clock(1), deleted: true }, { rid: "r", clock: clock(2), deleted: true }]), 400);
  assert.equal(await bad(Array.from({ length: 201 }, (_, i) => ({ rid: `r${i}`, clock: clock(1), deleted: true }))), 413);
  const dup = await fetch(`${BASE}/collections`, { method: "POST", body: JSON.stringify(c) });
  assert.equal(dup.status, 409);
});

test("deleting a collection needs the edit token and removes it", async () => {
  const c = await newCollection();
  const del = (token) =>
    fetch(`${BASE}/collections/${c.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await del(c.readToken)).status, 403);
  assert.equal((await del(c.editToken)).status, 204);
  assert.equal((await sync(c, c.editToken, { cursor: 0 })).status, 404);
});

test("CORS preflight", async () => {
  const res = await fetch(`${BASE}/collections/x/sync`, { method: "OPTIONS" });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
});

test("purged tombstones force stale clients to resync from scratch", async () => {
  const c = await newCollection();
  await sync(c, c.editToken, {
    changes: [
      { rid: "keep", clock: clock(1), deleted: false, data: blob("keep") },
      { rid: "gone", clock: clock(1), deleted: false, data: blob("gone") },
    ],
  });
  const { body: stale } = await sync(c, c.readToken, { cursor: 0 });
  await sync(c, c.editToken, { changes: [{ rid: "gone", clock: clock(2), deleted: true }] });
  const { body: fresh } = await sync(c, c.readToken, { cursor: 0 });

  await new Promise((r) => setTimeout(r, 1200));
  assert.equal((await fetch(`${BASE}/__scheduled`)).status, 200);
  await new Promise((r) => setTimeout(r, 300));

  // The client that never saw the delete gets a full snapshot without the purged item.
  const { body } = await sync(c, c.readToken, { cursor: stale.cursor });
  assert.equal(body.reset, true);
  assert.deepEqual(body.changes.map((ch) => ch.rid), ["keep"]);

  // A client that is already up to date carries on incrementally.
  const { body: current } = await sync(c, c.readToken, { cursor: fresh.cursor });
  assert.equal(current.reset, undefined);
  assert.deepEqual(current.changes, []);
});

test("a snapshot larger than one page can be paged through after a reset", async () => {
  const c = await newCollection();
  const changes = (prefix, n, extra = {}) =>
    Array.from({ length: n }, (_, i) => ({ rid: `${prefix}${i}`, clock: clock(1), deleted: false, data: blob("x"), ...extra }));
  for (let i = 0; i < 3; i++) await sync(c, c.editToken, { changes: changes(`a${i}-`, 200) });
  const { body: stale } = await sync(c, c.readToken, { cursor: 0 });
  // Delete something with a seq above every live row, so purged_seq exceeds every page's cursor.
  await sync(c, c.editToken, { changes: [{ rid: "a0-0", clock: clock(2), deleted: true }] });
  await new Promise((r) => setTimeout(r, 1200));
  await fetch(`${BASE}/__scheduled`);
  await new Promise((r) => setTimeout(r, 300));

  let { body } = await sync(c, c.readToken, { cursor: stale.cursor });
  assert.equal(body.reset, true);
  const seen = new Set(body.changes.map((ch) => ch.rid));
  let pages = 1;
  while (body.more) {
    ({ body } = await sync(c, c.readToken, { cursor: body.cursor, snapshot: true }));
    assert.equal(body.reset, undefined);
    body.changes.forEach((ch) => seen.add(ch.rid));
    assert.ok(++pages < 10, "snapshot paging should terminate");
  }
  assert.equal(seen.size, 599);
  assert.ok(!seen.has("a0-0"));
});

test("image proxy only serves the app, and only public https URLs", async () => {
  const image = (url, headers = { Origin: "http://localhost:5173" }) =>
    fetch(`${BASE}/image?url=${encodeURIComponent(url)}`, { headers });
  const ok = "https://example.com/a.jpg";

  // Not from the app: no Origin/Referer, or another site's.
  assert.equal((await image(ok, {})).status, 403);
  assert.equal((await image(ok, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await image(ok, { Referer: "https://evil.example/page" })).status, 403);
  assert.equal((await image(ok, { Origin: "https://topos.nz.evil.example" })).status, 403);

  assert.equal((await fetch(`${BASE}/image`, { headers: { Origin: "https://topos.nz" } })).status, 400);
  assert.equal((await image("not a url")).status, 400);
  for (const url of [
    "http://example.com/a.jpg",
    "https://example.com:8443/a.jpg",
    "https://user:pw@example.com/a.jpg",
    "https://127.0.0.1/a.jpg",
    "https://[::1]/a.jpg",
    "https://localhost/a.jpg",
    "https://intranet/a.jpg",
    "https://metadata.google.internal/",
  ]) {
    const res = await image(url, { Referer: "https://topos.nz/" });
    assert.equal(res.status, 403, url);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
  }
});
