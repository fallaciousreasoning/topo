import React from "react";
import { itemStore } from "../caches/indexeddb";
import type { ItemKind } from "../caches/schema";
import type { Syncable } from "../sync/syncable";
import { isEditable } from "../sync/items";
import { collectionName, useCollections, useOpenCollection } from "../sync/ui";

/** "Shared in" block for a track or point page: collection chips, add-to-collection, fork notes. */
export default function ItemCollections({ kind, item }: { kind: ItemKind; item: Syncable & { id?: number } }) {
  const collections = useCollections();
  const open = useOpenCollection();
  const member = collections.filter((c) => item.collections?.includes(c.id));
  const viewOnly = member.filter((c) => !isEditable(c));
  const addable = collections.filter((c) => isEditable(c) && !item.collections?.includes(c.id));

  const add = async (value: string) => {
    if (!value) return;
    let id = value;
    if (value === "__new") {
      const name = window.prompt("Name for the new collection:");
      if (name === null) return;
      id = (await itemStore.createCollection(name.trim() || "Untitled collection")).id;
    }
    await itemStore.addToCollection(kind, item.id!, id);
  };

  return (
    <div>
      <label className="text-sm text-gray-600 block mb-1">Shared in</label>
      {member.length > 0 ? (
        <div className="flex gap-1 flex-wrap mb-2">
          {member.map((c) => (
            <span key={c.id} className="text-xs px-2 py-1 bg-purple-100 text-purple-800 rounded flex items-center gap-1">
              <button onClick={() => open(c.id)} className="hover:underline">
                {collectionName(c)}
                {!isEditable(c) && " (view only)"}
              </button>
              {isEditable(c) && (
                <button
                  title="Remove from this collection"
                  className="hover:text-purple-950"
                  onClick={() => itemStore.removeFromCollection(kind, item.id!, c.id)}
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-sm text-gray-500 mb-2">Only on this device.</p>
      )}

      {viewOnly.length > 0 && (
        <p className="text-sm text-gray-600 mb-2">
          This {kind} was shared with you to view. If you edit it you get your own copy, and the original keeps updating.
        </p>
      )}
      {item.forkedFrom && member.length === viewOnly.length && (
        <p className="text-sm text-gray-600 mb-2">This is your own copy of a shared {kind}.</p>
      )}

      <select value="" onChange={(e) => add(e.target.value)} className="w-full text-sm px-2 py-1 border rounded bg-white">
        <option value="">Add to collection…</option>
        {addable.map((c) => (
          <option key={c.id} value={c.id}>
            {collectionName(c)}
          </option>
        ))}
        <option value="__new">New collection…</option>
      </select>
    </div>
  );
}
