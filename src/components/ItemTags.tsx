import React, { useState } from "react";
import { itemStore } from "../caches/indexeddb";
import { ItemKind, hasKeys } from "../caches/schema";
import type { Syncable } from "../sync/syncable";
import { isViewOnly } from "../sync/items";
import { tagName, useOpenTag, useTagMap, useTags } from "../sync/ui";

/**
 * Tag chips for a track or point page. Tags are also how things are shared: a shared tag's chip
 * is purple (grey if it's view-only), and tapping any chip opens the tag's page with its sharing
 * settings. The hidden "everything" tag used for syncing your own devices isn't shown.
 */
export default function ItemTags({ kind, item }: { kind: ItemKind; item: Syncable & { id?: number; tags?: string[] } }) {
  const tags = useTags();
  const tagMap = useTagMap();
  const openTag = useOpenTag();
  const [input, setInput] = useState("");

  const itemTags = (item.tags ?? []).map((id) => tagMap.get(id)).filter((t) => t && !t.everything);
  const viewOnly = itemTags.filter(isViewOnly);
  const suggestions = tags.filter((t) => !t.everything && !t.itemShare && !isViewOnly(t) && !item.tags?.includes(t.id));
  const listId = `tag-suggestions-${kind}-${item.id}`;

  const add = async () => {
    const name = input.trim();
    if (!name) return;
    setInput("");
    await itemStore.addTagByName(kind, item.id!, name);
  };

  return (
    <div>
      <label className="text-sm text-gray-600 block mb-1">Tags</label>
      <div className="flex gap-1 flex-wrap mb-2">
        {itemTags.map((tag) => {
          const style = !hasKeys(tag!)
            ? "bg-blue-100 text-blue-800"
            : isViewOnly(tag!)
              ? "bg-gray-200 text-gray-700"
              : "bg-purple-100 text-purple-800";
          return (
            <span key={tag!.id} className={`text-xs px-2 py-1 rounded flex items-center gap-1 ${style}`}>
              <button onClick={() => openTag(tag!.id)} className="hover:underline" title="Open tag">
                {tagName(tag)}
                {hasKeys(tag!) && (isViewOnly(tag!) ? " · view only" : " · shared")}
              </button>
              {!isViewOnly(tag!) && (
                <button onClick={() => itemStore.removeTag(kind, item.id!, tag!.id)} title="Remove tag">
                  ×
                </button>
              )}
            </span>
          );
        })}
      </div>
      <input
        type="text"
        list={listId}
        placeholder="Add tag and press Enter..."
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && add()}
        className="w-full text-sm px-2 py-1 border rounded"
      />
      <datalist id={listId}>
        {suggestions.map((t) => (
          <option key={t.id} value={t.name} />
        ))}
      </datalist>

      {viewOnly.length > 0 && (
        <p className="text-sm text-gray-600 mt-2">
          This {kind} was shared with you to view. If you edit it you get your own copy, and the original keeps updating.
        </p>
      )}
      {item.forkedFrom && viewOnly.length === 0 && (
        <p className="text-sm text-gray-600 mt-2">This is your own copy of a shared {kind}.</p>
      )}
    </div>
  );
}
