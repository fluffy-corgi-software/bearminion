import { z } from 'zod'
import { fieldDefinitions } from '../collections.js'
import {
  type Entry,
  entryKey,
  entryPath,
  HOME_SLUG,
  type MultiType,
  NOT_FOUND_SLUG,
  NOT_FOUND_TYPE,
  type SingleType,
} from '../content-types.js'
import { hasDraftField, withDraft } from '../draft-status.js'
import type { EditorContext } from '../editor-context.js'
import { localePath, localizedKey } from '../locales.js'
import { isSystemPage } from '../page.js'
import { readSlug } from '../request-guards.js'
import { archivePath, isDraft } from '../routing.js'
import { createTermSchema, type Taxonomy, type Term, termKey, termPath } from '../taxonomies.js'
import { fieldIssues } from '../validate.js'
import { badSlug, json, methodNotAllowed, problem, readJsonBody, validation } from './body.js'
import { contextIn, isPages, noun, rootOf, scoped, taxonomiesOf, typeIn, typesOf } from './context.js'
import { entriesIn, readDocument, singleDocument, type StoredPage, withoutKey, writeDocuments } from './documents.js'
import { reservedSlug, validateEntry } from './pages.js'
import { readTerms, type StoredTerm } from './taxonomies.js'

const translationBodySchema = z
  .object({
    /** The content type of the document, `pages` by default. Home and 404 are `pages` too, paired by file. */
    type: z.string().optional(),
    /** Instead of `type`: the taxonomy of a term, which `slug` names. */
    taxonomy: z.string().optional(),
    /** The document's slug in the locale the request edits. A single needs none. */
    slug: z.string().optional(),
    /** The other locale. Not needed to unlink, which changes only the document asked about. */
    locale: z.string().optional(),
    /** For a new translation: its slug there (default: the same) and title (default: the same). */
    newSlug: z.string().optional(),
    title: z.string().min(1).optional(),
    /** For a link: the slug of the page in `locale` to link to. */
    other: z.string().optional(),
  })
  .strict()

/**
 * The document a translation request is about: a single (home, 404 and declared singles pair by file), an entry, or a
 * term of a taxonomy. Entries and terms pair by their translation key.
 */
type TranslationTarget =
  | { kind: 'single'; type: SingleType }
  | { kind: 'entry'; type: MultiType; slug: string }
  | { kind: 'term'; taxonomy: Taxonomy; slug: string }

type PageTarget = Exclude<TranslationTarget, { kind: 'term' }>

function translationTarget(
  context: EditorContext,
  typeId: string | undefined,
  slug: string | undefined,
  taxonomyId?: string,
): TranslationTarget | Response {
  if (taxonomyId !== undefined) {
    if (typeId !== undefined) return problem(400, 'invalid_request', 'Name a type or a taxonomy, not both.')
    const taxonomy = taxonomiesOf(context).get(taxonomyId)
    if (!taxonomy) return problem(404, 'not_found', `Unknown taxonomy "${taxonomyId}".`)
    const term = slug === undefined ? null : readSlug(slug)
    if (term === null) return badSlug()
    return { kind: 'term', taxonomy, slug: term }
  }
  const types = typesOf(context)
  const type = typeId === undefined ? types.pages : types.get(typeId)
  if (!type) return problem(404, 'not_found', `Unknown content type "${typeId}".`)
  if (type.kind === 'single') return { kind: 'single', type }
  const read = slug === undefined ? null : readSlug(slug)
  if (read === null) return badSlug()
  if (isPages(type) && read === HOME_SLUG) return { kind: 'single', type: types.home }
  if (isPages(type) && read === NOT_FOUND_SLUG) return { kind: 'single', type: types.notFound }
  return { kind: 'entry', type, slug: read }
}

/** A key no document of these lists holds: the slug, or the slug with -2, -3… */
function freeKey(slug: string, ...lists: readonly { translation?: string }[][]): string {
  const taken = new Set(lists.flat().flatMap((document) => (document.translation === undefined ? [] : [document.translation])))
  if (!taken.has(slug)) return slug
  let n = 2
  while (taken.has(`${slug}-${n}`)) n++
  return `${slug}-${n}`
}

