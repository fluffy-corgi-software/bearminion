import type { z } from 'zod'
import type { Collection } from '../collections.js'
import { entryPath, HOME_SLUG, LISTING_FILE, LISTING_MIGRATION_TYPE, type MultiType, type SingleType } from '../content-types.js'
import type { EditorContext } from '../editor-context.js'
import { localizeScope } from '../locale-context.js'
import type { DocumentKind } from '../migrate.js'
import { type PrScope, scopeKey } from '../pr-scope.js'
import { REDIRECTS_KEY, type Redirect, redirectsSchema } from '../redirects.js'
import { repoKey, SITE_KEY } from '../store-core.js'
import { ARCHIVE_FILE, ARCHIVE_MIGRATION_TYPE, createTermSchema, TAXONOMIES_DIR, type Taxonomy } from '../taxonomies.js'
import type { UndoShape, UndoSource } from '../undo-plan.js'
import { type FieldIssue, fieldIssues, validateSite } from '../validate.js'
import type { VersionFile } from '../versions-types.js'
import { at, contextIn, entryScope, isPages, taxonomiesOf, typesOf } from './context.js'
import { archiveDocument, listingDocument, singleDocument } from './documents.js'
import { mediaKey } from './media-file.js'
import { documentType, validateEntry } from './pages.js'

/*
 * What the files of a commit are to the editor: which document each one is, how its versions are read, its address, and
 * the pull request it is edited in. For the undo of a commit (`undo.ts`).
 */

/** Text as the file has it, a byte order mark included. */
export const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

/** What a file of the repository is to the editor. */
export type Subject =
  | { kind: 'entry'; type: MultiType }
  | { kind: 'single'; type: SingleType }
  | { kind: 'listing'; type: MultiType }
  | { kind: 'archive'; taxonomy: Taxonomy }
  | { kind: 'term'; taxonomy: Taxonomy }
  | { kind: 'site' | 'overlay' | 'redirects' | 'media' | 'asset' | 'other' }
  | { kind: 'collection'; collection: Collection; slug: string }

export const SHAPES: Record<Subject['kind'], UndoShape> = {
  entry: 'page',
  single: 'page',
  listing: 'page',
  archive: 'page',
  term: 'fields',
  site: 'site',
  overlay: 'overlay',
  redirects: 'redirects',
  media: 'media',
  asset: 'file',
  collection: 'file',
  other: 'file',
}

/** One file of the commit, or a document's two when the commit moved it. */
export interface Item {
  file: VersionFile
  subject: Subject
  /** The context of the document's language. */
  context: EditorContext
  /** Another language's code. */
  code?: string
  /** What its store key starts at, in its path: `content/`. */
  prefix: string
  /** The versions of the file with every default filled in, so that a default written since does not read as a change. */
  source: UndoSource
  /** The same as the files say them: an undo changes what was picked, and fills in nothing. */
  written: UndoSource
  /** Why nothing in it can be undone. */
  refused?: string
  /** The file before the commit, where it is taken whole. */
  bytes?: Uint8Array
}

