import { useCallback, useMemo } from "react";
import { getSetting, updateSettings, useSetting } from "../utils/settings";
import { useTags } from "./ui";

/**
 * Showing and hiding tags on the map. Which tags are hidden is a per-device setting, not synced.
 * A track or point is drawn if any of its tags is shown, so it's only hidden once every tag it
 * has is hidden; untagged items always show. The device-sync ("everything") tag and one-item
 * share tags don't count: they're not tags you organise by, and they'd keep everything showing.
 */
export function useIsItemVisible() {
  const hiddenIds = useSetting("hiddenTags");
  const tags = useTags();
  const ignored = useMemo(() => new Set(tags.filter((t) => t.everything || t.itemShare).map((t) => t.id)), [tags]);
  const hidden = useMemo(() => new Set(hiddenIds), [hiddenIds]);
  return useCallback(
    (itemTags: string[] | undefined) => {
      const own = (itemTags ?? []).filter((id) => !ignored.has(id));
      return own.length === 0 || own.some((id) => !hidden.has(id));
    },
    [hidden, ignored],
  );
}

export function useHiddenTags(): Set<string> {
  const hiddenIds = useSetting("hiddenTags");
  return useMemo(() => new Set(hiddenIds), [hiddenIds]);
}

export function setTagHidden(id: string, hide: boolean) {
  const current = getSetting("hiddenTags").filter((t) => t !== id);
  updateSettings({ hiddenTags: hide ? [...current, id] : current });
}