const pagesOf = (list: readonly StoredPage[]): Entry[] => list.map((entry) => entry.page)

/**
 * Whether a document can be offered for linking: it has no translation key, or its key is its alone (its last
 * translation was unlinked from the other side), so linking it breaks no other pair.
 */
function linkable(translation: string | undefined, held: ReadonlyMap<string, number>): boolean {
  return translation === undefined || held.get(translation) === 1
}

/** How many documents across every language hold each translation key. */
function keyCounts(lists: readonly (readonly { translation?: string }[])[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const document of lists.flat()) {
    if (document.translation !== undefined) counts.set(document.translation, (counts.get(document.translation) ?? 0) + 1)
  }
  return counts
}

/**
 * Where a write across languages goes: the default locale's store, with full keys. In pull-request mode that is one
 * pull request for translation links (`translations`), so a linked pair is reviewed and merged together.
 */
const translationScope = (context: EditorContext): EditorContext => scoped(rootOf(context), { kind: 'translations' })

/** The full store key of `key` (as the handlers write it) in `code`, for one write across languages. */
function fullKey(context: EditorContext, code: string, key: string): string {
  return localizedKey(rootOf(context).locales ?? null, code, key)
}

/**
 * `/translations`: which documents translate the one at `?type=&slug=` (GET), a new translation of it in another
 * language as a draft (POST), and linking it to a page that exists there or unlinking it (POST `link`, `unlink`).
 * Writes that touch two languages are one store apply.
 */
export async function translationRoute(
  request: Request,
  context: EditorContext,
  parts: string[],
  method: string,
  url: URL,
): Promise<Response> {
  const locales = context.locales ?? null
  if (!locales) return problem(404, 'not_found', 'This site has one language: there are no translations.')
  const here = context.locale ?? locales.default
  if (parts.length === 0 && method === 'GET') {
    const target = translationTarget(
      context,
      url.searchParams.get('type') ?? undefined,
      url.searchParams.get('slug') ?? undefined,
      url.searchParams.get('taxonomy') ?? undefined,
    )
    if (target instanceof Response) return target
    return target.kind === 'term' ? getTermTranslations(context, target, here) : getTranslations(context, target, here)
  }
  if (method !== 'POST') return methodNotAllowed(parts.length === 0 ? ['GET', 'POST'] : ['POST'])
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = translationBodySchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const input = parsed.data
  const target = translationTarget(context, input.type, input.slug, input.taxonomy)
  if (target instanceof Response) return target
  if (parts.length === 1 && parts[0] === 'unlink') {
    // `locale` names the language of the document to unlink: a translation's row unlinks that translation.
    const code = input.locale ?? here
    if (!locales.has(code)) return problem(400, 'unknown_locale', `"${code}" is not one of the site's locales.`)
    const where = code === here ? context : contextIn(context, code)
    return target.kind === 'term' ? unlinkTermTranslation(where, target, code) : unlinkTranslation(where, target, code)
  }
  if (!(parts.length === 0 || (parts.length === 1 && parts[0] === 'link'))) return problem(404, 'not_found', 'Unknown editor API route.')
  const locale = input.locale
  if (locale === undefined || !locales.has(locale))
    return problem(400, 'unknown_locale', `"${locale ?? ''}" is not one of the site's locales.`)
  if (locale === here) return problem(400, 'same_locale', 'A translation goes to another language.')
  const there = contextIn(context, locale)
  const withLocale = { ...input, locale }
  if (target.kind === 'term') {
    return parts.length === 0
      ? createTermTranslation(context, there, target, here, withLocale)
      : linkTermTranslation(context, there, target, here, withLocale)
  }
  return parts.length === 0
    ? createTranslation(context, there, target, here, withLocale)
    : linkTranslation(context, there, target, here, withLocale)
}

