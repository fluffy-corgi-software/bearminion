import { batch } from '@preact/signals'
import { replaceAsset } from '../../asset-paths.js'
import { clearField, editField, editMarks, getAt, isImageField, type PageDraft, type PendingEdit } from '../../draft.js'
import { type MarkPatch, renderMarkedHtml } from '../../marks.js'
import { isEditingText, marksAt } from '../dom.js'
import { isRecord } from '../shared.js'
import { type DocumentStore, isPagePath } from './document.js'
import { affectsSitePreview, type LivePreview } from './live-preview.js'

/**
 * Text with a `data-field` on the page is updated where it is while it is typed on the page. A value with no such
 * element (a video link, an `aria-label`, a section option), and any value typed in the sidebar, reaches the page
 * through a re-render.
 */
function shownInPlace(path: string): boolean {
  return document.querySelector(`[data-field="${CSS.escape(path)}"]`) !== null
}

/** Every change to the drafts goes through here, so each one also gets the preview it needs. */
export function createEdits(doc: DocumentStore, preview: LivePreview) {
  /** Edits made before the drafts finished loading. `load` applies them to what it reads. */
  let pending: PendingEdit[] = []

  function previewFor(path: string) {
    if (isPagePath(path)) preview.schedulePage()
    else if (affectsSitePreview(path)) preview.scheduleSite()
  }

  /**
   * Set a value, or remove the key when it is empty. A site value redraws the header or footer: an optional one (the
   * footer badge, text or legal line) adds or removes markup, which typing in place cannot do.
   */
  function writeOrClear(path: string, value: string) {
    const current = doc.docFor(path)
    if (!current) return
    doc.setDoc(path, value ? editField(current, path, value) : clearField(current, path))
    if (!isPagePath(path) && affectsSitePreview(path)) preview.scheduleSite()
  }

  /** `undefined` removes the value. */
  function writeField(path: string, value: unknown) {
    if (value === undefined) {
      writeOrClear(path, '')
      previewFor(path)
      return
    }
    // An emptied or newly filled optional field adds or removes markup, so the page re-renders.
    if (doc.isOptional(path)) {
      const before = getAt(doc.page.peek(), path)
      if (value === '' || before === undefined || before === '') window.setTimeout(preview.schedulePage, 0)
    }
    const current = doc.docFor(path)
    if (!current) {
      pending.push({ path, value })
      return
    }
    doc.setDoc(path, editField(current, path, value))
    // Text typed on the page is already there. The same text typed in the sidebar is not, so it re-renders too.
    if (isPagePath(path) ? isImageField(path) || !shownInPlace(path) || !isEditingText() : affectsSitePreview(path)) previewFor(path)
  }

  function updatePage(next: PageDraft, withPreview = false) {
    doc.page.value = next
    if (withPreview) preview.schedulePage()
  }

  /** Style [start, end) of a heading or the site name, from the page or the sidebar. */
  function applyMarksAt(path: string, patch: MarkPatch, start: number, end: number) {
    const current = doc.docFor(path)
    if (!current) return
    const next = editMarks(current, path, patch, start, end)
    const text = getAt(next, path)
    const node = document.querySelector(`[data-field="${CSS.escape(path)}"]`)
    if (node && typeof text === 'string') node.innerHTML = renderMarkedHtml(text, marksAt(next, path))
    if (isPagePath(path)) updatePage(next as PageDraft, true)
    else doc.setDoc(path, next)
  }

  /**
   * Swap the image at `path`, keeping alt, fit and position of the one being replaced. Every image the page and site
   * schemas hold is an `{ src, alt }` record, so an empty slot (or a bare path left by an older editor) gets one too.
   */
  function replaceImage(path: string, src: string) {
    const existing = getAt(doc.docFor(path), path)
    const kept = isRecord(existing) ? existing : {}
    writeField(path, { ...kept, src, alt: (typeof kept.alt === 'string' && kept.alt) || 'Image' })
    if (isPagePath(path)) preview.schedulePage()
  }

  /**
   * The server pointed every saved use of the image `from` at `to`. The open drafts follow, and so does what they are
   * compared with: no edit of theirs is lost, none is made, and the next save does not bring the old image back.
   */
  function followReplacedImage(from: string, to: string) {
    const page = doc.page.peek()
    const site = doc.site.peek()
    const nextPage = replaceAsset(page, from, to)
    const nextSite = replaceAsset(site, from, to)
    batch(() => {
      doc.page.value = nextPage
      doc.site.value = nextSite
      for (const saved of [doc.savedPageJson, doc.savedSiteJson])
        saved.value = saved.peek().replaceAll(JSON.stringify(from), JSON.stringify(to))
    })
    if (nextPage !== page) preview.schedulePage()
    if (nextSite !== site) preview.scheduleSite()
  }

  function takePending(): PendingEdit[] {
    const taken = pending
    pending = []
    return taken
  }

  function returnPending(edits: PendingEdit[]) {
    pending = [...edits, ...pending]
  }

  return { writeField, writeOrClear, updatePage, applyMarksAt, replaceImage, followReplacedImage, takePending, returnPending }
}

export type Edits = ReturnType<typeof createEdits>
