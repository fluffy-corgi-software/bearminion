// @vitest-environment happy-dom
import { h, render, type VNode } from 'preact'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HistoryDialog } from '../src/ui/dialogs/history-dialog.js'
import { HistoryView } from '../src/ui/shell/history-view.js'
import { createEditor, type Editor, EditorContext } from '../src/ui/state/editor.js'
import type { Catalog } from '../src/ui/types.js'

const catalog: Catalog = {
  sectionOptions: { hero: [] },
  siteOptions: [],
  contentCounts: {},
  sectionDefaults: { hero: {} },
  sectionLabels: { hero: 'Hero' },
}

const page = (heading: string) => ({
  slug: 'index',
  title: 'Home',
  seo: {},
  sections: [{ id: 'hero', type: 'hero', anchor: 'hero', props: { heading } }],
})

const commits = [
  {
    sha: 'b'.repeat(40),
    short: 'bbbbbbb',
    message: 'Update content/pages/index.json',
    author: 'Ann',
    at: '2026-11-20T10:00:00Z',
    parent: 'a'.repeat(40),
  },
  { sha: 'a'.repeat(40), short: 'aaaaaaa', message: 'Initial', author: 'Ann', at: '2026-11-19T10:00:00Z' },
]

/** What the API of the test does besides the usual. Set back before each test. */
let fingerprint = 'one'
let undoable = true
let waiting: string | undefined
let answer: (() => [body: unknown, status: number]) | null = null

const HOME = 'content/pages/index.json'
const NEWS = 'content/pages/news.json'
const plan = () => ({
  commit: commits[0],
  fingerprint,
  files: [
    {
      path: HOME,
      key: 'pages/index.json',
      title: 'Home',
      changes: [
        {
          id: `${HOME}#field/title`,
          kind: 'field',
          label: 'Title',
          path: 'title',
          state: 'changed',
          now: 'Newest title',
          after: 'Old title',
        },
        {
          id: `${HOME}#field/seo.title`,
          kind: 'field',
          label: 'SEO title',
          path: 'seo › title',
          state: 'undone',
          now: 'Old',
          after: 'Old',
        },
        {
          id: `${HOME}#field/status`,
          kind: 'field',
          label: 'Status',
          path: 'status',
          state: 'ready',
          now: 'draft',
          after: 'published',
          publishes: true,
        },
        {
          id: `${HOME}#sections/hero/props.heading`,
          kind: 'field',
          label: 'Hero · heading',
          path: '#hero › heading',
          state: 'ready',
          now: 'New',
          after: 'Old',
        },
      ],
    },
    {
      path: NEWS,
      key: 'pages/news.json',
      title: 'News',
      changes: [
        {
          id: `${NEWS}#page`,
          kind: 'page',
          label: 'Added',
          state: 'ready',
          now: 'News',
          deletes: true,
          with: ['content/redirects.json#/old'],
        },
      ],
    },
    {
      path: 'content/redirects.json',
      key: 'redirects.json',
      changes: [{ id: 'content/redirects.json#/old', kind: 'row', label: '/old', state: 'ready', now: 'goes to /news' }],
    },
  ],
})

function api(url: string, init?: RequestInit): Response {
  const path = new URL(url, 'http://localhost').pathname + new URL(url, 'http://localhost').search
  const send = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  if (path === '/__bearminion/api/versions') {
    const [newest, ...older] = commits
    const list = [{ ...newest, ...(waiting ? { branch: waiting } : {}) }, ...older]
    return send({ commits: list, restoreCommits: true, branch: 'main', ...(undoable ? { undo: true } : {}) })
  }
  if (path === `/__bearminion/api/versions/${'a'.repeat(40)}`)
    return send({ commit: commits[1], files: [{ path: 'src/assets/uploads/a.png', status: 'added', asset: true }] })
  if (path === `/__bearminion/api/versions/${'b'.repeat(40)}`)
    return send({ commit: commits[0], files: [{ path: 'content/pages/index.json', status: 'modified', key: 'pages/index.json' }] })
  if (path.startsWith(`/__bearminion/api/versions/${'a'.repeat(40)}/file`)) return new Response(JSON.stringify(page('Old')))
  if (path.startsWith(`/__bearminion/api/versions/${'b'.repeat(40)}/file`)) return new Response(JSON.stringify(page('New')))
  if (/\/undo(?:\?|$)/.test(path)) {
    if (init?.method !== 'POST') return send(plan())
    const { changes } = JSON.parse(String(init.body)) as { changes: string[] }
    return send(
      ...(answer?.() ?? ([{ commit: 'ccccccc', changes: changes.length, written: [HOME], removed: [] }, 201] as [unknown, number])),
    )
  }
  return send({}, 503)
}