async function getTranslations(context: EditorContext, target: PageTarget, here: string): Promise<Response> {
  const locales = rootOf(context).locales
  if (!locales) return problem(404, 'not_found', 'This site has one language.')
  const rows: unknown[] = []
  const candidates: Record<string, { slug: string; title: string }[]> = {}
  if (target.kind === 'single') {
    for (const code of locales.list) {
      const scope = contextIn(context, code)
      const exists = await scope.store.exists(target.type.key)
      const read = exists ? await readDocument(scope, singleDocument(scope, target.type)) : null
      const document = read && !read.response ? (read.document as Entry) : null
      rows.push({
        locale: code,
        current: code === here,
        linked: exists,
        slug: exists ? target.type.slug : null,
        title: document?.title ?? null,
        path: exists ? localePath(locales, code, typeIn(context, code, target.type).path) : null,
        draft: document ? isDraft(document) : false,
      })
    }
    return json(200, { type: target.type.id, key: null, locales: rows, candidates })
  }
  const own = await entriesIn(context, target.type)
  if (own instanceof Response) return own
  const found = own.find((entry) => entry.page.slug === target.slug)
  if (!found) return problem(404, 'not_found', `No ${noun(target.type)} with slug "${target.slug}".`)
  const key = found.page.translation ?? null
  const lists = new Map<string, StoredPage[]>()
  for (const code of locales.list) {
    const list = code === here ? own : await entriesIn(contextIn(context, code), target.type)
    if (list instanceof Response) return list
    lists.set(code, list)
  }
  const held = keyCounts([...lists.values()].map(pagesOf))
  for (const code of locales.list) {
    const list = lists.get(code) ?? []
    const match = code === here ? found : key === null ? undefined : list.find((entry) => entry.page.translation === key)
    rows.push({
      locale: code,
      current: code === here,
      linked: match !== undefined,
      slug: match?.page.slug ?? null,
      title: match?.page.title ?? null,
      path: match ? localePath(locales, code, entryPath(typeIn(context, code, target.type), match.page.slug)) : null,
      draft: match ? isDraft(match.page) : false,
    })
    if (code !== here) {
      candidates[code] = list
        .filter((entry) => linkable(entry.page.translation, held))
        .map((entry) => ({ slug: entry.page.slug, title: entry.page.title }))
    }
  }
  return json(200, { type: target.type.id, key, locales: rows, candidates })
}

async function createTranslation(
  context: EditorContext,
  there: EditorContext,
  target: PageTarget,
  here: string,
  input: z.infer<typeof translationBodySchema> & { locale: string },
): Promise<Response> {
  const locales = rootOf(context).locales
  if (!locales) return problem(404, 'not_found', 'This site has one language.')
  // A translation starts as a draft, so nothing half-translated is published. Not the 404 page: it has no status.
  const draft = target.type.id !== NOT_FOUND_TYPE
  const ownField = target.type.fields !== null && hasDraftField(fieldDefinitions(target.type.fields))
  const retitled = (page: Entry, slug: string): Entry => {
    const title = input.title ?? page.title
    const copy = { ...structuredClone(page), slug, title, seo: { ...page.seo, title: input.title ?? page.seo.title } }
    return draft ? withDraft(copy, true, ownField) : copy
  }
  if (target.kind === 'single') {
    const { type } = target
    if (await there.store.exists(type.key)) {
      return problem(409, 'conflict', `${type.label} already has a ${input.locale} version.`)
    }
    const read = await readDocument(context, singleDocument(context, type))
    if (read.response) return read.response
    const copy = withoutKey(withoutKey(retitled(read.document as Entry, type.slug), 'translation'), 'terms')
    // A single that was never saved is read as its defaults, which may lack the fields its type requires.
    const validated = singleDocument(there, type).schema.safeParse(copy)
    if (!validated.success) return validation(fieldIssues(validated.error))
    await writeDocuments(translationScope(context), [[fullKey(context, input.locale, type.key), validated.data]])
    return json(201, {
      locale: input.locale,
      slug: type.slug,
      path: localePath(locales, input.locale, typeIn(context, input.locale, type).path),
    })
  }
  const { type } = target
  const own = await entriesIn(context, type)
  if (own instanceof Response) return own
  const found = own.find((entry) => entry.page.slug === target.slug)
  if (!found) return problem(404, 'not_found', `No ${noun(type)} with slug "${target.slug}".`)
  const slug = input.newSlug === undefined ? found.page.slug : readSlug(input.newSlug)
  if (slug === null) return badSlug()
  const reserved = reservedSlug(there, type, slug)
  if (reserved) return reserved
  if (isPages(type) && (slug === HOME_SLUG || isSystemPage(slug))) {
    return problem(409, 'reserved_slug', `"${slug}" is the slug of a page every language has.`)
  }
  const theirs = await entriesIn(there, type)
  if (theirs instanceof Response) return theirs
  const key = found.page.translation ?? freeKey(found.page.slug, pagesOf(own), pagesOf(theirs))
  const linked = theirs.find((entry) => entry.page.translation === key)
  if (linked) {
    return problem(409, 'conflict', `This ${noun(type)} already has a ${input.locale} translation: "${linked.page.slug}".`)
  }
  if (theirs.some((entry) => entry.page.slug === slug) || (await there.store.exists(entryKey(type, slug)))) {
    return problem(409, 'conflict', `A ${noun(type)} with slug "${slug}" already exists in ${input.locale}.`)
  }
  // Term slugs belong to a language: the translation is filed under that language's terms by whoever translates it.
  const copy = { ...withoutKey(retitled(found.page, slug), 'terms'), translation: key }
  const validated = validateEntry(there, type, slug, copy)
  if (!validated.success) return validation(fieldIssues(validated.error))
  const writes: [string, unknown][] = [[fullKey(context, input.locale, entryKey(type, slug)), validated.data]]
  if (found.page.translation === undefined) writes.push([fullKey(context, here, found.key), { ...found.page, translation: key }])
  await writeDocuments(translationScope(context), writes)
  return json(201, {
    locale: input.locale,
    slug,
    key,
    path: localePath(locales, input.locale, entryPath(typeIn(context, input.locale, type), slug)),
  })
}

