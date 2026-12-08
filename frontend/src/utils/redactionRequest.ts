/**
 * Maps the user's entity selection onto the /api/redact `entity_ids` semantics:
 *   - every redactable entity selected (and nothing else)  -> null  (server redacts all redactable entities)
 *   - nothing selected                                      -> []    (redact nothing)
 *   - a subset within the explicit-ID limit                 -> the explicit IDs (deduplicated, order kept)
 *   - a subset above the explicit-ID limit                  -> not sendable; the UI must ask the user to adjust
 * IDs are never truncated.
 */
export type RedactionEntityIds =
  | { ok: true; entityIds: string[] | null; selectedCount: number }
  | { ok: false; reason: 'subset_too_large'; selectedCount: number; maxEntityIds: number };

export function buildRedactionEntityIds(
  selectedIds: readonly string[],
  redactableIds: readonly string[],
  maxEntityIds: number,
): RedactionEntityIds {
  const selected = [...new Set(selectedIds)];
  if (selected.length === 0) return { ok: true, entityIds: [], selectedCount: 0 };

  const redactable = new Set(redactableIds);
  const selectedSet = new Set(selected);
  const allRedactableSelected =
    redactable.size > 0 &&
    selected.length === redactable.size &&
    [...redactable].every((id) => selectedSet.has(id));
  if (allRedactableSelected) {
    return { ok: true, entityIds: null, selectedCount: selected.length };
  }
  if (selected.length > maxEntityIds) {
    return { ok: false, reason: 'subset_too_large', selectedCount: selected.length, maxEntityIds };
  }
  return { ok: true, entityIds: selected, selectedCount: selected.length };
}

export function subsetTooLargeMessage(selectedCount: number, maxEntityIds: number): string {
  return (
    `${selectedCount.toLocaleString()} items are selected. A partial selection can include at most ` +
    `${maxEntityIds.toLocaleString()} items. Use Select All to redact every detected item, or select ` +
    `${maxEntityIds.toLocaleString()} or fewer.`
  );
}
