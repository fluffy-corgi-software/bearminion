// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getAt, type PageDraft } from '../src/draft.js'
import { createEditor, type Editor } from '../src/ui/state/editor.js'
import type { Catalog, SiteDraft } from '../src/ui/types.js'

const HEADING = 'sections.0.props.heading'

function page(): PageDraft {
  return { slug: 'index', title: 'Home', seo: {}, sections: [{ id: 'hero', type: 'hero', anchor: 'hero', props: { heading: 'Hello' } }] }
}

function site(): SiteDraft {
  return { name: 'Site', header: { links: [] } }
}

const catalog: Catalog = {
  sectionOptions: { hero: [] },
  siteOptions: [],
  contentCounts: {},
  sectionDefaults: { hero: { heading: 'New section' } },
  sectionLabels: { hero: 'Hero' },
}

/** An editor with both drafts loaded and clean, as `load` leaves it. */
function loaded(): Editor {
  const editor = createEditor()
  editor.doc.catalog.value = catalog
  editor.doc.markSaved(page(), site())
  return editor
}

describe('editor state', () => {
  let editor: Editor | undefined

  beforeEach(() => {
    // Live previews post to the dev server; here they fail quietly.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 503 })),
    )
  })

  afterEach(() => {
    editor?.dispose()
    editor = undefined
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('tracks dirty per document against what is on disk', () => {
    editor = loaded()
    const { doc, edits } = editor
    expect(doc.dirty.value).toBe(false)
    edits.writeField(HEADING, 'Changed')
    expect([doc.pageDirty.value, doc.siteDirty.value, doc.dirty.value]).toEqual([true, false, true])
    doc.markSaved(doc.page.value, null)
    expect(doc.dirty.value).toBe(false)
  })

  describe('a text field that is also on the page', () => {
    const previews = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/preview')).length
    const field = (editable: boolean) => {
      const node = document.createElement('h1')
      node.setAttribute('data-field', HEADING)
      if (editable) node.setAttribute('contenteditable', 'true')
      document.body.append(node)
      return node
    }
    afterEach(() => {
      document.body.replaceChildren()
    })

    it('is re-rendered when it is typed in the sidebar, so the page shows it before saving', () => {
      vi.useFakeTimers()
      editor = loaded()
      field(false)
      editor.edits.writeField(HEADING, 'From the sidebar')
      vi.advanceTimersByTime(400)
      expect(previews()).toBe(1)
    })

    it('is left where it is when it is typed on the page', () => {
      vi.useFakeTimers()
      editor = loaded()
      const node = field(true)
      node.focus()
      expect(document.activeElement).toBe(node)
      editor.edits.writeField(HEADING, 'Typed on the page')
      vi.advanceTimersByTime(400)
      expect(previews()).toBe(0)
    })
  })

  it('gives a picked image the alt text the library has, and follows what the server writes', () => {
    editor = loaded()
    const { doc, edits } = editor
    const image = () => getAt(doc.page.value, 'sections.0.props.image')
    const [bear, fox] = ['src/assets/uploads/bear.png', 'src/assets/uploads/fox.png']
    doc.images.value = [
      { filename: 'bear.png', path: bear, alt: 'A bear' },
      { filename: 'fox.png', path: fox, alt: 'A fox' },
    ]
    edits.replaceImage('sections.0.props.image', bear)
    expect(image()).toEqual({ src: bear, alt: 'A bear' })
    edits.replaceImage('sections.0.props.image', fox)
    expect(image()).toEqual({ src: fox, alt: 'A fox' })
    doc.markSaved(doc.page.value, null)
    edits.writeField(HEADING, 'Not saved')
    edits.followImageAlt(fox, 'A red fox')
    expect(image()).toEqual({ src: fox, alt: 'A red fox' })
    edits.writeField(HEADING, 'Hello')
    // The saved page has the new text as well, so nothing is left to save.
    expect(doc.dirty.value).toBe(false)
  })

  it('writes a picked image as an { src, alt } record, also into an empty slot', () => {
    editor = loaded()
    const { doc, edits } = editor
    edits.replaceImage('sections.0.props.image', '/uploads/new.png')
    expect(getAt(doc.page.value, 'sections.0.props.image')).toEqual({ src: '/uploads/new.png', alt: '' })
    edits.writeField('sections.0.props.image', { src: '/uploads/a.png', alt: 'A bear', fit: 'contain' })
    edits.replaceImage('sections.0.props.image', '/uploads/b.png')
    expect(getAt(doc.page.value, 'sections.0.props.image')).toEqual({ src: '/uploads/b.png', alt: 'A bear', fit: 'contain' })
    edits.writeField('sections.0.props.image', '/uploads/legacy.png')
    edits.replaceImage('sections.0.props.image', '/uploads/c.png')
    expect(getAt(doc.page.value, 'sections.0.props.image')).toEqual({ src: '/uploads/c.png', alt: '' })
  })

  it('queues edits made before the drafts load', () => {
    editor = createEditor()
    editor.edits.writeField('name', 'Early')
    expect(editor.doc.site.value).toBeNull()
    expect(editor.edits.takePending()).toEqual([{ path: 'name', value: 'Early' }])
    expect(editor.edits.takePending()).toEqual([])
  })

  it('inserts a section after the given one, selects it, and deletes it after confirming', () => {
    editor = loaded()
    const { doc, ui, sections } = editor
    sections.insert('hero', 'below', 'hero')
    const added = doc.page.value?.sections[1]
    expect(added?.id).not.toBe('hero')
    expect(added?.anchor).not.toBe('hero')
    expect(getAt(added, 'props.heading')).toBe('New section')
    expect([ui.selectedId.value, ui.inspectorTab.value, ui.open.value]).toEqual([added?.id, 'section', true])

    sections.askDelete(added?.id ?? '')
    sections.confirm()
    expect(doc.page.value?.sections.map((section) => section.id)).toEqual(['hero'])
    expect(ui.confirm.value).toBeNull()
  })

  it('collapses a burst of edits into one undo step', () => {
    vi.useFakeTimers()
    editor = loaded()
    const { doc, undo, edits, ui } = editor
    undo.noteChange()
    for (const heading of ['O', 'On', 'One']) {
      edits.writeField(HEADING, heading)
      undo.noteChange()
    }
    vi.advanceTimersByTime(450)
    expect(undo.undoable.value).toBe(true)

    editor.stepUndo()
    expect(getAt(doc.page.value, HEADING)).toBe('Hello')
    expect(ui.status.value).toBe('Undone.')
    expect(undo.undoable.value).toBe(false)

    editor.stepRedo()
    expect(getAt(doc.page.value, HEADING)).toBe('One')
    expect(ui.status.value).toBe('Redone.')
  })

  it('touches no browser storage until there is a step to keep', () => {
    vi.useFakeTimers()
    const read = vi.fn(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage')
    Object.defineProperty(window, 'sessionStorage', { configurable: true, get: read })
    try {
      editor = loaded()
      expect(read).not.toHaveBeenCalled()
      editor.doc.projectId.value = 'project-1'
      editor.undo.noteChange()
      expect(read).toHaveBeenCalledTimes(1)
      // Blocked storage costs the reload, not the undo.
      editor.edits.writeField(HEADING, 'One')
      editor.stepUndo()
      expect(getAt(editor.doc.page.value, HEADING)).toBe('Hello')
      expect(read).toHaveBeenCalledTimes(1)
    } finally {
      if (original) Object.defineProperty(window, 'sessionStorage', original)
      else Reflect.deleteProperty(window, 'sessionStorage')
    }
  })

  it('keeps undo steps for the tab across a reload, and goes to any step', () => {
    vi.useFakeTimers()
    sessionStorage.clear()
    const open = () => {
      const next = loaded()
      next.doc.projectId.value = 'project-1'
      next.undo.noteChange()
      return next
    }
    editor = open()
    editor.edits.writeField(HEADING, 'One')
    editor.undo.noteChange()
    vi.advanceTimersByTime(450)
    editor.edits.writeField(HEADING, 'Two')
    editor.undo.noteChange()
    vi.advanceTimersByTime(450)
    expect(editor.undo.steps.value.steps).toHaveLength(3)
    editor.dispose()

    // A reload: the page comes back as saved ("Hello"), and the steps from before it are still there.
    editor = open()
    const { steps, current } = editor.undo.steps.value
    expect(steps.map((step) => getAt(JSON.parse(step.page), HEADING))).toEqual(['Hello', 'One', 'Two', 'Hello'])
    expect(current).toBe(3)
    editor.stepUndo()
    expect(getAt(editor.doc.page.value, HEADING)).toBe('Two')
    expect(editor.undo.goTo(1)).toBe(true)
    expect(getAt(editor.doc.page.value, HEADING)).toBe('One')
    expect(editor.undo.redoable.value).toBe(true)
    sessionStorage.clear()
  })

  it('backs out one layer per Escape: the dialog, then the confirm, then nothing', () => {
    editor = loaded()
    const { ui } = editor
    ui.dialog.value = { kind: 'changes' }
    ui.confirm.value = { id: 'hero', action: 'delete' }
    expect(ui.dismissDialog()).toBe(true)
    expect(ui.dialog.value).toBeNull()
    expect(ui.dismissDialog()).toBe(true)
    expect(ui.confirm.value).toBeNull()
    expect(ui.dismissDialog()).toBe(false)
    expect(ui.closePopovers()).toBe(false)
  })

  it('applies a link edit to the button record and closes the popover', () => {
    editor = loaded()
    const { doc, ui, edits, links } = editor
    edits.writeField('sections.0.props.cta', { label: 'Go', href: '/start' })
    links.open('sections.0.props.cta', { label: 'Go', href: '/start' }, new DOMRect(10, 20, 100, 30))
    expect(ui.linkEdit.value).toMatchObject({ top: 58, left: 10, newTab: false, button: true })

    links.update({ label: 'Start now', href: 'https://example.com' })
    links.apply()
    expect(getAt(doc.page.value, 'sections.0.props.cta')).toMatchObject({ label: 'Start now', href: 'https://example.com' })
    expect(ui.linkEdit.value).toBeNull()
    expect(ui.status.value).toBe('Link updated in the draft.')
  })
})

describe('an image replaced everywhere', () => {
  const from = 'src/assets/uploads/old.png'
  const to = 'src/assets/uploads/new.png'

  it('is followed by the open drafts, without losing an unsaved edit or making one', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 503 })),
    )
    const editor = createEditor()
    editor.doc.catalog.value = catalog
    const opened = page()
    if (opened.sections[0]) opened.sections[0].props.image = { src: from, alt: 'Old' }
    editor.doc.markSaved(opened, { ...site(), favicon: { src: from, alt: '' } })
    editor.edits.followReplacedImage(from, to)
    expect(getAt(editor.doc.page.peek(), 'sections.0.props.image.src')).toBe(to)
    expect(getAt(editor.doc.site.peek(), 'favicon.src')).toBe(to)
    expect(editor.doc.dirty.peek()).toBe(false)

    editor.edits.writeField(HEADING, 'Unsaved')
    editor.edits.followReplacedImage(to, from)
    expect(getAt(editor.doc.page.peek(), HEADING)).toBe('Unsaved')
    expect(getAt(editor.doc.page.peek(), 'sections.0.props.image.src')).toBe(from)
    expect(editor.doc.pageDirty.peek()).toBe(true)
    expect(editor.doc.siteDirty.peek()).toBe(false)
    vi.unstubAllGlobals()
  })

  it.each([
    ['goes with it', {}, ''],
    ['stays where a save needs one, as in the file', { altRequired: { hero: ['image'] } }, 'The old one'],
  ])('and the library’s alt text for the old one %s', (_name, demands, alt) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 503 })),
    )
    const editor = createEditor()
    editor.doc.catalog.value = { ...catalog, ...demands }
    editor.doc.images.value = [
      { filename: 'old.png', path: from, alt: 'The old one' },
      { filename: 'new.png', path: to },
    ]
    const opened = page()
    if (opened.sections[0]) opened.sections[0].props.image = { src: from, alt: 'The old one' }
    editor.doc.markSaved(opened, site())
    editor.edits.followReplacedImage(from, to)
    expect(getAt(editor.doc.page.peek(), 'sections.0.props.image')).toEqual({ src: to, alt })
    expect(editor.doc.dirty.peek()).toBe(false)
    vi.unstubAllGlobals()
  })
})
