import type { WorkspaceMessage } from '../workspace/workspaceTypes';

/**
 * A repeated read builds every row again. A row equal in every field to the one
 * already published stays that same object, so it keeps the Markdown compiled
 * for it. Fields compare by identity, so a row with rebuilt nested facts is new.
 */
export function retainEqualRows(previous: readonly WorkspaceMessage[], next: WorkspaceMessage[]) {
  const known = new Map(previous.map(row => [row.id, row]));
  let reused = false;
  const rows = next.map(row => {
    const held = known.get(row.id);
    if (!held || held === row || !sameFields(held, row)) return row;
    reused = true;
    return held;
  });
  if (!reused) return next;
  return rows.length === previous.length && rows.every((row, index) => row === previous[index]) ? previous as WorkspaceMessage[] : rows;
}

function sameFields(left: WorkspaceMessage, right: WorkspaceMessage) {
  const keys = Object.keys(left) as (keyof WorkspaceMessage)[];
  return keys.length === Object.keys(right).length && keys.every(key => Object.is(left[key], right[key]) && key in right);
}
