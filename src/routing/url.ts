/**
 * How the router's state maps to and from a URL. Pure (no React, no DOM, no layer imports) so it
 * can be unit tested and shared with the server-rendered pages (api/place.ts).
 *
 * The page is the path and the map view is the query:
 *
 *   /location/-43.5/170.1/Mt%20Cook?lat=-43.5&lon=170.1&zoom=14&basemap=...&overlays=a,b
 *   /track/12?lat=...
 *   /?lat=...                        no page open
 *
 * A page can also be shown under an alias path - a /place/... page (src/seo/urls.ts) shows the
 * same `location/...` page the map produces when you tap that hut / mountain / place, but keeps
 * its own indexable URL. See `PageAliases`.
 *
 * Older versions kept everything in the hash (`/#lat=..&page=location/..`). Those links are all
 * over the internet, so they must keep working forever: `readUrl` still understands them, and the
 * router rewrites them into the new form on load. See url.test.ts.
 */
import round from "../utils/round";

export interface RouteParams {
  lat: number;
  lon: number;
  zoom: number;
  rotation: number;
  pitch: number;
  basemap: string;
  overlays: string[];
  page: string | null;

  editingFeature: number | null;
}

/** Everything but the page lives in the query string, in this order. */
export const QUERY_KEYS = ["lat", "lon", "zoom", "rotation", "pitch", "basemap", "overlays", "editingFeature"] as const;
export const ROUTE_KEYS = [...QUERY_KEYS, "page"] as const;

/** Params that describe what's open rather than how the map looks - absent from a URL means
 * "nothing", rather than "keep whatever it was". */
export const NAVIGATION_KEYS = ["page", "editingFeature"] as const;

/**
 * The first path segment of every page the app has. The server only serves the app for these
 * paths (vercel.json), so anything else - a typo, a missing static file - is a real 404.
 * routes.test.ts checks vercel.json covers all of them.
 */
export const PAGE_ROOTS = [
  "about",
  "downloads",
  "join",
  "location",
  "menu",
  "mountains",
  "point",
  "points",
  "preview",
  "routes",
  "search",
  "settings",
  "tag",
  "tag-list",
  "tags",
  "track",
  "tracks",
] as const;

const floatParser = (from: string) => {
  const r = parseFloat(from);
  return isNaN(r) ? null : r;
};

const intParser = (from: string) => {
  const r = parseInt(from);
  return isNaN(r) ? null : r;
};

const parsers: {
  [P in keyof RouteParams]: (from: string) => RouteParams[P] | null;
} = {
  lat: floatParser,
  lon: floatParser,
  zoom: floatParser,
  rotation: floatParser,
  pitch: floatParser,
  basemap: (from) => from || null,
  overlays: (from) => from.split(","),
  page: (from) => from || null,
  editingFeature: intParser,
};

const toTruncated =
  (dps = 6) =>
  (value: number | null) =>
    value !== null && value !== undefined ? round(value, dps).toString() : null;

const serializers: {
  [P in keyof RouteParams]: (from: RouteParams[P]) => string | null;
} = {
  lat: toTruncated(),
  lon: toTruncated(),
  rotation: toTruncated(),
  pitch: toTruncated(4),
  zoom: toTruncated(1),
  basemap: (r) => r,
  overlays: (r) => r.join(","),
  page: (p) => p,
  editingFeature: (f) => (!f ? null : f.toString()),
};

const parseParams = (search: URLSearchParams, keys: readonly (keyof RouteParams)[]) => {
  const result: Partial<RouteParams> = {};
  for (const key of keys) {
    const raw = search.get(key);
    if (raw === null) continue;
    const value = parsers[key](raw);
    // A zero lat/rotation/etc is still a value - only a failed parse is missing.
    if (value !== null) (result as any)[key] = value;
  }
  return result;
};

/** The URL path for a page (`location/-43/170/Mt%20Cook` -> `/location/-43/170/Mt%20Cook`). Page
 * segments are already URI-encoded by their builders (routes.ts); `?` and `#` are escaped too, so
 * a hand-made page string can't spill into the query or hash. */
