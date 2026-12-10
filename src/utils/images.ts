import { DEFAULT_SYNC_URL } from "../sync/api";

export const IMAGE_PROXY = `${import.meta.env.VITE_SYNC_URL || DEFAULT_SYNC_URL}/image`;

/**
 * The URL to load a photo from: every https photo goes through the sync server's image proxy
 * (sync-server: GET /image). Some hosts won't let other sites show their photos at all (Google My
 * Maps), and most send no CORS headers, so the service worker could otherwise only cache them as
 * opaque responses, which browsers charge ~7MB of storage quota each. Relative URLs (the app's own
 * files) load directly. Never use this for live images (webcams): the proxy caches for 30 days.
 */
export function imageSrc(url: string): string;
export function imageSrc(url: string | undefined): string | undefined;
export function imageSrc(url: string | undefined): string | undefined {
  if (!url?.startsWith("https://")) return url;
  return `${IMAGE_PROXY}?url=${encodeURIComponent(url)}`;
}
