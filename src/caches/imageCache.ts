/**
 * The service worker's photo cache (see IMAGE_CACHE_NAME in public/serviceWorker.js, which must
 * match): hut, mountain, route and point photos, kept so they show offline.
 */
const IMAGE_CACHE_NAME = "nz-topo-images";

export async function getImageCacheInfo(): Promise<{ count: number; bytes: number }> {
  if (!("caches" in self) || !(await caches.has(IMAGE_CACHE_NAME))) return { count: 0, bytes: 0 };
  const store = await caches.open(IMAGE_CACHE_NAME);
  const keys = await store.keys();
  let bytes = 0;
  for (const request of keys) {
    const response = await store.match(request);
    if (!response) continue;
    const length = Number(response.headers.get("Content-Length"));
    bytes += length > 0 ? length : (await response.blob()).size;
  }
  return { count: keys.length, bytes };
}

export async function clearImageCache(): Promise<void> {
  if ("caches" in self) await caches.delete(IMAGE_CACHE_NAME);
}