export function subjectOf(root: EditorContext, file: VersionFile): { subject: Subject; code?: string } {
  if (file.asset) return { subject: { kind: 'asset' } }
  if (file.key === undefined) {
    for (const collection of Object.values(root.collections ?? {})) {
      const name = file.path.startsWith(`${collection.dir}/`) ? file.path.slice(collection.dir.length + 1) : ''
      if (name.endsWith(collection.ext) && !name.includes('/')) {
        return { subject: { kind: 'collection', collection, slug: name.slice(0, -collection.ext.length) } }
      }
    }
    return { subject: { kind: 'other' } }
  }
  const others = root.locales?.others ?? []
  if (file.key === SITE_KEY) return { subject: { kind: 'site' } }
  if (file.key === REDIRECTS_KEY) return { subject: { kind: 'redirects' } }
  if ([undefined, ...others].some((code) => mediaKey(root.locales ?? null, code) === file.key)) return { subject: { kind: 'media' } }
  const overlay = others.find((code) => file.key === `site.${code}.json`)
  if (overlay) return { subject: { kind: 'overlay' }, code: overlay }

  const code = others.find((other) => file.key?.startsWith(`${other}/`))
  const context = code === undefined ? root : contextIn(root, code)
  const key = code === undefined ? file.key : file.key.slice(code.length + 1)
  const found = (subject: Subject) => ({ subject, ...(code === undefined ? {} : { code }) })
  const slash = key.lastIndexOf('/')
  const [dir, name] = [key.slice(0, slash), key.slice(slash + 1)]
  if (!name.endsWith('.json')) return found({ kind: 'other' })
  const types = typesOf(context)
  const single = types.singles.find((type) => type.key === key)
  if (single) return found({ kind: 'single', type: single })
  const type = types.multi.find((item) => item.dir === dir)
  if (type && name === LISTING_FILE && type.listing) return found({ kind: 'listing', type })
  if (type && !/^[._]/.test(name)) return found({ kind: 'entry', type })
  const taxonomy = dir.startsWith(`${TAXONOMIES_DIR}/`) ? taxonomiesOf(context).get(dir.slice(TAXONOMIES_DIR.length + 1)) : undefined
  if (taxonomy && name === ARCHIVE_FILE) return found({ kind: 'archive', taxonomy })
  if (taxonomy && !/^[._]/.test(name)) return found({ kind: 'term', taxonomy })
  return found({ kind: 'other' })
}

interface Reading {
  /** Brought up to the current content version. */
  upgraded: unknown
  /** As the schema gives it back, with its defaults filled in. Absent when it is not valid. */
  parsed?: unknown
  issues: FieldIssue[]
}

/** The document as today's schemas read it, or why they cannot (it was written by a newer version of the site). */
function readAs(subject: Subject, context: EditorContext, raw: unknown): Reading | { refused: string } {
  const read = (upgraded: unknown, result: z.ZodSafeParseResult<unknown>): Reading =>
    result.success
      ? { upgraded, parsed: JSON.parse(JSON.stringify(result.data)) as unknown, issues: [] }
      : { upgraded, issues: fieldIssues(result.error) }
  const versioned = (kind: DocumentKind, type: string | undefined, parse: (value: unknown) => z.ZodSafeParseResult<unknown>) => {
    const result = context.migrator.upgrade(raw, kind, type)
    return result.ok ? read(result.value, parse(result.value)) : { refused: result.message }
  }
  switch (subject.kind) {
    case 'entry': {
      const slug = slugOf(raw) ?? ''
      return versioned('page', documentType(context, subject.type, slug).id, (value) => validateEntry(context, subject.type, slug, value))
    }
    case 'single':
      return versioned('page', subject.type.id, (value) => singleDocument(context, subject.type).schema.safeParse(value))
    case 'listing':
      return versioned('page', LISTING_MIGRATION_TYPE, (value) => listingDocument(context, subject.type).schema.safeParse(value))
    case 'archive':
      return versioned('page', ARCHIVE_MIGRATION_TYPE, (value) => archiveDocument(context, subject.taxonomy).schema.safeParse(value))
    case 'term':
      return versioned('term', subject.taxonomy.id, (value) => createTermSchema(subject.taxonomy).safeParse(value))
    case 'site':
      return versioned('site', undefined, (value) => validateSite(value, context.site))
    case 'redirects':
      return read(raw, redirectsSchema.safeParse(raw))
    default:
      return { upgraded: raw, parsed: raw, issues: [] }
  }
}

/** Files that carry the content version they were written in. */
export const VERSIONED = new Set<Subject['kind']>(['entry', 'single', 'listing', 'archive', 'term', 'site'])

/** {@link readAs} for a document that is current already: its version says so, or it would be brought up once more. */
export const readCurrent = (subject: Subject, context: EditorContext, value: unknown) =>
  readAs(subject, context, VERSIONED.has(subject.kind) ? context.migrator.stamp(value as object) : value)

interface Versions {
  before?: Uint8Array
  after?: Uint8Array
  now?: Uint8Array
}

type Documents = Pick<UndoSource, 'before' | 'after' | 'now'>

