/**
 * Share links. Secrets live in the URL fragment so they never reach a server or a Referer header.
 * The app's router keeps its state as URLSearchParams in the hash, so a link is a `share` param:
 *   view: https://topos.nz/#share=<id>.<key>
 *   edit: https://topos.nz/#share=<id>.<key>.<editSecret>
 * Connecting your own devices uses `device=` with an edit link, so the app can warn that it
 * shares all your data. `show=` is a view link that opens as a preview on the map.
 */

const PART = /^[A-Za-z0-9_-]+$/;

export interface ShareLink {
  id: string;
  key: string;
  editSecret?: string;
}

export function formatShareParam({ id, key, editSecret }: ShareLink): string {
  return [id, key, editSecret].filter(Boolean).join(".");
}

export function shareUrl(link: ShareLink, origin = "https://topos.nz"): string {
  return `${origin}/#share=${formatShareParam(link)}`;
}

/**
 * View link that opens as a preview: the shared item is shown on the map without being added.
 * Used for single-item shares (the Share button on a track, point or place).
 */
export function previewUrl(link: ShareLink, origin = "https://topos.nz"): string {
  return `${origin}/#show=${formatShareParam({ id: link.id, key: link.key })}`;
}

/** Link for connecting another of your own devices (the everything tag's edit link). */
export function deviceUrl(link: ShareLink, origin = "https://topos.nz"): string {
  return `${origin}/#device=${formatShareParam(link)}`;
}

/** Parses a `share` param value, or a full URL containing one. */
export function parseShareLink(input: string): ShareLink | null {
  let value = input.trim();
  const hashAt = value.indexOf("#");
  if (hashAt >= 0) {
    const params = new URLSearchParams(value.slice(hashAt + 1));
    value = params.get("share") ?? params.get("device") ?? params.get("show") ?? "";
  }
  const parts = value.split(".");
  if (parts.length < 2 || parts.length > 3 || !parts.every((p) => PART.test(p))) return null;
  const [id, key, editSecret] = parts;
  if (id.length !== 22 || key.length !== 43 || (editSecret !== undefined && editSecret.length !== 43)) return null;
  return { id, key, editSecret };
}
