/**
 * The editor shell's geometry and the pure logic its screens run on: the left navigation, the top bar, the inspector,
 * the canvas the page is framed in, and the content listings. No DOM here, so all of it is tested without a browser.
 */
import { DEFAULT_REDIRECT_STATUS, type RedirectStatus } from './redirects.js'
import { formatJsonLd, jsonLdWarnings, parseJsonLdInput, type JsonLdBlock } from './json-ld.js'

export const NAV_OPEN_WIDTH = 248
/** A column of squares as wide as the top bar is high. */
export const NAV_RAIL_WIDTH = 56
export const TOP_BAR_HEIGHT = 56
/** In preview the bar only switches the width and leaves, so it gives the page the rest. `.bm-topbar-preview` has the same height. */
export const PREVIEW_BAR_HEIGHT = 40

export const INSPECTOR_DEFAULT = 352
export const INSPECTOR_MIN = 280
export const INSPECTOR_MAX = 560
/** Arrow keys on the inspector's edge move it this far. */
export const INSPECTOR_KEY_STEP = 16

/** Below this window width the inspector starts closed, and closes itself once when the window shrinks past it. */
export const INSPECTOR_CLOSE_BELOW = 1100

/** Device frames. Desktop is the page itself, at the canvas width. */
export type Viewport = 'desktop' | 'tablet' | 'mobile'
export const DEVICE_WIDTHS: Record<Exclude<Viewport, 'desktop'>, number> = { tablet: 820, mobile: 390 }

/** Whether the left navigation is open ('1') or a rail ('0'). Kept across visits. */
export const NAV_OPEN_KEY = 'bearminion:shell-nav-open'
export const INSPECTOR_WIDTH_KEY = 'bearminion:inspector-width'
/** Whether the inspector is open, kept for the browser session so a reload after a save looks the same. */
export const INSPECTOR_OPEN_KEY = 'bearminion:inspector-open'
/** The full-screen view that was up, so a reload after a save (which reloads the page) comes back to it. */
export const VIEW_KEY = 'bearminion:shell-view'

/** Settings screens. Most cover the canvas; the `SIDE_VIEWS` among them open beside it. */
export const SETTINGS_VIEWS = ['navigation', 'footer', 'site', 'design', 'seo'] as const
export type SettingsView = (typeof SETTINGS_VIEWS)[number]

/**
 * Settings that open in the right-hand sidebar, in place of the inspector, with the page still on the canvas: their
 * controls change what the header, the footer, the colours and the page show, so the result stays in view while they are edited.
 */
export const SIDE_VIEWS = ['navigation', 'footer', 'site', 'design'] as const satisfies readonly SettingsView[]
export type SideView = (typeof SIDE_VIEWS)[number]

export function isSideView(view: string): view is SideView {
  return (SIDE_VIEWS as readonly string[]).includes(view)
}

/** The page is on the canvas: no view, or a settings sidebar beside it. */
export function showsPage(view: string): boolean {
  return view === 'canvas' || isSideView(view)
}

/** A screen that edits the site's files through Save although it covers the page. The others write what they change themselves. */
export function savesFromTopBar(view: string): boolean {
  return showsPage(view) || view === 'seo'
}

/** Where the document stands in its undo steps: 3 of 4 is three steps to undo and one to redo. 0 of 0 before the first edit. */
export function undoPosition({ steps, current }: { steps: readonly unknown[]; current: number }): { step: number; of: number } {
  return { step: Math.max(0, current), of: Math.max(0, steps.length - 1) }
}

/**
 * What covers the canvas: nothing (`canvas`), the Media library, the commit history, the redirects, a settings screen, or the listing of a content type
 * (`listing:pages`, `listing:blog`).
 */
export type View = 'canvas' | 'media' | 'history' | 'redirects' | 'status' | SettingsView | `listing:${string}` | `taxonomy:${string}`

export function listingView(type: string): View {
  return `listing:${type}`
}

/** A taxonomy's terms, or with `term` one term's screen: its slug, or `NEW_TERM` for a term not saved yet. */
export function taxonomyView(taxonomy: string, term?: string): View {
  return term === undefined ? `taxonomy:${taxonomy}` : `taxonomy:${taxonomy}/${term}`
}

/** The `term` of {@link taxonomyView} for New term: `+` is never a slug. */
export const NEW_TERM = '+'

