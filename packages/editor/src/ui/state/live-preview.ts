import { getAt, type PageDraft } from '../../draft.js'
import { previewPage, previewSite } from '../api-client.js'
import { announcePreview, isEditingText, swapOrganism } from '../dom.js'
import { destroyRichEditors } from '../rich-editor.js'
import { type DocumentStore, pruneDraft } from './document.js'

const PAGE_DEBOUNCE_MS = 160
const SITE_DEBOUNCE_MS = 200

/** Site edits that change the header or footer markup. Text typed on the page itself is skipped at render time. */
const SITE_PREVIEW_PATH =
  /^(name|nameMarks|brandLogo|header\.(variant|tone|sticky|fullscreenMenu|actions|links)|footer\.(variant|tone|columns|text|legal|badge|poweredBy))(\.|$)/

export function affectsSitePreview(path: string): boolean {
  return SITE_PREVIEW_PATH.test(path)
}

/** What identifies a script: its URL, or its text when it is inline. */
function scriptKey(script: HTMLScriptElement): string {
  return script.src || `inline:${script.textContent ?? ''}`
}

export function scriptsOnPage(): Set<string> {
  return new Set(Array.from(document.scripts, scriptKey))
}

/**
 * Scripts set through `innerHTML` never run. A section type that was not on the page until now (one just added, or
 * a field that now renders a component) brings scripts the page has not loaded, so those are added again as live
 * elements. Scripts the page already ran are left alone: their code listens for `bearminion:preview` instead.
 */
export function runNewScripts(root: Element, ran: Set<string>) {
  for (const inert of root.querySelectorAll('script')) {
    const key = scriptKey(inert)
    if (ran.has(key)) continue
    ran.add(key)
    const live = document.createElement('script')
    for (const { name, value } of inert.attributes) live.setAttribute(name, value)
    live.textContent = inert.textContent
    inert.replaceWith(live)
  }
}

/**
 * Puts freshly drawn sections on the page. The preview draws sections only, so what the theme draws around them stays:
 * a listing's or an archive's list and page numbers (`keepList`) before them, an entry's header before them and its
 * links to the previous and next entries after them. A theme without the starter's markers gets the whole main redrawn.
 */
export function replaceSections(main: Element, html: string, keepList: boolean) {
  const list = keepList ? main.querySelector(':scope > [data-entry-list]') : null
  const before = list
    ? list.nextElementSibling?.matches('[data-pagination]')
      ? list.nextElementSibling
      : list
    : main.querySelector(':scope > [data-entry-header]')
  const after = keepList ? null : main.querySelector(':scope > [data-entry-nav]')
  if (!before && !after) {
    main.innerHTML = html
    return
  }
  const first = before ? before.nextSibling : main.firstChild
  for (let node = first; node && node !== after; ) {
    const next = node.nextSibling
    node.remove()
    node = next
  }
  if (before) before.insertAdjacentHTML('afterend', html)
  else after?.insertAdjacentHTML('beforebegin', html)
}

/**
 * Re-renders the page's sections, header and footer on the dev server from the draft, without saving.
 * `onRendered` runs after new markup is in, so the overlay can re-measure.
 */
export function createLivePreview(doc: DocumentStore, onRendered: () => void) {
  let pageTimer: number | null = null
  let siteTimer: number | null = null
  /** Only the newest page render is applied; a slow earlier response is dropped. */
  let pageSeq = 0

  async function renderPage(draft: PageDraft) {
    const seq = ++pageSeq
    const site = doc.site.peek()
    const motion = site ? getAt(site, 'theme.motion') !== false : true
    // A listing page's draft carries its address as a slug, so it is checked as a page; everything else as its own type.
    const { type, kind } = doc.ref.peek()
    const result = await previewPage(
      pruneDraft(draft, doc.catalog.peek()?.optionalContent),
      motion,
      kind === 'listing' || kind === 'archive' ? undefined : type,
    )
    if (seq !== pageSeq || !result.ok || typeof result.value.html !== 'string') return
    const main = document.querySelector('main#content')
    if (!main) return
    destroyRichEditors()
    const ran = scriptsOnPage()
    replaceSections(main, result.value.html, kind === 'listing' || kind === 'archive')
    runNewScripts(main, ran)
    announcePreview()
    onRendered()
  }

  async function renderSite() {
    const site = doc.site.peek()
    if (!site) return
    const result = await previewSite(site, window.location.pathname)
    if (!result.ok) return
    const { header, footer } = result.value
    if (typeof header === 'string') swapOrganism('header', header)
    if (typeof footer === 'string') swapOrganism('footer', footer)
    announcePreview()
    onRendered()
  }

  function schedulePage() {
    if (pageTimer !== null) window.clearTimeout(pageTimer)
    pageTimer = window.setTimeout(() => {
      pageTimer = null
      const draft = doc.page.peek()
      if (draft) void renderPage(draft)
    }, PAGE_DEBOUNCE_MS)
  }

  /** Header and footer re-render for layout and brand edits made in the sidebar. Text typed on the page is left alone. */
  function scheduleSite() {
    if (siteTimer !== null) window.clearTimeout(siteTimer)
    siteTimer = window.setTimeout(() => {
      siteTimer = null
      // Typing on the page already shows the text. Swapping the element under the caret would lose it.
      if (isEditingText()) return
      void renderSite()
    }, SITE_DEBOUNCE_MS)
  }

  function dispose() {
    if (pageTimer !== null) window.clearTimeout(pageTimer)
    if (siteTimer !== null) window.clearTimeout(siteTimer)
    pageTimer = null
    siteTimer = null
  }

  return { renderPage, schedulePage, scheduleSite, dispose }
}

export type LivePreview = ReturnType<typeof createLivePreview>
