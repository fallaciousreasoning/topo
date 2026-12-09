import React, { useMemo, useState } from "react";
import Section from "./Section";
import { useLiveQuery } from "dexie-react-hooks";
import db from "../caches/indexeddb";
import PointCard from "../components/PointCard";
import type { Tag } from "../caches/schema";
import { tagName, useTagMap, useTags } from "../sync/ui";
import Input from "../components/Input";
import { descriptionText } from "../utils/description";
import { matchesAll, queryParts } from "../search/textMatch";
import ImportGPXButton from "../components/ImportGPXButton";
import { useOpenPoint } from "../map/useOpenPoint";

export default function PointsSection() {
  const points = useLiveQuery(() => db.getPoints(), []) ?? [];
  const [filterTag, setFilterTag] = useState<string>("");
  const [query, setQuery] = useState("");

  const tagMap = useTagMap();
  const allTags = useTags().filter((t) => !t.everything && points.some((p) => p.tags.includes(t.id)));

  // Filter points by tag, and by name/description/tag names
  const filteredPoints = useMemo(() => {
    const parts = queryParts(query);
    return points.filter((p) => {
      if (filterTag && !p.tags.includes(filterTag)) return false;
      if (!parts.length) return true;
      const tagNames = p.tags.map((id) => tagMap.get(id)).filter((t): t is Tag => !!t && !t.everything).map(tagName);
      return matchesAll(parts, [p.name ?? `Untitled Point ${p.id}`, p.description && descriptionText(p.description), ...tagNames]);
    });
  }, [points, filterTag, query, tagMap]);

  const openPoint = useOpenPoint();

  return (
    <Section closable page="points" title="Points">
      {points.length > 0 && (
        <Input type="search" placeholder="Filter points..." value={query} onChange={(e) => setQuery(e.target.value)} />
      )}

      {allTags.length > 0 && (
        <div className="mt-2">
          <label className="text-sm text-gray-600">Filter by tag:</label>
          <select
            value={filterTag}
            onChange={(e) => setFilterTag(e.target.value)}
            className="ml-2 px-2 py-1 border rounded"
          >
            <option value="">All tags</option>
            {allTags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tagName(tag)}
              </option>
            ))}
          </select>
        </div>
      )}

      {query && filteredPoints.length === 0 && (
        <p className="mt-2 text-sm text-gray-500">No points match "{query}"</p>
      )}

      <ul className="flex flex-col gap-2 mt-2">
        {filteredPoints.map((p) => (
          <PointCard key={p.id} point={p} onClick={() => openPoint(p)} compact
            tags={p.tags.map((id) => tagMap.get(id)).filter((t): t is Tag => !!t && !t.everything)} />
        ))}
      </ul>

      <div className="flex flex-col mt-4">
        <ImportGPXButton />
      </div>
    </Section>
  );
}
