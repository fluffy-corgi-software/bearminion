import {
  LISTING_MIGRATION_TYPE,
  createEntrySchema,
  createListingSchema,
  entryKey,
  entryPath,
  listingKey,
  resolveTypes,
  type ContentType,
  type Entry,
  type ListingDocument,
  type MultiType,
} from './content-types.js'
import { ContentReadError, ContentValidationError } from './errors.js'
import { type DocumentKind, createMigrator } from './migrate.js'
import type { ContentModel } from './model.js'
import { type Page, createPageSchema, createTolerantPageSchema, slugSchema, withoutOrphanSections } from './page.js'
import { localeStore } from './locale-context.js'
import { localePath, localizeSite, resolveLocales } from './locales.js'
import { type PrScope, entryScope, scopeKey, singleScope } from './pr-scope.js'
import { publicPath } from './public-path.js'
import {
  type Alternate,
  type EntryContext,
  type Route,
  archivePath,
  entryContextOf,
  archiveRoute,
  emptySingle,
  listedEntries,
  listingRoute,
  matchPath,
  normalizePath,
} from './routing.js'
import { type ContentStore, SITE_KEY, pageKey } from './store-core.js'
import {
  ARCHIVE_MIGRATION_TYPE,
  type Term,
  TaxonomiesError,
  archiveKey,
  createTermSchema,
  resolveTaxonomies,
  termAncestors,
  termKey,
  termPath,
} from './taxonomies.js'

/*
 * The site's own pages, read from a ContentStore at request time: what a hosted editor needs to draw a page from the
 * repository's current content instead of the content baked in at build time. Same checks as the build (migrate, then
 * validate), so a page the editor shows is a page the site could publish. Pure: no Node, Astro or Vite imports.
 *
 * The document at an address and the site settings are read where the editor API reads them: in `pr` mode from their open
 * pull request. The editor writes what is typed on the page back into its draft, so the two have to start out the same.
 * Lists (entries, terms, neighbours, translations) show the base branch, as the editor's own lists do.
 */

/** `store` as one document is edited in it. */
const editedIn = (store: ContentStore, scope: PrScope): ContentStore => store.scoped?.(scopeKey(scope)) ?? store

export interface StoreContent {
  /**
   * `site.json`, or for another locale `site.json` with `site.<locale>.json` laid over it. Throws `ContentReadError` when
   * it is missing or not JSON, `ContentValidationError` when it is invalid.
   */
  getSite(locale?: string): Promise<unknown>
  /** One page by slug (the home page is `index`), or `undefined` when there is none or the slug is not a slug. */
  getPage(slug: string): Promise<Page | undefined>
  /**
   * What the address `pathname` shows: a page, an entry of a declared type, a single, or one page of a listing. The
   * same answer the static build gives for that address, drafts included, since this is what an editor is looking at.
   * Undefined when nothing lives there.
   */
  getRoute(pathname: string): Promise<Route | undefined>
  /**
   * Where the language switcher goes from `route` (see `routeAlternates`), read from the store: the linked translation
   * in each language, otherwise that language's home page. Empty for a site in one language.
   */
  getAlternates(route: Route): Promise<Alternate[]>
  /**
   * The terms of a declared taxonomy in a locale (default: the default locale), in file name order, checked the way the
   * build checks them. Throws when `taxonomy` is not declared.
   */
  getTerms(taxonomy: string, locale?: string): Promise<Term[]>
  /**
   * The link back to the listing, the previous and next entries and the terms (with their archives) of the entry `route`
   * shows, read from the store with drafts, like {@link StoreContent.getRoute}. Undefined for anything but an entry of a
   * declared multi type. See `entryContext`.
   */
  getEntryContext(route: Route): Promise<EntryContext | undefined>
}

export interface StoreContentOptions {
  /**
   * Keep a page that holds a section type the site dropped, and leave that section out of what is returned. The editor
   * needs it to open such a page and remove the section. Default true.
   */
  tolerateOrphans?: boolean
}

