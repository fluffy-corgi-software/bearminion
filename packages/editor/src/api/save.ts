import { z } from 'zod'
import { entryKey, type MultiType } from '../content-types.js'
import type { EditorContext } from '../editor-context.js'
import { SCHEMA_VERSION_KEY } from '../migrate.js'
import type { EntryTerms } from '../page.js'
import { readSlug } from '../request-guards.js'
import type { Site } from '../site.js'
import { createTermSchema, type ResolvedBinding, type Term, termKey } from '../taxonomies.js'
import { StoreError } from '../store-error.js'
import { type FieldIssue, fieldIssues, validateSite } from '../validate.js'
import { badSlug, json, problem, readJsonBody, tagIssues, validation } from './body.js'
import { entryScope, noun, scoped, taxonomiesOf, typesOf } from './context.js'
import {
  addedOrphans,
  archiveDocument,
  listingDocument,
  loadStoredPages,
  missingAssets,
  planFixedSave,
  singleDocument,
  writeDocuments,
} from './documents.js'
import { documentType, renameRefusal, takenSlug, validateEntry } from './pages.js'
import { movedRedirects } from './redirects.js'
import { planSiteSave } from './site.js'
import { entryTermIssues, readTerms } from './taxonomies.js'

/*
 * `/save`: the page and the site of one draft, checked together and written together. A store that keeps the pending
 * edits of each document apart (pull requests) gets each where the editor reads it back: the page in the page's own
 * scope, with the tags and redirects that come with it, and the site in the site's.
 */

const saveSchema = z
  .object({
    page: z
      .object({
        /** The id of the entry's content type. Default `pages`. */
        type: z.string().optional(),
        /** True when `document` is the listing page of `type`, not one of its entries. */
        listing: z.boolean().optional(),
        /** The id of a taxonomy when `document` is its archive template. `type` is then not read. */
        archive: z.string().optional(),
        /**
         * Terms of flat taxonomies to create with the entry, in the same write: a tag typed in the entry's picker. Only
         * those the document names are created; one that exists by then is left as it is.
         */
        newTerms: z
          .array(z.object({ taxonomy: z.string(), slug: z.string(), title: z.string().trim().min(1) }).strict())
          .max(50)
          .optional(),
        /** The slug the page is stored under now. The document's own `slug` is where it goes. A single and a listing page have one fixed place and need none. */
        from: z.string().optional(),
        /** With a changed slug: send the old address to the new one. Only a page published before and after has both. */
        redirect: z.boolean().optional(),
        document: z.unknown(),
      })
      .strict()
      .optional(),
    site: z.unknown().optional(),
  })
  .strict()
  .refine((value) => value.page !== undefined || value.site !== undefined, { message: 'Nothing to save.' })

type PageInput = NonNullable<z.infer<typeof saveSchema>['page']>

/**
 * The context the document of a save is read and written in: the one the routes that open it use. An entry that changes
 * its address is opened at the new one from then on, so it is saved there, with what was pending at the old one.
 */
function pageContext(context: EditorContext, { type: typeId, listing, archive, from, document }: PageInput): EditorContext {
  if (archive !== undefined) return scoped(context, { kind: 'archive', taxonomy: archive })
  const type = typeId === undefined ? typesOf(context).pages : typesOf(context).get(typeId)
  if (type === undefined) return context
  if (type.kind === 'single') return scoped(context, type.builtIn ? { kind: 'page', slug: type.slug } : { kind: 'single', type: type.id })
  if (listing) return scoped(context, { kind: 'listing', type: type.id })
  const before = readSlug(from ?? '')
  if (before === null) return context
  const slug = typeof document === 'object' && document !== null && 'slug' in document ? document.slug : undefined
  const after = (typeof slug === 'string' ? readSlug(slug) : null) ?? before
  return scoped(context, entryScope(type, after), after === before ? undefined : entryScope(type, before))
}

/** What a save writes in one scope. */
interface Part {
  context: EditorContext
  writes: [key: string, value: unknown][]
  removals: string[]
}

/** A file whose name does not match its slug can be both moved away from and written to; keep the write. */
async function writePart({ context, writes, removals }: Part): Promise<void> {
  const written = new Set(writes.map(([key]) => key))
  await writeDocuments(
    context,
    writes,
    removals.filter((key) => !written.has(key)),
  )
}

