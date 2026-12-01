import React, { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import Section from "./Section";
import { itemStore, tileDb } from "../caches/indexeddb";
import { useRouteUpdater } from "../routing/router";
import { syncEngine } from "../sync";
import { SmallButton, collectionName, usePendingShare } from "../sync/ui";

export default function JoinSection() {
  const [link, clearLink] = usePendingShare();
  const updateRoute = useRouteUpdater();
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const valid = link && !("invalid" in link) ? link : null;
  const existing = useLiveQuery(() => (valid ? itemStore.getCollection(valid.id) : undefined), [valid?.id]);

  const open = (id: string) => {
    clearLink();
    updateRoute({ page: `collection/${id}` });
  };

  const join = async () => {
    if (!valid) return;
    setState({ busy: true });
    const hadIt = !!existing;
    try {
      const collection = await itemStore.joinCollection(valid);
      const result = await syncEngine.syncCollection(collection.id);
      if (result.status === "gone") {
        if (hadIt) {
          // A bad edit link for a collection we can already view: keep the view access.
          await tileDb.collections.update(collection.id, { editSecret: undefined, status: "ok", error: undefined });
          await syncEngine.syncCollection(collection.id);
        } else {
          await itemStore.leaveCollection(collection.id);
        }
        setState({ busy: false, error: "This link doesn't work any more. The collection may have been deleted, or its links replaced." });
        return;
      }
      open(collection.id);
    } catch (e) {
      setState({ busy: false, error: (e as Error).message });
    }
  };

  const alreadyHave = existing && (existing.editSecret || !valid?.editSecret);

  return (
    <Section closable exact page="join" title="Shared collection">
      <div className="flex flex-col gap-3 mt-2">
        {!link && <p className="text-gray-600">There's no share link to open.</p>}
        {link && "invalid" in link && (
          <p className="text-gray-600">This share link is incomplete or invalid. Check you copied the whole link.</p>
        )}

        {valid && alreadyHave && (
          <>
            <p>You already have “{collectionName(existing)}”.</p>
            <div>
              <SmallButton onClick={() => open(existing!.id)}>Open it</SmallButton>
            </div>
          </>
        )}

        {valid && !alreadyHave && (
          <>
            <p className="text-base font-medium">
              {valid.editSecret
                ? existing
                  ? `This link lets you edit “${collectionName(existing)}”, which you can currently only view.`
                  : "Someone has shared a collection of tracks and points with you, and you can edit it."
                : "Someone has shared a collection of tracks and points with you to view."}
            </p>
            <p className="text-sm text-gray-600">
              {valid.editSecret
                ? "Changes you make to its tracks and points will sync to everyone who has the link."
                : "You'll get their updates automatically. If you edit something, you get your own copy and the original stays as it is."}
            </p>
            {state.error && <p className="text-sm text-red-700">{state.error}</p>}
            <div className="flex gap-2">
              <SmallButton onClick={join} disabled={state.busy}>
                {state.busy ? "Adding…" : existing ? "Enable editing" : "Add to my map"}
              </SmallButton>
              <SmallButton variant="plain" onClick={() => { clearLink(); updateRoute({ page: null }); }}>
                Not now
              </SmallButton>
            </div>
          </>
        )}
      </div>
    </Section>
  );
}
