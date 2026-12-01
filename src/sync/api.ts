/** Thin client for the topo-sync Worker (see sync-server/README.md). */

export const DEFAULT_SYNC_URL = "https://api.topos.nz";

export interface WireChange {
  rid: string;
  clock: string;
  deleted: boolean;
  /** base64 ciphertext; absent for tombstones. */
  data?: string;
}

export interface SyncResponse {
  role: "read" | "edit";
  changes: (WireChange & { seq: number })[];
  cursor: number;
  more: boolean;
  reset?: boolean;
}

export class SyncHttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export class SyncApi {
  constructor(private baseUrl = DEFAULT_SYNC_URL, private fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {}

  async #request(path: string, init: RequestInit) {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, init);
    if (!res.ok) {
      let message = res.statusText;
      try {
        message = (await res.json()).error ?? message;
      } catch {}
      throw new SyncHttpError(res.status, message);
    }
    return res;
  }

  /** Resolves true if created, false if it already existed (e.g. a retry after a lost response). */
  async createCollection(id: string, readToken: string, editToken: string): Promise<boolean> {
    try {
      await this.#request("/collections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, readToken, editToken }),
      });
      return true;
    } catch (e) {
      if (e instanceof SyncHttpError && e.status === 409) return false;
      throw e;
    }
  }

  /** `snapshot` must be set while paging through a full snapshot after a `reset`. */
  async sync(id: string, token: string, cursor: number, changes: WireChange[], snapshot = false): Promise<SyncResponse> {
    const res = await this.#request(`/collections/${id}/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ cursor, changes, ...(snapshot ? { snapshot: true } : {}) }),
    });
    return res.json();
  }

  async deleteCollection(id: string, editToken: string) {
    await this.#request(`/collections/${id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${editToken}` },
    });
  }
}
