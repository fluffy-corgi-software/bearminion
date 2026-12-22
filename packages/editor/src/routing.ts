import { SLUG_PATTERN } from './slug-pattern.js'
import {
  HOME_SLUG,
  NOT_FOUND_SLUG,
  PAGINATION_SEGMENT,
  entryPath,
  listingPageCount,
  listingPath,
  resolveTypes,
  resolveTypesIn,
  sortEntries,
  type Entry,
  type ListingDocument,
  type MultiType,
  type ResolvedTypes,
  type SingleType,
  type TypesInput,
} from './content-types.js'
import { localePath, resolveLocales, type LocalesOptions, type ResolvedLocales } from './locales.js'
import type { EntryTerms } from './page.js'
import { publicPath } from './public-path.js'
import { archiveSeo } from './terms-ui.js'
import { MAX_TERM_DEPTH, resolveTaxonomies, termPath, type ResolvedBinding, type Taxonomies, type Term } from './taxonomies.js'

/*
 * Which address shows which document. One function answers it for the static build (every address, from the content
 * the build loaded) and for a hosted editor (one address, from the repository), so the two cannot disagree. Pure: no
 * Node, Astro or Vite imports.
 */

/** A site's content, however it was read: `loadContent()`, Astro's collections, or a store. */
export interface SiteContent {
  /** Everything in `content/pages/`: the home page (`index`), the 404 page and the pages. */
  pages: readonly Entry[]
  /** The entries of each declared type, by type id. */
  entries?: Readonly<Record<string, readonly Entry[]>>
  /** The listing page document of each type that has one saved, by type id. */
  listings?: Readonly<Record<string, ListingDocument>>
  /** The document of each declared single that has been saved, by type id. */
  singles?: Readonly<Record<string, Entry>>
  /** The terms of each declared taxonomy, by taxonomy id. */
  terms?: Readonly<Record<string, readonly Term[]>>
  /** The archive template of each declared taxonomy that has one saved, by taxonomy id. */
  archives?: Readonly<Record<string, ListingDocument>>
  /**
   * The documents of every locale other than the default, by code, as `loadContent()` returns them. Read only when the
   * model declares locales; the top level is then the default locale.
   */
  localized?: Readonly<Record<string, SiteContent>>
}

/** What {@link siteRoutes} needs of the content model. */
export type RoutesModel = TypesInput & { locales?: LocalesOptions; taxonomies?: Taxonomies }

/** One entry as a listing shows it. */
export interface ListedEntry {
  slug: string
  title: string
  /** The entry's address, such as `/blog/first-post`. */
  path: string
  /** The entry's SEO description, for a card that has no excerpt field. */
  description: string
  fields: Record<string, unknown>
  /** The entry's term slugs by taxonomy, when it is filed under any. */
  terms?: EntryTerms
}

export interface Pagination {
  /** The page shown, from 1. */
  page: number
  pages: number
  /** How many entries the listing has over all its pages. */
  total: number
  perPage: number
  /** Address of the page before this one, or null on the first. */
  previous: string | null
  next: string | null
  links: { page: number; path: string; current: boolean }[]
}

export interface PageRoute {
  kind: 'page'
  /** The locale the document is written in. Set only when the model declares locales. */
  locale?: string
  /** Id of the document's content type: `home`, `not-found`, `pages`, or one the site declares. */
  type: string
  path: string
  page: Entry
}

export interface ListingRoute {
  kind: 'listing'
  /** The locale of the listing. Set only when the model declares locales. */
  locale?: string
  type: string
  path: string
  /** The listing as a page: its title, SEO, and sections, which are shown under the list on the first page only. */
  page: Entry
  /** The listing page's description, shown under its title. Absent when it has none. */
  description?: string
  entries: ListedEntry[]
  pagination: Pagination
}

/**
 * One page of a term's archive: the entries of a type filed under the term, or under a term below it, at
 * `/<listing>/<segment>/<term>` (`/blog/category/theatre`) and `/<listing>/<segment>/<term>/page/<n>`.
 */
