import fs from 'node:fs'
import path from 'node:path'
import type { z } from 'zod'
import { ContentReadError, ContentValidationError, type ContentIssue } from './errors.js'
import {
  LISTING_FILE,
  LISTING_MIGRATION_TYPE,
  SINGLES_DIR,
  createEntrySchema,
  createListingSchema,
  resolveTypes,
  type ContentType,
  type Entry,
  type ListingDocument,
  type MultiType,
} from './content-types.js'
import {
  checkLocaleSlugs,
  checkSiteLang,
  mergeSiteOverlay,
  resolveLocales,
  siteOverlayIssues,
  translationClashes,
  type TranslatableDocument,
} from './locales.js'
import type { ContentModel, SectionRegistry } from './model.js'
import { createPageSchema, createTolerantPageSchema, type Page } from './page.js'
import { REDIRECTS_KEY, redirectsSchema, type Redirect } from './redirects.js'
import type { SectionOf } from './section-schema.js'
import { SCHEMA_VERSION_KEY, createMigrator, type ContentMigrator, type DocumentKind } from './migrate.js'
import type { SiteDefinition, SiteOf } from './site.js'
import {
  ARCHIVE_MIGRATION_TYPE,
  TaxonomiesError,
  archiveKey,
  createTermSchema,
  resolveTaxonomies,
  termAncestors,
  type Term,
} from './taxonomies.js'

export interface LoadOptions {
  /** Upgrades files written under an older `schemaVersion`. `loadContent` builds it from the model. */
  migrator?: ContentMigrator
  /**
   * Keep a page's sections whose `type` the site no longer defines, instead of failing. For config-time
   * code that does not render sections (the sitemap filter, the `site` URL), so `astro dev` still starts and
   * the editor can open the page and remove the section. The collections and the build stay strict.
   */
  tolerateOrphans?: boolean
}

/** The documents of one locale. */
export interface LocaleContent<TModel extends ContentModel = ContentModel> {
  site: SiteOf<TModel['site']>
  /** Everything in `pages/`: the home page (`index`), the 404 page and the pages. */
  pages: Page<SectionOf<TModel['sections']>>[]
  /** The entries of each type the model declares, by type id, in file name order. Empty for a model with no types. */
  entries: Record<string, Entry[]>
  /** The listing page document of each type that has one saved, by type id. */
  listings: Record<string, ListingDocument>
  /** The archive template of each declared taxonomy that has one saved, by taxonomy id. Absent without taxonomies. */
  archives?: Record<string, ListingDocument>
  /** The document of each declared single that has been saved, by type id. */
  singles: Record<string, Entry>
  /** The terms of each declared taxonomy, by taxonomy id, in file name order. Absent when the model declares none. */
  terms?: Record<string, Term[]>
}

/** The site's content. The top level is the default locale, which is the whole site when the model has no locales. */
export interface LoadedContent<TModel extends ContentModel = ContentModel> extends LocaleContent<TModel> {
  /**
   * Every other locale, by code: `content/<code>/` and `site.<code>.json` over `site.json`, with `site.lang` set to the
   * code. A locale nobody has written for yet has no pages. Absent when the model has no locales.
   */
  localized?: Record<string, LocaleContent<TModel>>
  /** The rows of `redirects.json`, in every language. Absent while the site has no such file. See `siteRedirects()`. */
  redirects?: Redirect[]
}

/**
 * Load `site.json` and `pages/*.json` from a content directory, plus the other locales when the model has them.
 * Throws {@link ContentReadError} or {@link ContentValidationError} with the file path.
 */
export function loadContent<TModel extends ContentModel>(
  contentDir: string,
  model: TModel,
  options: Pick<LoadOptions, 'tolerateOrphans'> = {},
): LoadedContent<TModel> {
  const migrator = createMigrator(model)
  const locales = resolveLocales(model)
  const site = loadSite(contentDir, model.site, { migrator }) as SiteOf<TModel['site']>
  const main = loadLocale(contentDir, model, site, migrator, options.tolerateOrphans === true, 'throw')
  const redirects = loadRedirects(contentDir)
  if (!locales) return { ...main, ...redirects }
  checkSiteLang(locales, (site as { lang?: string }).lang, path.join(contentDir, 'site.json'))
  checkLocaleSlugs(
    locales,
    main.pages.map((page) => page.slug),
    path.join(contentDir, 'pages'),
  )
  checkTranslationKeys(contentDir, model, main)
  const localized: Record<string, LocaleContent<TModel>> = {}
  for (const code of locales.others) {
    const dir = path.join(contentDir, code)
    const localeSite = loadLocaleSite(contentDir, code, model.site, migrator) as SiteOf<TModel['site']>
    const content = loadLocale(dir, model, localeSite, migrator, options.tolerateOrphans === true, 'empty')
    checkTranslationKeys(dir, model, content)
    localized[code] = content
  }
  return { ...main, localized, ...redirects }
}

