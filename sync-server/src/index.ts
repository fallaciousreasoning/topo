/**
 * topo-sync: account-free, end-to-end encrypted sync for tracks and points.
 *
 * The server never sees plaintext. A collection is identified by a random id and guarded by two
 * capability tokens (stored only as SHA-256): the read token is derived by clients from the
 * content key, the edit token is an independent secret. Items are opaque (rid, clock, ciphertext)
 * records; the server only enforces last-write-wins by clock and hands out a per-collection
 * sequence number so clients can pull "everything since cursor N".
 *
 *   POST   /collections               { id, readToken, editToken }        -> 201
 *   POST   /collections/:id/sync      Bearer token; { cursor, changes[], snapshot? }
 *                                      -> { role, changes[], cursor, more, reset? }
 *   DELETE /collections/:id           Bearer edit token                   -> 204
 *
 * It also proxies every photo the app shows (huts, mountains, routes, point descriptions). Some
 * hosts won't let other sites show their photos (Google My Maps: Cross-Origin-Resource-Policy:
 * same-site), and most send no CORS headers, so the app's service worker could otherwise only
 * cache them as opaque responses, which browsers charge ~7MB of storage quota each. Only the app
 * may use it (by Origin or Referer, see ALLOWED_ORIGINS), so it isn't a public image proxy:
 *
 *   GET    /image?url=<https image URL>                                    -> the image
 */

const ID_RE = /^[A-Za-z0-9_-]{22}$/; // 128-bit base64url
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/; // 256-bit base64url
const RID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const CLOCK_RE = /^[0-9a-z]{9}-[0-9a-z]{4}-[0-9a-f]{1,32}$/;

const MAX_BODY_BYTES = 24 * 1024 * 1024;
const MAX_ITEM_BYTES = 1.5 * 1024 * 1024;
const MAX_CHANGES_PER_PUSH = 200;
const MAX_PULL_ITEMS = 500;
const MAX_PULL_BYTES = 8 * 1024 * 1024;

/**
 * Pages allowed to use /image, as a comma-separated list of origins in the ALLOWED_ORIGINS var
 * (wrangler.jsonc). Local dev servers are always allowed. A browser can't fake these headers, so
 * this stops other sites using the proxy; scripts can, which the rate limit covers.
 */
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_CACHE_SECONDS = 30 * 24 * 60 * 60;

type Role = "read" | "edit";

interface Change {
  rid: string;
  clock: string;
  deleted: boolean;
  /** base64 ciphertext; absent for tombstones. */
  data?: string;
}

interface ItemRow {
  rid: string;
  clock: string;
  deleted: number;
  data: ArrayBuffer | null;
  seq: number;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const CORS = {
  // Auth is by bearer token, never cookies, so any origin is safe.
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Max-Age": "86400",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function empty(status: number) {
  return new Response(null, { status, headers: CORS });
}

async function sha256Hex(s: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function sameHex(a: string, b: string) {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  return ab.length === bb.length && crypto.subtle.timingSafeEqual(ab, bb);
}

function b64ToBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

async function readJson(request: Request): Promise<any> {
  const length = Number(request.headers.get("Content-Length") ?? 0);
  if (length > MAX_BODY_BYTES) throw new HttpError(413, "body too large");
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, "body too large");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid JSON");
  }
}

async function limit(env: Env, limiter: RateLimit, key: string) {
  // Tests set this via `wrangler dev --var`; it's never set in wrangler.jsonc.
  if ((env as { DISABLE_RATE_LIMITS?: string }).DISABLE_RATE_LIMITS === "1") return;
  const { success } = await limiter.limit({ key });
  if (!success) throw new HttpError(429, "rate limited");
}