export const pageToPath = (page: string | null) =>
  "/" + (page ?? "").replace(/\?/g, "%3F").replace(/#/g, "%23");

/** The page for a URL path, or null for `/` and for paths that aren't one of the app's pages. */
export const pathToPage = (pathname: string): string | null => {
  const page = pathname.replace(/^\/+|\/+$/g, "");
  if (!page) return null;
  const root = page.split("/")[0];
  return (PAGE_ROOTS as readonly string[]).includes(root) ? page : null;
};

/** Paths a page is shown under instead of its own (see the header comment). */
export interface PageAliases {
  pathFor(page: string): string | undefined;
  pageFor(path: string): string | undefined;
}

export const createPageAliases = (): PageAliases & { set(page: string, path: string): void } => {
  const paths = new Map<string, string>();
  const pages = new Map<string, string>();
  const normalise = (path: string) => path.replace(/\/+$/, "") || "/";
  return {
    set(page, path) {
      paths.set(page, normalise(path));
      pages.set(normalise(path), page);
    },
    pathFor: (page) => paths.get(page),
    pageFor: (path) => pages.get(normalise(path)),
  };
};

const noAliases: PageAliases = { pathFor: () => undefined, pageFor: () => undefined };

/** True when a hash is an old-style route (`#lat=..&page=..`), rather than empty or something
 * else that lives in the hash, like a sync share link (`#share=...`). */
export const isLegacyHash = (hash: string) => {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  return ROUTE_KEYS.some((key) => params.has(key));
};

export interface ReadUrl {
  /** The params the URL states. Anything missing is up to the caller (storage / defaults). */
  params: Partial<RouteParams>;
  /** Parts of the hash that aren't the route (e.g. `share=...`), to keep when rewriting a legacy
   * URL - '' when there are none. */
  otherHash: string;
  /** The URL is the old `/#...` form and should be rewritten (see `formatUrl`). */
  legacy: boolean;
}

/**
 * Reads the route from a URL - either form. For an old `/#lat=..&page=..` link the hash wins
 * outright (it's how every legacy link stored everything), and the path is ignored.
 */
export function readUrl(url: URL, aliases: PageAliases = noAliases): ReadUrl {
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));

  if (isLegacyHash(url.hash)) {
    const params = parseParams(hash, ROUTE_KEYS);
    for (const key of ROUTE_KEYS) hash.delete(key);
    // Legacy links with no page open nothing, whatever the path says.
    if (!("page" in params)) params.page = null;
    return { params, otherHash: hash.toString(), legacy: true };
  }

  const params = parseParams(url.searchParams, QUERY_KEYS);
  params.page = aliases.pageFor(url.pathname) ?? pathToPage(url.pathname);
  return { params, otherHash: hash.toString(), legacy: false };
}

/** The path + query (+ hash, when given) for a route. */
export function formatUrl(params: Partial<RouteParams>, aliases: PageAliases = noAliases, hash = ""): string {
  const page = params.page ?? null;
  const path = (page && aliases.pathFor(page)) || pageToPath(page);

  const search = new URLSearchParams();
  for (const key of QUERY_KEYS) {
    const value = params[key];
    if (value === undefined || value === null) continue;
    const serialized = (serializers[key] as (v: unknown) => string | null)(value);
    if (serialized) search.set(key, serialized);
  }
  const query = search.toString();
  const cleanHash = hash.replace(/^#/, "");
  return path + (query ? "?" + query : "") + (cleanHash ? "#" + cleanHash : "");
}

/**
 * Converts a route in the old hash form (`lat=..&page=..`, with or without the `#`) to a URL in
 * the new one. Used for the server-rendered pages' "open on the map" link and `topo-route` meta.
 */
export const legacyRouteToUrl = (route: string) =>
  formatUrl(readUrl(new URL("/#" + route.replace(/^#/, ""), "http://x")).params);
