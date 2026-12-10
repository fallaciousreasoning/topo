import React, { useState } from "react";
import Button from "./Button";
import { itemStore } from "../caches/indexeddb";
import type { ItemKind } from "../caches/schema";
import { syncEngine } from "../sync";
import { shareUrl } from "../sync/links";
import { copyWhenReady } from "../utils/share";

type ShareState = "idle" | "busy" | "copied" | "offline";

/**
 * Shares a single track or point: gives it its own single-item shared tag (named after it, reused
 * on later clicks), copies its view link (which opens as a preview on the recipient's map), and
 * uploads it so the link works.
 */
export function useShareItem() {
  const [state, setState] = useState<ShareState>("idle");

  /** `getItem` may create the item first (e.g. saving a map location as a point). */
  const share = async (kind: ItemKind, getItem: () => Promise<{ id: number; name: string } | undefined>) => {
    if (state === "busy") return;
    setState("busy");
    let tagId: string | undefined;
    const url = (async () => {
      const item = await getItem();
      if (!item) throw new Error(`${kind} not found`);
      const tag = await itemStore.shareItem(kind, item.id, item.name);
      tagId = tag.id;
      return shareUrl({ id: tag.id, key: tag.key! }, location.origin);
    })();
    try {
      await copyWhenReady(url);
      // Upload now so the link works; if offline it goes on the next sync.
      const result = await syncEngine.syncCollection(tagId!);
      setState(result.status === "ok" ? "copied" : "offline");
      setTimeout(() => setState("idle"), result.status === "ok" ? 2500 : 5000);
    } catch (e) {
      setState("idle");
      window.alert(`Couldn't share this ${kind}: ${(e as Error).message}`);
    }
  };

  const label = { idle: "Share", busy: "Sharing…", copied: "Link copied!", offline: "Copied (uploads when online)" }[state];
  return { share, busy: state === "busy", label };
}

export default function ShareItemButton({ kind, id, name }: { kind: ItemKind; id: number; name: string }) {
  const { share: shareItem, label } = useShareItem();
  const share = () => shareItem(kind, async () => ({ id, name }));

  return (
    <Button onClick={share} title={`Copy a link to share this ${kind}`}>
      {label}
    </Button>
  );
}