/** Resolves the caller's role from the bearer token. Unknown collection and bad token are both 404. */
async function authorize(env: Env, request: Request, id: string): Promise<Role> {
  const token = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
  if (!token || !TOKEN_RE.test(token)) throw new HttpError(404, "not found");
  const row = await env.DB.prepare("SELECT read_hash, edit_hash FROM collections WHERE id = ?")
    .bind(id)
    .first<{ read_hash: string; edit_hash: string }>();
  if (!row) throw new HttpError(404, "not found");
  const hash = await sha256Hex(token);
  if (sameHex(hash, row.edit_hash)) return "edit";
  if (sameHex(hash, row.read_hash)) return "read";
  throw new HttpError(404, "not found");
}

async function createCollection(env: Env, request: Request) {
  const body = await readJson(request);
  const { id, readToken, editToken } = body ?? {};
  if (!ID_RE.test(id) || !TOKEN_RE.test(readToken) || !TOKEN_RE.test(editToken) || readToken === editToken) {
    throw new HttpError(400, "invalid collection");
  }
  const result = await env.DB.prepare(
    "INSERT INTO collections (id, read_hash, edit_hash, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
  )
    .bind(id, await sha256Hex(readToken), await sha256Hex(editToken), Date.now())
    .run();
  if (result.meta.changes === 0) throw new HttpError(409, "collection exists");
  return empty(201);
}

function parseChanges(raw: unknown): Change[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new HttpError(400, "changes must be an array");
  if (raw.length > MAX_CHANGES_PER_PUSH) throw new HttpError(413, `at most ${MAX_CHANGES_PER_PUSH} changes per request`);
  const seen = new Set<string>();
  return raw.map((c: any) => {
    if (!c || !RID_RE.test(c.rid) || !CLOCK_RE.test(c.clock) || typeof c.deleted !== "boolean") {
      throw new HttpError(400, "invalid change");
    }
    if (seen.has(c.rid)) throw new HttpError(400, "duplicate rid in push");
    seen.add(c.rid);
    if (c.deleted) return { rid: c.rid, clock: c.clock, deleted: true };
    if (typeof c.data !== "string" || c.data.length === 0) throw new HttpError(400, "missing data");
    if (c.data.length > (MAX_ITEM_BYTES * 4) / 3 + 4) throw new HttpError(413, "item too large");
    return { rid: c.rid, clock: c.clock, deleted: false, data: c.data };
  });
}

