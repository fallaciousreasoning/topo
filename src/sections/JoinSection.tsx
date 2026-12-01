import React, { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import Section from "./Section";
import { itemStore, tileDb } from "../caches/indexeddb";
import { useRouteUpdater } from "../routing/router";
import { syncEngine } from "../sync";
import { connectDevice } from "../sync/devices";
import { SmallButton, tagName, usePendingShare } from "../sync/ui";
import { AllDataWarning } from "./DevicesSection";

const DEAD_LINK = "This link doesn't work any more. It may have been deleted, or its links replaced.";

export default function JoinSection() {
  const [link, clearLink] = usePendingShare();
  const updateRoute = useRouteUpdater();
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const valid = link && !("invalid" in link) ? link : null;
  const existing = useLiveQuery(() => (valid ? itemStore.getTag(valid.id) : undefined), [valid?.id]);
  const otherDevices = useLiveQuery(() => itemStore.getTags().then((t) => t.find((x) => x.everything)), []);

  const done = (page: string) => {
    clearLink();
    updateRoute({ page });
  };

  const connect = async () => {
    if (!valid) return;
    setState({ busy: true });
    try {
      const result = await connectDevice(itemStore, syncEngine, valid);
      if (result.status !== "ok") return setState({ busy: false, error: result.status === "gone" ? DEAD_LINK : result.error });
      done("devices");
    } catch (e) {
      setState({ busy: false, error: (e as Error).message });
    }
  };

  const join = async () => {
    if (!valid) return;
    setState({ busy: true });
    const hadIt = !!existing;
    try {
      const tag = await itemStore.joinShared(valid);
      const result = await syncEngine.syncCollection(tag.id);
      if (result.status === "gone") {
        if (hadIt) {
          // A bad edit link for a tag we can already view: keep the view access.
          await tileDb.tags.update(tag.id, { editSecret: undefined, status: "ok", error: undefined });
          await syncEngine.syncCollection(tag.id);
        } else {
          await itemStore.deleteTag(tag.id, { keepItems: false });
        }
        setState({ busy: false, error: DEAD_LINK });
        return;
      }
      done(`tag/${tag.id}`);
    } catch (e) {
      setState({ busy: false, error: (e as Error).message });
    }
  };

  const cancel = <SmallButton variant="plain" onClick={() => done("")}>Not now</SmallButton>;

  if (valid?.device) {
    const already = existing?.everything;
    return (
      <Section closable exact page="join" title="Connect this device">
        <div className="flex flex-col gap-3 mt-2">
          {already ? (
            <>
              <p>This device is already connected to your other devices.</p>
              <div>
                <SmallButton onClick={() => done("devices")}>Open device sync</SmallButton>
              </div>
            </>
          ) : (
            <>
              <p className="text-base font-medium">Sync this device with your other devices?</p>
              <p className="text-sm text-gray-600">
                Your tracks, points and tags from your other devices will be added here, and everything on this device
                will be added to them.
                {otherDevices &&
                  " This device will stop syncing with the devices it's connected to now; everything it has stays and comes along."}
              </p>
              <AllDataWarning />
              <p className="text-sm text-gray-600">Only continue if this is your own link, from one of your own devices.</p>
              {state.error && <p className="text-sm text-red-700">{state.error}</p>}
              <div className="flex gap-2">
                <SmallButton onClick={connect} disabled={state.busy}>
                  {state.busy ? "Connecting…" : "Connect this device"}
                </SmallButton>
                {cancel}
              </div>
            </>
          )}
        </div>
      </Section>
    );
  }

  const alreadyHave = existing && (existing.editSecret || !valid?.editSecret);

  return (
    <Section closable exact page="join" title="Shared tag">
      <div className="flex flex-col gap-3 mt-2">
        {!link && <p className="text-gray-600">There's no share link to open.</p>}
        {link && "invalid" in link && (
          <p className="text-gray-600">This share link is incomplete or invalid. Check you copied the whole link.</p>
        )}

        {valid && alreadyHave && (
          <>
            <p>You already have “{tagName(existing)}”.</p>
            <div>
              <SmallButton onClick={() => done(`tag/${existing!.id}`)}>Open it</SmallButton>
            </div>
          </>
        )}

        {valid && !alreadyHave && (
          <>
            <p className="text-base font-medium">
              {valid.editSecret
                ? existing
                  ? `This link lets you edit “${tagName(existing)}”, which you can currently only view.`
                  : "Someone has shared some tracks and points with you, and you can edit them."
                : "Someone has shared some tracks and points with you to view."}
            </p>
            <p className="text-sm text-gray-600">
              {valid.editSecret
                ? "Changes you make to them will sync to everyone who has the link."
                : "You'll get their updates automatically. If you edit something, you get your own copy and the original stays as it is."}
            </p>
            {state.error && <p className="text-sm text-red-700">{state.error}</p>}
            <div className="flex gap-2">
              <SmallButton onClick={join} disabled={state.busy}>
                {state.busy ? "Adding…" : existing ? "Enable editing" : "Add to my map"}
              </SmallButton>
              {cancel}
            </div>
          </>
        )}
      </div>
    </Section>
  );
}
