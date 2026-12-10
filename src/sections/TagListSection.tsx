import React, { useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import Section from "./Section";
import Card from "../components/Card";
import db from "../caches/indexeddb";
import type { Tag } from "../caches/schema";
import { TagBadge, tagName, useOpenTag, useTags } from "../sync/ui";
import { SmallButton } from "../components/Button";
import { setTagHidden, useHiddenTags } from "../sync/tagVisibility";
import { updateSettings } from "../utils/settings";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function TagRow({ tag, counts, hidden }: { tag: Tag; counts?: { tracks: number; points: number }; hidden: boolean }) {
  const open = useOpenTag();
  return (
    <Card onClick={() => open(tag.id)}>
      <div className="flex items-center gap-2">
        <div className={`flex-1 min-w-0 ${hidden ? "opacity-50" : ""}`}>
          <div className="flex items-center gap-2">
            <h3 className="font-medium truncate">{tagName(tag)}</h3>
            <TagBadge tag={tag} />
          </div>
          <div className="text-sm text-gray-600">
            {counts ? `${plural(counts.tracks, "track")}, ${plural(counts.points, "point")}` : "…"}
          </div>
        </div>
        {/* Its own click target, so toggling doesn't also open the tag. */}
        <label className="flex items-center gap-1 text-sm cursor-pointer select-none" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" className="w-4 h-4" checked={!hidden} onChange={(e) => setTagHidden(tag.id, !e.target.checked)} />
          Show
        </label>
      </div>
    </Card>
  );
}

/** Every tag, with a switch to show or hide it on the map (see src/sync/tagVisibility.ts). */
export default function TagListSection() {
  // One-item share tags and the device-sync tag aren't tags you organise by; they're left out.
  const tags = useTags().filter((t) => !t.everything && !t.itemShare);
  const hidden = useHiddenTags();
  const items = useLiveQuery(() => Promise.all([db.getTracks(), db.getPoints()]), []);

  const counts = useMemo(() => {
    if (!items) return undefined;
    const result = new Map<string, { tracks: number; points: number }>();
    const get = (id: string) => result.get(id) ?? result.set(id, { tracks: 0, points: 0 }).get(id)!;
    for (const track of items[0]) for (const id of track.tags ?? []) get(id).tracks++;
    for (const point of items[1]) for (const id of point.tags) get(id).points++;
    return result;
  }, [items]);

  const sorted = useMemo(() => [...tags].sort((a, b) => tagName(a).localeCompare(tagName(b))), [tags]);

  return (
    <Section closable exact page="tag-list" title="Tags">
      <p className="text-sm text-gray-600 mt-1">
        Untick a tag to hide its tracks and points on the map. Anything that also has a tag you're showing stays
        visible.
      </p>

      {sorted.length > 0 && (
        <div className="flex gap-2 mt-2">
          <SmallButton variant="plain" onClick={() => updateSettings({ hiddenTags: [] })}>Show all</SmallButton>
          <SmallButton variant="plain" onClick={() => updateSettings({ hiddenTags: sorted.map((t) => t.id) })}>Hide all</SmallButton>
        </div>
      )}

      <ul className="flex flex-col gap-2 mt-2">
        {sorted.map((tag) => (
          <TagRow key={tag.id} tag={tag} hidden={hidden.has(tag.id)} counts={counts ? counts.get(tag.id) ?? { tracks: 0, points: 0 } : undefined} />
        ))}
      </ul>
      {sorted.length === 0 && (
        <p className="text-sm text-gray-500 mt-4">No tags yet. Add one from a track or point, or import a GPX file.</p>
      )}
    </Section>
  );
}