async function sync(env: Env, request: Request, id: string) {
  const role = await authorize(env, request, id);
  const body = await readJson(request);
  const cursor = body?.cursor ?? 0;
  if (!Number.isSafeInteger(cursor) || cursor < 0) throw new HttpError(400, "invalid cursor");
  const changes = parseChanges(body?.changes);
  if (changes.length > 0 && role !== "edit") throw new HttpError(403, "read-only");

  if (changes.length > 0) {
    // One batch = one transaction, so seq allocation and writes commit together and a concurrent
    // pull can never observe seq N+1 without N. A write only lands if its clock is newer; rejected
    // writes still consume a seq, which is harmless.
    const now = Date.now();
    const bump = env.DB.prepare("UPDATE collections SET seq = seq + 1 WHERE id = ?");
    const upsert = env.DB.prepare(
      `INSERT INTO items (collection_id, rid, clock, deleted, data, seq, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, (SELECT seq FROM collections WHERE id = ?1), ?6)
       ON CONFLICT (collection_id, rid) DO UPDATE SET
         clock = excluded.clock, deleted = excluded.deleted, data = excluded.data,
         seq = excluded.seq, updated_at = excluded.updated_at
       WHERE excluded.clock > items.clock`,
    );
    const statements: D1PreparedStatement[] = [];
    for (const c of changes) {
      let data: Uint8Array | null = null;
      if (!c.deleted) {
        try {
          data = b64ToBytes(c.data!);
        } catch {
          throw new HttpError(400, "invalid base64");
        }
        if (data.length > MAX_ITEM_BYTES) throw new HttpError(413, "item too large");
      }
      statements.push(bump.bind(id), upsert.bind(id, c.rid, c.clock, c.deleted ? 1 : 0, data, now));
    }
    await env.DB.batch(statements);
  }

  // Pull. If tombstones newer than the client's cursor have been purged, it can't learn about
  // those deletes incrementally, so serve a full snapshot and tell it to reconcile. A client paging
  // through a snapshot sends `snapshot: true` so later pages don't restart it.
  const meta = await env.DB.prepare("SELECT purged_seq FROM collections WHERE id = ?")
    .bind(id)
    .first<{ purged_seq: number }>();
  if (!meta) throw new HttpError(404, "not found");
  const reset = cursor > 0 && cursor < meta.purged_seq && body?.snapshot !== true;
  const since = reset ? 0 : cursor;

  const { results } = await env.DB.prepare(
    "SELECT rid, clock, deleted, data, seq FROM items WHERE collection_id = ? AND seq > ? ORDER BY seq LIMIT ?",
  )
    .bind(id, since, MAX_PULL_ITEMS + 1)
    .all<ItemRow>();

  const out: (Change & { seq: number })[] = [];
  let bytes = 0;
  let more = results.length > MAX_PULL_ITEMS;
  for (const row of results.slice(0, MAX_PULL_ITEMS)) {
    const size = row.data?.byteLength ?? 0;
    if (out.length > 0 && bytes + size > MAX_PULL_BYTES) {
      more = true;
      break;
    }
    bytes += size;
    out.push(
      row.deleted
        ? { rid: row.rid, clock: row.clock, deleted: true, seq: row.seq }
        : { rid: row.rid, clock: row.clock, deleted: false, data: bytesToB64(row.data!), seq: row.seq },
    );
  }
  const nextCursor = out.length > 0 ? out[out.length - 1].seq : since;
  return json({ role, changes: out, cursor: nextCursor, more, ...(reset ? { reset: true } : {}) });
}

async function deleteCollection(env: Env, request: Request, id: string) {
  const role = await authorize(env, request, id);
  if (role !== "edit") throw new HttpError(403, "read-only");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM items WHERE collection_id = ?").bind(id),
    env.DB.prepare("DELETE FROM collections WHERE id = ?").bind(id),
  ]);
  return empty(204);
}