export interface ArchiveRoute {
  kind: 'archive'
  /** The locale of the archive. Set only when the model declares locales. */
  locale?: string
  /** Id of the content type whose entries are listed. */
  type: string
  /** Id of the taxonomy. */
  taxonomy: string
  term: Term
  /** The term's parents, the top one first, each with its archive address under the same type. Empty for a top term. */
  ancestors: { slug: string; title: string; path: string }[]
  path: string
  /**
   * The term as a page: its title, its SEO over the taxonomy's archive template (`noindex` when the binding, the
   * template or the term asks for it), and the template's sections, under the list on the first page only.
   */
  page: Entry
  /** The term's description, shown under its title. Absent when it has none. */
  description?: string
  /** Empty only in the editor and `astro dev`, which show an archive before anything is filed under its term. */
  entries: ListedEntry[]
  pagination: Pagination
}

export type Route = PageRoute | ListingRoute | ArchiveRoute

export interface RouteOptions {
  /** The language strings are sorted in. Pass the site's `lang`. Default `en`. Other locales sort in their own. */
  locale?: string
  /** Include entries whose `fields.draft` is true. For `astro dev` and the editor; a build leaves them out. */
  drafts?: boolean
}

const emptySeo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })

/**
 * A document that is not ready to be published: its status is `draft`, or its type declares a `draft` field and it is
 * on. A build leaves it out of the routes, the listings and the sitemap.
 */
export function isDraft(entry: { status?: string; fields?: Record<string, unknown> }): boolean {
  return entry.status === 'draft' || entry.fields?.draft === true
}

/** What a declared single shows before it has been saved once: its label and nothing else. */
export function emptySingle(type: SingleType): Entry {
  return { slug: type.slug, title: type.label, seo: emptySeo(type.label), sections: [], ...(type.fields ? { fields: {} } : {}) }
}

/** What a listing page shows above its list before it has been saved once. */
export function emptyListing(type: MultiType): ListingDocument {
  return { title: type.label, seo: emptySeo(type.label), sections: [] }
}

/** The entries a listing shows, in its order. */
export function listedEntries(type: MultiType, entries: readonly Entry[], options: RouteOptions = {}): Entry[] {
  return sortEntries(type, options.drafts ? entries : entries.filter((entry) => !isDraft(entry)), options.locale)
}

/** A canonical address set on the listing belongs to its first page; page 2 is its own address. */
function laterPageSeo(seo: ListingDocument['seo'], page: number): ListingDocument['seo'] {
  const { canonical: _canonical, ...rest } = seo
  return { ...rest, title: `${seo.title} - Page ${page}` }
}

/** Page `page` of `pages`, each page's address from `routePath`, in the form the site publishes it. */
function paginate(routePath: (page: number) => string, page: number, pages: number, total: number, perPage: number): Pagination {
  const pathOf = (number: number) => publicPath(routePath(number))
  return {
    page,
    pages,
    total,
    perPage,
    previous: page === 1 ? null : pathOf(page - 1),
    next: page === pages ? null : pathOf(page + 1),
    links: Array.from({ length: pages }, (_, index) => ({ page: index + 1, path: pathOf(index + 1), current: index + 1 === page })),
  }
}

/** One entry as a list shows it, its address in the form the site publishes it. */
function listItem(type: MultiType, entry: Entry, at: (path: string) => string): ListedEntry {
  return {
    slug: entry.slug,
    title: entry.title,
    path: publicPath(at(entryPath(type, entry.slug))),
    description: entry.seo.description,
    fields: entry.fields ?? {},
    ...(entry.terms ? { terms: entry.terms } : {}),
  }
}

