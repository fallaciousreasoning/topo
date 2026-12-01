/**
 * Collection secrets and end-to-end encryption.
 *
 * K (32 random bytes) is the collection's content key; it's in every share link and never sent
 * to the server. Everything else derives from it via HKDF:
 *   readToken  - proves read access to the server (server stores only its SHA-256)
 *   encKey     - AES-GCM-256 for item payloads
 *   ridKey     - HMAC-SHA-256 for record ids, so the server can't link an item across collections
 * The edit secret is independent random bytes: holding K alone must not grant edit access.
 */

export function toB64url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Standard padded base64, as the server expects for ciphertext. */
export function toB64(bytes: Uint8Array): string {
  const url = toB64url(bytes);
  return url.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((url.length + 3) % 4);
}

export const fromB64 = (s: string) => fromB64url(s.replace(/=+$/, ""));

const random = (n: number) => toB64url(crypto.getRandomValues(new Uint8Array(n)));

export function newCollectionSecrets() {
  return { id: random(16), key: random(32), editSecret: random(32) };
}

export interface CollectionKeys {
  readToken: string;
  rid(uid: string): Promise<string>;
  encrypt(plain: Uint8Array, aad: string): Promise<Uint8Array>;
  decrypt(sealed: Uint8Array, aad: string): Promise<Uint8Array>;
}

const enc = new TextEncoder();
const keyCache = new Map<string, Promise<CollectionKeys>>();

/** Derives (and caches) the keys for a collection's content key. */
export function collectionKeys(key: string): Promise<CollectionKeys> {
  let keys = keyCache.get(key);
  if (!keys) {
    keys = deriveKeys(key);
    keyCache.set(key, keys);
  }
  return keys;
}

async function deriveKeys(key: string): Promise<CollectionKeys> {
  const raw = fromB64url(key);
  if (raw.length !== 32) throw new Error("invalid collection key");
  const master = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits", "deriveKey"]);
  const hkdf = (info: string) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: enc.encode(info) });

  const readToken = toB64url(new Uint8Array(await crypto.subtle.deriveBits(hkdf("topo-sync read token v1"), master, 256)));
  const encKey = await crypto.subtle.deriveKey(hkdf("topo-sync item key v1"), master, { name: "AES-GCM", length: 256 }, false, [
    "encrypt",
    "decrypt",
  ]);
  const ridKey = await crypto.subtle.deriveKey(
    hkdf("topo-sync rid key v1"),
    master,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"],
  );

  return {
    readToken,
    async rid(uid) {
      const mac = new Uint8Array(await crypto.subtle.sign("HMAC", ridKey, enc.encode(uid)));
      return toB64url(mac.subarray(0, 16));
    },
    // Output is iv (12 bytes) || ciphertext+tag. The AAD binds the ciphertext to its record id and
    // clock, so the server can't swap payloads between records or replay one under a newer clock.
    async encrypt(plain, aad) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const sealed = new Uint8Array(
        await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, encKey, plain),
      );
      const out = new Uint8Array(12 + sealed.length);
      out.set(iv);
      out.set(sealed, 12);
      return out;
    },
    async decrypt(sealed, aad) {
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: sealed.subarray(0, 12), additionalData: enc.encode(aad) },
        encKey,
        sealed.subarray(12),
      );
      return new Uint8Array(plain);
    },
  };
}