/** The taxonomy a terms view (or a term's screen) shows, or null when the view is not one. */
export function taxonomyOf(view: View): string | null {
  return view.startsWith('taxonomy:') ? (view.slice('taxonomy:'.length).split('/')[0] ?? null) : null
}

/** The term a term's screen shows (`NEW_TERM` for a new one), or null on a taxonomy's list and every other view. */
export function termOf(view: View): string | null {
  if (!view.startsWith('taxonomy:')) return null
  return view.slice('taxonomy:'.length).split('/')[1] ?? null
}

/** The navigation item a view belongs to: a term's screen belongs to its taxonomy. */
export function baseView(view: View): View {
  const taxonomy = taxonomyOf(view)
  return taxonomy === null ? view : taxonomyView(taxonomy)
}

/** The content type a listing view shows, or null when the view is not a listing. */
export function listingType(view: View): string | null {
  return view.startsWith('listing:') ? view.slice('listing:'.length) : null
}

/** A view read back from storage, or `canvas` when it is not one. */
export function parseView(value: string | null): View {
  if (value === null) return 'canvas'
  if (value === 'canvas' || value === 'media' || value === 'history' || value === 'redirects' || value === 'status') return value
  if ((SETTINGS_VIEWS as readonly string[]).includes(value)) return value as SettingsView
  if (/^(?:listing|taxonomy):[a-z0-9][a-z0-9-]*$/.test(value)) return value as View
  if (/^taxonomy:[a-z0-9][a-z0-9-]*\/(?:[a-z0-9][a-z0-9-]*|\+)$/.test(value)) return value as View
  return 'canvas'
}

export function clampInspectorWidth(width: number): number {
  const value = Number.isFinite(width) ? Math.round(width) : INSPECTOR_DEFAULT
  return Math.min(INSPECTOR_MAX, Math.max(INSPECTOR_MIN, value))
}

export interface CanvasInput {
  windowWidth: number
  windowHeight: number
  /** The navigation is hidden in preview. */
  nav: 'open' | 'rail' | 'hidden'
  /** Inspector width, or 0 when it is closed or hidden. */
  inspector: number
}

export interface CanvasRect {
  top: number
  left: number
  width: number
  height: number
}

/** Where the page sits: below the top bar, between the navigation and the inspector. */
export function canvasRect({ windowWidth, windowHeight, nav, inspector }: CanvasInput): CanvasRect {
  const left = nav === 'open' ? NAV_OPEN_WIDTH : nav === 'rail' ? NAV_RAIL_WIDTH : 0
  const top = nav === 'hidden' ? PREVIEW_BAR_HEIGHT : TOP_BAR_HEIGHT
  return {
    top,
    left,
    width: Math.max(0, windowWidth - left - Math.max(0, inspector)),
    height: Math.max(0, windowHeight - top),
  }
}

export interface ScrollThumb {
  size: number
  offset: number
}

/** The bar of a list `view` high that shows `content` from `top` down, or null when all of it fits. Never too short to grab. */
export function scrollThumb({ view, content, top }: { view: number; content: number; top: number }): ScrollThumb | null {
  const hidden = content - view
  if (view <= 0 || hidden < 1) return null
  const size = Math.min(view, Math.max(32, Math.round((view * view) / content)))
  return { size, offset: Math.round((Math.min(hidden, Math.max(0, top)) / hidden) * (view - size)) }
}