/** One page of a type's listing. `entries` is what {@link listedEntries} returned. Undefined when there is no such page. */
export function listingRoute(
  type: MultiType,
  listing: ListingDocument | undefined,
  entries: readonly Entry[],
  page: number,
  /** Turns an address of the default locale into the address in the listing's locale. Default: as it is. */
  at: (path: string) => string = (path) => path,
): ListingRoute | undefined {
  if (!type.listing) return undefined
  const pages = listingPageCount(type, entries.length)
  if (!Number.isInteger(page) || page < 1 || page > pages) return undefined
  const { perPage, slug } = type.listing
  const document = listing ?? emptyListing(type)
  const first = page === 1
  return {
    kind: 'listing',
    type: type.id,
    path: at(listingPath(type, page)),
    ...(document.description ? { description: document.description } : {}),
    page: {
      slug,
      title: document.title,
      // Every listing page is its own address, so each needs a title of its own for search results and tabs.
      seo: first ? document.seo : laterPageSeo(document.seo, page),
      sections: first ? document.sections : [],
    },
    entries: entries.slice((page - 1) * perPage, page * perPage).map((entry) => listItem(type, entry, at)),
    pagination: paginate((number) => at(listingPath(type, number)), page, pages, entries.length, perPage),
  }
}

/**
 * The address of a page of a term's archive: `/blog/category/theatre`, `/blog/category/theatre/page/2`. A term of a
 * hierarchical taxonomy is addressed by its whole path, top term first (`['culture', 'theatre']`, see `termPath`):
 * `/blog/category/culture/theatre`.
 */
export function archivePath(type: MultiType, segment: string, term: string | readonly string[], page = 1): string {
  if (!type.listing) throw new Error(`types.${type.id} has no listing, so its terms have no archive.`)
  const base = `/${type.listing.slug}/${segment}/${typeof term === 'string' ? term : term.join('/')}`
  return page <= 1 ? base : `${base}/${PAGINATION_SEGMENT}/${page}`
}

/**
 * The entries filed under `term` of `taxonomy`, or under a term below it: `listed` is what {@link listedEntries}
 * returned, so the order and the drafts rule are the listing's. `terms` are the taxonomy's terms, for the tree.
 */
export function archiveEntries(taxonomy: string, term: string, terms: readonly Term[], listed: readonly Entry[]): Entry[] {
  const below = new Set([term])
  let grew = true
  while (grew) {
    grew = false
    for (const candidate of terms) {
      if (candidate.parent !== undefined && below.has(candidate.parent) && !below.has(candidate.slug)) {
        below.add(candidate.slug)
        grew = true
      }
    }
  }
  return listed.filter((entry) => (entry.terms?.[taxonomy] ?? []).some((slug) => below.has(slug)))
}

export interface ArchiveOptions {
  /** Turns an address of the default locale into the address in the archive's locale. Default: as it is. */
  at?: (path: string) => string
  /** The taxonomy's archive template, when one was saved. */
  template?: ListingDocument
  /** Give a term with no entries its (empty) first page: for the editor and `astro dev`, never a build. */
  keepEmpty?: boolean
}

/**
 * One page of the archive of `term` under `type`, or undefined when the binding has no archive, the term does not
 * exist, no entry is filed under it (unless `keepEmpty`), or there is no such page. `listed` is what
 * {@link listedEntries} returned.
 */
export function archiveRoute(
  type: MultiType,
  binding: ResolvedBinding,
  terms: readonly Term[],
  term: string,
  listed: readonly Entry[],
  page: number,
  options: ArchiveOptions = {},
): ArchiveRoute | undefined {
  const { at = (path: string) => path, template } = options
  const segment = binding.archive
  if (!type.listing || segment === null) return undefined
  const found = terms.find((candidate) => candidate.slug === term)
  if (!found) return undefined
  const entries = archiveEntries(binding.taxonomy, term, terms, listed)
  // An archive with nothing in it is an empty page for search engines to find: a term without entries has none, except
  // where it is being set up (the editor, `astro dev`).
  if (entries.length === 0 && !options.keepEmpty) return undefined
  const { perPage } = type.listing
  const pages = Math.max(1, Math.ceil(entries.length / perPage))
  if (!Number.isInteger(page) || page < 1 || page > pages) return undefined
  const bySlug = new Map(terms.map((candidate) => [candidate.slug, candidate] as const))
  const path = termPath(terms, term)
  const ancestors: ArchiveRoute['ancestors'] = path.slice(0, -1).flatMap((slug, index) => {
    const above = bySlug.get(slug)
    return above ? [{ slug, title: above.title, path: publicPath(at(archivePath(type, segment, path.slice(0, index + 1)))) }] : []
  })
  // The template gives what every archive of the taxonomy shares (social image, indexing); the words are the term's.
  // One rule for the build and the editor's previews: see archiveSeo.
  const seo = archiveSeo(template?.seo, found, binding.noindex) as ListingDocument['seo']
  return {
    kind: 'archive',
    type: type.id,
    taxonomy: binding.taxonomy,
    term: found,
    ancestors,
    path: at(archivePath(type, segment, path, page)),
    page: {
      slug: found.slug,
      title: found.title,
      seo: page === 1 ? seo : laterPageSeo(seo, page),
      // The template's sections, under the list, on page 1 only.
      sections: page === 1 ? (template?.sections ?? []) : [],
    },
    ...(found.description ? { description: found.description } : {}),
    entries: entries.slice((page - 1) * perPage, page * perPage).map((entry) => listItem(type, entry, at)),
    pagination: paginate((number) => at(archivePath(type, segment, path, number)), page, pages, entries.length, perPage),
  }
}

