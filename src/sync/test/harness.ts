/**
 * Test harness for end-to-end sync tests: simulated devices (each with its own IndexedDB, clock
 * and network switch) talking to the real Worker under `wrangler dev` with a throwaway D1.
 * Import "fake-indexeddb/auto" before this module.
 */

import { spawn, execFileSync, ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TileDb } from "../../caches/schema";
import { HybridClock } from "../clock";
import { createItemStore } from "../items";
import { SyncEngine } from "../engine";
import { SyncApi } from "../api";
import type { Track } from "../../tracks/track";
import type { Point } from "../../tracks/point";

const SERVER_DIR = join(__dirname, "..", "..", "..", "sync-server");
const WRANGLER = join(SERVER_DIR, "node_modules", ".bin", "wrangler");

export class TestServer {
  #proc?: ChildProcess;
  #persist = mkdtempSync(join(tmpdir(), "topo-sync-e2e-"));
  constructor(readonly port: number) {}

  get url() {
    return `http://127.0.0.1:${this.port}`;
  }

  async start() {
    execFileSync(WRANGLER, ["d1", "migrations", "apply", "topo-sync", "--local", "--persist-to", this.#persist], {
      cwd: SERVER_DIR,
      stdio: "ignore",
      env: { ...process.env, CI: "1" },
    });
    // Tombstones older than ~0.9s are purgeable, so purge tests needn't wait 90 days.
    this.#proc = spawn(
      WRANGLER,
      ["dev", "--port", String(this.port), "--ip", "127.0.0.1", "--persist-to", this.#persist, "--test-scheduled",
        "--var", "TOMBSTONE_DAYS:0.00001", "--var", "DISABLE_RATE_LIMITS:1"],
      { cwd: SERVER_DIR, stdio: "ignore" },
    );
    for (let i = 0; i < 150; i++) {
      try {
        if ((await fetch(`${this.url}/health`)).ok) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("wrangler dev did not start");
  }

  /** Runs the daily cron now: purges tombstones older than ~0.9s. */
  async purgeTombstones() {
    await new Promise((r) => setTimeout(r, 1200));
    const res = await fetch(`${this.url}/__scheduled`);
    if (!res.ok) throw new Error(`scheduled failed: ${res.status}`);
    await new Promise((r) => setTimeout(r, 300));
  }

  stop() {
    this.#proc?.kill();
    rmSync(this.#persist, { recursive: true, force: true });
  }
}

let deviceCount = 0;

export class Device {
  readonly db: TileDb;
  readonly clock: HybridClock;
  readonly store: ReturnType<typeof createItemStore>;
  readonly engine: SyncEngine;
  readonly api: SyncApi;
  /** Milliseconds added to this device's wall clock. */
  skew = 0;
  online = true;

  constructor(readonly name: string, server: TestServer) {
    this.db = new TileDb(`device-${name}-${++deviceCount}-${Math.random()}`);
    const deviceId = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
    this.clock = new HybridClock(deviceId, () => Date.now() + this.skew);
    this.store = createItemStore(this.db, () => this.clock);
    this.api = new SyncApi(server.url, (input, init) => {
      if (!this.online) return Promise.reject(new TypeError("fetch failed (offline)"));
      return fetch(input, init);
    });
    this.engine = new SyncEngine(this.db, this.api, () => this.clock);
  }

  async sync() {
    const results = await this.engine.syncAll();
    for (const r of results) if (r.status === "error") throw new Error(`${this.name}: sync error ${r.error}`);
    return results;
  }

  async addTrack(fields: Partial<Track> = {}, collectionId?: string) {
    const track = await this.store.updateTrack({ coordinates: [[171.5, -42.9], [171.51, -42.91]], ...fields });
    if (collectionId) await this.store.addToCollection("track", track.id!, collectionId);
    return (await this.store.getTrack(track.id!))!;
  }

  async addPoint(fields: Partial<Point> = {}, collectionId?: string) {
    const point = await this.store.updatePoint({ coordinates: [171.5, -42.9], tags: [], ...fields });
    if (collectionId) await this.store.addToCollection("point", point.id!, collectionId);
    return (await this.store.getPoint(point.id!))!;
  }

  async trackByUid(uid: string) {
    return (await this.store.getTracks()).find((t) => t.uid === uid);
  }

  async trackNames() {
    return (await this.store.getTracks()).map((t) => t.name).sort();
  }

  async pending() {
    return this.db.outbox.count();
  }

  close() {
    this.db.close();
  }
}

/** Syncs devices in order. */
export async function syncAll(...devices: Device[]) {
  for (const d of devices) await d.sync();
}

export function editLink(c: { id: string; key: string; editSecret?: string }) {
  return { id: c.id, key: c.key, editSecret: c.editSecret };
}

export function viewLink(c: { id: string; key: string }) {
  return { id: c.id, key: c.key };
}
