import { describe, expect, it } from 'vitest'
import type { UndoChange, UndoFile } from '../src/api-types.js'
import { groupFiles, initialPicks, safeIds, setPicks, ticked, undoLabel } from '../src/ui/history/undo-picks.js'

const change = (id: string, extra: Partial<UndoChange> = {}): UndoChange => ({ id, kind: 'field', label: id, state: 'ready', ...extra })
const about: UndoFile = {
  path: 'content/pages/about.json',
  changes: [
    change('title'),
    change('status', { publishes: true }),
    change('seo', { state: 'changed' }),
    change('slug', { state: 'undone' }),
  ],
}
const news: UndoFile = {
  path: 'content/pages/news.json',
  changes: [change('page', { deletes: true, with: ['/old'] }), change('locked', { state: 'blocked', reason: 'Locked.' })],
}
const redirects: UndoFile = { path: 'content/redirects.json', changes: [change('/old')] }
const files = [about, news, redirects]

describe('what is ticked in the undo window', () => {
  it('leaves an undo that publishes a page to its own checkbox, like one that loses something', () => {
    expect([...initialPicks(files)]).toEqual(['title', '/old'])
    expect(safeIds(files)).toEqual(['title', '/old'])
    expect(safeIds([about])).toEqual(['title'])
    // "Select all" is on without it, and turning that off and on again does not take it along.
    expect(ticked(safeIds(files), initialPicks(files))).toBe('all')
    const none = setPicks(files, initialPicks(files), safeIds(files), false)
    expect([...none]).toEqual([])
    expect([...setPicks(files, none, safeIds(files), true)]).toEqual(['title', '/old'])
    const published = setPicks(files, none, ['status'], true)
    expect([...published]).toEqual(['status'])
    expect(ticked(safeIds(files), published)).toBe('none')
    // Only a status in the commit: nothing is ticked, and there is nothing to select at once.
    const only = [{ ...about, changes: about.changes.filter(({ id }) => id === 'status') }]
    expect([[...initialPicks(only)], safeIds(only)]).toEqual([[], []])
  })

  it('takes along what goes with a change, and nothing that cannot be undone', () => {
    expect([...setPicks(files, new Set(), ['page'], true)]).toEqual(['page', '/old'])
    expect([...setPicks(files, new Set(['page', '/old']), ['page'], false)]).toEqual([])
    expect([...setPicks(files, new Set(), ['slug', 'locked', 'nowhere'], true)]).toEqual([])
  })

  it('puts what was edited since in a group of its own', () => {
    const groups = groupFiles(files)
    expect(groups.files.map((file) => file.changes.map(({ id }) => id))).toEqual([
      ['title', 'status', 'slug'],
      ['page', 'locked'],
      ['/old'],
    ])
    expect(groups.since.map((file) => file.changes.map(({ id }) => id))).toEqual([['seo']])
    expect([undoLabel(0), undoLabel(1), undoLabel(4)]).toEqual(['Undo', 'Undo 1 change', 'Undo 4 changes'])
  })
})