/** `redirects.json`, where there is one. It holds no section or site data, so a site's migrations never see it. */
function loadRedirects(contentDir: string): { redirects?: Redirect[] } {
  const file = path.join(contentDir, REDIRECTS_KEY)
  if (!fs.existsSync(file)) return {}
  const parsed = redirectsSchema.safeParse(readJsonFile(file))
  if (!parsed.success) throw new ContentValidationError(file, toIssues(parsed.error.issues))
  return { redirects: parsed.data.redirects }
}

function loadLocale<TModel extends ContentModel>(
  contentDir: string,
  model: TModel,
  site: SiteOf<TModel['site']>,
  migrator: ContentMigrator,
  tolerateOrphans: boolean,
  missingPages: 'empty' | 'throw',
): LocaleContent<TModel> {
  const types = resolveTypes(model)
  const entries: Record<string, Entry[]> = {}
  const listings: Record<string, ListingDocument> = {}
  const singles: Record<string, Entry> = {}
  for (const type of types.multi) {
    if (type === types.pages) continue
    const dir = path.join(contentDir, type.dir)
    const schema = createEntrySchema(model.sections, type, { tolerateOrphans })
    // A type nobody has written an entry for yet has no folder. That is an empty type, not an error.
    const files = jsonFiles(dir, { missing: 'empty' }).filter((name) => !name.startsWith('_'))
    entries[type.id] = uniqueSlugs(
      dir,
      files,
      files.map((name) => parseFile(path.join(dir, name), schema, migrator, 'page', type.id)),
    )
    const listingFile = path.join(dir, LISTING_FILE)
    if (type.listing && fs.existsSync(listingFile)) {
      listings[type.id] = parseFile(
        listingFile,
        createListingSchema(model.sections, { tolerateOrphans }),
        migrator,
        'page',
        LISTING_MIGRATION_TYPE,
      )
    }
  }
  for (const type of types.singles) {
    const file = path.join(contentDir, type.key)
    if (type.builtIn || !fs.existsSync(file)) continue
    singles[type.id] = parseFile(file, createEntrySchema(model.sections, type, { tolerateOrphans }), migrator, 'page', type.id)
  }
  const terms = loadTerms(contentDir, model, migrator)
  const archives = terms ? loadArchives(contentDir, model, migrator, tolerateOrphans) : undefined
  return {
    site,
    pages: loadPages<TModel['sections']>(contentDir, model.sections, {
      migrator,
      tolerateOrphans,
      missing: missingPages,
      // The home and 404 pages are stored among the pages but are not of the `pages` type.
      typeOf: (slug: string) => (slug === types.home.slug ? types.home : slug === types.notFound.slug ? types.notFound : types.pages),
    }),
    entries,
    listings,
    singles,
    ...(terms ? { terms } : {}),
    ...(archives ? { archives } : {}),
  }
}

/** The archive template of each declared taxonomy, where one was saved. */
function loadArchives(
  contentDir: string,
  model: ContentModel,
  migrator: ContentMigrator,
  tolerateOrphans: boolean,
): Record<string, ListingDocument> {
  const result: Record<string, ListingDocument> = {}
  for (const taxonomy of resolveTaxonomies(model).list) {
    const file = path.join(contentDir, archiveKey(taxonomy))
    if (!fs.existsSync(file)) continue
    result[taxonomy.id] = parseFile(
      file,
      createListingSchema(model.sections, { tolerateOrphans }),
      migrator,
      'page',
      ARCHIVE_MIGRATION_TYPE,
    )
  }
  return result
}

/**
 * The terms of every declared taxonomy under `contentDir`, checked: each file against its taxonomy's schema, slugs
 * unique, parents real and loop-free, one term per translation key. Undefined when the model declares no taxonomy.
 */