export function createStoreContent(model: ContentModel, store: ContentStore, options: StoreContentOptions = {}): StoreContent {
  const locales = resolveLocales(model)
  const main = createLocaleReader(model, store, options)
  /** The reader of one language: the default's store, or the same store one folder down. */
  const readers = new Map<string, LocaleReader>()
  const readerOf = (code: string | undefined): LocaleReader => {
    if (!locales || code === undefined || code === locales.default) return main
    let reader = readers.get(code)
    if (!reader) {
      reader = createLocaleReader(model, localeStore(store, code), options)
      readers.set(code, reader)
    }
    return reader
  }
  /** The locale an address is in, and the address within it: `/de/uber-uns` is `de` and `/uber-uns`. */
  const split = (pathname: string): { code: string | undefined; rest: string } => {
    const path = normalizePath(pathname)
    const code = locales?.others.find((other) => path === `/${other}` || path.startsWith(`/${other}/`))
    return code === undefined ? { code: locales?.default, rest: path } : { code, rest: path.slice(code.length + 1) || '/' }
  }
  const at = (code: string | undefined, path: string) => localePath(locales, code, path)

  return {
    async getSite(locale) {
      if (!locales || locale === undefined || locale === locales.default) return main.getSite()
      // As the editor has them: this language's own pull request over the published settings of the default language.
      const site = await main.getSite({ published: true })
      return localizeSite(model.site, site as never, await readerOf(locale).siteOverrides(`site.${locale}.json`), locale)
    },
    getPage: (slug) => main.getPage(slug),
    getTerms: (taxonomy, locale) => readerOf(locale).getTerms(taxonomy),
    async getEntryContext(route) {
      if (route.kind !== 'page') return undefined
      const types = resolveTypes(model)
      const type = types.get(route.type)
      if (type?.kind !== 'multi' || type === types.pages) return undefined
      const reader = readerOf(route.locale)
      const taxonomies = resolveTaxonomies(model)
      const [entries, listing, locale, termLists] = await Promise.all([
        reader.entriesOf(type),
        type.listing ? reader.listingOf(type) : undefined,
        reader.siteLang(),
        Promise.all(type.taxonomies.map((binding) => reader.getTerms(binding.taxonomy))),
      ])
      return entryContextOf({
        type,
        labels: new Map(taxonomies.list.map((taxonomy) => [taxonomy.id, taxonomy.label] as const)),
        listed: listedEntries(type, entries, { locale, drafts: true }),
        terms: Object.fromEntries(type.taxonomies.map((binding, index) => [binding.taxonomy, termLists[index] ?? []])),
        listing,
        entry: route.page,
        at: (path) => at(route.locale, path),
      })
    },
    async getRoute(pathname) {
      const { code, rest } = split(pathname)
      const route = await readerOf(code).getRoute(rest)
      if (!route || !locales) return route
      return relocate(route, code as string, (path) => at(code, path))
    },
    async getAlternates(route) {
      if (!locales || route.locale === undefined) return []
      const types = resolveTypes(model)
      const type = types.get(route.type)
      const result: Alternate[] = []
      for (const code of locales.list) {
        const isDefault = code === locales.default
        if (code === route.locale) {
          result.push({ locale: code, path: publicPath(route.path), linked: true, current: true, default: isDefault })
          continue
        }
        const reader = readerOf(code)
        if (!(await reader.exists(types.home.key))) continue
        let path: string | undefined
        if (type?.kind === 'single') {
          if (await reader.exists(type.key)) path = at(code, type.path)
        } else if (type?.kind === 'multi' && route.kind === 'listing') {
          const there = await reader.getRoute(route.path.slice(route.locale === locales.default ? 0 : route.locale.length + 1) || '/')
          if (there) path = at(code, there.path)
        } else if (type?.kind === 'multi' && route.kind === 'archive') {
          const key = route.term.translation
          const twin = key === undefined ? undefined : (await reader.getTerms(route.taxonomy)).find((term) => term.translation === key)
          const binding = type.taxonomies.find((item) => item.taxonomy === route.taxonomy)
          if (twin && binding?.archive) {
            const twinTerms = await reader.getTerms(route.taxonomy)
            const there = await reader.getRoute(archivePath(type, binding.archive, termPath(twinTerms, twin.slug), route.pagination.page))
            if (there) path = at(code, there.path)
          }
        } else if (type?.kind === 'multi' && route.page.translation !== undefined) {
          const match = (await reader.entriesOf(type)).find((entry) => entry.translation === route.page.translation)
          if (match) path = at(code, entryPath(type, match.slug))
        }
        result.push({
          locale: code,
          path: publicPath(path ?? at(code, '/')),
          linked: path !== undefined,
          current: false,
          default: isDefault,
        })
      }
      return result
    },
  }
}