/** A term an entry is filed under, as its page shows it: a link to the term's archive when the binding has one. */
export interface EntryTerm {
  taxonomy: string
  /** The taxonomy's label: `Categories`. */
  label: string
  slug: string
  title: string
  /** The term's archive (page 1), or null when the binding has no archive pages. */
  path: string | null
  /** The term's parents, top first, each with its archive or null. */
  parents: { slug: string; title: string; path: string | null }[]
}

/** What an entry's page shows around its sections, from its type and the other documents. */
export interface EntryContext {
  /** The type's listing page, for a link back to it: its address and title. Null when the type has no listing. */
  listing: { path: string; title: string } | null
  /** The entries before and after it in the listing's order (for a blog sorted newest first: the newer and the older post). */
  previous?: ListedEntry
  next?: ListedEntry
  /** Its terms, in the order the type binds its taxonomies, then the order the entry names them. */
  terms: EntryTerm[]
}

/** What {@link entryContextOf} needs, however the documents were read. */
export interface EntryContextInput {
  type: MultiType
  /** The taxonomies' labels, by id. */
  labels: ReadonlyMap<string, string>
  /** What {@link listedEntries} returned for the type, in the entry's locale. */
  listed: readonly Entry[]
  terms: Readonly<Record<string, readonly Term[]>>
  listing: ListingDocument | undefined
  entry: Entry
  at: (path: string) => string
}

/** {@link entryContext} from documents already read: what a store-backed reader and the build share. */
export function entryContextOf(input: EntryContextInput): EntryContext {
  const { type, labels, listed, terms, listing, entry, at } = input
  const index = listed.findIndex((item) => item.slug === entry.slug)
  const previous = index > 0 ? listed[index - 1] : undefined
  const next = index !== -1 ? listed[index + 1] : undefined
  const linked: EntryTerm[] = []
  for (const binding of type.taxonomies) {
    const own = terms[binding.taxonomy] ?? []
    const bySlug = new Map(own.map((term) => [term.slug, term] as const))
    const archive = (keys: readonly string[]) =>
      binding.archive !== null && type.listing ? publicPath(at(archivePath(type, binding.archive, keys))) : null
    for (const slug of entry.terms?.[binding.taxonomy] ?? []) {
      const term = bySlug.get(slug)
      // A slug that is not a term (a hand-edited file) is reported by the build; the page leaves it out.
      if (!term) continue
      const path = termPath(own, slug)
      linked.push({
        taxonomy: binding.taxonomy,
        label: labels.get(binding.taxonomy) ?? binding.taxonomy,
        slug,
        title: term.title,
        path: archive(path),
        parents: path.slice(0, -1).map((key, depth) => ({
          slug: key,
          title: bySlug.get(key)?.title ?? key,
          path: archive(path.slice(0, depth + 1)),
        })),
      })
    }
  }
  return {
    listing: type.listing ? { path: publicPath(at(listingPath(type))), title: (listing ?? emptyListing(type)).title } : null,
    ...(previous ? { previous: listItem(type, previous, at) } : {}),
    ...(next ? { next: listItem(type, next, at) } : {}),
    terms: linked,
  }
}