function loadTerms(contentDir: string, model: ContentModel, migrator: ContentMigrator): Record<string, Term[]> | undefined {
  const taxonomies = resolveTaxonomies(model)
  if (taxonomies.list.length === 0) return undefined
  const result: Record<string, Term[]> = {}
  for (const taxonomy of taxonomies.list) {
    const dir = path.join(contentDir, taxonomy.dir)
    // A taxonomy nobody has added a term to yet has no folder. That is an empty taxonomy, not an error.
    // `_archive.json` beside the terms is the taxonomy's archive template, not a term.
    const files = jsonFiles(dir, { missing: 'empty' }).filter((name) => !name.startsWith('_'))
    const schema = createTermSchema(taxonomy)
    const terms = uniqueSlugs(
      dir,
      files,
      files.map((name) => parseFile(path.join(dir, name), schema, migrator, 'term', taxonomy.id)),
    )
    try {
      termAncestors(taxonomy, terms)
    } catch (error) {
      if (!(error instanceof TaxonomiesError)) throw error
      throw new ContentValidationError(dir, [{ path: ['parent'], message: error.message }])
    }
    const clashes = translationClashes(terms)
    if (clashes.length > 0) {
      throw new ContentValidationError(
        dir,
        clashes.map((clash) => ({
          path: ['translation'],
          message: `The terms ${clash.slugs.join(', ')} all use the translation key "${clash.key}". One term per language.`,
        })),
      )
    }
    result[taxonomy.id] = terms
  }
  return result
}

/**
 * The site settings of a locale other than the default: `site.json` with `site.<code>.json` laid over it. The overrides
 * may only touch texts and links ({@link SITE_LOCALE_KEYS}); `lang` becomes the locale's code.
 */
export function loadLocaleSite<TDefinition extends SiteDefinition>(
  contentDir: string,
  code: string,
  site: TDefinition,
  migrator: ContentMigrator = createMigrator(),
): SiteOf<TDefinition> {
  const basePath = path.join(contentDir, 'site.json')
  const overlayPath = path.join(contentDir, `site.${code}.json`)
  const overlay = fs.existsSync(overlayPath) ? readJsonFile(overlayPath) : {}
  const issues = siteOverlayIssues(overlay)
  if (issues.length > 0) throw new ContentValidationError(overlayPath, issues)
  const upgraded = migrator.upgrade(readJsonFile(basePath), 'site')
  if (!upgraded.ok) throw new ContentValidationError(basePath, [{ path: [SCHEMA_VERSION_KEY], message: upgraded.message }])
  const merged = mergeSiteOverlay(upgraded.value, overlay) as Record<string, unknown>
  const result = (site.schema as z.ZodType<SiteOf<TDefinition>>).safeParse({ ...merged, lang: code })
  if (!result.success) throw new ContentValidationError(overlayPath, toIssues(result.error.issues))
  return result.data
}

/** Home, 404 and singles pair by file name, so they take no key; elsewhere a key names one page per type and locale. */
function checkTranslationKeys(
  contentDir: string,
  model: ContentModel,
  content: {
    pages: readonly TranslatableDocument[]
    entries: Readonly<Record<string, readonly TranslatableDocument[]>>
    singles: Readonly<Record<string, TranslatableDocument>>
  },
): void {
  const types = resolveTypes(model)
  const pagesDir = path.join(contentDir, 'pages')
  const issues: ContentIssue[] = []
  for (const page of content.pages) {
    if ((page.slug === types.home.slug || page.slug === types.notFound.slug) && page.translation !== undefined) {
      issues.push({
        path: [page.slug, 'translation'],
        message: 'The home and 404 pages are paired by file name and take no translation key.',
      })
    }
  }
  for (const clash of translationClashes(content.pages)) {
    issues.push({
      path: ['translation'],
      message: `The pages ${clash.slugs.join(', ')} all use the translation key "${clash.key}". One page per language.`,
    })
  }
  if (issues.length > 0) throw new ContentValidationError(pagesDir, issues)
  for (const [id, entries] of Object.entries(content.entries)) {
    const clashes = translationClashes(entries)
    if (clashes.length === 0) continue
    throw new ContentValidationError(
      path.join(contentDir, (types.get(id) as MultiType).dir),
      clashes.map((clash) => ({
        path: ['translation'],
        message: `The entries ${clash.slugs.join(', ')} all use the translation key "${clash.key}". One entry per language.`,
      })),
    )
  }
  for (const [id, single] of Object.entries(content.singles)) {
    if (single.translation !== undefined) {
      throw new ContentValidationError(path.join(contentDir, SINGLES_DIR, `${id}.json`), [
        { path: ['translation'], message: 'A single is paired by file name and takes no translation key.' },
      ])
    }
  }
}

