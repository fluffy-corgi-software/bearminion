import type { z } from 'zod'
import { missingAssetIssues } from '../asset-paths.js'
import {
  createEntrySchema,
  createListingSchema,
  type Entry,
  LISTING_MIGRATION_TYPE,
  listingKey,
  type MultiType,
  type SingleType,
} from '../content-types.js'
import type { EditorContext } from '../editor-context.js'
import { type DocumentKind, SCHEMA_VERSION_KEY } from '../migrate.js'
import type { EntryTerms } from '../page.js'
import { isOrphanSection } from '../section-schema.js'
import { stableStringify } from '../stable-json.js'
import { StoreError, StoreKeyError } from '../store-error.js'
import { ARCHIVE_MIGRATION_TYPE, archiveKey, type Taxonomy } from '../taxonomies.js'
import { type FieldIssue, fieldIssues } from '../validate.js'
import { contentFailure, json, problem, readJsonBody, validation } from './body.js'
import { isPages, typesOf } from './context.js'
import { documentType, validateEntry } from './pages.js'
import type { PagePlan } from './save.js'

/*
 * Stored documents, for the routes that read or write them: entries by type, and the ones with a fixed place (singles, listing
 * pages, archive templates).
 */

export interface StoredPage {
  /** Store key, `pages/<file>.json`. */
  key: string
  fileName: string
  page: Entry
}

/** A locale's site overrides, the redirects and the image library. They are written as they are: no schema version. */
const UNVERSIONED_KEY = /^(?:site\.[a-z0-9-]+|redirects|media(?:\.[a-z0-9-]+)?)\.json$/

export function withoutKey<T extends object>(value: T, key: string): T {
  const { [key]: _dropped, ...rest } = value as Record<string, unknown>
  return rest as T
}

/**
 * The parsed document at `key`, upgraded to the current version, or undefined when it is missing or cannot be read.
 * `unreadable` collects the keys of the files that are there but told us nothing.
 */
export async function readStoredJson(
  context: EditorContext,
  key: string,
  kind: DocumentKind,
  unreadable?: string[],
  /** The type or taxonomy the migrations of `kind` are registered for. */
  type?: string,
): Promise<unknown> {
  try {
    const text = await context.store.read(key)
    if (text === undefined) return undefined
    const upgraded = context.migrator.upgrade(JSON.parse(text), kind, type)
    if (upgraded.ok) return upgraded.value
  } catch (error) {
    if (error instanceof StoreError) throw error
  }
  unreadable?.push(key)
  return undefined
}

/** A document as its file holds it: sorted keys, two spaces, a trailing newline, and its version where it has one. */
export function documentText(context: EditorContext, key: string, value: unknown): string {
  return stableStringify(UNVERSIONED_KEY.test(key) ? value : context.migrator.stamp(value as object))
}

/** Write documents in the layout every file uses, and remove others, as one change. */
export async function writeDocuments(
  context: EditorContext,
  documents: readonly (readonly [key: string, value: unknown])[],
  removals: readonly string[] = [],
): Promise<void> {
  await context.store.apply([
    ...documents.map(([key, value]) => ({
      type: 'write' as const,
      key,
      text: documentText(context, key, value),
    })),
    ...removals.map((key) => ({ type: 'remove' as const, key })),
  ])
}

const orphanKey = (section: { id: string; type: string }): string => `${section.id}:${section.type}`

/** The editor may keep an orphaned section the stored document already has, but never add one. */
export function addedOrphans(
  context: EditorContext,
  stored: readonly { id: string; type: string }[],
  sections: readonly { id: string; type: string }[],
): FieldIssue[] {
  const kept = new Set(stored.filter((section) => isOrphanSection(context.sections, section)).map(orphanKey))
  return sections.flatMap((section, index) =>
    isOrphanSection(context.sections, section) && !kept.has(orphanKey(section))
      ? [
          {
            path: `sections.${index}.type`,
            message: `Unknown section type "${section.type}". Expected one of: ${Object.keys(context.sections).join(', ')}.`,
          },
        ]
      : [],
  )
}

const emptySeo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })

interface StoredDocument {
  key: string
  schema: z.ZodType<{ sections: { id: string; type: string }[] }>
  /** What a migration is told the document is. */
  migrateAs: string
  /** What is served while the file does not exist yet, or undefined when the file must exist. */
  fallback: unknown
}

