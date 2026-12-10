import React, { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import Section from "./Section";
import Card from "../components/Card";
import { itemStore } from "../caches/indexeddb";
import { Tag, hasKeys } from "../caches/schema";
import { syncEngine } from "../sync";
import { SyncStatus, TagBadge, tagName, useOpenTag, useTags } from "../sync/ui";
import { SmallButton } from "../components/Button";
import DeviceSync from "./DevicesSection";

function TagCard({ tag }: { tag: Tag }) {
  const open = useOpenTag();
  const counts = useLiveQuery(
    () => itemStore.getTagItems(tag.id).then((i) => ({ tracks: i.tracks.length, points: i.points.length })),
    [tag.id],
  );
  return (
    <Card onClick={() => open(tag.id)}>
      <div className="flex items-center gap-2">
        <h3 className="font-medium truncate flex-1">{tagName(tag)}</h3>
        <TagBadge tag={tag} />
      </div>
      <div className="text-sm text-gray-600">
        {counts ? `${counts.tracks} track${counts.tracks === 1 ? "" : "s"}, ${counts.points} point${counts.points === 1 ? "" : "s"}` : "…"}
      </div>
      {hasKeys(tag) && (
        <div className="text-xs mt-1">
          <SyncStatus tag={tag} />
        </div>
      )}
    </Card>
  );
}

export default function TagsSection() {
  const allTags = useTags();
  const tags = allTags.filter((t) => !t.everything);
  // With device sync set up, its card already has a "Sync now" (it syncs everything).
  const deviceSync = allTags.some((t) => t.everything);
  const open = useOpenTag();
  const [name, setName] = useState("");
  const [syncing, setSyncing] = useState(false);

  const create = async () => {
    if (!name.trim()) return;
    const tag = await itemStore.createTag(name);
    setName("");
    open(tag.id);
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
    <Section closable exact page="tags" title="Sync & Sharing">
      <div className="mt-2">
        <DeviceSync />
      </div>

      <h3 className="font-semibold mt-4">Tags</h3>
      <p className="text-sm text-gray-600">
        Tags group your tracks and points. Share a tag to give people a link to everything in it. No account needed,
        and it's end-to-end encrypted.
      </p>

      <div className="flex gap-2 mt-3">
        <input
          className="flex-1 border rounded px-2 py-1"
          placeholder="New tag name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && create()}
        />
        <SmallButton onClick={create}>Create</SmallButton>
      </div>

      {!deviceSync && tags.some((t) => hasKeys(t)) && (
        <div className="flex justify-end mt-2">
          <SmallButton variant="plain" onClick={syncNow} disabled={syncing}>
            {syncing ? "Syncing…" : "Sync now"}
          </SmallButton>
        </div>
      )}

      <ul className="flex flex-col gap-2 mt-2">
        {tags.map((t) => (
          <TagCard key={t.id} tag={t} />
        ))}
      </ul>
      {tags.length === 0 && (
        <p className="text-sm text-gray-500 mt-4">No tags yet. Create one here, or add one from a track or point.</p>
      )}
    </Section>
  );
}