/** Names of the `.json` files directly inside `dir`, sorted. */
function jsonFiles(dir: string, options: { missing: 'empty' | 'throw' }): string[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    if (isErrno(error) && error.code === 'ENOENT') {
      if (options.missing === 'empty') return []
      throw new ContentReadError(dir, `Pages directory not found: ${dir}`, { missing: true })
    }
    const message = error instanceof Error ? error.message : String(error)
    throw new ContentReadError(dir, `Unable to read pages directory ${dir}: ${message}`)
  }
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
}

function uniqueSlugs<T extends { slug: string }>(dir: string, files: readonly string[], documents: T[]): T[] {
  const seen = new Map<string, string>()
  for (const [index, document] of documents.entries()) {
    const filePath = path.join(dir, files[index] ?? '')
    const previous = seen.get(document.slug)
    if (previous !== undefined) {
      throw new ContentValidationError(filePath, [
        {
          path: ['slug'],
          message: `Duplicate slug "${document.slug}" (also defined in ${previous})`,
        },
      ])
    }
    seen.set(document.slug, filePath)
  }
  return documents
}

/** Validate and return `contentDir/site.json`. */
export function loadSite<TDefinition extends SiteDefinition>(
  contentDir: string,
  site: TDefinition,
  { migrator = createMigrator() }: Pick<LoadOptions, 'migrator'> = {},
): SiteOf<TDefinition> {
  const filePath = path.join(contentDir, 'site.json')
  return parseFile(filePath, site.schema as z.ZodType<SiteOf<TDefinition>>, migrator, 'site')
}

/**
 * Validate every `contentDir/pages/*.json` file.
 * Pages are returned in filename order. Slugs must be unique.
 */
export function loadPages<TRegistry extends SectionRegistry>(
  contentDir: string,
  registry: TRegistry,
  {
    migrator = createMigrator(),
    tolerateOrphans = false,
    typeOf,
    missing = 'throw',
  }: LoadOptions & { typeOf?: (slug: string) => ContentType; missing?: 'empty' | 'throw' } = {},
): Page<SectionOf<TRegistry>>[] {
  const pagesDir = path.join(contentDir, 'pages')
  const files = jsonFiles(pagesDir, { missing })
  const pageSchema = (tolerateOrphans ? createTolerantPageSchema(registry) : createPageSchema(registry)) as z.ZodType<
    Page<SectionOf<TRegistry>>
  >
  const pages = files.map((name) => {
    const filePath = path.join(pagesDir, name)
    if (!typeOf) return parseFile(filePath, pageSchema, migrator, 'page')
    // Which schema applies depends on the slug inside the file, so read it before validating.
    const raw = readJsonFile(filePath)
    const type = typeOf(typeof raw === 'object' && raw !== null && 'slug' in raw && typeof raw.slug === 'string' ? raw.slug : '')
    const schema = createEntrySchema(registry, type, { tolerateOrphans }) as unknown as z.ZodType<Page<SectionOf<TRegistry>>>
    return parseFile(filePath, schema, migrator, 'page', type.id)
  })
  return uniqueSlugs(pagesDir, files, pages)
}

function parseFile<T>(filePath: string, schema: z.ZodType<T>, migrator: ContentMigrator, kind: DocumentKind, type?: string): T {
  const upgraded = migrator.upgrade(readJsonFile(filePath), kind, type)
  if (!upgraded.ok) {
    throw new ContentValidationError(filePath, [{ path: [SCHEMA_VERSION_KEY], message: upgraded.message }])
  }
  const result = schema.safeParse(upgraded.value)
  if (!result.success) {
    throw new ContentValidationError(filePath, toIssues(result.error.issues))
  }
  return result.data
}

function readJsonFile(filePath: string): unknown {
  let raw: string
  try {
    raw = fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    if (isErrno(error) && error.code === 'ENOENT') {
      throw new ContentReadError(filePath, `Content file not found: ${filePath}`, { missing: true })
    }
    const message = error instanceof Error ? error.message : String(error)
    throw new ContentReadError(filePath, `Unable to read ${filePath}: ${message}`)
  }

  try {
    return JSON.parse(raw) as unknown
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new ContentReadError(filePath, `Invalid JSON in ${filePath}: ${message}`)
  }
}

function toIssues(issues: readonly { path: PropertyKey[]; message: string }[]): ContentIssue[] {
  return issues.map((issue) => ({
    path: [...issue.path],
    message: issue.message,
  }))
}

function isErrno(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error
}
