import React, { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import Section from "./Section";
import Card from "../components/Card";
import { itemStore } from "../caches/indexeddb";
import type { Collection, ItemKind } from "../caches/schema";
import { useParams, useRouteUpdater } from "../routing/router";
import { deleteCollection, syncEngine } from "../sync";
import { shareUrl } from "../sync/links";
import { isEditable } from "../sync/items";
import { LinkActions, RoleBadge, SmallButton, SyncStatus, collectionName } from "../sync/ui";

function ItemRow(props: { kind: ItemKind; id: number; name: string; color?: string; canRemove: boolean; collectionId: string }) {
  const updateRoute = useRouteUpdater();
  return (
    <li className="flex items-center gap-2 bg-white rounded shadow px-2 py-1">
      <div className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: props.color ?? "#3b82f6" }} />
      <button className="flex-1 text-left truncate" onClick={() => updateRoute({ page: `${props.kind}/${props.id}` })}>
        {props.name}
      </button>
      {props.canRemove && (
        <button
          className="text-gray-400 hover:text-red-700 px-1"
          title="Remove from this collection"
          onClick={() => itemStore.removeFromCollection(props.kind, props.id, props.collectionId)}
        >
          ×
        </button>
      )}
    </li>
  );
}

function ShareLinks({ collection }: { collection: Collection }) {
  const title = collectionName(collection);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <div className="font-medium">View link</div>
        <p className="text-sm text-gray-600 mb-1">Anyone with this link can see these tracks and points.</p>
        <LinkActions url={shareUrl({ id: collection.id, key: collection.key }, location.origin)} title={title} qrLabel={`QR code for the view link to ${title}`} />
      </div>
      {collection.editSecret && (
        <div>
          <div className="font-medium">Edit link</div>
          <p className="text-sm text-gray-600 mb-1">
            Anyone with this link can add, change and delete them. Only share it with people you trust.
          </p>
          <LinkActions url={shareUrl(collection, location.origin)} title={title} qrLabel={`QR code for the edit link to ${title}`} />
        </div>
      )}
    </div>
  );
}

export default function CollectionSection() {
  const params = useParams();
  const updateRoute = useRouteUpdater();
  const id = params.page?.startsWith("collection/") ? params.page.split("/")[1] : null;
  const collection = useLiveQuery(() => (id ? itemStore.getCollection(id) : undefined), [id]);
  const items = useLiveQuery(() => (id ? itemStore.getCollectionItems(id) : undefined), [id]);
  const [name, setName] = useState("");
  const [syncing, setSyncing] = useState(false);

  useEffect(() => setName(collection?.name ?? ""), [collection?.id, collection?.name]);

  if (!id || !collection) return null;
  const editable = isEditable(collection);

  const syncNow = async () => {
    setSyncing(true);
    try {
      await syncEngine.syncCollection(collection.id);
    } finally {
      setSyncing(false);
    }
  };

  const leave = async (keepItems: boolean) => {
    const message = keepItems
      ? "Stop syncing this collection on this device? You'll keep copies of its tracks and points."
      : "Stop syncing this collection and remove its tracks and points from this device? Items that are also in your other collections are kept.";
    if (!window.confirm(message)) return;
    await itemStore.leaveCollection(collection.id, { keepItems });
    updateRoute({ page: "collections" });
  };

  const destroy = async () => {
    if (!window.confirm("Delete this collection for everyone? Its links will stop working. You'll keep your own copies.")) return;
    try {
      await deleteCollection(collection.id);
      updateRoute({ page: "collections" });
    } catch (e) {
      window.alert(`Couldn't delete the collection: ${(e as Error).message}`);
    }
  };

  const tracks = items?.tracks ?? [];
  const points = items?.points ?? [];

  return (
    <Section backButton page={`collection/${id}`} title="Shared collection">
      <div className="flex flex-col gap-4 mt-2">
        {collection.status === "gone" && (
          <div className="rounded border border-red-200 bg-red-50 p-2 text-sm text-red-800">
            This collection was deleted, or its links were replaced. Your copies of its tracks and points are still here.
          </div>
        )}

        <div>
          <label className="text-sm text-gray-600 block mb-1">Name</label>
          {editable ? (
            <input
              className="w-full border rounded px-2 py-1"
              value={name}
              placeholder="Untitled collection"
              onChange={(e) => setName(e.target.value)}
              onBlur={() => name !== (collection.name ?? "") && itemStore.renameCollection(collection.id, name)}
            />
          ) : (
            <div className="font-medium">{collectionName(collection)}</div>
          )}
        </div>

        <div className="flex items-center gap-2 text-sm">
          <RoleBadge collection={collection} />
          <span className="flex-1">
            <SyncStatus collection={collection} />
          </span>
          {collection.status !== "gone" && (
            <SmallButton variant="plain" onClick={syncNow} disabled={syncing}>
              {syncing ? "Syncing…" : "Sync now"}
            </SmallButton>
          )}
        </div>

        {!editable && collection.status !== "gone" && (
          <p className="text-sm text-gray-600">
            You can view this collection. If you edit one of its tracks or points, you get your own copy and the
            original keeps updating.
          </p>
        )}

        {collection.status !== "gone" && (
          <Card>
            <ShareLinks collection={collection} />
          </Card>
        )}

        <div>
          <h3 className="font-semibold">Tracks ({tracks.length})</h3>
          <ul className="flex flex-col gap-1 mt-1">
            {tracks.map((t) => (
              <ItemRow key={t.id} kind="track" id={t.id!} name={t.name ?? `Untitled Track ${t.id}`} color={t.color}
                canRemove={editable} collectionId={collection.id} />
            ))}
          </ul>
        </div>

        <div>
          <h3 className="font-semibold">Points ({points.length})</h3>
          <ul className="flex flex-col gap-1 mt-1">
            {points.map((p) => (
              <ItemRow key={p.id} kind="point" id={p.id!} name={p.name ?? `Untitled Point ${p.id}`} color={p.color}
                canRemove={editable} collectionId={collection.id} />
            ))}
          </ul>
          {editable && tracks.length + points.length === 0 && (
            <p className="text-sm text-gray-500 mt-1">To add tracks or points, open one and choose “Add to collection”.</p>
          )}
        </div>

        <div className="flex flex-wrap gap-2 border-t pt-3">
          <SmallButton variant="plain" onClick={() => leave(true)}>Leave, keep copies</SmallButton>
          <SmallButton variant="danger" onClick={() => leave(false)}>Leave and remove items</SmallButton>
          {editable && collection.status !== "gone" && (
            <SmallButton variant="danger" onClick={destroy}>Delete for everyone</SmallButton>
          )}
        </div>
      </div>
    </Section>
  );
}
