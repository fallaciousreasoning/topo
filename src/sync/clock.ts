/**
 * Hybrid logical clock (HLC) used for last-write-wins between devices.
 *
 * A clock is a string `<wall ms, base36, 9 chars>-<counter, base36, 4 chars>-<deviceId>`, so
 * plain string comparison orders clocks by wall time, then counter, then deviceId (tiebreak).
 * The counter lets a device keep producing increasing clocks even when its wall clock is
 * behind a clock it has already seen from another device.
 */

const WALL_LEN = 9;
const COUNTER_LEN = 4;
const DEVICE_KEY = "sync.deviceId";

function loadDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_KEY);
    if (existing) return existing;
    const id = randomId();
    localStorage.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    // No storage (private mode etc.): a per-session id still gives correct ordering.
    return randomId();
  }
}

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface ParsedClock {
  wall: number;
  counter: number;
  device: string;
}

export function parseClock(clock: string): ParsedClock {
  const wall = parseInt(clock.slice(0, WALL_LEN), 36);
  const counter = parseInt(clock.slice(WALL_LEN + 1, WALL_LEN + 1 + COUNTER_LEN), 36);
  const device = clock.slice(WALL_LEN + COUNTER_LEN + 2);
  return { wall, counter, device };
}

export function formatClock({ wall, counter, device }: ParsedClock): string {
  return `${wall.toString(36).padStart(WALL_LEN, "0")}-${counter
    .toString(36)
    .padStart(COUNTER_LEN, "0")}-${device}`;
}

/** Returns >0 if a is newer than b. Missing clocks are oldest. */
export function compareClocks(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  return a < b ? -1 : 1;
}

export class HybridClock {
  #last: ParsedClock;
  readonly device: string;

  constructor(device: string, private now: () => number = Date.now) {
    this.device = device;
    this.#last = { wall: 0, counter: 0, device };
  }

  /** A new clock for a local write, greater than every clock seen so far. */
  tick(): string {
    const wall = this.now();
    if (wall > this.#last.wall) {
      this.#last = { wall, counter: 0, device: this.device };
    } else {
      this.#last = { wall: this.#last.wall, counter: this.#last.counter + 1, device: this.device };
    }
    return formatClock(this.#last);
  }

  /** Fold in a clock received from elsewhere so later local writes sort after it. */
  observe(clock: string) {
    const remote = parseClock(clock);
    if (
      remote.wall > this.#last.wall ||
      (remote.wall === this.#last.wall && remote.counter > this.#last.counter)
    ) {
      this.#last = { wall: remote.wall, counter: remote.counter, device: this.device };
    }
  }
}

let shared: HybridClock | undefined;

/** The clock for this device, created lazily so tests can import this module without storage. */
export function deviceClock(): HybridClock {
  shared ??= new HybridClock(loadDeviceId());
  return shared;
}