async function linkTranslation(
  context: EditorContext,
  there: EditorContext,
  target: PageTarget,
  here: string,
  input: z.infer<typeof translationBodySchema> & { locale: string },
): Promise<Response> {
  if (target.kind === 'single') return problem(400, 'paired_by_file', 'The home page, the 404 page and singles are linked by their file.')
  const { type } = target
  const otherSlug = input.other === undefined ? null : readSlug(input.other)
  if (otherSlug === null) return problem(400, 'invalid_slug', 'other is the slug of the page to link to.')
  const own = await entriesIn(context, type)
  if (own instanceof Response) return own
  const theirs = await entriesIn(there, type)
  if (theirs instanceof Response) return theirs
  const mine = own.find((entry) => entry.page.slug === target.slug)
  const other = theirs.find((entry) => entry.page.slug === otherSlug)
  if (!mine) return problem(404, 'not_found', `No ${noun(type)} with slug "${target.slug}".`)
  if (!other) return problem(404, 'not_found', `No ${noun(type)} with slug "${otherSlug}" in ${input.locale}.`)
  const key = mine.page.translation ?? other.page.translation ?? freeKey(mine.page.slug, pagesOf(own), pagesOf(theirs))
  const clashHere = own.find((entry) => entry !== mine && entry.page.translation === key)
  const clashThere = theirs.find((entry) => entry !== other && entry.page.translation === key)
  if (clashHere || clashThere) {
    const where = clashThere ? `"${clashThere.page.slug}" in ${input.locale}` : `"${clashHere?.page.slug}"`
    return problem(409, 'conflict', `${where} is already linked to this ${noun(type)}. Unlink it first.`)
  }
  const writes: [string, unknown][] = []
  if (mine.page.translation !== key) writes.push([fullKey(context, here, mine.key), { ...mine.page, translation: key }])
  if (other.page.translation !== key) writes.push([fullKey(context, input.locale, other.key), { ...other.page, translation: key }])
  if (writes.length > 0) await writeDocuments(translationScope(context), writes)
  return json(200, { key, linked: [target.slug, otherSlug] })
}

