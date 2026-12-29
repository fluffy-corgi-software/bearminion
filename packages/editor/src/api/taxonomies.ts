import type { PrScope } from '../pr-scope.js'
import { z } from 'zod'
import type { MultiType } from '../content-types.js'
import type { EditorContext } from '../editor-context.js'
import { SCHEMA_VERSION_KEY } from '../migrate.js'
import type { EntryTerms } from '../page.js'
import { readSlug } from '../request-guards.js'
import { isDraft } from '../routing.js'
import { StoreError } from '../store-error.js'
import { createTermSchema, type ResolvedBinding, TaxonomiesError, type Taxonomy, type Term, termAncestors, termKey } from '../taxonomies.js'
import { type FieldIssue, fieldIssues } from '../validate.js'
import { badSlug, contentFailure, decodeSegment, json, methodNotAllowed, problem, readJsonBody, validation } from './body.js'
import { contextIn, rootOf, scoped, taxonomiesOf, typesOf } from './context.js'
import { archiveDocument, getDocument, loadStoredPages, putDocument, writeDocuments } from './documents.js'
import { documentType } from './pages.js'

/*
 * Taxonomies: `/taxonomies`, `/taxonomies/<id>/terms`, `/taxonomies/<id>/terms/<slug>` and `.../rename`. Terms are
 * stored per locale like pages (`?locale=` edits that language's terms). A term in use is never deleted or re-keyed:
 * the answer names the entries that use it, so nothing is left pointing at a term that is gone.
 */

/** The pull-request scope of one term: `term:<taxonomy>:<slug>`, branch `bearminion/term/<taxonomy>/<slug>`. */
const termScope = (taxonomy: Taxonomy, slug: string): PrScope => ({ kind: 'term', taxonomy: taxonomy.id, slug })

/** How many entries a 409 lists by name. The count is always complete. */
const USED_BY_LIMIT = 20

export interface StoredTerm {
  key: string
  term: Term
}

interface TermUse {
  type: string
  slug: string
  title: string
}

const newTermSchema = z
  .object({
    slug: z.string(),
    title: z.string(),
    description: z.string().optional(),
    parent: z.string().optional(),
    translation: z.string().optional(),
  })
  .strict()

const renameTermSchema = z.object({ slug: z.string() }).strict()

function describeTaxonomies(context: EditorContext) {
  const taxonomies = taxonomiesOf(context)
  return taxonomies.list.map((taxonomy) => ({
    id: taxonomy.id,
    label: taxonomy.label,
    hierarchical: taxonomy.hierarchical,
    types: taxonomies.typesOf(taxonomy.id).map(({ type, binding }) => ({
      type: type.id,
      label: type.label,
      required: binding.required,
      multiple: binding.multiple,
      archive: binding.archive,
      noindex: binding.noindex,
    })),
  }))
}

/** The terms of `taxonomy` in the context's locale, in file name order, each checked against the taxonomy's schema. */
export async function readTerms(context: EditorContext, taxonomy: Taxonomy): Promise<StoredTerm[] | Response> {
  let listed: string[] | undefined
  try {
    listed = await context.store.list(taxonomy.dir)
  } catch (error) {
    return contentFailure(error)
  }
  // `_archive.json` beside the terms is the taxonomy's archive template, not a term.
  const names = (listed ?? []).filter((name) => name.endsWith('.json') && !/^[._]/.test(name)).sort()
  const schema = createTermSchema(taxonomy)
  const terms: StoredTerm[] = []
  for (const name of names) {
    const key = `${taxonomy.dir}/${name}`
    let raw: unknown
    try {
      raw = JSON.parse((await context.store.read(key)) ?? '') as unknown
    } catch (error) {
      if (error instanceof StoreError) throw error
      const message = error instanceof Error ? error.message : String(error)
      return problem(400, 'invalid_json', `Invalid JSON in ${key}: ${message}`)
    }
    const upgraded = context.migrator.upgrade(raw, 'term', taxonomy.id)
    if (!upgraded.ok) {
      return json(422, {
        error: 'validation',
        message: `Invalid content in ${key}.`,
        issues: [{ path: SCHEMA_VERSION_KEY, message: upgraded.message }],
      })
    }
    const parsed = schema.safeParse(upgraded.value)
    if (!parsed.success) return json(422, { error: 'validation', message: `Invalid content in ${key}.`, issues: fieldIssues(parsed.error) })
    terms.push({ key, term: parsed.data })
  }
  return terms
}

