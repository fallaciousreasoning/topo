import { DEFAULT_SYNC_URL } from "../sync/api";

/**
 * Markdown image syntax, `![alt](url)`, with an http(s) URL. This is the only markdown point
 * descriptions support: everything else is plain text.
 */
export const DESCRIPTION_IMAGE = /!\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/g;

/** A description with its markdown images removed, for one-line previews and search. */
export function descriptionText(description: string): string {
  return description.replace(DESCRIPTION_IMAGE, " ").replace(/\s+/g, " ").trim();
}

/** Google photo hosts that won't let other sites show their images; the sync server proxies these. */
const PROXIED_IMAGE_HOSTS = [/^mymaps\.usercontent\.google\.com$/, /^lh[3-6]\.googleusercontent\.com$/];
const IMAGE_PROXY = `${import.meta.env.VITE_SYNC_URL || DEFAULT_SYNC_URL}/image`;

/** The URL to load a description image from: Google photos go through the proxy, others load directly. */
export function imageSrc(url: string): string {
  try {
    const { hostname } = new URL(url);
    if (PROXIED_IMAGE_HOSTS.some((h) => h.test(hostname))) return `${IMAGE_PROXY}?url=${encodeURIComponent(url)}`;
  } catch {}
  return url;
}
