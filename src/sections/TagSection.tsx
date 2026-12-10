import React, { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import Section from "./Section";
import Card from "../components/Card";
import { itemStore } from "../caches/indexeddb";
import { ItemKind, Tag, hasKeys } from "../caches/schema";
import { useParams, useRouteUpdater } from "../routing/router";
import { pageId, tagPage } from "../routing/routes";
import { useOpenPoint } from "../map/useOpenPoint";
import { deleteSharedTag, syncEngine } from "../sync";
import { shareUrl } from "../sync/links";
import { isEditable, isViewOnly } from "../sync/items";
import { LinkActions, SyncStatus, TagBadge, tagName } from "../sync/ui";
import { SmallButton } from "../components/Button";
import { pointName, trackName } from "../tracks/itemDisplay";
import { ColorDot } from "../components/ItemBadges";

function ItemRow(props: { kind: ItemKind; id: number; name: string; color?: string; canRemove: boolean; tagId: string; coordinates?: [number, number] }) {
  const updateRoute = useRouteUpdater();
  const openPoint = useOpenPoint();
  return (
    <li className="flex items-center gap-2 bg-white rounded shadow px-2 py-1">
      <ColorDot color={props.color} size="sm" />
      <button className="flex-1 text-left truncate" onClick={() => {
        // Points open their map view (which has an edit button); tracks open their page.
        if (props.coordinates) openPoint({ coordinates: props.coordinates, name: props.name });
        else updateRoute({ page: `${props.kind}/${props.id}` });
      }}>
        {props.name}
      </button>
      {props.canRemove && (
        <button
          className="text-gray-400 hover:text-red-700 px-1"
          title="Remove this tag"
          onClick={() => itemStore.removeTag(props.kind, props.id, props.tagId)}
        >
          ×
        </button>
      )}
    </li>
  );
}

export function ShareLinks({ tag, itemCount }: { tag: Tag & { key: string }; itemCount: number }) {
  const title = tagName(tag);
  // Share links open as a preview on the recipient's map.
  const single = itemCount === 1;
  const viewUrl = shareUrl({ id: tag.id, key: tag.key }, location.origin);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <div className="font-medium">View link</div>
        <p className="text-sm text-gray-600 mb-1">
          {single
            ? "Anyone with this link can see it. It opens on their map, and they can add it to keep it."
            : "Anyone with this link can see these tracks and points. They open on their map, and they can add them to keep them."}
        </p>
        <LinkActions url={viewUrl} title={title} qrLabel={`QR code for the view link to ${title}`} />
      </div>
      {tag.editSecret && (
        <div>
          <div className="font-medium">Edit link</div>
          <p className="text-sm text-gray-600 mb-1">
            Anyone with this link can add, change and delete them. Only share it with people you trust.
          </p>
          <LinkActions url={shareUrl(tag, location.origin)} title={title} qrLabel={`QR code for the edit link to ${title}`} />
        </div>
      )}
    </div>
  );
}