/** "20 min ago", "3 h ago", "Yesterday", then the date ("12 Nov 2026"). Empty for a missing or broken time. */
export function relativeTime(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return ''
  const then = new Date(iso)
  const time = then.getTime()
  if (Number.isNaN(time)) return ''
  const minutes = Math.max(0, Math.round((now - time) / 60_000))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const today = new Date(now)
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (then.getFullYear() === yesterday.getFullYear() && then.getMonth() === yesterday.getMonth() && then.getDate() === yesterday.getDate())
    return 'Yesterday'
  return then.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

// ---------- content listings ----------

/** `missing`: a single nobody has written in the language being edited, so there is nothing to publish yet. */
export type RowStatus = 'published' | 'draft' | 'unsaved' | 'missing'

export interface ListingRow {
  slug: string
  title: string
  /** The address: `/`, `/about`, `/blog/first-post`. */
  path: string
  status: RowStatus
  /** False when the document is marked `noindex`. */
  indexed: boolean
  /** ISO time of the last change on disk, when the store knows it. */
  updatedAt?: string
  home?: boolean
  /** Built in (the 404 page): it can be edited, never deleted. */
  system?: boolean
  /** The document open in the canvas. */
  editing?: boolean
  /** A single or a listing page: one document at a fixed address. */
  fixed?: boolean
}

export type ListingFilter = 'all' | Exclude<RowStatus, 'missing'>
export type ListingSortKey = 'title' | 'path' | 'status' | 'indexed' | 'updatedAt'
export interface ListingSort {
  key: ListingSortKey
  dir: 'asc' | 'desc'
}

export const LISTING_PAGE_SIZE = 10
export const DEFAULT_LISTING_SORT: ListingSort = { key: 'updatedAt', dir: 'desc' }

/** The home and 404 pages, singles and listing pages are never deleted from a listing. */
export function canDeleteRow(row: ListingRow): boolean {
  return !row.home && !row.system && !row.fixed
}

export function statusCounts(rows: readonly ListingRow[]): Record<ListingFilter, number> {
  const counts: Record<ListingFilter, number> = { all: rows.length, published: 0, draft: 0, unsaved: 0 }
  for (const row of rows) if (row.status !== 'missing') counts[row.status] += 1
  return counts
}

/** Without accents and case, for searching. */
const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

/** Rows whose title or slug holds the query (case and accents ignored), with the given status. */
export function filterRows<T extends ListingRow>(rows: readonly T[], query: string, filter: ListingFilter): T[] {
  const needle = fold(query.trim())
  return rows.filter(
    (row) =>
      (filter === 'all' || row.status === filter) && (needle === '' || fold(row.title).includes(needle) || fold(row.slug).includes(needle)),
  )
}

const STATUS_ORDER: Record<RowStatus, number> = { unsaved: 0, draft: 1, missing: 2, published: 3 }

/** A stable sort: rows that compare equal keep their order. A row with no update time sorts last either way. */
export function sortRows<T extends ListingRow>(rows: readonly T[], sort: ListingSort, locale = 'en'): T[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  const sign = sort.dir === 'asc' ? 1 : -1
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      let order = 0
      switch (sort.key) {
        case 'title':
          order = collator.compare(a.row.title, b.row.title) * sign
          break
        case 'path':
          order = collator.compare(a.row.path, b.row.path) * sign
          break
        case 'status':
          order = (STATUS_ORDER[a.row.status] - STATUS_ORDER[b.row.status]) * sign
          break
        case 'indexed':
          order = (Number(a.row.indexed) - Number(b.row.indexed)) * sign
          break
        case 'updatedAt': {
          const x = a.row.updatedAt ? Date.parse(a.row.updatedAt) : Number.NaN
          const y = b.row.updatedAt ? Date.parse(b.row.updatedAt) : Number.NaN
          if (Number.isNaN(x) || Number.isNaN(y)) order = Number(Number.isNaN(x)) - Number(Number.isNaN(y))
          else order = (x - y) * sign
          break
        }
      }
      return order === 0 ? a.index - b.index : order
    })
    .map(({ row }) => row)
}

export interface ListingPage<T> {
  rows: T[]
  /** 1-based, clamped to the pages there are. */
  page: number
  pages: number
  /** "1–10 of 14", or "0 of 0". */
  range: string
}

export function paginate<T>(rows: readonly T[], page: number, size: number = LISTING_PAGE_SIZE): ListingPage<T> {
  const pages = Math.max(1, Math.ceil(rows.length / size))
  const current = Math.min(pages, Math.max(1, Math.floor(page) || 1))
  const start = (current - 1) * size
  const slice = rows.slice(start, start + size)
  return {
    rows: slice,
    page: current,
    pages,
    range: rows.length === 0 ? '0 of 0' : `${start + 1}–${start + slice.length} of ${rows.length}`,
  }
}

/** The page numbers a pager shows, `null` for a gap: all up to seven, then the ends and the ones beside the current. */
export function pagerNumbers(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, index) => index + 1)
  const [from, to] = page <= 4 ? [2, 5] : page >= pages - 3 ? [pages - 4, pages - 1] : [page - 1, page + 1]
  const middle = Array.from({ length: to - from + 1 }, (_, index) => from + index)
  return [1, ...(from > 2 ? [null] : []), ...middle, ...(to < pages - 1 ? [null] : []), pages]
}