/**
 * Every page and entry (in the context's locale) that files itself under a term of `taxonomy`, by term slug. Reads the
 * types that bind the taxonomy, and any other type whose documents still name it, so an unbound taxonomy's terms are
 * not deleted from under entries that keep them.
 */
export async function termUses(context: EditorContext, taxonomy: Taxonomy): Promise<Map<string, TermUse[]> | Response> {
  const uses = new Map<string, TermUse[]>()
  for (const type of typesOf(context).multi) {
    const loaded = await loadStoredPages(context, { allowMissing: true }, type)
    if (loaded.response) return loaded.response
    for (const { page } of loaded.pages) {
      for (const slug of page.terms?.[taxonomy.id] ?? []) {
        const list = uses.get(slug) ?? []
        list.push({ type: type.id, slug: page.slug, title: page.title })
        uses.set(slug, list)
      }
    }
  }
  return uses
}

/** A store that keeps each entry's edits on its own branch (pull-request mode) cannot see terms used by open pull requests. */
export const pendingUsesHidden = (context: EditorContext): boolean => context.store.scoped !== undefined

/** `hidden`: the store keeps edits in pull requests, whose uses of the term were not counted. */
export function inUse(slug: string, operation: 'delete' | 'rename' | 'move', uses: readonly TermUse[], hidden: boolean): Response {
  const verb = operation === 'delete' ? 'deleted' : operation === 'rename' ? 'renamed' : 'moved under another parent'
  const count = uses.length === 1 ? '1 entry uses it' : `${uses.length} entries use it`
  // Moving changes the archive address of the term and of the terms under it, so their entries count too.
  const scope = operation === 'move' ? ' or a term under it' : ''
  return json(409, {
    error: 'term_in_use',
    message: `"${slug}" cannot be ${verb}: ${count}${scope}. Remove the term from them first.`,
    operation,
    count: uses.length,
    usedBy: uses.slice(0, USED_BY_LIMIT),
    ...(hidden ? { pendingNotCounted: true } : {}),
  })
}

/** Why `term` cannot be stored among `others` (the taxonomy's other terms), as field issues: parent and translation key. */
export function termConflicts(taxonomy: Taxonomy, term: Term, others: readonly Term[]): FieldIssue[] {
  const issues: FieldIssue[] = []
  if (term.translation !== undefined) {
    const holder = others.find((other) => other.translation === term.translation)
    if (holder) issues.push({ path: 'translation', message: `"${holder.slug}" already uses the translation key "${term.translation}".` })
  }
  if (term.parent !== undefined) {
    try {
      termAncestors(taxonomy, [term, ...others])
    } catch (error) {
      if (!(error instanceof TaxonomiesError)) throw error
      issues.push({ path: 'parent', message: error.message.replace(/^Taxonomies: [a-z0-9-]+: /, '') })
    }
  }
  return issues
}