/** The document before and after the commit and now. Null for a file whose parts the editor cannot tell. */
export function documentsOf(
  subject: Subject,
  context: EditorContext,
  { before, after, now }: Versions,
): { source: Documents; written: Documents } | { refused: string } | null {
  const raws: unknown[] = []
  for (const bytes of [before, after, now]) {
    try {
      raws.push(bytes === undefined ? undefined : (JSON.parse(decoder.decode(bytes)) as unknown))
    } catch {
      return null
    }
  }
  if (raws.some((raw) => raw !== undefined && (typeof raw !== 'object' || raw === null || Array.isArray(raw)))) return null
  const read: (Reading | undefined)[] = []
  for (const raw of raws) {
    const reading = raw === undefined ? undefined : readAs(subject, context, raw)
    if (reading && 'refused' in reading) return reading
    read.push(reading)
  }
  const [b, a, n] = read
  const written = { before: b?.upgraded, after: a?.upgraded, now: n?.upgraded }
  // Defaults are filled in on all of them or on none, or each one would read as a change.
  const valid = read.every((reading) => reading === undefined || reading.parsed !== undefined)
  return { source: valid ? { before: b?.parsed, after: a?.parsed, now: n?.parsed } : written, written }
}

export const slugOf = (document: unknown): string | undefined => {
  const slug = (document as { slug?: unknown } | undefined)?.slug
  return typeof slug === 'string' ? slug : undefined
}

export const prefixOf = (file: VersionFile): string =>
  file.key === undefined ? '' : file.path.slice(0, file.path.length - file.key.length)

/** The store key of a file of the project. */
export const keyAt = (item: Item, path: string): string =>
  item.file.key !== undefined && path.startsWith(item.prefix) ? path.slice(item.prefix.length) : repoKey(path)

export const slugAt = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.json$/, '')

/** The address of an entry stored at `path`. A term has none of its own, and is known by its key. */
export function addressOf({ subject, context }: Item, path: string): string {
  if (subject.kind !== 'entry') return slugAt(path)
  const slug = slugAt(path)
  return at(context, slug === HOME_SLUG && isPages(subject.type) ? '/' : entryPath(subject.type, slug))
}

export const rowsIn = (document: unknown): Redirect[] => (document as { redirects?: Redirect[] } | undefined)?.redirects ?? []

/** The scope the document is edited in, so its undo lands where the editor reads it. */
export function scopeOf({ subject, code, source }: Pick<Item, 'subject' | 'code' | 'source'>, slug?: string): string {
  const scope = ((): PrScope => {
    switch (subject.kind) {
      case 'entry':
        return entryScope(subject.type, slug ?? slugOf(source.after ?? source.before) ?? slugAt(source.path))
      case 'single':
        return subject.type.builtIn ? { kind: 'page', slug: subject.type.slug } : { kind: 'single', type: subject.type.id }
      case 'listing':
        return { kind: 'listing', type: subject.type.id }
      case 'archive':
        return { kind: 'archive', taxonomy: subject.taxonomy.id }
      case 'term':
        return { kind: 'term', taxonomy: subject.taxonomy.id, slug: slug ?? slugOf(source.after ?? source.before) ?? slugAt(source.path) }
      case 'collection':
        return { kind: 'collection', collection: subject.collection.id, slug: subject.slug }
      case 'site':
      case 'overlay':
        return { kind: 'site' }
      case 'redirects':
        return { kind: 'redirects' }
      case 'media':
        return { kind: 'media' }
      case 'asset':
        return { kind: 'uploads' }
      default:
        return { kind: 'edits' }
    }
  })()
  return code === undefined ? scopeKey(scope) : localizeScope(scopeKey(scope), code)
}

/** Files that go along with the document a save is about: its new tags, its redirects, the alt texts of its images. */
const ALONG = new Set<Subject['kind']>(['redirects', 'term', 'media', 'asset'])

export const EDITS = scopeKey({ kind: 'edits' })

/** One document: its own scope, as when it is saved. Several: the shared one. */
export function sharedScope(items: readonly Item[]): string {
  const main = items.filter((item) => !ALONG.has(item.subject.kind))
  const files = items.filter((item) => item.subject.kind !== 'asset')
  const scopes = new Set((main.length > 0 ? main : files.length > 0 ? files : items).map((item) => scopeOf(item)))
  const [only] = scopes
  return scopes.size === 1 && only !== undefined ? only : EDITS
}
