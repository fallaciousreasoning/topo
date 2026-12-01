import React, { useState } from "react";
import Section from "./Section";
import Card from "../components/Card";
import { itemStore } from "../caches/indexeddb";
import { hasKeys } from "../caches/schema";
import { useRouteUpdater } from "../routing/router";
import { syncEngine } from "../sync";
import { setUpDeviceSync } from "../sync/devices";
import { deviceUrl } from "../sync/links";
import { LinkActions, SmallButton, SyncStatus, useTags } from "../sync/ui";

export function AllDataWarning() {
  return (
    <div className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
      <strong>This link gives full access to all your data.</strong> Anyone who has it can see, change and delete
      every track, point and tag you have, and use every tag you've shared. Only open it on your own devices, and
      never send it to anyone else.
    </div>
  );
}

/** Sync all your tracks, points and tags between your own devices. */
export default function DevicesSection() {
  const tags = useTags();
  const everything = tags.find((t) => t.everything);
  const updateRoute = useRouteUpdater();
  const [busy, setBusy] = useState(false);
  const [showLink, setShowLink] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      window.alert((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const setUp = () => run(async () => {
    await setUpDeviceSync(itemStore, syncEngine);
    setShowLink(true);
  });

  const disconnect = () => {
    if (!window.confirm("Stop syncing with your other devices? Everything stays on this device.")) return;
    run(async () => {
      await itemStore.deleteTag(everything!.id, { keepItems: true });
      updateRoute({ page: "tags" });
    });
  };

  return (
    <Section backButton exact page="devices" title="Your devices">
      <div className="flex flex-col gap-4 mt-2">
        <p className="text-sm text-gray-600">
          Keep all your tracks, points and tags in sync between your own phone, tablet and computers. No account needed:
          you connect a device by opening a private link on it. Everything is end-to-end encrypted.
        </p>

        {!everything && (
          <Card>
            <p className="text-sm mb-2">This device isn't syncing with any others yet.</p>
            <SmallButton onClick={setUp} disabled={busy}>{busy ? "Setting up…" : "Set up device sync"}</SmallButton>
            <p className="text-xs text-gray-500 mt-2">
              To connect this device to ones you've already set up, open the device link from one of them here instead.
            </p>
          </Card>
        )}

        {everything && hasKeys(everything) && (
          <>
            <Card>
              <div className="text-sm">
                <SyncStatus tag={everything} />
              </div>
              <div className="flex gap-2 mt-2">
                {everything.shared && (
                  <SmallButton variant="plain" disabled={busy} onClick={() => run(() => syncEngine.syncAll())}>
                    {busy ? "Syncing…" : "Sync now"}
                  </SmallButton>
                )}
                <SmallButton variant="plain" disabled={busy} onClick={() => run(() => itemStore.setShared(everything.id, !everything.shared))}>
                  {everything.shared ? "Pause on this device" : "Resume syncing"}
                </SmallButton>
              </div>
            </Card>

            <Card>
              <div className="font-medium">Connect another device</div>
              <p className="text-sm text-gray-600 mb-2">
                Open this link on your other device, or scan its QR code. Its tracks and points will be merged with
                these.
              </p>
              <AllDataWarning />
              <div className="mt-2">
                {showLink ? (
                  <LinkActions url={deviceUrl(everything, location.origin)} title="Connect my device" qrLabel="QR code for your device link" />
                ) : (
                  <SmallButton variant="plain" onClick={() => setShowLink(true)}>I understand, show the link</SmallButton>
                )}
              </div>
            </Card>

            <div className="border-t pt-3">
              <SmallButton variant="danger" onClick={disconnect} disabled={busy}>Disconnect this device</SmallButton>
            </div>
          </>
        )}
      </div>
    </Section>
  );
}