/**
 * Save the editor draft in one request: a page (with its rename, when the slug changed) and the site. Every document is
 * validated before anything is written, and all writes and removals go to the store as one `apply`, so a failure never
 * leaves a page renamed with stale content or the page saved without the site. Where the two are kept in pull requests
 * of their own they are two writes, the page first.
 */
export async function postSave(request: Request, context: EditorContext): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = saveSchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))

  const forSite: Part = { context: scoped(context, { kind: 'site' }), writes: [], removals: [] }
  const forPage: Part = { context: parsed.data.page ? pageContext(context, parsed.data.page) : context, writes: [], removals: [] }
  const result: { page?: unknown; site?: Site } = {}

  // Validate both documents before answering, so one failed save reports every problem in the page and the site.
  const failures: FieldIssue[] = []

  if (parsed.data.site !== undefined) {
    // A body may be a file as stored, with `schemaVersion`: upgrade it like a read would.
    const upgraded = context.migrator.upgrade(parsed.data.site, 'site')
    if (!upgraded.ok) {
      failures.push(...tagIssues([{ path: SCHEMA_VERSION_KEY, message: upgraded.message }], 'site'))
    } else {
      const site = validateSite(upgraded.value, context.site)
      const missing = site.success ? await missingAssets(forSite.context, site.data) : []
      if (!site.success) failures.push(...tagIssues(fieldIssues(site.error), 'site'))
      else if (missing.length > 0) failures.push(...tagIssues(missing, 'site'))
      else {
        const planned = await planSiteSave(forSite.context, site.data)
        if (planned.issues.length > 0) failures.push(...tagIssues(planned.issues, 'site'))
        forSite.writes.push(...planned.writes)
        forSite.removals.push(...planned.removals)
        result.site = planned.site
      }
    }
  }

  if (parsed.data.page !== undefined) {
    const { type: typeId, listing, archive, from, redirect, document, newTerms } = parsed.data.page
    const context = forPage.context
    const type = typeId === undefined ? typesOf(context).pages : typesOf(context).get(typeId)
    const taxonomy = archive === undefined ? undefined : taxonomiesOf(context).get(archive)
    let planned: PagePlan
    if (archive !== undefined) {
      planned = taxonomy
        ? await planFixedSave(context, archiveDocument(context, taxonomy), document)
        : { response: problem(404, 'not_found', `Unknown taxonomy "${archive}".`) }
    } else if (type === undefined) planned = { response: problem(404, 'not_found', `Unknown content type "${typeId}".`) }
    else if (type.kind === 'single') planned = await planFixedSave(context, singleDocument(context, type), document, type.slug)
    else if (listing) {
      planned = type.listing
        ? await planFixedSave(context, listingDocument(context, type), document)
        : { response: problem(404, 'not_found', `${type.label} has no listing page (listing in its type options).`) }
    } else if (from === undefined)
      planned = { response: problem(400, 'invalid_slug', 'from is required to save an entry: the slug it is stored under.') }
    else planned = await planPageSave(context, { from, document, newTerms: newTerms ?? [], redirect: redirect === true }, type)
    if (planned.issues) {
      failures.push(...tagIssues(planned.issues, 'page'))
    } else if (planned.response) {
      // A conflict or a missing page is not a validation problem; field errors from the site take precedence.
      if (failures.length === 0) return planned.response
    } else {
      forPage.writes.push(...planned.writes)
      forPage.removals.push(...planned.removals)
      result.page = planned.page
    }
  }

  if (failures.length > 0) return validation(failures)

  const both = parsed.data.page !== undefined && parsed.data.site !== undefined
  if (!both || !context.store.scoped) {
    await writePart({
      context: parsed.data.page === undefined ? forSite.context : forPage.context,
      writes: [...forSite.writes, ...forPage.writes],
      removals: [...forSite.removals, ...forPage.removals],
    })
    return json(200, result)
  }
  await writePart(forPage)
  try {
    await writePart(forSite)
  } catch (error) {
    if (!(error instanceof StoreError)) throw error
    throw new StoreError(error.status, error.code, `The page is saved, but the site settings are not. ${error.message}`)
  }
  return json(200, result)
}

export type PagePlan =
  | { page: unknown; writes: [string, unknown][]; removals: string[]; response?: undefined; issues?: undefined }
  | { response: Response; issues?: undefined }
  /** Field errors; the caller decides how to answer, since a save reports the site's alongside them. */
  | { issues: FieldIssue[]; response?: undefined }

