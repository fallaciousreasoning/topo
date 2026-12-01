/** Shared React bits for the sync UI. */

import React, { useEffect, useMemo, useState } from "react";
import { encode } from "uqr";
import { useLiveQuery } from "dexie-react-hooks";
import { itemStore } from "../caches/indexeddb";
import { Tag, hasKeys } from "../caches/schema";
import { useRouteUpdater } from "../routing/router";
import { ShareLink, parseShareLink } from "./links";
import { openPreview } from "./preview";

export const tagName = (t: Tag | undefined) => t?.name?.trim() || "Untitled";

export function useTags() {
  return useLiveQuery(() => itemStore.getTags(), []) ?? [];
}

/** Tag id -> tag, for showing an item's tag ids as names. */
export function useTagMap() {
  const tags = useTags();
  return useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);
}

export function relativeTime(ms: number | undefined) {
  if (!ms) return "never";
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString();
}

/** One line describing a shared tag's sync state. */
export function SyncStatus({ tag }: { tag: Tag }) {
  if (!hasKeys(tag)) return <span className="text-gray-500">Only on this device</span>;
  if (tag.status === "gone") return <span className="text-red-700">No longer shared</span>;
  if (!tag.shared) return <span className="text-gray-500">Not syncing on this device</span>;
  if (tag.status === "error") return <span className="text-amber-700">Couldn't sync: {tag.error ?? "unknown error"}</span>;
  if (!tag.created) return <span className="text-gray-500">Not uploaded yet</span>;
  return (
    <span className="text-gray-500">
      Synced {relativeTime(tag.lastSyncedAt)}
      {tag.error && <span className="text-amber-700"> · {tag.error}</span>}
    </span>
  );
}

/** Small badge for a tag's sharing state; nothing for plain tags. */
export function TagBadge({ tag }: { tag: Tag }) {
  if (!hasKeys(tag)) return null;
  if (!tag.editSecret) return <span className="text-xs px-2 py-0.5 rounded bg-gray-200 text-gray-700">View only</span>;
  return <span className="text-xs px-2 py-0.5 rounded bg-purple-100 text-purple-800">Shared</span>;
}

// ---- Share links arriving in the URL ----

const PENDING_KEY = "sync.pendingShare";
/** A link opened from the URL. `device` marks a link for connecting your own devices. */
type Pending = (ShareLink & { device?: boolean }) | { invalid: true } | null;
let pending: Pending = null;
const pendingListeners = new Set<() => void>();

function setPending(value: Pending) {
  pending = value;
  try {
    if (value) sessionStorage.setItem(PENDING_KEY, JSON.stringify(value));
    else sessionStorage.removeItem(PENDING_KEY);
  } catch {}
  pendingListeners.forEach((l) => l());
}

function readPending(): Pending {
  if (pending) return pending;
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (raw) pending = JSON.parse(raw);
  } catch {}
  return pending;
}

export function usePendingShare() {
  const [value, setValue] = useState(readPending);
  useEffect(() => {
    const l = () => setValue(pending);
    pendingListeners.add(l);
    return () => void pendingListeners.delete(l);
  }, []);
  return [value, () => setPending(null)] as const;
}

/**
 * Picks up `#share=...` links, on load and when the hash changes. The link is held in memory
 * (and sessionStorage, to survive a reload) and the secret is removed from the URL straight away
 * by navigating to the join page with a replaced history entry.
 */
export function ShareLinkHandler() {
  const updateRoute = useRouteUpdater();
  useEffect(() => {
    const check = () => {
      const params = new URLSearchParams(location.hash.slice(1));
      // Every view link opens as a map preview: #show= ones, and older #share= links with no
      // edit secret. Edit and device links grant write access, so they get a confirmation page.
      const show = params.get("show") ?? params.get("share");
      if (show !== null) {
        const link = parseShareLink(show);
        if (link && !link.editSecret) {
          openPreview({ id: link.id, key: link.key });
          updateRoute({ page: "preview" }, true);
          return;
        }
      }
      const device = params.get("device");
      const raw = device ?? params.get("share") ?? show;
      if (raw === null) return;
      const link = parseShareLink(raw);
      setPending(link ? { ...link, device: device !== null } : { invalid: true });
      updateRoute({ page: "join" }, true);
    };
    check();
    window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, []);
  return null;
}

// ---- Copy / share buttons ----

/** A QR code drawn as one SVG path (black modules on a white quiet zone), so it scales crisply. */
export function QrCode({ value, label }: { value: string; label: string }) {
  const { size, path } = useMemo(() => {
    // The quiet zone (border) is part of the spec; scanners struggle without it.
    const qr = encode(value, { ecc: "M", border: 4 });
    let d = "";
    qr.data.forEach((row, y) => row.forEach((on, x) => on && (d += `M${x} ${y}h1v1h-1z`)));
    return { size: qr.size, path: d };
  }, [value]);
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      className="w-56 h-56 max-w-full bg-white rounded border"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

export function LinkActions({ url, title, qrLabel }: { url: string; title: string; qrLabel: string }) {
  const [copied, setCopied] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const canShare = typeof navigator !== "undefined" && !!navigator.share;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link:", url);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <SmallButton onClick={copy}>{copied ? "Copied!" : "Copy link"}</SmallButton>
        {canShare && (
          <SmallButton onClick={() => navigator.share({ title, url }).catch(() => {})}>Share…</SmallButton>
        )}
        <SmallButton variant="plain" onClick={() => setShowQr((v) => !v)}>
          {showQr ? "Hide QR code" : "QR code"}
        </SmallButton>
      </div>
      {showQr && <QrCode value={url} label={qrLabel} />}
    </div>
  );
}

export function SmallButton(
  props: React.PropsWithChildren<{ onClick: () => void; variant?: "primary" | "plain" | "danger"; disabled?: boolean }>,
) {
  const variant = props.variant ?? "primary";
  const styles = {
    primary: "bg-purple-600 hover:bg-purple-700 text-white",
    plain: "bg-white hover:bg-gray-50 text-gray-800 border border-gray-300",
    danger: "bg-white hover:bg-red-50 text-red-700 border border-red-300",
  }[variant];
  return (
    <button
      className={`${styles} transition px-2 py-1 rounded-md text-sm disabled:opacity-50`}
      onClick={props.onClick}
      disabled={props.disabled}
    >
      {props.children}
    </button>
  );
}

/** Navigates to a tag's page. */
export function useOpenTag() {
  const updateRoute = useRouteUpdater();
  return (id: string) => updateRoute({ page: `tag/${id}` });
}