export async function taxonomyRoute(request: Request, context: EditorContext, parts: string[], method: string): Promise<Response> {
  if (parts.length === 0) {
    if (method !== 'GET') return methodNotAllowed(['GET'])
    return json(200, { taxonomies: describeTaxonomies(context) })
  }
  const taxonomy = taxonomiesOf(context).get(decodeSegment(parts[0] ?? ''))
  if (!taxonomy) return problem(404, 'not_found', 'Unknown taxonomy.')
  if (parts.length === 2 && parts[1] === 'archive') return archiveTemplateRoute(request, context, taxonomy, method)
  if (parts[1] !== 'terms') return problem(404, 'not_found', 'Unknown editor API route.')

  if (parts.length === 2) {
    if (method === 'GET') return getTerms(context, taxonomy)
    if (method === 'POST') return createTerm(request, context, taxonomy)
    return methodNotAllowed(['GET', 'POST'])
  }

  const slug = readSlug(parts[2] ?? '')
  if (slug === null) return badSlug()
  const entry = scoped(context, termScope(taxonomy, slug))
  // Asked of the unscoped store: a pull request's own view of the store keeps edits apart without saying so.
  const hidden = pendingUsesHidden(context)

  if (parts.length === 3) {
    if (method === 'GET') return getTerm(entry, taxonomy, slug)
    if (method === 'PUT') return putTerm(request, entry, taxonomy, slug, hidden)
    if (method === 'DELETE') return deleteTerm(entry, taxonomy, slug, hidden)
    return methodNotAllowed(['GET', 'PUT', 'DELETE'])
  }
  if (parts.length === 4 && parts[3] === 'rename') {
    if (method === 'POST') return renameTerm(request, entry, taxonomy, slug, hidden)
    return methodNotAllowed(['POST'])
  }
  return problem(404, 'not_found', 'Unknown editor API route.')
}

/** `/taxonomies/<id>/archive`: the taxonomy's archive template, read as a default until it is first saved. */
async function archiveTemplateRoute(request: Request, context: EditorContext, taxonomy: Taxonomy, method: string): Promise<Response> {
  const entry = scoped(context, { kind: 'archive', taxonomy: taxonomy.id })
  if (method === 'GET') return getDocument(entry, archiveDocument(context, taxonomy))
  if (method === 'PUT') return putDocument(request, entry, archiveDocument(context, taxonomy))
  return methodNotAllowed(['GET', 'PUT'])
}

async function getTerms(context: EditorContext, taxonomy: Taxonomy): Promise<Response> {
  const terms = await readTerms(context, taxonomy)
  if (terms instanceof Response) return terms
  const uses = await termUses(context, taxonomy)
  if (uses instanceof Response) return uses
  const linked = await termTranslations(context, taxonomy)
  if (linked instanceof Response) return linked
  return json(200, {
    terms: terms.map(({ term }) => ({
      ...term,
      used: uses.get(term.slug)?.length ?? 0,
      ...(linked ? { translations: linked(term) } : {}),
    })),
    ...(pendingUsesHidden(context) ? { pendingNotCounted: true } : {}),
  })
}

/**
 * For the terms list on a site in more than one language: each term's translation in every other language (its title),
 * or null where no term there holds its key. Null on a site in one language.
 */
async function termTranslations(
  context: EditorContext,
  taxonomy: Taxonomy,
): Promise<((term: Term) => Record<string, string | null>) | null | Response> {
  const locales = rootOf(context).locales
  if (!locales || locales.list.length < 2) return null
  const here = context.locale ?? locales.default
  const others = new Map<string, Map<string, string>>()
  for (const code of locales.list) {
    if (code === here) continue
    const list = await readTerms(contextIn(context, code), taxonomy)
    if (list instanceof Response) return list
    const byKey = new Map<string, string>()
    for (const { term } of list) if (term.translation !== undefined) byKey.set(term.translation, term.title)
    others.set(code, byKey)
  }
  return (term) =>
    Object.fromEntries(
      [...others].map(([code, byKey]) => [code, term.translation === undefined ? null : (byKey.get(term.translation) ?? null)]),
    )
}

async function getTerm(context: EditorContext, taxonomy: Taxonomy, slug: string): Promise<Response> {
  const terms = await readTerms(context, taxonomy)
  if (terms instanceof Response) return terms
  const found = terms.find(({ term }) => term.slug === slug)
  if (!found) return problem(404, 'not_found', `No term "${slug}" in ${taxonomy.label}.`)
  const uses = await termUses(context, taxonomy)
  if (uses instanceof Response) return uses
  const usedBy = uses.get(slug) ?? []
  return json(200, { term: found.term, used: usedBy.length, usedBy: usedBy.slice(0, USED_BY_LIMIT) })
}

