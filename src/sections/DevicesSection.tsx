import React, { useState } from "react";
import Card from "../components/Card";
import { itemStore } from "../caches/indexeddb";
import { hasKeys } from "../caches/schema";
import { syncEngine } from "../sync";
import { setUpDeviceSync } from "../sync/devices";
import { deviceUrl } from "../sync/links";
import { LinkActions, SyncStatus, useTags } from "../sync/ui";
import { SmallButton } from "../components/Button";

export function AllDataWarning() {
  return (
    <div className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
      <strong>A device link gives full access to all your data.</strong> Anyone who has it can see, change and delete
      every track, point and tag you have, and use every tag you've shared. Only open it on your own devices, and
      never send it to anyone else.
    </div>
  );
}

/** Top of the Sync page: sync all your tracks, points and tags between your own devices. */
export default function DeviceSync() {
  const tags = useTags();
  const everything = tags.find((t) => t.everything);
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
    run(() => itemStore.deleteTag(everything!.id, { keepItems: true }));
  };

  return (
    <Card>
      <div className="flex items-center gap-2">
        <h3 className="font-semibold flex-1">Your devices</h3>
        {everything && hasKeys(everything) && (
          <span className="text-xs">
            <SyncStatus tag={everything} />
          </span>
        )}
      </div>
      <p className="text-sm text-gray-600 mt-1 mb-2">
        Keep all your tracks, points and tags in sync between your own phone, tablet and computers. No account needed:
        you connect a device by opening a private link on it.
      </p>
      <AllDataWarning />

      {!everything && (
        <div className="mt-3">
          <SmallButton onClick={setUp} disabled={busy}>{busy ? "Setting up…" : "Set up device sync"}</SmallButton>
          <p className="text-xs text-gray-500 mt-2">
            Already set up on another device? Open its device link here instead.
          </p>
        </div>
      )}

      {everything && hasKeys(everything) && (
        <div className="flex flex-col gap-3 mt-3">
          <div>
            <div className="font-medium">Connect another device</div>
            <p className="text-sm text-gray-600 mb-1">
              Open this link on your other device, or scan its QR code. Its tracks and points are merged with these.
            </p>
            {showLink ? (
              <LinkActions url={deviceUrl(everything, location.origin)} title="Connect my device" qrLabel="QR code for your device link" />
            ) : (
              <SmallButton variant="plain" onClick={() => setShowLink(true)}>I understand, show the link</SmallButton>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {everything.shared && (
              <SmallButton variant="plain" disabled={busy} onClick={() => run(() => syncEngine.syncAll())}>
                {busy ? "Syncing…" : "Sync now"}
              </SmallButton>
            )}
            <SmallButton variant="plain" disabled={busy} onClick={() => run(() => itemStore.setShared(everything.id, !everything.shared))}>
              {everything.shared ? "Pause on this device" : "Resume syncing"}
            </SmallButton>
            <SmallButton variant="danger" onClick={disconnect} disabled={busy}>Disconnect this device</SmallButton>
          </div>
        </div>
      )}
    </Card>
  );
}