const settle = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('history UI', () => {
  let editor: Editor
  let root: HTMLElement
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    ;[fingerprint, undoable, waiting, answer] = ['one', true, undefined, null]
    sessionStorage.clear()
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => api(url, init))
    vi.stubGlobal('fetch', fetchMock)
    root = document.createElement('div')
    document.body.append(root)
    editor = createEditor()
    editor.doc.catalog.value = catalog
    editor.doc.markSaved(page('Hello'), { name: 'Site', header: { links: [] } })
  })

  afterEach(() => {
    render(null, root)
    root.remove()
    editor.dispose()
    vi.unstubAllGlobals()
  })

  // biome-ignore lint/suspicious/noExplicitAny: any component's vnode
  const draw = (node: VNode<any>) => render(h(EditorContext.Provider, { value: editor }, node), root)

  it('shows this tab’s steps and goes back to one', async () => {
    vi.useFakeTimers()
    editor.undo.noteChange()
    editor.edits.writeField('sections.0.props.heading', 'Changed')
    editor.undo.noteChange()
    vi.advanceTimersByTime(450)
    vi.useRealTimers()
    draw(h(HistoryDialog, { onClose: () => {} }))
    await settle()
    const rows = [...root.querySelectorAll('.bm-version')]
    expect(rows).toHaveLength(2)
    expect(rows[0]?.textContent).toContain('now')
    const back = root.querySelector<HTMLButtonElement>('button[aria-label="Go back to step 0"]')
    back?.click()
    expect(editor.doc.page.value?.sections[0]?.props.heading).toBe('Hello')
  })

  const open = async (sha = 'b'.repeat(40)) => {
    editor.ui.historyCommit.value = sha
    draw(h(HistoryView, {}))
    await settle()
  }
  const button = (name: string) =>
    [...root.querySelectorAll('button')].find((item) => item.textContent?.trim() === name) as HTMLButtonElement | undefined
  const box = (name: string) => root.querySelector<HTMLInputElement>(`.bm-undo-window input[aria-label="${name}"]`)
  const click = async (element: HTMLElement | null | undefined) => {
    expect(element).toBeTruthy()
    element?.click()
    await settle()
  }
  const sent = () =>
    fetchMock.mock.calls
      .filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
      .map(([url, init]) => [new URL(String(url), 'http://localhost').search, JSON.parse(String((init as RequestInit).body))])

  it('compares a commit field by field, with one button to undo it', async () => {
    await open()
    expect(root.querySelector('.bm-commit-title')?.textContent).toBe('Update content/pages/index.json')
    const card = root.querySelector('.bm-commit-file')
    expect(card?.querySelector('.bm-commit-file-name')?.textContent).toBe('content/pages/index.json')
    expect(card?.querySelector('.bm-commit-file-sum')?.textContent).toBe('1 field changed')
    expect(card?.querySelector('.bm-diff-label')?.textContent).toBe('Hero · heading')
    expect(card?.querySelector('.bm-diff-path')?.textContent).toBe('#hero › heading')
    expect(card?.querySelector('.bm-diff-old')?.textContent).toBe('Before: Old')
    expect(card?.querySelector('.bm-diff-new')?.textContent).toBe('After: New')
    expect(root.querySelector('.bm-timeline-on .bm-timeline-title')?.textContent).toBe('Update content/pages/index.json')
    expect(card?.querySelector('button')).toBeNull()
    expect(button('Undo changes…')).toBeTruthy()
    expect(root.textContent).not.toContain('Restore')
  })

  it('lists what can be undone, ticks what loses nothing, and undoes the picked changes', async () => {
    await open()
    await click(button('Undo changes…'))
    const dialog = root.querySelector('[role="dialog"]')
    expect(dialog?.getAttribute('aria-label')).toBe('Choose what to undo')
    expect(dialog?.textContent).toContain('adds one new commit')
    // Ticked: as the commit left it. Not ticked: changed since, and a page the undo would delete or publish.
    expect([box('Home: Hero · heading')?.checked, box('Home: Title')?.checked, box('News: Added')?.checked]).toEqual([true, false, false])
    expect(box('Home: Status')?.checked).toBe(false)
    const status = box('Home: Status')?.closest('li')
    expect(status?.querySelector('.bm-badge')?.textContent).toBe('Publishes it')
    expect([...(status?.querySelectorAll('.bm-diff-chip') ?? [])].map((chip) => chip.textContent)).toEqual([
      'Now: draft',
      'After the undo: published',
    ])
    expect(box('Home: SEO title')).toBeNull()
    const since = dialog?.querySelector('[aria-label="Changed since"]')
    expect(since?.textContent).toContain('Newest title')
    expect(dialog?.textContent).toContain('Already undone')
    expect(button('Undo 2 changes')).toBeTruthy()

    // The page and the redirect that was written with it go together. "Select all" leaves the other three alone.
    await click(box('Redirects: /old'))
    expect(button('Undo 1 change')).toBeTruthy()
    await click(box('News: Added'))
    expect(box('Redirects: /old')?.checked).toBe(true)
    await click(box('Select all'))
    expect(box('Select all')?.checked).toBe(false)
    expect([box('Home: Hero · heading')?.checked, box('News: Added')?.checked]).toEqual([false, true])
    await click(box('Select all'))
    await click(box('News: Added'))
    await click(box('Redirects: /old'))
    expect([box('Home: Title')?.checked, box('Home: Status')?.checked]).toEqual([false, false])

    const discard = vi.spyOn(editor.session, 'discardAndGo').mockImplementation(() => {})
    vi.spyOn(editor.session, 'writeLists').mockImplementation(async (run) => {
      await run()
      return false
    })
    await click(button('Undo 2 changes'))
    expect(sent()).toEqual([
      ['', { changes: ['content/pages/index.json#sections/hero/props.heading', 'content/redirects.json#/old'], fingerprint: 'one' }],
    ])
    expect(root.querySelector('[role="dialog"]')).toBeNull()
    // The open page changed: the editor loads it again instead of keeping what it had.
    expect(discard).toHaveBeenCalled()
    expect(editor.ui.toasts.list.value.at(-1)?.title).toBe('Undid 2 changes from bbbbbbb in commit ccccccc.')
    // The page comes back, and says it once more: its reload took the message away.
    editor.ui.toasts.clear()
    render(null, root)
    await open()
    expect(editor.ui.toasts.list.value.map((toast) => toast.title)).toEqual(['Undid 2 changes from bbbbbbb in commit ccccccc.'])
    expect(sessionStorage.getItem('bearminion:undone')).toBeNull()
  })

  it('reads the list again when the files changed meanwhile, and says what a refusal is about', async () => {
    await open()
    await click(button('Undo changes…'))
    vi.spyOn(editor.session, 'writeLists').mockImplementation(async (run) => {
      await run()
      return false
    })
    answer = () => [{ error: 'versions_moved', message: 'These files changed.' }, 409]
    fingerprint = 'two'
    await click(button('Undo 2 changes'))
    expect(root.querySelector('.bm-undo-window [role="alert"]')?.textContent).toBe('These files changed.')
    answer = () => [
      {
        error: 'validation',
        message: 'It cannot be saved.',
        issues: [{ path: 'title', message: 'Too short', document: 'content/pages/index.json' }],
      },
      400,
    ]
    await click(button('Undo 2 changes'))
    expect(sent().map(([, body]) => body.fingerprint)).toEqual(['one', 'two'])
    expect(root.querySelector('.bm-undo-window [role="alert"]')?.textContent).toBe(
      'It cannot be saved.content/pages/index.json › title: Too short',
    )
    expect(button('Undo 2 changes')?.getAttribute('aria-busy')).toBe('false')
    root.querySelector('.bm-undo-window')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    expect(root.querySelector('[role="dialog"]')).toBeNull()
  })

  it('asks about unsaved edits first', async () => {
    editor.edits.writeField('sections.0.props.heading', 'Not saved')
    await open()
    await click(button('Undo changes…'))
    expect(root.querySelector('[role="dialog"]')).toBeNull()
    expect(editor.ui.dialog.value).toEqual({ kind: 'leave', href: null })
  })

  it('sends the pull request a commit waits on, and has no button without an undo or anything to undo', async () => {
    waiting = 'bearminion/media'
    await open()
    expect(root.querySelector('.bm-commit-meta')?.textContent).toContain('not published')
    await click(button('Undo changes…'))
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/undo?branch=bearminion%2Fmedia'))).toBe(true)
    render(null, root)
    await open('a'.repeat(40))
    expect(root.querySelector('.bm-commit-title')?.textContent).toBe('Initial')
    // Only an upload, which stays in the library.
    expect(button('Undo changes…')).toBeUndefined()
    render(null, root)
    undoable = false
    await open()
    expect(button('Undo changes…')).toBeUndefined()
  })
})
