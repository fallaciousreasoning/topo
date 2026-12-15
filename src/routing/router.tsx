import { useContext, useEffect, useState } from "react";
import * as React from "react";
import topoRaster from "../layers/topoRaster";
import huts from "../layers/huts";
import mountains from "../layers/mountains";
import tracksLayer from "../layers/TracksLayer";
import points from "../layers/points";
import { createPageAliases, formatUrl, NAVIGATION_KEYS, readUrl, ROUTE_KEYS, type RouteParams } from "./url";

export type { RouteParams } from "./url";

const localStorageKey = "map-view-info";

const defaultRouteParams: RouteParams = {
  lat: -43.59557,
  lon: 170.1422,
  zoom: 14,
  rotation: 0,
  pitch: 0,
  basemap: topoRaster.id,
  // Matches defaultOverlaysForBasemap's "other base layers" default (see
  // layers/layerDefinition.ts) - topoRaster falls in that bucket too, so a
  // brand new install (no localStorage yet) starts the same way switching
  // to it for the first time would.
  overlays: [huts.id, mountains.id, points.id, tracksLayer.id],
  page: null,

  editingFeature: null,
};

/**
 * Pages shown under a path other than their own - a /place/... URL showing the `location/...`
 * page for that place (see src/seo/boot.ts and LocationSection). Registering one for the page
 * that's open puts the alias in the address bar on the next update.
 */
export const pageAliases = createPageAliases();

/** The app's own title (index.html), for every page without one of its own. */
const DEFAULT_TITLE = "NZ Topo";

/**
 * Tab titles for particular pages - a server-rendered /place page's title ("Mueller Hut · Hut ·
 * NZ Topo") belongs to that place's page, not to whatever's opened after it (see src/seo/boot.ts).
 */
export const pageTitles = new Map<string, string>();

interface RouterContext {
  params: RouteParams;
  update: (update: Partial<RouteParams>, replace?: boolean) => void;
}

const RouterContext = React.createContext<RouterContext>({
  params: defaultRouteParams,
  update: () => {},
});

const readStorage = (): Partial<RouteParams> | null => {
  try {
    return JSON.parse(localStorage.getItem(localStorageKey)!);
  } catch {
    return null;
  }
};

const persistParams = (params: RouteParams) => {
  try {
    localStorage.setItem(localStorageKey, JSON.stringify(params));
  } catch {}
};

/**
 * The route for the current URL. Map view params the URL leaves out come from `fallback` (the
 * stored view on first load, the current view afterwards), then the defaults. What's open (the
 * page) only ever comes from the URL.
 *
 * An old `/#...` link is rewritten in place to the new form, keeping any other hash params (a
 * sync `#share=` link) for their own handlers to pick up.
 */
const parseLocation = (fallback: Partial<RouteParams> | null): RouteParams => {
  const { params: fromUrl, legacy, otherHash } = readUrl(new URL(location.href), pageAliases);

  const result = {} as RouteParams;
  for (const key of ROUTE_KEYS) {
    const navigation = (NAVIGATION_KEYS as readonly string[]).includes(key);
    (result as any)[key] =
      key in fromUrl ? fromUrl[key]
        : !navigation && fallback?.[key] !== undefined && fallback?.[key] !== null ? fallback[key]
          : defaultRouteParams[key];
  }

  if (legacy) history.replaceState(history.state, "", formatUrl(result, pageAliases, otherHash));
  return result;
};

export const Context = (props: React.PropsWithChildren) => {
  const [params, setParams] = useState(() => parseLocation(readStorage()));
  const paramsRef = React.useRef(params);
  paramsRef.current = params;

  const update = (partial: Partial<RouteParams>, replace = false) => {
    const updated = {
      ...paramsRef.current,
      ...partial,
    };

    persistParams(updated);
    paramsRef.current = updated;

    // Never carries the hash over - that's how a sync share link's secret is dropped from the
    // address bar once it's been read (see ShareLinkHandler).
    const url = formatUrl(updated, pageAliases);
    const current = location.pathname + location.search + location.hash;
    if (url !== current) {
      if (replace) history.replaceState(null, "", url);
      else history.pushState(null, "", url);
    }
    setParams(updated);
  };

  useEffect(() => {
    document.title = (params.page && pageTitles.get(params.page)) || DEFAULT_TITLE;
  }, [params.page]);

  useEffect(() => {
    // Back/forward, and anything that still sets the hash (a pasted old-style link, a sync share
    // link, src/utils/shareTarget.ts) - which fires popstate and hashchange both.
    const reparse = () => {
      const params = parseLocation(paramsRef.current);
      paramsRef.current = params;
      setParams(params);
      persistParams(params);
    };

    window.addEventListener("popstate", reparse);
    window.addEventListener("hashchange", reparse);
    return () => {
      window.removeEventListener("popstate", reparse);
      window.removeEventListener("hashchange", reparse);
    };
  }, []);
  return (
    <RouterContext.Provider
      value={{
        params,
        update,
      }}
    >
      {props.children}
    </RouterContext.Provider>
  );
};

export const useParams = () => {
  const { params } = useContext(RouterContext);
  return params;
};

export const useRouteUpdater = () => {
  const { update } = useContext(RouterContext);
  const updateRef = React.useRef(update);
  useEffect(() => {
    updateRef.current = update;
  }, [update]);

  const updater = React.useCallback(
    (u: Partial<RouteParams>, replace?: boolean) => updateRef?.current(u, replace),
    [],
  );
  return updater;
};