/**
 * The link back to the listing, the previous and next entries, and the terms with their archives of the entry `route`
 * shows. Undefined for anything but an entry of a declared multi type (pages, singles, listings and archives have none).
 * `options` are the ones the routes were made with.
 */
export function entryContext(model: RoutesModel, content: SiteContent, route: Route, options: RouteOptions = {}): EntryContext | undefined {
  if (route.kind !== 'page') return undefined
  const locales = resolveLocales(model)
  const other = locales && route.locale !== undefined && route.locale !== locales.default ? route.locale : null
  // The addresses of the entry's language: its type's listing and archives may have other slugs there.
  const types = resolveTypesIn(model, other)
  const type = types.get(route.type)
  if (type?.kind !== 'multi' || type === types.pages) return undefined
  const own = other === null ? content : content.localized?.[other]
  if (!own) return undefined
  const at = other !== null && locales ? (path: string) => localePath(locales, other, path) : (path: string) => path
  const labels = new Map(resolveTaxonomies(model).list.map((taxonomy) => [taxonomy.id, taxonomy.label] as const))
  return entryContextOf({
    type,
    labels,
    listed: listedEntries(type, own.entries?.[type.id] ?? [], other === null ? options : { ...options, locale: other }),
    terms: own.terms ?? {},
    listing: own.listings?.[type.id],
    entry: route.page,
    at,
  })
}

/**
 * Every address of the site with what it shows: the home page, the 404 page (at `/404`), declared singles, pages,
 * and for each declared type its listing pages and its entries. With locales, then the same for every other locale
 * under its prefix (`/de`, `/de/uber-uns`), each route carrying its `locale`. Throws when two documents claim one
 * address, naming both, so a hand-made file cannot silently replace another page.
 */
export function siteRoutes(model: RoutesModel, content: SiteContent, options: RouteOptions = {}): Route[] {
  const types = resolveTypes(model)
  const locales = resolveLocales(model)
  // Checks every binding against the declared taxonomies, so a typo fails here and not as a missing archive.
  resolveTaxonomies(model)
  const routes = localeRoutes(types, content, options, null)
  if (locales) {
    for (const route of routes) route.locale = locales.default
    for (const code of locales.others) {
      const localized = content.localized?.[code]
      if (localized) routes.push(...localeRoutes(resolveTypesIn(model, code), localized, { ...options, locale: code }, { locales, code }))
    }
  }

  const seen = new Map<string, Route>()
  for (const route of routes) {
    const other = seen.get(route.path)
    if (other) {
      throw new Error(
        `Two documents share the address "${route.path}": ${describe(other)} and ${describe(route)}. Rename one of them, or change the type's path or listing slug.`,
      )
    }
    seen.set(route.path, route)
  }
  return routes
}

/**
 * The routes of one locale. `other` is null for the default locale, which keeps every address and rule a site without
 * locales has. In another locale a draft home page or single is left out too, a listing waits for its first entry, and
 * the 404 page is not routed: a static host serves one 404 page, the default's.
 */
