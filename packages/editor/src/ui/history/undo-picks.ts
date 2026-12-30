import type { UndoChange, UndoFile } from '../../api-types.js'

/*
 * What is ticked in "Choose what to undo". A change that nobody touched since the commit is ticked at first and by
 * "Select all". Three are ticked only by their own checkbox: a value changed again since and an undo that deletes a
 * page lose something, and one that publishes a page shows it to everyone, along with whatever else is undone.
 */

export type Picks = ReadonlySet<string>

/** It has a checkbox. The others say why not: undone already, or blocked. */
export const canPick = (change: UndoChange): boolean => change.state === 'ready' || change.state === 'changed'

const isSafe = (change: UndoChange): boolean => change.state === 'ready' && !change.deletes && !change.publishes

const all = (files: readonly UndoFile[]): UndoChange[] => files.flatMap((file) => file.changes)

export const initialPicks = (files: readonly UndoFile[]): Picks =>
  new Set(
    all(files)
      .filter(isSafe)
      .map((change) => change.id),
  )

/** `picks` with the changes `ids` on or off, and whatever goes with them: the redirect written when a page moved. */
export function setPicks(files: readonly UndoFile[], picks: Picks, ids: readonly string[], on: boolean): Picks {
  const byId = new Map(all(files).map((change) => [change.id, change] as const))
  const next = new Set(picks)
  for (const id of ids.flatMap((id) => [id, ...(byId.get(id)?.with ?? [])])) {
    const change = byId.get(id)
    if (!change || !canPick(change)) continue
    if (on) next.add(id)
    else next.delete(id)
  }
  return next
}

/** The changes a checkbox over several of them ticks: "Select all", and the one of a file. */
export const safeIds = (files: readonly UndoFile[]): string[] =>
  all(files)
    .filter(isSafe)
    .map((change) => change.id)

export type Ticked = 'all' | 'some' | 'none'

/** How many of `ids` are ticked. A checkbox shows `some` as neither on nor off. */
export function ticked(ids: readonly string[], picks: Picks): Ticked {
  const count = ids.filter((id) => picks.has(id)).length
  return count === 0 ? 'none' : count === ids.length ? 'all' : 'some'
}

/** The files with only their changes of one of the two groups: those edited again since the commit come last. */
export function groupFiles(files: readonly UndoFile[]): { files: UndoFile[]; since: UndoFile[] } {
  const only = (keep: (change: UndoChange) => boolean) =>
    files.map((file) => ({ ...file, changes: file.changes.filter(keep) })).filter((file) => file.changes.length > 0)
  return { files: only((change) => change.state !== 'changed'), since: only((change) => change.state === 'changed') }
}

/** "Undo 4 changes". */
export const undoLabel = (count: number): string => (count === 0 ? 'Undo' : `Undo ${count} ${count === 1 ? 'change' : 'changes'}`)