export function singleDocument(context: EditorContext, type: SingleType): StoredDocument {
  return {
    key: type.key,
    schema: createEntrySchema(context.sections, type, { tolerateOrphans: true }) as StoredDocument['schema'],
    migrateAs: type.id,
    // Every site has a home page and a 404 page. A single the site declares starts empty until its first save.
    fallback: type.builtIn
      ? undefined
      : { slug: type.slug, title: type.label, seo: emptySeo(type.label), sections: [], ...(type.fields ? { fields: {} } : {}) },
  }
}

export function listingDocument(context: EditorContext, type: MultiType): StoredDocument {
  return {
    key: listingKey(type),
    schema: createListingSchema(context.sections, { tolerateOrphans: true }) as StoredDocument['schema'],
    migrateAs: LISTING_MIGRATION_TYPE,
    fallback: { title: type.label, seo: emptySeo(type.label), sections: [] },
  }
}

/** A taxonomy's archive template: the sections and SEO shared by the archive pages of all its terms. */
export function archiveDocument(context: EditorContext, taxonomy: Taxonomy): StoredDocument {
  const title = `${taxonomy.label} archive`
  return {
    key: archiveKey(taxonomy),
    schema: createListingSchema(context.sections, { tolerateOrphans: true }) as StoredDocument['schema'],
    migrateAs: ARCHIVE_MIGRATION_TYPE,
    fallback: { title, seo: emptySeo(title), sections: [] },
  }
}

type ReadDocument =
  { document: unknown; stored: { sections: { id: string; type: string }[] } | null; response?: undefined } | { response: Response }

export async function readDocument(context: EditorContext, target: StoredDocument): Promise<ReadDocument> {
  const text = await context.store.read(target.key)
  if (text === undefined) {
    if (target.fallback === undefined) return { response: problem(404, 'not_found', `Content file not found: ${target.key}`) }
    // The defaults may not satisfy the type's own fields yet; the editor fills them in and the save validates.
    const parsed = target.schema.safeParse(target.fallback)
    return { document: parsed.success ? parsed.data : target.fallback, stored: null }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text) as unknown
  } catch (error) {
    return {
      response: problem(400, 'invalid_json', `Invalid JSON in ${target.key}: ${error instanceof Error ? error.message : String(error)}`),
    }
  }
  const invalid = (issues: FieldIssue[]): ReadDocument => ({
    response: json(422, { error: 'validation', message: `Invalid content in ${target.key}.`, issues }),
  })
  const upgraded = context.migrator.upgrade(raw, 'page', target.migrateAs)
  if (!upgraded.ok) return invalid([{ path: SCHEMA_VERSION_KEY, message: upgraded.message }])
  const parsed = target.schema.safeParse(upgraded.value)
  if (!parsed.success) return invalid(fieldIssues(parsed.error))
  return { document: parsed.data, stored: parsed.data }
}

export async function getDocument(context: EditorContext, target: StoredDocument): Promise<Response> {
  const read = await readDocument(context, target)
  return read.response ?? json(200, read.document)
}

/** Plan the save of a document that has one fixed place: a single, or a type's listing page. The first save creates the file. */
export async function planFixedSave(context: EditorContext, target: StoredDocument, input: unknown, slug?: string): Promise<PagePlan> {
  const upgraded = context.migrator.upgrade(input, 'page', target.migrateAs)
  if (!upgraded.ok) return { issues: [{ path: SCHEMA_VERSION_KEY, message: upgraded.message }] }
  const parsed = target.schema.safeParse(upgraded.value)
  if (!parsed.success) return { issues: fieldIssues(parsed.error) }
  const document = parsed.data
  if (slug !== undefined && (document as { slug?: unknown }).slug !== slug) {
    return { response: problem(400, 'slug_mismatch', `Slug in the body must be "${slug}": this document has a fixed address.`) }
  }
  const missing = await missingAssets(context, document)
  if (missing.length > 0) return { issues: missing }
  const read = await readDocument(context, target)
  if (read.response) return { response: read.response }
  const added = addedOrphans(context, read.stored?.sections ?? [], document.sections)
  if (added.length > 0) return { issues: added }
  // A single or a listing page is one document: nothing to file under a taxonomy. Terms it already had are kept.
  const stored = (read.document as { terms?: EntryTerms } | undefined)?.terms
  for (const [id, slugs] of Object.entries((document as { terms?: EntryTerms }).terms ?? {})) {
    if (slugs.some((slug) => !(stored?.[id] ?? []).includes(slug))) {
      return { issues: [{ path: `terms.${id}`, message: 'This page is one document of its own, so it is not filed under taxonomies.' }] }
    }
  }
  return { page: document, writes: [[target.key, document]], removals: [] }
}

