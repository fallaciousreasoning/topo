import React, { useState } from "react";
import Button from "./Button";
import { itemStore } from "../caches/indexeddb";
import type { ItemKind } from "../caches/schema";
import { useRouteUpdater } from "../routing/router";
import { syncEngine } from "../sync";

/**
 * Shares a single track or point: gives it its own shared tag (named after it, reused on later
 * clicks), uploads it so the link works straight away, and opens the tag page with its view/edit
 * links and QR codes.
 */
export function useShareItem() {
  const updateRoute = useRouteUpdater();
  const [busy, setBusy] = useState(false);

  /** `getItem` may create the item first (e.g. saving a map location as a point). */
  const share = async (kind: ItemKind, getItem: () => Promise<{ id: number; name: string } | undefined>) => {
    if (busy) return;
    setBusy(true);
    try {
      const item = await getItem();
      if (!item) return;
      const tag = await itemStore.shareItem(kind, item.id, item.name);
      // If this fails (e.g. offline) the tag page says so, and it uploads on the next sync.
      await syncEngine.syncCollection(tag.id);
      updateRoute({ page: `tag/${tag.id}` });
    } catch (e) {
      window.alert(`Couldn't share this ${kind}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return { share, busy };
}

export default function ShareItemButton({ kind, id, name }: { kind: ItemKind; id: number; name: string }) {
  const { share: shareItem, busy } = useShareItem();
  const share = () => shareItem(kind, async () => ({ id, name }));

  return (
    <Button onClick={share} title={`Get a link to share this ${kind}`}>
      {busy ? "Sharing…" : "Share"}
    </Button>
  );
}