export function localeRoutes(
  types: ResolvedTypes,
  content: SiteContent,
  options: RouteOptions,
  other: { locales: ResolvedLocales; code: string } | null,
): Route[] {
  const at = other ? (path: string) => localePath(other.locales, other.code, path) : (path: string) => path
  const locale = other ? { locale: other.code } : {}
  const shown = (page: Entry) => !other || options.drafts === true || !isDraft(page)
  const routes: Route[] = []
  const bySlug = new Map(content.pages.map((page) => [page.slug, page]))

  const home = bySlug.get(HOME_SLUG)
  if (home && shown(home)) routes.push({ kind: 'page', type: types.home.id, path: at(types.home.path), page: home, ...locale })
  const notFound = bySlug.get(NOT_FOUND_SLUG)
  if (notFound && !other) routes.push({ kind: 'page', type: types.notFound.id, path: types.notFound.path, page: notFound })
  for (const type of types.singles) {
    if (type.builtIn) continue
    const saved = content.singles?.[type.id]
    // In another locale a single nobody has written is not there yet; the default shows its label until it is saved.
    if (other && !saved) continue
    const page = saved ?? emptySingle(type)
    if (shown(page)) routes.push({ kind: 'page', type: type.id, path: at(type.path), page, ...locale })
  }
  for (const type of types.multi) {
    const own =
      type === types.pages
        ? content.pages.filter((page) => page.slug !== HOME_SLUG && page.slug !== NOT_FOUND_SLUG)
        : (content.entries?.[type.id] ?? [])
    const listed = listedEntries(type, own, options)
    // Another language lists a type once it has an entry there or its listing page was written in it.
    const listing = !other || listed.length > 0 || content.listings?.[type.id] !== undefined
    for (let page = 1; listing && page <= listingPageCount(type, listed.length); page++) {
      const route = listingRoute(type, content.listings?.[type.id], listed, page, at)
      if (route) routes.push({ ...route, ...locale })
    }
    for (const entry of listed) routes.push({ kind: 'page', type: type.id, path: at(entryPath(type, entry.slug)), page: entry, ...locale })
    for (const binding of type.taxonomies) {
      if (binding.archive === null) continue
      const terms = content.terms?.[binding.taxonomy] ?? []
      for (const term of terms) {
        for (let page = 1; ; page++) {
          const route = archiveRoute(type, binding, terms, term.slug, listed, page, {
            at,
            template: content.archives?.[binding.taxonomy],
            keepEmpty: options.drafts === true,
          })
          if (!route) break
          routes.push({ ...route, ...locale })
        }
      }
    }
  }
  return routes
}

/** One locale of the language switcher, or one `hreflang` link. */
export interface Alternate {
  locale: string
  /** The translation's address when the page has one in this locale, otherwise the locale's home page. */
  path: string
  /** True when `path` is this page in that locale: the same single, listing page, or the entry sharing its translation key. */
  linked: boolean
  /** True for the locale of the route asked about. */
  current: boolean
  /** True for the site's default locale. */
  default: boolean
}

/** Home, 404 and singles pair by type, listing pages by type and number, entries by their translation key. */
function linkedTo(route: Route, candidate: Route, single: boolean): boolean {
  if (candidate.type !== route.type || candidate.kind !== route.kind) return false
  if (route.kind === 'listing') return candidate.kind === 'listing' && candidate.pagination.page === route.pagination.page
  // A term's archive pairs with the archive of the term that shares its translation key, page for page.
  if (route.kind === 'archive') {
    return (
      candidate.kind === 'archive' &&
      candidate.taxonomy === route.taxonomy &&
      candidate.pagination.page === route.pagination.page &&
      route.term.translation !== undefined &&
      candidate.term.translation === route.term.translation
    )
  }
  if (single) return true
  return route.page.translation !== undefined && candidate.page.translation === route.page.translation
}

/**
 * Where each locale's item of the language switcher goes from `route`: its translation when one is published, otherwise
 * that locale's home page. A locale whose home page is not published is left out. Empty for a site without locales.
 * `routes` is what {@link siteRoutes} returned. The links with `linked` set are the page's `hreflang` alternates.
 */
export function routeAlternates(model: RoutesModel, routes: readonly Route[], route: Route): Alternate[] {
  const locales = resolveLocales(model)
  if (!locales || route.locale === undefined) return []
  const types = resolveTypes(model)
  const single = types.get(route.type)?.kind === 'single'
  const result: Alternate[] = []
  for (const code of locales.list) {
    if (code === route.locale) {
      result.push({ locale: code, path: publicPath(route.path), linked: true, current: true, default: code === locales.default })
      continue
    }
    const home = routes.find((candidate) => candidate.locale === code && candidate.type === types.home.id)
    if (!home) continue
    const match = routes.find((candidate) => candidate.locale === code && linkedTo(route, candidate, single))
    result.push({
      locale: code,
      path: publicPath(match?.path ?? home.path),
      linked: match !== undefined,
      current: false,
      default: code === locales.default,
    })
  }
  return result
}

function describe(route: Route): string {
  if (route.kind === 'archive') return `the archive of "${route.term.slug}" (${route.taxonomy}, ${route.type})`
  return route.kind === 'listing' ? `the listing of "${route.type}"` : `"${route.page.slug}" (${route.type})`
}