async function createTerm(request: Request, baseContext: EditorContext, taxonomy: Taxonomy): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const input = newTermSchema.safeParse(body.value)
  if (!input.success) return validation(fieldIssues(input.error))
  const slug = readSlug(input.data.slug)
  if (slug === null) return badSlug()
  const context = scoped(baseContext, termScope(taxonomy, slug))
  const parsed = createTermSchema(taxonomy).safeParse({ ...input.data, slug })
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const terms = await readTerms(context, taxonomy)
  if (terms instanceof Response) return terms
  const key = termKey(taxonomy, slug)
  if (terms.some(({ term }) => term.slug === slug) || (await context.store.exists(key))) {
    return problem(409, 'conflict', `${taxonomy.label} already has a term "${slug}".`)
  }
  const conflicts = termConflicts(
    taxonomy,
    parsed.data,
    terms.map(({ term }) => term),
  )
  if (conflicts.length > 0) return validation(conflicts)
  await writeDocuments(context, [[key, parsed.data]])
  return json(201, parsed.data)
}

async function putTerm(request: Request, context: EditorContext, taxonomy: Taxonomy, slug: string, hidden: boolean): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const upgraded = context.migrator.upgrade(body.value, 'term', taxonomy.id)
  if (!upgraded.ok) return validation([{ path: SCHEMA_VERSION_KEY, message: upgraded.message }])
  const parsed = createTermSchema(taxonomy).safeParse(upgraded.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  if (parsed.data.slug !== slug) {
    return problem(
      400,
      'slug_mismatch',
      `Slug in the body must be "${slug}". Rename the term with POST /taxonomies/${taxonomy.id}/terms/${slug}/rename.`,
    )
  }
  const terms = await readTerms(context, taxonomy)
  if (terms instanceof Response) return terms
  const found = terms.find(({ term }) => term.slug === slug)
  if (!found) return problem(404, 'not_found', `No term "${slug}" in ${taxonomy.label}.`)
  const conflicts = termConflicts(
    taxonomy,
    parsed.data,
    terms.filter(({ term }) => term.slug !== slug).map(({ term }) => term),
  )
  if (conflicts.length > 0) return validation(conflicts)
  // A term's archive is at its whole path, so a new parent moves the addresses of it and every term under it.
  if ((found.term.parent ?? null) !== (parsed.data.parent ?? null)) {
    const moved = subtree(
      terms.map(({ term }) => term),
      slug,
    )
    const uses = await termUses(context, taxonomy)
    if (uses instanceof Response) return uses
    const usedBy = [...moved].flatMap((key) => uses.get(key) ?? [])
    if (usedBy.length > 0) return inUse(slug, 'move', usedBy, hidden)
  }
  await writeDocuments(context, [[found.key, parsed.data]])
  return json(200, parsed.data)
}

/** `slug` and every term below it. */
export function subtree(terms: readonly Term[], slug: string): Set<string> {
  const below = new Set([slug])
  for (let grew = true; grew; ) {
    grew = false
    for (const term of terms) {
      if (term.parent !== undefined && below.has(term.parent) && !below.has(term.slug)) {
        below.add(term.slug)
        grew = true
      }
    }
  }
  return below
}

async function deleteTerm(context: EditorContext, taxonomy: Taxonomy, slug: string, hidden: boolean): Promise<Response> {
  const terms = await readTerms(context, taxonomy)
  if (terms instanceof Response) return terms
  const found = terms.find(({ term }) => term.slug === slug)
  if (!found) return problem(404, 'not_found', `No term "${slug}" in ${taxonomy.label}.`)
  const children = terms.filter(({ term }) => term.parent === slug).map(({ term }) => term.slug)
  if (children.length > 0) {
    return json(409, {
      error: 'term_has_children',
      message: `"${slug}" cannot be deleted: ${children.join(', ')} ${children.length === 1 ? 'is' : 'are'} under it. Move or delete them first.`,
      children,
    })
  }
  const uses = await termUses(context, taxonomy)
  if (uses instanceof Response) return uses
  const usedBy = uses.get(slug) ?? []
  if (usedBy.length > 0) return inUse(slug, 'delete', usedBy, hidden)
  await writeDocuments(context, [], [found.key])
  return json(200, { deleted: true, slug })
}

