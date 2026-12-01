import React, { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import Section from "./Section";
import Card from "../components/Card";
import { itemStore } from "../caches/indexeddb";
import type { Collection } from "../caches/schema";
import { syncEngine } from "../sync";
import { RoleBadge, SmallButton, SyncStatus, collectionName, useCollections, useOpenCollection } from "../sync/ui";

function CollectionCard({ collection }: { collection: Collection }) {
  const open = useOpenCollection();
  const counts = useLiveQuery(
    () => itemStore.getCollectionItems(collection.id).then((i) => ({ tracks: i.tracks.length, points: i.points.length })),
    [collection.id],
  );
  return (
    <Card onClick={() => open(collection.id)}>
      <div className="flex items-center gap-2">
        <h3 className="font-medium truncate flex-1">{collectionName(collection)}</h3>
        <RoleBadge collection={collection} />
      </div>
      <div className="text-sm text-gray-600">
        {counts ? `${counts.tracks} track${counts.tracks === 1 ? "" : "s"}, ${counts.points} point${counts.points === 1 ? "" : "s"}` : "…"}
      </div>
      <div className="text-xs mt-1">
        <SyncStatus collection={collection} />
      </div>
    </Card>
  );
}

export default function CollectionsSection() {
  const collections = useCollections();
  const open = useOpenCollection();
  const [name, setName] = useState("");
  const [syncing, setSyncing] = useState(false);

  const create = async () => {
    const c = await itemStore.createCollection(name.trim() || "Untitled collection");
    setName("");
    open(c.id);
  };

  const syncNow = async () => {
    setSyncing(true);
    try {
      await syncEngine.syncAll();
    } finally {
      setSyncing(false);
    }
  };

  return (
    <Section closable exact page="collections" title="Shared">
      <p className="text-sm text-gray-600 mt-1">
        Share tracks and points with a link. No account needed: anyone with a view link can see a collection, and
        anyone with an edit link can change it. Everything is encrypted, so only people with a link can read it.
      </p>

      <div className="flex gap-2 mt-3">
        <input
          className="flex-1 border rounded px-2 py-1"
          placeholder="New collection name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && create()}
        />
        <SmallButton onClick={create}>Create</SmallButton>
      </div>

      {collections.length > 0 && (
        <div className="flex justify-end mt-2">
          <SmallButton variant="plain" onClick={syncNow} disabled={syncing}>
            {syncing ? "Syncing…" : "Sync now"}
          </SmallButton>
        </div>
      )}

      <ul className="flex flex-col gap-2 mt-2">
        {collections.map((c) => (
          <CollectionCard key={c.id} collection={c} />
        ))}
      </ul>
      {collections.length === 0 && (
        <p className="text-sm text-gray-500 mt-4">
          No shared collections yet. Create one here, or open a track or point and choose “Add to collection”.
        </p>
      )}
    </Section>
  );
}