/** `route`, read in another locale's store, with its addresses in that locale and its `locale` set. */
function relocate(route: Route, code: string, at: (path: string) => string): Route {
  if (route.kind === 'page') return { ...route, path: at(route.path), locale: code }
  const ancestors = route.kind === 'archive' ? { ancestors: route.ancestors.map((item) => ({ ...item, path: at(item.path) })) } : {}
  return {
    ...route,
    ...ancestors,
    locale: code,
    path: at(route.path),
    entries: route.entries.map((entry) => ({ ...entry, path: at(entry.path) })),
    pagination: {
      ...route.pagination,
      previous: route.pagination.previous && at(route.pagination.previous),
      next: route.pagination.next && at(route.pagination.next),
      links: route.pagination.links.map((link) => ({ ...link, path: at(link.path) })),
    },
  }
}

type LocaleReader = ReturnType<typeof createLocaleReader>

function createLocaleReader(model: ContentModel, store: ContentStore, options: StoreContentOptions) {
  const migrator = createMigrator(model)
  const tolerant = options.tolerateOrphans !== false

  const types = resolveTypes(model)
  const orphans = { tolerateOrphans: tolerant }

  /** One stored page-like document, checked like the build checks it, or undefined when there is no such file. */
  async function document<T extends { sections: unknown[] }>(
    key: string,
    schema: { safeParse(input: unknown): unknown },
    type: string,
    from = store,
  ) {
    const raw = await read(key, 'page', type, from)
    if (raw === undefined) return undefined
    const parsed = schema.safeParse(raw) as
      | { success: true; data: T }
      | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } }
    if (!parsed.success) throw new ContentValidationError(key, parsed.error.issues)
    return withoutOrphanSections(parsed.data, model.sections)
  }

  const entryOf = (type: ContentType, key: string, from = store) =>
    document<Entry>(key, createEntrySchema(model.sections, type, orphans), type.id, from)

  /** Every entry of a type. A listing needs each entry's title and sort field, so it reads them all. */
  async function entriesOf(type: MultiType): Promise<Entry[]> {
    const names = ((await store.list(type.dir)) ?? []).filter(
      (name) => name.endsWith('.json') && !name.startsWith('.') && !name.startsWith('_'),
    )
    const found = await Promise.all(names.map((name) => entryOf(type, `${type.dir}/${name}`)))
    return found.filter((entry): entry is Entry => entry !== undefined)
  }

  async function siteLang(): Promise<string> {
    const raw = await read(SITE_KEY, 'site')
    const lang = typeof raw === 'object' && raw !== null && 'lang' in raw ? raw.lang : undefined
    return typeof lang === 'string' && lang !== '' ? lang : 'en'
  }

  async function read(key: string, kind: DocumentKind, type?: string, from = store): Promise<unknown> {
    const text = await from.read(key)
    if (text === undefined) return undefined
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch (error) {
      throw new ContentReadError(key, `Invalid JSON in ${key}: ${error instanceof Error ? error.message : String(error)}`)
    }
    const upgraded = migrator.upgrade(raw, kind, type)
    if (!upgraded.ok) throw new ContentValidationError(key, [{ path: [], message: upgraded.message }])
    return upgraded.value
  }

  const taxonomies = resolveTaxonomies(model)

  /** Every term of a taxonomy, checked like the build checks them: schema, then parents. */
  async function getTerms(id: string): Promise<Term[]> {
    const taxonomy = taxonomies.get(id)
    if (!taxonomy) throw new TaxonomiesError(`"${id}" is not a declared taxonomy.`)
    // `_archive.json` beside the terms is the taxonomy's archive template, not a term.
    const names = ((await store.list(taxonomy.dir)) ?? []).filter((name) => name.endsWith('.json') && !/^[._]/.test(name)).sort()
    const schema = createTermSchema(taxonomy)
    const terms: Term[] = []
    for (const name of names) {
      const key = termKey(taxonomy, name.slice(0, -'.json'.length))
      const raw = await read(key, 'term', taxonomy.id)
      if (raw === undefined) continue
      const parsed = schema.safeParse(raw)
      if (!parsed.success) throw new ContentValidationError(key, parsed.error.issues)
      terms.push(parsed.data)
    }
    try {
      termAncestors(taxonomy, terms)
    } catch (error) {
      if (!(error instanceof TaxonomiesError)) throw error
      throw new ContentValidationError(taxonomy.dir, [{ path: ['parent'], message: error.message }])
    }
    return terms
  }

  return {
    exists: (key: string) => store.exists(key),
    entriesOf,
    getTerms,
    siteLang,
    /** A type's listing page document, or undefined while it was never saved. */
    listingOf: (type: MultiType) =>
      document<ListingDocument>(listingKey(type), createListingSchema(model.sections, orphans), LISTING_MIGRATION_TYPE),
    /** A language's site overrides, parsed, or undefined. They carry no schema version to migrate. */
    async siteOverrides(key: string): Promise<unknown> {
      const text = await editedIn(store, { kind: 'site' }).read(key)
      if (text === undefined) return undefined
      try {
        return JSON.parse(text)
      } catch (error) {
        throw new ContentReadError(key, `Invalid JSON in ${key}: ${error instanceof Error ? error.message : String(error)}`)
      }
    },
    async getSite({ published = false } = {}): Promise<unknown> {
      const raw = await read(SITE_KEY, 'site', undefined, published ? store : editedIn(store, { kind: 'site' }))
      if (raw === undefined) throw new ContentReadError(SITE_KEY, `Content file not found: ${SITE_KEY}`, { missing: true })
      const parsed = model.site.schema.safeParse(raw)
      if (!parsed.success) throw new ContentValidationError(SITE_KEY, parsed.error.issues)
      return parsed.data
    },

    async getPage(slug: string): Promise<Page | undefined> {
      if (!slugSchema.safeParse(slug).success) return undefined
      const key = pageKey(slug)
      const raw = await read(key, 'page', undefined, editedIn(store, { kind: 'page', slug }))
      if (raw === undefined) return undefined
      const parsed = (tolerant ? createTolerantPageSchema(model.sections) : createPageSchema(model.sections)).safeParse(raw)
      if (!parsed.success) throw new ContentValidationError(key, parsed.error.issues)
      return withoutOrphanSections(parsed.data as Page, model.sections)
    },
    async getRoute(pathname: string): Promise<Route | undefined> {
      const match = matchPath(types, pathname)
      if (match === null) return undefined
      if (match.kind === 'single') {
        const { type } = match
        const page = (await entryOf(type, type.key, editedIn(store, singleScope(type)))) ?? (type.builtIn ? undefined : emptySingle(type))
        return page && { kind: 'page', type: type.id, path: type.path, page }
      }
      if (match.kind === 'entry') {
        const { type, slug } = match
        // The home page is stored among the pages as `index`, but its address is `/`, not `/index`.
        if (type === types.pages && slug === types.home.slug) return undefined
        const page = await entryOf(type, entryKey(type, slug), editedIn(store, entryScope(type, slug)))
        return page && page.slug === slug ? { kind: 'page', type: type.id, path: normalizePath(pathname), page } : undefined
      }
      if (match.kind === 'archive') {
        const { type, binding, term, page } = match
        const taxonomy = taxonomies.get(binding.taxonomy)
        const [entries, terms, locale, template] = await Promise.all([
          entriesOf(type),
          getTerms(binding.taxonomy),
          siteLang(),
          taxonomy
            ? document<ListingDocument>(
                archiveKey(taxonomy),
                createListingSchema(model.sections, orphans),
                ARCHIVE_MIGRATION_TYPE,
                editedIn(store, { kind: 'archive', taxonomy: taxonomy.id }),
              )
            : undefined,
        ])
        // Read in the editor: an archive shows before anything is filed under its term, so it can be set up.
        const route = archiveRoute(type, binding, terms, term, listedEntries(type, entries, { locale, drafts: true }), page, {
          ...(template ? { template } : {}),
          keepEmpty: true,
        })
        // A term lives at its whole path only: `/blog/category/theatre` is not the archive of culture > theatre.
        return route && route.path === normalizePath(pathname) ? route : undefined
      }
      const { type, page } = match
      const [entries, listing, locale] = await Promise.all([
        entriesOf(type),
        document<ListingDocument>(
          listingKey(type),
          createListingSchema(model.sections, orphans),
          LISTING_MIGRATION_TYPE,
          editedIn(store, { kind: 'listing', type: type.id }),
        ),
        siteLang(),
      ])
      return listingRoute(type, listing, listedEntries(type, entries, { locale, drafts: true }), page)
    },
  }
}

/**
 * Where the language switcher goes from the page at an address, read from `store` (the default language's): what the
 * editor's live header preview draws. Empty when nothing lives at the address.
 */
export function alternatesAt(model: ContentModel, store: ContentStore): (pathname: string) => Promise<Alternate[]> {
  const content = createStoreContent(model, store)
  return async (pathname) => {
    try {
      const route = await content.getRoute(pathname)
      return route ? await content.getAlternates(route) : []
    } catch {
      // A page that does not read (invalid while being edited) still gets its header drawn, without the switcher.
      return []
    }
  }
}