async function purgeTombstones(env: Env) {
  const days = Number(env.TOMBSTONE_DAYS) || 90;
  const before = Date.now() - days * 24 * 60 * 60 * 1000;
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE collections SET purged_seq = MAX(purged_seq, (
         SELECT MAX(seq) FROM items i
         WHERE i.collection_id = collections.id AND i.deleted = 1 AND i.updated_at < ?1))
       WHERE id IN (SELECT collection_id FROM items WHERE deleted = 1 AND updated_at < ?1)`,
    ).bind(before),
    env.DB.prepare("DELETE FROM items WHERE deleted = 1 AND updated_at < ?").bind(before),
  ]);
}

function imageError(status: number, message: string) {
  return new Response(message, {
    status,
    headers: { ...CORS, "Content-Type": "text/plain", "Cache-Control": "no-store" },
  });
}

/**
 * Fetches an image from an allowed host and serves it so any site can show it. Nothing from the
 * caller (cookies, referrer) is forwarded. Responses are kept in the edge cache; these photo URLs
 * don't change, and Google marks them private so Cloudflare wouldn't otherwise cache them.
 */
/** The page asking: the service worker's CORS fetch sends Origin, a plain <img> sends Referer. */
function requestOrigin(request: Request): string | undefined {
  const origin = request.headers.get("Origin");
  if (origin && origin !== "null") return origin;
  try {
    return new URL(request.headers.get("Referer") ?? "").origin;
  } catch {
    return undefined;
  }
}

/** Only plain https URLs on public hostnames. */
function isFetchable(target: URL) {
  return target.protocol === "https:" && !target.port && !target.username && !target.password && !isPrivateHost(target.hostname);
}

/** Hostnames that aren't a public site: IP literals, single labels, and reserved names. */
function isPrivateHost(hostname: string) {
  return (
    /^[\d.]+$/.test(hostname) ||
    hostname.startsWith("[") ||
    !hostname.includes(".") ||
    /(^|\.)(localhost|local|internal|lan|home|arpa|invalid|test|example)$/i.test(hostname)
  );
}

async function proxyImage(request: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const origin = requestOrigin(request);
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean);
  if (!origin || !(allowed.includes(origin) || LOCAL_ORIGIN.test(origin))) {
    return imageError(403, "not allowed from this site");
  }

  const raw = url.searchParams.get("url");
  let target: URL;
  try {
    target = new URL(raw ?? "");
  } catch {
    return imageError(400, "bad url");
  }
  if (!isFetchable(target)) return imageError(403, "url not allowed");

  // Keyed on the target alone, so differently-encoded requests for the same photo share an entry.
  const cacheKey = new Request(`https://image-cache.invalid/${encodeURIComponent(target.href)}`);
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return request.method === "HEAD" ? new Response(null, hit) : hit;

  // Redirects are followed by hand, so each hop gets the same checks as the original URL.
  let upstream: Response;
  let hop = target;
  for (let redirects = 0; ; redirects++) {
    upstream = await fetch(hop.href, { redirect: "manual", headers: { Accept: "image/*" } });
    const location = upstream.headers.get("Location");
    if (upstream.status < 300 || upstream.status >= 400 || !location) break;
    if (redirects === 3) return imageError(502, "too many redirects");
    try {
      hop = new URL(location, hop);
    } catch {
      return imageError(502, "bad redirect");
    }
    if (!isFetchable(hop)) return imageError(502, "redirect not allowed");
  }
  if (!upstream.ok) return imageError(upstream.status === 404 ? 404 : 502, `upstream ${upstream.status}`);
  const type = upstream.headers.get("Content-Type") ?? "";
  // SVG can carry script, and nothing here needs it.
  if (!/^image\/(jpeg|png|gif|webp|avif|heic|heif)\b/i.test(type)) return imageError(502, "not an image");
  // Refuse up front when the size is declared; otherwise check once it's downloaded.
  if (Number(upstream.headers.get("Content-Length")) > MAX_IMAGE_BYTES) {
    await upstream.body?.cancel();
    return imageError(502, "image too large");
  }
  const body = await upstream.arrayBuffer();
  if (body.byteLength > MAX_IMAGE_BYTES) return imageError(502, "image too large");

  const response = new Response(body, {
    headers: {
      ...CORS,
      "Content-Type": type,
      "Cache-Control": `public, max-age=${IMAGE_CACHE_SECONDS}, immutable`,
      "Cross-Origin-Resource-Policy": "cross-origin",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
  ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return request.method === "HEAD" ? new Response(null, response) : response;
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    const ip = request.headers.get("CF-Connecting-IP") ?? "local";
    try {
      if (request.method === "OPTIONS") return empty(204);
      if (url.pathname === "/health") return json({ ok: true });

      if (url.pathname === "/image" && (request.method === "GET" || request.method === "HEAD")) {
        await limit(env, env.IMAGE_LIMIT, ip);
        return await proxyImage(request, url, env, ctx);
      }

      if (url.pathname === "/collections" && request.method === "POST") {
        await limit(env, env.CREATE_LIMIT, ip);
        return await createCollection(env, request);
      }

      const match = url.pathname.match(/^\/collections\/([^/]+)(\/sync)?$/);
      if (match && ID_RE.test(match[1])) {
        const id = match[1];
        await limit(env, env.SYNC_LIMIT, `${ip}:${id}`);
        if (match[2] && request.method === "POST") return await sync(env, request, id);
        if (!match[2] && request.method === "DELETE") return await deleteCollection(env, request, id);
      }
      return json({ error: "not found" }, 404);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "internal error" }, 500);
    }
  },

  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(purgeTombstones(env));
  },
} satisfies ExportedHandler<Env>;