interface NewTerm {
  taxonomy: string
  slug: string
  title: string
}

/**
 * The files of the new terms `page` names, from `wanted` (what the picker typed), and the slugs they add to each
 * taxonomy, so the entry's terms check counts them as existing. Only flat taxonomies the entry's type binds take terms
 * this way: a category belongs in its tree, which is edited under Taxonomies.
 */
async function plannedTerms(
  context: EditorContext,
  type: MultiType,
  page: { slug: string; terms?: EntryTerms },
  wanted: readonly NewTerm[],
): Promise<{ writes: [string, Term][]; added: Map<string, Set<string>> } | { issues: FieldIssue[] } | Response> {
  const writes: [string, Term][] = []
  const added = new Map<string, Set<string>>()
  const issues: FieldIssue[] = []
  const docType = documentType(context, type, page.slug)
  const bindings: readonly ResolvedBinding[] = docType.kind === 'multi' ? docType.taxonomies : []
  for (const item of wanted) {
    if (!(page.terms?.[item.taxonomy] ?? []).includes(item.slug)) continue
    const path = `terms.${item.taxonomy}`
    const taxonomy = taxonomiesOf(context).get(item.taxonomy)
    if (!taxonomy || !bindings.some((binding) => binding.taxonomy === item.taxonomy)) continue
    if (taxonomy.hierarchical) {
      issues.push({ path, message: `${taxonomy.label} are added under Taxonomies, where each finds its place in the tree.` })
      continue
    }
    const parsed = createTermSchema(taxonomy).safeParse({ slug: item.slug, title: item.title })
    if (!parsed.success) {
      issues.push({
        path,
        message: `"${item.slug}" cannot be a term of ${taxonomy.label}: ${fieldIssues(parsed.error)[0]?.message ?? 'invalid'}`,
      })
      continue
    }
    const terms = await readTerms(context, taxonomy)
    if (terms instanceof Response) return terms
    // Someone added it meanwhile: the entry is filed under that term, which stays as it is.
    if (terms.some(({ term }) => term.slug === item.slug)) continue
    writes.push([termKey(taxonomy, item.slug), parsed.data])
    added.set(item.taxonomy, new Set([...(added.get(item.taxonomy) ?? []), item.slug]))
  }
  return issues.length > 0 ? { issues } : { writes, added }
}

async function planPageSave(
  context: EditorContext,
  input: { from: string; document: unknown; newTerms?: readonly NewTerm[]; redirect?: boolean },
  type: MultiType,
): Promise<PagePlan> {
  const from = readSlug(input.from)
  if (from === null) return { response: badSlug() }
  const upgraded = context.migrator.upgrade(input.document, 'page', documentType(context, type, from).id)
  if (!upgraded.ok) return { issues: [{ path: SCHEMA_VERSION_KEY, message: upgraded.message }] }
  const parsed = validateEntry(context, type, from, upgraded.value)
  if (!parsed.success) return { issues: fieldIssues(parsed.error) }
  const page = parsed.data
  const target = page.slug
  const missing = await missingAssets(context, page)
  if (missing.length > 0) return { issues: missing }

  const loaded = await loadStoredPages(context, {}, type)
  if (loaded.response) return { response: loaded.response }
  const found = loaded.pages.find((entry) => entry.page.slug === from)
  if (!found) return { response: problem(404, 'not_found', `No ${noun(type)} with slug "${from}".`) }

  const added = addedOrphans(context, found.page.sections, page.sections)
  if (added.length > 0) return { issues: added }
  const created = await plannedTerms(context, type, page, input.newTerms ?? [])
  if (created instanceof Response) return { response: created }
  if ('issues' in created) return { issues: created.issues }
  const terms = await entryTermIssues(context, type, page, found.page.terms, created.added)
  if (terms instanceof Response) return { response: terms }
  if (terms.length > 0) return { issues: terms }

  if (target === from) return { page, writes: [...created.writes, [found.key, page]], removals: [] }
  const refused = renameRefusal(context, type, from, target) ?? (await takenSlug(context, type, target, loaded.pages))
  if (refused) return { response: refused }
  const redirects = await movedRedirects(context, type, found.page, page, input.redirect === true)
  if (redirects instanceof Response) return { response: redirects }
  return { page, writes: [...created.writes, [entryKey(type, target), page], ...redirects], removals: [found.key] }
}