async function unlinkTranslation(context: EditorContext, target: PageTarget, here: string): Promise<Response> {
  if (target.kind === 'single') return problem(400, 'paired_by_file', 'The home page, the 404 page and singles are linked by their file.')
  const own = await entriesIn(context, target.type)
  if (own instanceof Response) return own
  const mine = own.find((entry) => entry.page.slug === target.slug)
  if (!mine) return problem(404, 'not_found', `No ${noun(target.type)} with slug "${target.slug}".`)
  if (mine.page.translation !== undefined) {
    await writeDocuments(translationScope(context), [[fullKey(context, here, mine.key), withoutKey(mine.page, 'translation')]])
  }
  return json(200, { unlinked: target.slug })
}

/*
 * Terms pair across languages by their translation key, like entries. A term has no draft state, and its parent is a
 * term of its own language, so a new translation starts at the top level.
 */

/** Where a term's archive is in `code`: under the first type that gives the taxonomy archives. Null without one. */
function termArchivePath(context: EditorContext, taxonomy: Taxonomy, terms: readonly Term[], slug: string, code: string): string | null {
  const locales = rootOf(context).locales
  // That language's addresses: its listing and archive segment may be translated.
  const types = typesOf(contextIn(context, code))
  const type = types.multi.find((candidate) =>
    candidate.taxonomies.some((binding) => binding.taxonomy === taxonomy.id && binding.archive !== null && candidate.listing),
  )
  const archive = type?.taxonomies.find((binding) => binding.taxonomy === taxonomy.id)?.archive
  if (!type || !archive || !locales) return null
  return localePath(locales, code, archivePath(type, archive, termPath(terms, slug)))
}

const termsOf = (list: readonly StoredTerm[]): Term[] => list.map(({ term }) => term)

async function getTermTranslations(context: EditorContext, target: Extract<TranslationTarget, { kind: 'term' }>, here: string) {
  const locales = rootOf(context).locales
  if (!locales) return problem(404, 'not_found', 'This site has one language.')
  const { taxonomy } = target
  const own = await readTerms(context, taxonomy)
  if (own instanceof Response) return own
  const found = own.find(({ term }) => term.slug === target.slug)
  if (!found) return problem(404, 'not_found', `No term "${target.slug}" in ${taxonomy.label}.`)
  const key = found.term.translation ?? null
  const rows: unknown[] = []
  const candidates: Record<string, { slug: string; title: string }[]> = {}
  const lists = new Map<string, StoredTerm[]>()
  for (const code of locales.list) {
    const list = code === here ? own : await readTerms(contextIn(context, code), taxonomy)
    if (list instanceof Response) return list
    lists.set(code, list)
  }
  const held = keyCounts([...lists.values()].map(termsOf))
  for (const code of locales.list) {
    const list = lists.get(code) ?? []
    const match = code === here ? found : key === null ? undefined : list.find(({ term }) => term.translation === key)
    rows.push({
      locale: code,
      current: code === here,
      linked: match !== undefined,
      slug: match?.term.slug ?? null,
      title: match?.term.title ?? null,
      path: match ? termArchivePath(context, taxonomy, termsOf(list), match.term.slug, code) : null,
      draft: false,
    })
    if (code !== here) {
      candidates[code] = list
        .filter(({ term }) => linkable(term.translation, held))
        .map(({ term }) => ({ slug: term.slug, title: term.title }))
    }
  }
  return json(200, { taxonomy: taxonomy.id, key, locales: rows, candidates })
}

