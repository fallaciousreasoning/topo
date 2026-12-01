import React, { useState } from "react";
import Button from "./Button";
import { itemStore } from "../caches/indexeddb";
import type { ItemKind } from "../caches/schema";
import { useRouteUpdater } from "../routing/router";
import { syncEngine } from "../sync";

/**
 * Shares a single track or point: puts it in its own collection (named after it, reused on
 * later clicks), uploads it so the link works straight away, and opens the collection page
 * with its view/edit links and QR codes.
 */
export default function ShareItemButton({ kind, id, name }: { kind: ItemKind; id: number; name: string }) {
  const updateRoute = useRouteUpdater();
  const [busy, setBusy] = useState(false);

  const share = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const collection = await itemStore.shareItem(kind, id, name);
      // If this fails (e.g. offline) the collection page says so, and it uploads on the next sync.
      await syncEngine.syncCollection(collection.id);
      updateRoute({ page: `collection/${collection.id}` });
    } catch (e) {
      window.alert(`Couldn't share this ${kind}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button onClick={share} title={`Get a link to share this ${kind}`}>
      {busy ? "Sharing…" : "Share"}
    </Button>
  );
}
