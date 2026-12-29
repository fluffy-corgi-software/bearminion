import { batch } from '@preact/signals'
import { applyPendingEdits, type PageDraft, slugFromPath } from '../../draft.js'
import { reloadDecision } from '../../draft-store.js'
import { setSlashPolicy } from '../../public-path.js'
import type { ContentTypeInfo, EntryListItem, TaxonomyInfo, TermInfo, UnpublishedSingles } from '../../api-types.js'
import {
  currentLocale,
  getAccount,
  getCatalog,
  getDocumentAt,
  getEntries,
  getGit,
  getImages,
  getPages,
  getSite,
  getTaxonomies,
  getTerms,
  getTypes,
  saveDraft,
  setRequestLocale,
  signedOutHref,
  signOut as endHostedSession,
} from '../api-client.js'
import { setUploadRules } from '../prepare-image.js'
import type { PageSummary, SiteDraft } from '../types.js'
import { type DocumentStore, pruneDraft } from './document.js'
import type { Edits } from './edits.js'
import type { LocalDrafts } from './local-drafts.js'
import { issueLine, SAVE_TOAST, type UiState } from './ui.js'

/** How long a save waits for the first load before giving up. */
const READY_TIMEOUT_MS = 8000
/** Astro reloads once its content loader has refreshed (about a second on a slow machine), so give it room. */
const RELOAD_WAIT_MS = 2500
/** After a list action's first reload, more may follow (one per file written): they are taken this long after it. */
const LIST_RELOAD_SETTLE_MS = 400

export type SaveOutcome = 'saved' | 'clean' | 'failed'

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

/** `/blog/` and `/blog` are one address. */
function normalizePathname(pathname: string): string {
  return (pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname) || '/'
}

/** How the list shows what a type is sorted by: a date, a number or a word as it is. */
function sortText(value: unknown): string | undefined {
  if (typeof value === 'string' && value !== '') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return undefined
}

/**
 * The documents of the declared content types, as the editor lists and links them: each single, each type's listing
 * page, and each entry in the type's own order.
 */
export function typeDocuments(
  types: readonly ContentTypeInfo[],
  entries: Readonly<Record<string, readonly EntryListItem[]>>,
  singles: UnpublishedSingles = {},
): PageSummary[] {
  const documents: PageSummary[] = []
  for (const type of types) {
    if (type.builtIn) continue
    if (type.kind === 'single') {
      documents.push({
        slug: type.path.slice(1),
        title: type.label,
        file: `${type.id}.json`,
        type: type.id,
        path: type.path,
        fixed: 'single',
        ...(singles[type.id] === 'draft' ? { draft: true } : {}),
        ...(singles[type.id] === 'missing' ? { missing: true } : {}),
      })
      continue
    }
    if (type.listing) {
      documents.push({
        slug: type.listing.slug,
        title: `${type.label}: listing page`,
        file: '_listing.json',
        type: type.id,
        path: type.listing.path,
        fixed: 'listing',
      })
    }
    for (const entry of entries[type.id] ?? []) {
      const sortValue = sortText(entry.sortValue)
      documents.push({
        slug: entry.slug,
        title: entry.title,
        file: entry.file,
        anchors: entry.anchors,
        type: type.id,
        path: entry.path,
        ...(sortValue === undefined ? {} : { sortValue }),
        ...(entry.draft ? { draft: true } : {}),
        ...(entry.noindex ? { noindex: true } : {}),
        ...(entry.updatedAt ? { updatedAt: entry.updatedAt } : {}),
        ...(entry.translations ? { translations: entry.translations } : {}),
      })
    }
  }
  return documents
}

/** The locale an address is in: the other locale whose prefix it starts with, or null for the default. */
export function localeOfPath(locales: { default: string; list: readonly string[] } | undefined, pathname: string): string | null {
  if (!locales) return null
  const found = locales.list.find((code) => code !== locales.default && (pathname === `/${code}` || pathname.startsWith(`/${code}/`)))
  return found ?? null
}