function SharingCard({ tag, itemCount }: { tag: Tag; itemCount: number }) {
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  if (!hasKeys(tag)) {
    return (
      <Card>
        <div className="font-medium">Sharing</div>
        <p className="text-sm text-gray-600 mb-2">
          Only on this device. Share it to get a link to everything with this tag, now and in future.
        </p>
        <SmallButton
          disabled={busy}
          onClick={() => run(async () => {
            await itemStore.setShared(tag.id, true);
            await syncEngine.syncCollection(tag.id);
          })}
        >
          {busy ? "Sharing…" : "Share this tag"}
        </SmallButton>
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex items-center gap-2">
        <span className="font-medium flex-1">Sharing</span>
        <TagBadge tag={tag} />
      </div>
      <div className="flex items-center gap-2 text-sm mt-1">
        <span className="flex-1">
          <SyncStatus tag={tag} />
        </span>
        {tag.shared && tag.status !== "gone" && (
          <SmallButton variant="plain" disabled={busy} onClick={() => run(() => syncEngine.syncCollection(tag.id))}>
            {busy ? "Syncing…" : "Sync now"}
          </SmallButton>
        )}
      </div>
      {tag.status !== "gone" && (
        <label className="flex items-center gap-2 text-sm mt-2">
          <input
            type="checkbox"
            checked={tag.shared}
            onChange={(e) => run(async () => {
              await itemStore.setShared(tag.id, e.target.checked);
              if (e.target.checked) await syncEngine.syncCollection(tag.id);
            })}
          />
          Sync on this device
        </label>
      )}
      {!tag.shared && tag.status !== "gone" && (
        <p className="text-xs text-gray-500 mt-1">
          Paused here. The links still work for everyone else, and your changes will sync when you turn this back on.
        </p>
      )}
      {isViewOnly(tag) && tag.status !== "gone" && (
        <p className="text-sm text-gray-600 mt-2">
          You can view this tag. If you edit one of its tracks or points, you get your own copy and the original keeps
          updating.
        </p>
      )}
      {tag.status !== "gone" && (
        <div className="mt-3">
          <ShareLinks tag={tag} itemCount={itemCount} />
        </div>
      )}
    </Card>
  );
}

export default function TagSection() {
  const params = useParams();
  const updateRoute = useRouteUpdater();
  const id = pageId(params.page, "tag");
  const tag = useLiveQuery(() => (id ? itemStore.getTag(id) : undefined), [id]);
  const items = useLiveQuery(() => (id ? itemStore.getTagItems(id) : undefined), [id]);
  const [name, setName] = useState("");

  useEffect(() => setName(tag?.name ?? ""), [tag?.id, tag?.name]);

  if (!id || !tag || tag.everything) return null;
  const shared = hasKeys(tag);
  const canEdit = !isViewOnly(tag);
  const tracks = items?.tracks ?? [];
  const points = items?.points ?? [];
  const count = tracks.length + points.length;

  const remove = async (keepItems: boolean) => {
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
    const contents = `${plural(tracks.length, "track")} and ${plural(points.length, "point")}`;
    const message = !shared
      ? keepItems
        ? `Delete the tag “${tagName(tag)}”? Its ${contents} are kept.`
        : `Delete the tag “${tagName(tag)}” and its ${contents}? Items that also have other tags are kept. This can't be undone.`
      : keepItems
        ? "Stop syncing this shared tag on this device? You'll keep copies of its tracks and points."
        : "Stop syncing this shared tag and remove its tracks and points from this device? Items that have other tags are kept.";
    if (!window.confirm(message)) return;
    await itemStore.deleteTag(tag.id, { keepItems });
    updateRoute({ page: "tags" });
  };

  const destroy = async () => {
    if (!window.confirm("Stop sharing this tag for everyone? Its links will stop working. You'll keep your own copies.")) return;
    try {
      await deleteSharedTag(tag.id);
      updateRoute({ page: "tags" });
    } catch (e) {
      window.alert(`Couldn't stop sharing: ${(e as Error).message}`);
    }
  };

  return (
    <Section backButton page={tagPage(id ?? "")} title="Tag">
      <div className="flex flex-col gap-4 mt-2">
        {tag.status === "gone" && (
          <div className="rounded border border-red-200 bg-red-50 p-2 text-sm text-red-800">
            This tag is no longer shared: it was deleted, or its links were replaced. Your copies are still here.
          </div>
        )}

        <div>
          <label className="text-sm text-gray-600 block mb-1">Name</label>
          {canEdit ? (
            <input
              className="w-full border rounded px-2 py-1"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => name !== tag.name && itemStore.renameTag(tag.id, name)}
            />
          ) : (
            <div className="font-medium">{tagName(tag)}</div>
          )}
        </div>

        <SharingCard tag={tag} itemCount={count} />

        <div className="flex flex-wrap gap-2">
          {!shared ? (
            <>
              <SmallButton variant="plain" onClick={() => remove(true)}>Delete tag, keep items</SmallButton>
              {count > 0 && (
                <SmallButton variant="danger" onClick={() => remove(false)}>Delete tag and its items</SmallButton>
              )}
            </>
          ) : (
            <>
              <SmallButton variant="plain" onClick={() => remove(true)}>Leave, keep copies</SmallButton>
              <SmallButton variant="danger" onClick={() => remove(false)}>Leave and remove items</SmallButton>
              {isEditable(tag) && (
                <SmallButton variant="danger" onClick={destroy}>Stop sharing for everyone</SmallButton>
              )}
            </>
          )}
        </div>

        <div>
          <h3 className="font-semibold">Tracks ({tracks.length})</h3>
          <ul className="flex flex-col gap-1 mt-1">
            {tracks.map((t) => (
              <ItemRow key={t.id} kind="track" id={t.id!} name={trackName(t)} color={t.color}
                canRemove={canEdit} tagId={tag.id} />
            ))}
          </ul>
        </div>

        <div>
          <h3 className="font-semibold">Points ({points.length})</h3>
          <ul className="flex flex-col gap-1 mt-1">
            {points.map((p) => (
              <ItemRow key={p.id} kind="point" id={p.id!} name={pointName(p)} color={p.color}
                coordinates={p.coordinates}
                canRemove={canEdit} tagId={tag.id} />
            ))}
          </ul>
          {canEdit && count === 0 && (
            <p className="text-sm text-gray-500 mt-1">To add tracks or points, open one and add this tag.</p>
          )}
        </div>
      </div>
    </Section>
  );
}