async function renameTerm(request: Request, context: EditorContext, taxonomy: Taxonomy, slug: string, hidden: boolean): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = renameTermSchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const next = readSlug(parsed.data.slug)
  if (next === null) return badSlug()
  if (next === slug) return problem(400, 'invalid_slug', 'The new slug is the same as the current slug.')
  const terms = await readTerms(context, taxonomy)
  if (terms instanceof Response) return terms
  const found = terms.find(({ term }) => term.slug === slug)
  if (!found) return problem(404, 'not_found', `No term "${slug}" in ${taxonomy.label}.`)
  const children = terms.filter(({ term }) => term.parent === slug).map(({ term }) => term.slug)
  if (children.length > 0) {
    return json(409, {
      error: 'term_has_children',
      message: `"${slug}" cannot be renamed: ${children.join(', ')} ${children.length === 1 ? 'names' : 'name'} it as parent. Move them first.`,
      children,
    })
  }
  const uses = await termUses(context, taxonomy)
  if (uses instanceof Response) return uses
  const usedBy = uses.get(slug) ?? []
  if (usedBy.length > 0) return inUse(slug, 'rename', usedBy, hidden)
  const nextKey = termKey(taxonomy, next)
  if (terms.some(({ term }) => term.slug === next) || (await context.store.exists(nextKey))) {
    return problem(409, 'conflict', `${taxonomy.label} already has a term "${next}".`)
  }
  const renamed = createTermSchema(taxonomy).safeParse({ ...found.term, slug: next })
  if (!renamed.success) return validation(fieldIssues(renamed.error))
  await writeDocuments(context, [[nextKey, renamed.data]], [found.key])
  return json(200, renamed.data)
}

/**
 * Why the terms of `page` (an entry of `type`) cannot be saved: a taxonomy the type does not bind, a term that does not
 * exist, several terms where the binding allows one, or none on a published entry where one is required. What the stored
 * document already had is kept as it is, like orphaned sections, so an entry written before a config change still saves.
 */
export async function entryTermIssues(
  context: EditorContext,
  type: MultiType,
  page: { slug: string; status?: 'published' | 'draft'; terms?: EntryTerms },
  stored?: EntryTerms,
  /** Terms written in the same save, by taxonomy: they count as existing. */
  pending?: ReadonlyMap<string, ReadonlySet<string>>,
): Promise<FieldIssue[] | Response> {
  const taxonomies = taxonomiesOf(context)
  const docType = documentType(context, type, page.slug)
  const bindings: readonly ResolvedBinding[] = docType.kind === 'multi' ? docType.taxonomies : []
  const issues: FieldIssue[] = []
  for (const [id, slugs] of Object.entries(page.terms ?? {})) {
    const kept = new Set(stored?.[id] ?? [])
    const added = slugs.filter((slug) => !kept.has(slug))
    const path = `terms.${id}`
    const binding = bindings.find((item) => item.taxonomy === id)
    const taxonomy = taxonomies.get(id)
    if (!taxonomy || !binding) {
      if (added.length > 0) {
        issues.push({
          path,
          message: taxonomy ? `${docType.label} does not use ${taxonomy.label}.` : `"${id}" is not a taxonomy of this site.`,
        })
      }
      continue
    }
    if (!binding.multiple && slugs.length > 1 && added.length > 0) {
      issues.push({ path, message: `${docType.label} takes one term of ${taxonomy.label}.` })
    }
    if (added.length > 0) {
      const terms = await readTerms(context, taxonomy)
      if (terms instanceof Response) return terms
      const known = new Set([...terms.map(({ term }) => term.slug), ...(pending?.get(id) ?? [])])
      for (const slug of added) if (!known.has(slug)) issues.push({ path, message: `"${slug}" is not a term of ${taxonomy.label}.` })
    }
  }
  if (!isDraft(page)) {
    for (const binding of bindings) {
      if (binding.required && (page.terms?.[binding.taxonomy]?.length ?? 0) === 0) {
        const label = taxonomies.get(binding.taxonomy)?.label ?? binding.taxonomy
        issues.push({ path: `terms.${binding.taxonomy}`, message: `Choose a term of ${label} before publishing.` })
      }
    }
  }
  return issues
}
