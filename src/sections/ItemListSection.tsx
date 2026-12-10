import React, { useMemo, useState } from "react";
import Section from "./Section";
import type { Tag } from "../caches/schema";
import { tagName, useTagMap, useTags } from "../sync/ui";
import Input from "../components/Input";
import { matchesAll, queryParts } from "../search/textMatch";
import ImportGPXButton from "../components/ImportGPXButton";
import { visibleTags } from "../tracks/itemDisplay";

type Item = { id?: number; tags?: string[] };

/**
 * A filterable list of the user's tracks or points: a text filter (which also matches tag names,
 * so e.g. "tararua" finds things in a "Tararua" tag), a tag dropdown, and an import button.
 */
export default function ItemListSection<T extends Item>(props: {
  page: string;
  title: string;
  /** Plural, lower case: "points". */
  noun: string;
  items: T[];
  /** Text the filter matches against, besides tag names. */
  searchTexts: (item: T) => (string | undefined)[];
  renderItem: (item: T, tags: Tag[]) => React.ReactNode;
}) {
  const { items, searchTexts } = props;
  const [filterTag, setFilterTag] = useState("");
  const [query, setQuery] = useState("");

  const tagMap = useTagMap();
  const allTags = useTags().filter((t) => !t.everything && items.some((item) => item.tags?.includes(t.id)));

  const filtered = useMemo(() => {
    const parts = queryParts(query);
    return items.filter((item) => {
      if (filterTag && !item.tags?.includes(filterTag)) return false;
      if (!parts.length) return true;
      return matchesAll(parts, [...searchTexts(item), ...visibleTags(item.tags, tagMap).map(tagName)]);
    });
  }, [items, filterTag, query, tagMap]);

  return (
    <Section closable page={props.page} title={props.title}>
      {items.length > 0 && (
        <Input type="search" placeholder={`Filter ${props.noun}...`} value={query} onChange={(e) => setQuery(e.target.value)} />
      )}

      {allTags.length > 0 && (
        <div className="mt-2">
          <label className="text-sm text-gray-600">Filter by tag:</label>
          <select value={filterTag} onChange={(e) => setFilterTag(e.target.value)} className="ml-2 px-2 py-1 border rounded">
            <option value="">All tags</option>
            {allTags.map((tag) => (
              <option key={tag.id} value={tag.id}>
                {tagName(tag)}
              </option>
            ))}
          </select>
        </div>
      )}

      {query && filtered.length === 0 && (
        <p className="mt-2 text-sm text-gray-500">
          No {props.noun} match "{query}"
        </p>
      )}

      <ul className="flex flex-col gap-2 mt-2">
        {filtered.map((item) => (
          <React.Fragment key={item.id}>{props.renderItem(item, visibleTags(item.tags, tagMap))}</React.Fragment>
        ))}
      </ul>

      <div className="flex flex-col mt-4">
        <ImportGPXButton />
      </div>
    </Section>
  );
}