// ---------- redirects ----------

export interface RedirectRow {
  from: string
  to: string
  status?: RedirectStatus
  createdAt?: string
  updatedAt?: string
  /** Why it does not work, when it does not. */
  problem?: string
}

/** `created` is the order the list opens in; `date` is the column, the date each row shows. */
export type RedirectSortKey = 'created' | 'from' | 'to' | 'type' | 'date'
export interface RedirectSort {
  key: RedirectSortKey
  dir: 'asc' | 'desc'
}
export const DEFAULT_REDIRECT_SORT: RedirectSort = { key: 'created', dir: 'desc' }

/** The date a row shows: when it last changed, or when it was added while it has not. */
export const redirectDate = (row: RedirectRow): string | undefined => row.updatedAt ?? row.createdAt

export function filterRedirects<T extends RedirectRow>(rows: readonly T[], query: string, broken: boolean): T[] {
  const needle = fold(query.trim())
  return rows.filter((row) => (!broken || row.problem !== undefined) && (fold(row.from).includes(needle) || fold(row.to).includes(needle)))
}

/** A stable sort. Rows without a date come last either way. */
export function sortRedirects<T extends RedirectRow>(rows: readonly T[], { key, dir }: RedirectSort): T[] {
  const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true })
  const sign = dir === 'asc' ? 1 : -1
  const time = (row: T) => Date.parse((key === 'created' ? row.createdAt : redirectDate(row)) ?? '')
  return [...rows].sort((a, b) => {
    if (key === 'from' || key === 'to') return collator.compare(a[key], b[key]) * sign
    if (key === 'type') return ((a.status ?? DEFAULT_REDIRECT_STATUS) - (b.status ?? DEFAULT_REDIRECT_STATUS)) * sign
    const [x, y] = [time(a), time(b)]
    if (Number.isNaN(x) || Number.isNaN(y)) return Number(Number.isNaN(x)) - Number(Number.isNaN(y))
    return (x - y) * sign
  })
}

/** "about-copy", then "about-copy-2", … : the first slug for a duplicate that is not taken yet. */
export function copySlug(slug: string, taken: ReadonlySet<string>): string {
  const base = `${slug}-copy`
  if (!taken.has(base)) return base
  for (let n = 2; ; n += 1) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`
}

// ---------- structured data, one block per card ----------

export const JSON_LD_MAX_BLOCKS = 10
export const JSON_LD_MAX_BYTES = 50_000

export type BlockState = { state: 'valid' | 'warning'; message: string; blocks: JsonLdBlock[] } | { state: 'error'; message: string }

/** What one card's text holds. An array or a pasted script tag is fine: Format splits it into one card per block. */
export function checkBlockText(text: string): BlockState {
  const parsed = parseJsonLdInput(text)
  if (!parsed.ok) return { state: 'error', message: parsed.error }
  if (parsed.value.length === 0) return { state: 'error', message: 'Empty. Paste a JSON-LD object or remove the block.' }
  const warnings = jsonLdWarnings(parsed.value)
  if (warnings.length > 0) return { state: 'warning', message: 'Missing @context or @type.', blocks: parsed.value }
  return { state: 'valid', message: 'Valid JSON-LD.', blocks: parsed.value }
}

/** The `@type` and `@id` a card's header shows. */
export function blockLabel(text: string): { type: string; id: string } {
  const parsed = parseJsonLdInput(text)
  const first = parsed.ok ? parsed.value[0] : undefined
  const type = first?.['@type']
  const id = first?.['@id']
  return {
    type: typeof type === 'string' ? type : Array.isArray(type) ? type.join(', ') : first && '@graph' in first ? '@graph' : 'Block',
    id: typeof id === 'string' ? id : '',
  }
}

/** Each stored block as the text of its own card. */
export function blockTexts(blocks: readonly JsonLdBlock[] | undefined): string[] {
  return (blocks ?? []).map((block) => formatJsonLd([block]))
}

/** Byte size of the blocks as `site.json` stores them, which is what the 50 KB limit counts. */
export function jsonLdBytes(blocks: readonly JsonLdBlock[]): number {
  return JSON.stringify(blocks).length
}