async function createTermTranslation(
  context: EditorContext,
  there: EditorContext,
  target: Extract<TranslationTarget, { kind: 'term' }>,
  here: string,
  input: z.infer<typeof translationBodySchema> & { locale: string },
): Promise<Response> {
  const { taxonomy } = target
  const own = await readTerms(context, taxonomy)
  if (own instanceof Response) return own
  const found = own.find(({ term }) => term.slug === target.slug)
  if (!found) return problem(404, 'not_found', `No term "${target.slug}" in ${taxonomy.label}.`)
  const slug = input.newSlug === undefined ? found.term.slug : readSlug(input.newSlug)
  if (slug === null) return badSlug()
  const theirs = await readTerms(there, taxonomy)
  if (theirs instanceof Response) return theirs
  const key = found.term.translation ?? freeKey(found.term.slug, termsOf(own), termsOf(theirs))
  const linked = theirs.find(({ term }) => term.translation === key)
  if (linked) return problem(409, 'conflict', `This term already has a ${input.locale} translation: "${linked.term.slug}".`)
  if (theirs.some(({ term }) => term.slug === slug) || (await there.store.exists(termKey(taxonomy, slug)))) {
    return problem(409, 'conflict', `${taxonomy.label} already has a term "${slug}" in ${input.locale}.`)
  }
  const { parent: _parent, ...rest } = structuredClone(found.term)
  const title = input.title ?? found.term.title
  const parsed = createTermSchema(taxonomy).safeParse({
    ...rest,
    slug,
    title,
    ...(rest.seo ? { seo: { ...rest.seo, title: input.title ?? rest.seo.title } } : {}),
    translation: key,
  })
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const writes: [string, unknown][] = [[fullKey(context, input.locale, termKey(taxonomy, slug)), parsed.data]]
  if (found.term.translation === undefined) writes.push([fullKey(context, here, found.key), { ...found.term, translation: key }])
  await writeDocuments(translationScope(context), writes)
  const path = termArchivePath(context, taxonomy, [...termsOf(theirs), parsed.data], slug, input.locale)
  return json(201, { locale: input.locale, slug, key, path })
}

async function linkTermTranslation(
  context: EditorContext,
  there: EditorContext,
  target: Extract<TranslationTarget, { kind: 'term' }>,
  here: string,
  input: z.infer<typeof translationBodySchema> & { locale: string },
): Promise<Response> {
  const { taxonomy } = target
  const otherSlug = input.other === undefined ? null : readSlug(input.other)
  if (otherSlug === null) return problem(400, 'invalid_slug', 'other is the slug of the term to link to.')
  const own = await readTerms(context, taxonomy)
  if (own instanceof Response) return own
  const theirs = await readTerms(there, taxonomy)
  if (theirs instanceof Response) return theirs
  const mine = own.find(({ term }) => term.slug === target.slug)
  const other = theirs.find(({ term }) => term.slug === otherSlug)
  if (!mine) return problem(404, 'not_found', `No term "${target.slug}" in ${taxonomy.label}.`)
  if (!other) return problem(404, 'not_found', `No term "${otherSlug}" in ${taxonomy.label} in ${input.locale}.`)
  const key = mine.term.translation ?? other.term.translation ?? freeKey(mine.term.slug, termsOf(own), termsOf(theirs))
  const clashHere = own.find((item) => item !== mine && item.term.translation === key)
  const clashThere = theirs.find((item) => item !== other && item.term.translation === key)
  if (clashHere || clashThere) {
    const where = clashThere ? `"${clashThere.term.slug}" in ${input.locale}` : `"${clashHere?.term.slug}"`
    return problem(409, 'conflict', `${where} is already linked to this term. Unlink it first.`)
  }
  const writes: [string, unknown][] = []
  if (mine.term.translation !== key) writes.push([fullKey(context, here, mine.key), { ...mine.term, translation: key }])
  if (other.term.translation !== key) writes.push([fullKey(context, input.locale, other.key), { ...other.term, translation: key }])
  if (writes.length > 0) await writeDocuments(translationScope(context), writes)
  return json(200, { key, linked: [target.slug, otherSlug] })
}

async function unlinkTermTranslation(context: EditorContext, target: Extract<TranslationTarget, { kind: 'term' }>, here: string) {
  const own = await readTerms(context, target.taxonomy)
  if (own instanceof Response) return own
  const mine = own.find(({ term }) => term.slug === target.slug)
  if (!mine) return problem(404, 'not_found', `No term "${target.slug}" in ${target.taxonomy.label}.`)
  if (mine.term.translation !== undefined) {
    await writeDocuments(translationScope(context), [[fullKey(context, here, mine.key), withoutKey(mine.term, 'translation')]])
  }
  return json(200, { unlinked: target.slug })
}