/** `/blog/` and `/blog` are one address; the root stays `/`. */
export function normalizePath(pathname: string): string {
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return trimmed === '' ? '/' : trimmed
}

/** The route at `pathname`, or undefined. */
export function findRoute(model: RoutesModel, content: SiteContent, pathname: string, options: RouteOptions = {}): Route | undefined {
  const wanted = normalizePath(pathname)
  return siteRoutes(model, content, options).find((route) => route.path === wanted)
}

export type PathMatch =
  | { kind: 'single'; type: SingleType }
  | { kind: 'entry'; type: MultiType; slug: string }
  | { kind: 'listing'; type: MultiType; page: number }
  /** `terms`: the keys in the address, top term first; `term` is the last. Whether they are the term's real path is for the reader to check. */
  | { kind: 'archive'; type: MultiType; binding: ResolvedBinding; term: string; terms: string[]; page: number }

/**
 * What kind of document `pathname` would be, from the address alone: for a reader that fetches one document at a
 * time and must know which. It does not say the document exists. Null when no type has such an address.
 */
export function matchPath(types: ResolvedTypes, pathname: string): PathMatch | null {
  const path = normalizePath(pathname)
  if (path === '/') return { kind: 'single', type: types.home }
  const parts = path.slice(1).split('/')
  if (parts.some((part) => !SLUG_PATTERN.test(part))) return null
  const [first = '', second = '', third = ''] = parts
  const declared = types.multi.filter((type) => type !== types.pages)

  if (parts.length === 1) {
    const single = types.singles.find((type) => type.slug === first && type !== types.home)
    if (single) return { kind: 'single', type: single }
    const listing = declared.find((type) => type.listing?.slug === first)
    if (listing) return { kind: 'listing', type: listing, page: 1 }
    return { kind: 'entry', type: types.pages, slug: first }
  }
  if (parts.length === 2) {
    const type = declared.find((candidate) => candidate.prefix === first)
    if (!type) return null
    // `/blog/page` is the stem of the listing's page numbers, never an entry.
    if (type.listing?.slug === type.prefix && second === PAGINATION_SEGMENT) return null
    return { kind: 'entry', type, slug: second }
  }
  // A term's archive: `/blog/category/theatre`, its later pages `/blog/category/theatre/page/2`, and with parents
  // `/blog/category/culture/theatre`, up to MAX_TERM_DEPTH keys.
  const paged = parts.length >= 5 && parts.at(-2) === PAGINATION_SEGMENT && /^[1-9][0-9]*$/.test(parts.at(-1) ?? '')
  const keys = parts.slice(2, paged ? -2 : undefined)
  if (keys.length >= 1 && keys.length <= MAX_TERM_DEPTH) {
    for (const type of declared) {
      if (type.listing?.slug !== first) continue
      const binding = type.taxonomies.find((item) => item.archive === second)
      if (!binding) continue
      const page = paged ? Number(parts.at(-1)) : 1
      return paged && page < 2 ? null : { kind: 'archive', type, binding, term: keys.at(-1) ?? '', terms: keys, page }
    }
  }
  if (parts.length === 3 && second === PAGINATION_SEGMENT && /^[1-9][0-9]*$/.test(third)) {
    const type = declared.find((candidate) => candidate.listing?.slug === first)
    const page = Number(third)
    // Page 1 lives at the listing's own address; `/blog/page/1` would be a second address for it.
    return type && page >= 2 ? { kind: 'listing', type, page } : null
  }
  return null
}

/**
 * The `hreflang` links of a page: one per locale it is published in, only when it is in more than one, then `x-default`
 * on the default locale's page when the set has one. `alternates` is what {@link routeAlternates} returned.
 */
export function hreflangLinks(alternates: readonly Alternate[]): { hreflang: string; path: string }[] {
  const linked = alternates.filter((alternate) => alternate.linked)
  if (linked.length < 2) return []
  const links = linked.map((alternate) => ({ hreflang: alternate.locale, path: publicPath(alternate.path) }))
  const main = linked.find((alternate) => alternate.default)
  return main ? [...links, { hreflang: 'x-default', path: publicPath(main.path) }] : links
}