/** The entries of each declared type and the terms of each taxonomy. `complete` is false when one could not be read. */
async function readLists(types: readonly ContentTypeInfo[], taxonomies: readonly TaxonomyInfo[]) {
  const declared = types.filter((type) => type.kind === 'multi' && !type.builtIn)
  const [entryLists, termLists] = await Promise.all([
    Promise.all(declared.map((type) => getEntries(type.id))),
    Promise.all(taxonomies.map((taxonomy) => getTerms(taxonomy.id))),
  ])
  const entries: Record<string, EntryListItem[]> = {}
  const terms: Record<string, TermInfo[]> = {}
  declared.forEach((type, index) => {
    const list = entryLists[index]
    if (list?.ok) entries[type.id] = list.value.entries
  })
  taxonomies.forEach((taxonomy, index) => {
    const list = termLists[index]
    if (list?.ok) terms[taxonomy.id] = list.value.terms
  })
  return { entries, terms, complete: [...entryLists, ...termLists].every((list) => list.ok) }
}

/** Where the session keeps the last content model it loaded, per tab. */
const MODEL_KEY = 'bearminion:model'

/** Loading, saving, and leaving the page: the editor's conversation with the dev server and the browser. */
export function createSession(doc: DocumentStore, ui: UiState, edits: Edits, drafts: LocalDrafts, devServer = true) {
  let ready = false
  let markReady: () => void = () => {}
  const loaded = new Promise<void>((resolve) => {
    markReady = resolve
  })
  /** Set once the editor gave up the page (discard and go), so nothing persists or prompts on the way out. */
  let leaving = false
  /** The open document is being deleted: a content reload waits for the outcome. */
  let deletingOpen = false
  /** List actions running (duplicate, publish, delete another document): the reloads their writes set off are theirs. */
  let listWrites = 0
  let listReloadSeen = false
  let listReloadArrived: (() => void) | null = null
  let loadSeq = 0
  let listSeq = 0
  let saveInFlight = false
  /** A content reload arrived during a save. It runs once the save settles. */
  let reloadQueued = false
  let reloadArrived: (() => void) | null = null
  /** `location.reload`, unless a test hands in its own. */
  let nativeReload: () => void = () => location.reload()

  /** Set once the editor has worked out which language the address is in. */
  let localeKnown = false

  /** Load the document at the current address, with everything the editor shows beside it. */
  async function load() {
    const seq = ++loadSeq
    if (!localeKnown) {
      // The address says the language: `/de/...` edits the German documents, everything else the default's.
      const first = await getCatalog()
      if (seq !== loadSeq) return
      setRequestLocale(first.ok ? localeOfPath(first.value.locales, normalizePathname(location.pathname)) : null)
      localeKnown = true
    }
    const [schemaRes, siteRes, listRes, imageRes, openedRes, typesRes, taxonomiesRes] = await Promise.all([
      getCatalog(),
      getSite(),
      getPages(),
      getImages(),
      getDocumentAt(location.pathname),
      getTypes(),
      getTaxonomies(),
    ])
    if (seq !== loadSeq) return
    const types = typesRes.ok ? typesRes.value.types : []
    // An API from before taxonomies answers 404: no taxonomies, nothing to pick.
    const taxonomies = taxonomiesRes.ok ? taxonomiesRes.value.taxonomies : []
    const { entries, terms } = await readLists(types, taxonomies)
    if (seq !== loadSeq) return
    const opened = openedRes.ok ? openedRes.value : null
    const slug = opened?.slug ?? slugFromPath(location.pathname)
    // A listing page's document has no slug of its own. The draft carries the listing's, so it reads like any page.
    const pageRes: { ok: true; value: PageDraft } | { ok: false } = opened
      ? {
          ok: true,
          value: opened.kind === 'listing' || opened.kind === 'archive' ? { ...opened.document, slug } : opened.document,
        }
      : { ok: false }
    const queued = edits.takePending()
    const flushed = applyPendingEdits(pageRes.ok ? pageRes.value : null, siteRes.ok ? siteRes.value : null, queued)
    edits.returnPending(flushed.pending)
    const nextPage = flushed.page as PageDraft | null
    const nextSite = flushed.site as SiteDraft | null
    const savedPageJson = pageRes.ok ? JSON.stringify(pageRes.value) : ''
    const savedSiteJson = siteRes.ok ? JSON.stringify(siteRes.value) : doc.savedSiteJson.peek()
    batch(() => {
      if (schemaRes.ok) {
        doc.catalog.value = schemaRes.value
        // Addresses the editor shows (lists, search previews) take the form the site publishes.
        setSlashPolicy(schemaRes.value.slashPolicy ?? 'always')
        const { projectId } = schemaRes.value
        // Drafts kept in the browser are per language: the German About page is not the English one.
        const locale = currentLocale()
        if (typeof projectId === 'string' && projectId !== '') doc.projectId.value = locale === null ? projectId : `${projectId}~${locale}`
      }
      doc.ref.value = opened
        ? { type: opened.type, kind: opened.kind, ...(opened.taxonomy ? { taxonomy: opened.taxonomy } : {}) }
        : { type: 'pages', kind: 'entry' }
      doc.savedSlug.value = slug
      doc.types.value = types
      doc.taxonomies.value = taxonomies
      doc.terms.value = terms
      doc.newTerms.value = {}
      if (listRes.ok) doc.pages.value = [...listRes.value.pages, ...typeDocuments(types, entries, listRes.value.singles)]
      if (imageRes.ok) {
        doc.images.value = imageRes.value.images
        if (imageRes.value.limits) setUploadRules(imageRes.value.limits)
      }
      if (nextSite) {
        doc.site.value = nextSite
        doc.savedSiteJson.value = savedSiteJson
      }
      doc.page.value = nextPage
      doc.redirectOld.value = true
      doc.savedPageJson.value = nextPage ? savedPageJson : ''
      // 404: nothing at this address is a document. Anything else is a document the editor could not get.
      const failed = !openedRes.ok && openedRes.status !== 404 ? openedRes : null
      ui.loadError.value = failed?.message ?? null
      if (failed) {
        ui.toasts.error('This page could not be loaded.', {
          key: 'load',
          lines: [failed.message, ...failed.issues.filter((issue) => issue.message !== failed.message).map(issueLine)],
        })
      } else ui.toasts.dismissKey('load')
      if (nextPage) {
        ui.selectedId.value = nextPage.sections[0]?.id ?? null
        ui.status.value = 'Edits stay in the browser until you save.'
      } else if (failed) {
        ui.status.value = 'This page could not be loaded. Site settings are still editable.'
      } else {
        ui.status.value = 'This route is not a content page. Site settings are still editable.'
      }
      ui.draftOffer.value = queued.length > 0 ? null : drafts.readOffer(doc.draftId.peek(), nextPage ? savedPageJson : '', savedSiteJson)
      if (drafts.foreignSave(doc.draftId.peek())) ui.toasts.warning('Another tab saved this page.', { key: 'foreign-save' })
    })
    if (typesRes.ok) rememberModel(types, taxonomies)
    ready = true
    ui.loaded.value = true
    markReady()
    document.documentElement.setAttribute('data-bearminion-ready', '')
  }

  /**
   * Read the lists again after an entry was created, deleted or published from one of them: the pages, the entries of
   * each type and the terms with how often they are used. The open document and its unsaved edits are left alone.
   */
  async function refreshLists() {
    if (!ready) return load()
    const seq = ++listSeq
    const loadAtStart = loadSeq
    const types = doc.types.peek()
    const [pages, lists] = await Promise.all([getPages(), readLists(types, doc.taxonomies.peek())])
    if (seq !== listSeq || loadAtStart !== loadSeq) return
    if (!pages.ok || !lists.complete) {
      ui.toasts.warning('The list could not be read again.', {
        key: 'lists',
        lines: ['It may not show your last change. Reload the page to see it.'],
      })
      return
    }
    batch(() => {
      doc.pages.value = [...pages.value.pages, ...typeDocuments(types, lists.entries, pages.value.singles)]
      doc.terms.value = lists.terms
      ui.toasts.dismissKey('lists')
    })
  }

  /** Load the page at the current URL. */
  function start() {
    doc.savedSlug.value = slugFromPath(location.pathname)
    rememberedModel()
    void load()
    // Online, the navigation shows who is signed in, with Sign out. The dev server has no sign-in.
    if (!devServer)
      void getAccount().then((account) => {
        ui.account.value = account
      })
  }

  /**
   * Ends the hosted session (the server clears the cookie and revokes the GitHub token), then opens the signed-out page.
   * A reload would not do: the page asks for sign-in, and GitHub, still signed in with the app authorized, answers
   * at once with a new session. Unsaved edits are not kept; the caller asks first.
   */
  async function signOut(): Promise<void> {
    if (!(await endHostedSession())) {
      ui.toasts.error('Could not sign out.', { key: 'sign-out', lines: ['The server did not answer. Try again.'] })
      return
    }
    drafts.dropStored()
    leaving = true
    navigate(signedOutHref(`${location.pathname}${location.search}`))
  }

  /**
   * The types and taxonomies the last load in this tab found. A save in hosted mode reloads the page, and the API can
   * take seconds to answer: until it does, the sidebar keeps its Blog and Taxonomies links instead of losing them.
   */
  function rememberedModel() {
    try {
      const stored = JSON.parse(sessionStorage.getItem(MODEL_KEY) ?? 'null') as { types?: unknown; taxonomies?: unknown } | null
      if (!stored || !Array.isArray(stored.types) || !Array.isArray(stored.taxonomies)) return
      batch(() => {
        doc.types.value = stored.types as typeof doc.types.value
        doc.taxonomies.value = stored.taxonomies as typeof doc.taxonomies.value
      })
    } catch {
      // No storage, or something unreadable in it: the sidebar fills in when the load does.
    }
  }

  function rememberModel(types: unknown, taxonomies: unknown) {
    try {
      sessionStorage.setItem(MODEL_KEY, JSON.stringify({ types, taxonomies }))
    } catch {
      // Storage full or blocked: the next reload simply waits for the API.
    }
  }

  async function untilReady(): Promise<boolean> {
    if (ready) return true
    return Promise.race([loaded.then(() => true), delay(READY_TIMEOUT_MS).then(() => false)])
  }

  async function writeDraft(currentPage: PageDraft | null, currentSite: SiteDraft | null): Promise<SaveOutcome> {
    const from = doc.savedSlug.peek()
    const { type, kind } = doc.ref.peek()
    if (currentPage && kind !== 'entry' && currentPage.slug !== from) {
      ui.fail('Could not change the address.', [{ path: 'slug', message: 'This document has a fixed address, set in the content model.' }])
      return 'failed'
    }
    if (currentPage && type === 'pages' && currentPage.slug !== from && from === 'index') {
      ui.fail('Could not rename the home page.', [{ path: 'slug', message: 'The home page is served at / and keeps the slug index.' }])
      return 'failed'
    }
    if (currentPage) drafts.publishSaved('page')
    if (currentSite) drafts.publishSaved('site')
    // One request: the server validates the page and the site, then writes them (and any rename) together.
    const result = await saveDraft({
      page: currentPage ? pagePayload(pruneDraft(currentPage, doc.catalog.peek()?.optionalContent), from) : undefined,
      site: currentSite ?? undefined,
    })
    if (!result.ok) {
      if (currentPage) drafts.retractSaved('page')
      if (currentSite) drafts.retractSaved('site')
      ui.fail('Save failed validation.', result.issues)
      return 'failed'
    }
    const saved = result.value
    // The server answers a listing page as it is stored, without the slug the draft carries.
    const savedPage = saved.page ? (kind === 'listing' || kind === 'archive' ? { ...saved.page, slug: from } : saved.page) : null
    if (savedPage && savedPage.slug !== from) {
      doc.savedSlug.value = savedPage.slug
      drafts.publishSaved('page')
    }
    const created = Object.keys(doc.newTerms.peek())
    if (created.length > 0) {
      doc.newTerms.value = {}
      // The new terms are files now: list them with the rest, counted.
      void Promise.all(created.map((id) => getTerms(id))).then((lists) => {
        const next = { ...doc.terms.peek() }
        created.forEach((id, index) => {
          const listed = lists[index]
          if (listed?.ok) next[id] = listed.value.terms
        })
        doc.terms.value = next
      })
    }
    batch(() => {
      doc.markSaved(savedPage, saved.site ?? null)
      ui.draftOffer.value = null
      if (ui.dialog.peek()?.kind === 'changes') ui.dialog.value = null
      ui.status.value = 'Saved. The page reloads from disk.'
      ui.toasts.dismissKey(SAVE_TOAST)
    })
    return 'saved'
  }

  /** The open document as `/save` takes it: an entry with the slug it is stored under, a single, or a listing page. */
  function pagePayload(document: PageDraft, from: string) {
    const { type, kind, taxonomy } = doc.ref.peek()
    if (kind === 'single') return { type, document }
    if (kind === 'archive' && taxonomy) {
      const { slug: _term, ...template } = document
      return { archive: taxonomy, document: template as PageDraft }
    }
    if (kind === 'listing') {
      const { slug: _address, ...listing } = document
      return { type, listing: true, document: listing as PageDraft }
    }
    // Tags typed into the pickers go with the entry; the server writes those the entry still names.
    const newTerms = Object.entries(doc.newTerms.peek()).flatMap(([taxonomy, list]) =>
      list.map((term) => ({ taxonomy, slug: term.slug, title: term.title })),
    )
    const pending = {
      ...(newTerms.length > 0 ? { newTerms } : {}),
      ...(document.slug !== from && doc.redirectOld.peek() ? { redirect: true } : {}),
    }
    return type === 'pages' ? { from, document, ...pending } : { type, from, document, ...pending }
  }

  async function save(): Promise<SaveOutcome> {
    if (!(await untilReady())) {
      batch(() => {
        ui.status.value = 'Still loading the page.'
        ui.open.value = true
      })
      return 'failed'
    }
    ui.issues.value = []
    const pageDirty = doc.pageDirty.peek()
    const siteDirty = doc.siteDirty.peek()
    if (!pageDirty && !siteDirty) {
      ui.status.value = 'Nothing to save.'
      return 'clean'
    }
    saveInFlight = true
    try {
      return await writeDraft(pageDirty ? doc.page.peek() : null, siteDirty ? doc.site.peek() : null)
    } finally {
      saveInFlight = false
    }
  }

  function waitForContentReload(): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = window.setTimeout(() => {
        reloadArrived = null
        resolve()
      }, RELOAD_WAIT_MS)
      reloadArrived = () => {
        window.clearTimeout(timer)
        reloadArrived = null
        resolve()
      }
    })
  }

  /** Save, then go to `href`, or reload in place once Astro has picked up the new content. */
  async function saveAndGo(href: string | null) {
    // A second Save (or ⌘S) while one is running would only queue a second write and a second reload.
    if (ui.saveStage.peek() !== 'idle') return
    // A screen's own file first (a term, on its screen or on its archive's Page tab), then the page and site drafts.
    const screen = ui.screenSave.peek()
    if (screen?.dirty) {
      ui.saveStage.value = 'saving'
      // The term's write makes the dev server reload: that waits until the drafts are written too.
      saveInFlight = true
      try {
        await screen.save()
      } finally {
        saveInFlight = false
        ui.saveStage.value = 'idle'
      }
      if (ui.screenSave.peek()?.dirty) return
      if (!doc.dirty.peek()) {
        if (href) location.assign(href)
        else if (reloadQueued) {
          reloadQueued = false
          nativeReload()
        }
        return
      }
    }
    ui.saveStage.value = 'saving'
    const outcome = await save()
    if (outcome !== 'saved') {
      ui.saveStage.value = 'idle'
      reloadQueued = false
      return
    }
    // The page unloads when the reload comes. If it never does, do not leave Save stuck.
    ui.saveStage.value = 'reloading'
    window.setTimeout(() => {
      if (ui.saveStage.peek() === 'reloading') ui.saveStage.value = 'idle'
    }, RELOAD_WAIT_MS + 4000)
    if (href) {
      reloadQueued = false
      location.assign(href)
      return
    }
    const address = doc.href.peek()
    if (address !== null && normalizePathname(location.pathname) !== address) {
      // The document moved (a rename), so its old URL no longer exists.
      reloadQueued = false
      location.assign(address)
      return
    }
    // Online nobody announces the new content: the save's answer means it is committed.
    if (devServer && !reloadQueued) await waitForContentReload()
    reloadQueued = false
    nativeReload()
  }

  function navigate(href: string | null) {
    if (href) location.assign(href)
    else nativeReload()
  }

  /** Leaving the page: go at once when clean, wait for a running save, otherwise ask. */
  function requestLeave(href: string | null) {
    const decision = reloadDecision({ dirty: doc.dirty.peek() || ui.screenSave.peek()?.dirty === true, saveInFlight })
    if (decision === 'defer') {
      reloadQueued = true
      return
    }
    if (decision === 'reload') {
      navigate(href)
      return
    }
    batch(() => {
      ui.dialog.value = { kind: 'leave', href }
      ui.open.value = true
    })
  }

  /** Astro or Vite wants to reload the page, usually because content on disk changed. */
  function onContentReload() {
    // A screen with unsaved changes of its own (a term): its Save writes a file, and that write's reload comes then.
    if (ui.screenSave.peek()?.dirty) {
      reloadQueued = true
      return
    }
    if (saveInFlight || deletingOpen) {
      reloadQueued = true
      return
    }
    if (listWrites > 0) {
      listReloadSeen = true
      listReloadArrived?.()
      return
    }
    if (reloadArrived) {
      reloadArrived()
      return
    }
    requestLeave(null)
  }

  function discardAndGo(href: string | null) {
    drafts.dropStored()
    leaving = true
    navigate(href)
  }

  /**
   * Deletes the open document with `run`, which says whether it went. Then the editor goes to `href` without asking about
   * unsaved edits, which the delete dialog said are lost. The reload the delete sets off waits until it is known.
   */
  async function deleteOpen(run: () => Promise<boolean>, href: string): Promise<boolean> {
    deletingOpen = true
    let deleted = false
    try {
      deleted = await run()
    } finally {
      deletingOpen = false
    }
    if (deleted) {
      reloadQueued = false
      discardAndGo(href)
    } else if (reloadQueued) {
      reloadQueued = false
      requestLeave(null)
    }
    return deleted
  }

  /**
   * Runs a list action that writes other documents, then reads the lists again. The dev server reloads the page for
   * each file written: with unsaved edits that asked to leave after every action, and a reload in the middle of
   * deleting several entries stopped the rest. Those reloads are held until the action is done; then a clean editor
   * reloads once, so the page shows the change, and one with unsaved edits stays and keeps them. True when it reloads.
   */
  async function writeLists(run: () => Promise<void>): Promise<boolean> {
    if (listWrites === 0) listReloadSeen = false
    listWrites += 1
    try {
      await run()
      await refreshLists()
      if (devServer && !listReloadSeen) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(() => {
            listReloadArrived = null
            resolve()
          }, RELOAD_WAIT_MS)
          listReloadArrived = () => {
            window.clearTimeout(timer)
            listReloadArrived = null
            resolve()
          }
        })
      }
      if (devServer && listReloadSeen) await new Promise<void>((resolve) => window.setTimeout(resolve, LIST_RELOAD_SETTLE_MS))
    } finally {
      listWrites -= 1
    }
    if (listWrites > 0 || !listReloadSeen || leaving) return false
    listReloadSeen = false
    if (doc.dirty.peek() || ui.screenSave.peek()?.dirty === true) return false
    nativeReload()
    return true
  }

  async function loadGit() {
    const result = await getGit()
    ui.gitState.value = result.ok ? result.value : null
  }

  return {
    start,
    load,
    refreshLists,
    save,
    saveAndGo,
    requestLeave,
    onContentReload,
    writeLists,
    signOut,
    discardAndGo,
    deleteOpen,
    loadGit,
    /** Autosave and the leave prompt apply only while the editor owns the page. */
    isActive: () => ready && !leaving,
    isLeaving: () => leaving,
    setNativeReload: (reload: () => void) => {
      nativeReload = reload
    },
  }
}

export type Session = ReturnType<typeof createSession>