export async function putDocument(request: Request, context: EditorContext, target: StoredDocument, slug?: string): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const planned = await planFixedSave(context, target, body.value, slug)
  if (planned.issues) return validation(planned.issues)
  if (planned.response) return planned.response
  await writeDocuments(context, planned.writes)
  return json(200, planned.page)
}

/** The entries of `type` in a locale (the home and 404 pages left out of `pages`), or why they cannot be read. */
export async function entriesIn(context: EditorContext, type: MultiType): Promise<StoredPage[] | Response> {
  const loaded = await loadStoredPages(context, { allowMissing: true }, type)
  if (loaded.response) return loaded.response
  return loaded.pages.filter((entry) => documentType(context, type, entry.page.slug) === type)
}

/** Image paths that a saved file must not point at, because the file is not there. */
export async function missingAssets(context: EditorContext, document: unknown): Promise<FieldIssue[]> {
  const { store } = context
  if (!store.assetExists) return []
  return missingAssetIssues(document, (src) => store.assetExists?.(src) ?? Promise.resolve(true))
}

export async function loadStoredPages(
  context: EditorContext,
  options: { allowMissing?: boolean } = {},
  type: MultiType = typesOf(context).pages,
): Promise<{ pages: StoredPage[]; response?: undefined } | { pages?: undefined; response: Response }> {
  let listed: string[] | undefined
  try {
    listed = await context.store.list(type.dir)
  } catch (error) {
    return { response: contentFailure(error) }
  }
  if (listed === undefined) {
    // A declared type whose folder does not exist yet simply has no entries. A site without pages is broken.
    if (options.allowMissing || !isPages(type)) return { pages: [] }
    return { response: problem(404, 'not_found', `Pages directory not found: ${type.dir}`) }
  }
  // A leading underscore marks a file that is not an entry, such as a type's listing page.
  const names = listed.filter((name) => name.endsWith('.json') && !name.startsWith('.') && !name.startsWith('_'))

  const pages: StoredPage[] = []
  const seen = new Map<string, string>()
  for (const name of names) {
    const key = `${type.dir}/${name}`
    let raw: unknown
    try {
      raw = JSON.parse((await context.store.read(key)) ?? '') as unknown
    } catch (error) {
      if (error instanceof StoreError) throw error
      if (error instanceof StoreKeyError) return { response: problem(400, 'invalid_path', `Refusing to read ${name}.`) }
      const message = error instanceof Error ? error.message : String(error)
      return { response: problem(400, 'invalid_json', `Invalid JSON in ${name}: ${message}`) }
    }
    const rawSlug = typeof raw === 'object' && raw !== null && 'slug' in raw && typeof raw.slug === 'string' ? raw.slug : ''
    const upgraded = context.migrator.upgrade(raw, 'page', documentType(context, type, rawSlug).id)
    if (!upgraded.ok) {
      return {
        response: json(422, {
          error: 'validation',
          message: `Invalid content in ${name}.`,
          issues: [{ path: SCHEMA_VERSION_KEY, message: upgraded.message }],
        }),
      }
    }
    const parsed = validateEntry(context, type, rawSlug, upgraded.value)
    if (!parsed.success) {
      return {
        response: json(422, {
          error: 'validation',
          message: `Invalid content in ${name}.`,
          issues: fieldIssues(parsed.error),
        }),
      }
    }
    const page = parsed.data
    const previous = seen.get(page.slug)
    if (previous !== undefined) {
      return {
        response: problem(409, 'conflict', `Duplicate slug "${page.slug}" in ${name} (also defined in ${previous}).`),
      }
    }
    seen.set(page.slug, name)
    pages.push({ key, fileName: name, page })
  }
  return { pages }
}
