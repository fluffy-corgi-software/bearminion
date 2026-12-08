import { getCollection, getEntry } from 'astro:content'
import type { Site } from '../components/organisms/site-definition'
import {
  ARCHIVE_ENTRY,
  LISTINGS_COLLECTION,
  LOCALE_SITES_COLLECTION,
  SINGLES_COLLECTION,
  entryContext,
  findRoute,
  localeCollection,
  localizeSite,
  resolveLocales,
  resolveTaxonomies,
  resolveTypes,
  siteRoutes,
  termsCollection,
  withoutOrphanSections,
  type ContentModel,
  type Entry,
  type EntryContext,
  type ListingDocument,
  type Route,
  type RouteOptions,
  type SiteContent,
  type Term,
} from 'bearminion'
import type { Page } from '../components/sections/definitions'
import { contentModel } from './content-model'

/** In dev the collection can hold sections the site no longer defines. They are not drawn. */
const drawable = <TDocument extends { sections: readonly unknown[] }>(document: TDocument): TDocument =>
  withoutOrphanSections(document, contentModel.sections)

/** The site's languages from `content-model.ts`, or null for a site in one language. */
const locales = resolveLocales(contentModel as ContentModel)

/** The collections of the content types the model declares are named at run time, so Astro has no types for them. */
const collectionOf = getCollection as unknown as (name: string) => Promise<{ id: string; data: unknown }[]>
const entryOf = getEntry as unknown as (collection: string, id: string) => Promise<{ data: unknown } | undefined>

/** True for the default language, which keeps the collections and addresses of a site without locales. */
const isDefault = (locale: string | undefined) => !locales || locale === undefined || locale === locales.default

/**
 * `content/site.json`, validated by the `site` collection. For another language, with its `site.<locale>.json`
 * overrides laid over it and `lang` set to the language.
 */
export async function getSite(locale?: string): Promise<Site> {
  const entry = await getEntry('site', 'site')
  if (!entry) throw new Error('content/site.json is missing')
  if (isDefault(locale)) return entry.data
  // A language without its own `site.<locale>.json` is fine: read the list, so Astro does not warn about a missing entry.
  const overlay = (await collectionOf(LOCALE_SITES_COLLECTION)).find((item) => item.id === locale)
  return localizeSite(contentModel.site, entry.data, overlay?.data, locale as string)
}

/** One page by slug (the home page is `index`), or undefined. */
export async function getPage(slug: string): Promise<Page | undefined> {
  const entry = await getEntry('pages', slug)
  return entry && drawable(entry.data)
}

/** Every page except the slugs in `exclude`. */
export async function getPages(exclude: readonly string[] = []): Promise<Page[]> {
  return (await getCollection('pages', ({ id }) => !exclude.includes(id))).map((entry) => drawable(entry.data))
}

/** The documents of one language: the default's own collections, or another language's `bm-<locale>-*` ones. */
async function contentOf(locale?: string): Promise<SiteContent> {
  const own = isDefault(locale)
  const name = (collection: Parameters<typeof localeCollection>[1], fallback: string) =>
    own ? fallback : localeCollection(locale as string, collection)
  const types = resolveTypes(contentModel)
  const entries: Record<string, Entry[]> = {}
  const listings: Record<string, ListingDocument> = {}
  const singles: Record<string, Entry> = {}
  for (const type of types.multi) {
    if (type === types.pages) continue
    entries[type.id] = (await collectionOf(name(`type-${type.id}`, type.id))).map((entry) => drawable(entry.data as Entry))
    // A listing page that was never saved has no file; the route then shows the type's label and the list.
    const listing = type.listing ? await entryOf(name('listings', LISTINGS_COLLECTION), type.id) : undefined
    if (listing) listings[type.id] = drawable(listing.data as ListingDocument)
  }
  for (const type of types.singles) {
    const single = type.builtIn ? undefined : await entryOf(name('singles', SINGLES_COLLECTION), type.id)
    if (single) singles[type.id] = drawable(single.data as Entry)
  }
  const pages = own ? await getPages() : (await collectionOf(name('pages', 'pages'))).map((entry) => drawable(entry.data as Page))
  // The terms of each taxonomy in content-model.ts, for archive pages and for entries that show their categories or tags.
  const taxonomies = resolveTaxonomies(contentModel).list
  if (taxonomies.length === 0) return { pages, entries, listings, singles }
  const terms: Record<string, Term[]> = {}
  const archives: Record<string, ListingDocument> = {}
  for (const taxonomy of taxonomies) {
    const collection = await collectionOf(termsCollection(taxonomy.id, own ? undefined : locale))
    terms[taxonomy.id] = collection.filter((entry) => entry.id !== ARCHIVE_ENTRY).map((entry) => entry.data as Term)
    // `_archive.json` beside the terms: the sections and SEO every archive page of the taxonomy shares.
    const archive = collection.find((entry) => entry.id === ARCHIVE_ENTRY)
    if (archive) archives[taxonomy.id] = drawable(archive.data as ListingDocument)
  }
  return { pages, entries, listings, singles, terms, archives }
}

/**
 * Everything the site publishes: the pages, plus the entries, listing pages and singles of the content types declared
 * in `content-model.ts`, the terms of its taxonomies, and with locales the same for every other language under
 * `localized`. A model with no `types`, `taxonomies` or `locales` has only pages.
 */
export async function getContent(): Promise<SiteContent> {
  const content = await contentOf()
  if (!locales) return content
  const localized: Record<string, SiteContent> = {}
  for (const code of locales.others) localized[code] = await contentOf(code)
  return { ...content, localized }
}

/** Lists are ordered in the site's language. `astro dev` also shows entries marked as drafts; a build leaves them out. */
async function routeOptions(): Promise<RouteOptions> {
  return { locale: (await getSite()).lang ?? 'en', drafts: import.meta.env.DEV }
}

/** Every address of the site with what it shows: pages, entries, singles and each page of a listing, in every language. */
export async function getRoutes(): Promise<Route[]> {
  return siteRoutes(contentModel, await getContent(), await routeOptions())
}

/** What the address `pathname` shows, or undefined when nothing lives there. */
export async function getRoute(pathname: string): Promise<Route | undefined> {
  return findRoute(contentModel, await getContent(), pathname, await routeOptions())
}

/** An entry's link back to its listing, its previous and next entries and its terms; undefined for anything else. */
export async function getEntryContext(route: Route): Promise<EntryContext | undefined> {
  return entryContext(contentModel, await getContent(), route, await routeOptions())
}
