import { z } from 'zod'
import type { ListMeta, SingleListItem } from '../api-types.js'
import { fieldDefinitions } from '../collections.js'
import {
  type ContentType,
  createEntrySchema,
  type Entry,
  entryKey,
  entryPath,
  HOME_SLUG,
  type MultiType,
  NOT_FOUND_SLUG,
  PAGINATION_SEGMENT,
  reservedSlugs,
  type SingleType,
  sortEntries,
} from '../content-types.js'
import { createEntryBodySchema, type CreateEntryRequest } from '../create-entry.js'
import { nextSectionId, type SectionDraft } from '../draft.js'
import { hasDraftField, withDraft } from '../draft-status.js'
import type { EditorContext } from '../editor-context.js'
import type { SectionRegistry } from '../model.js'
import { isSystemPage } from '../page.js'
import { entryScope } from '../pr-scope.js'
import { addRedirect, flattenRedirects, redirectIssues, redirectsSchema, withoutTarget } from '../redirects.js'
import { readSlug } from '../request-guards.js'
import { isDraft } from '../routing.js'
import { fieldIssues } from '../validate.js'
import { badSlug, json, problem, readJsonBody, validation } from './body.js'
import { at, contextIn, entryRoute, isPages, noun, rootOf, scoped, taxonomiesOf, typesOf } from './context.js'
import { addedOrphans, entriesIn, loadStoredPages, missingAssets, readStoredJson, type StoredPage, writeDocuments } from './documents.js'
import { movedRedirects, publishedAddresses, readRedirects, redirectWrites } from './redirects.js'
import { siteLang } from './site.js'
import { entryTermIssues } from './taxonomies.js'

/*
 * Pages and the entries of every type: listing, reading, creating, saving, renaming and deleting them.
 */

/** Rename and delete locks. The `pages` option of `bearminion()` rules pages; other types carry their own. */
export function entryRules(context: EditorContext, type: MultiType): { rename: boolean; delete: boolean } {
  return isPages(type) ? context.pageRules : { rename: type.rename, delete: type.delete }
}

/** The type of a document stored in `type`'s folder: the home and 404 pages are stored among the pages. */
export function documentType(context: EditorContext, type: MultiType, slug: string): ContentType {
  if (!isPages(type)) return type
  const types = typesOf(context)
  return slug === HOME_SLUG ? types.home : slug === NOT_FOUND_SLUG ? types.notFound : type
}

/** Validate an entry for the editor (orphaned sections kept), or strictly as the build would. */
export function validateEntry(context: EditorContext, type: MultiType, slug: string, input: unknown, strict = false) {
  return createEntrySchema(context.sections, documentType(context, type, slug), { tolerateOrphans: !strict }).safeParse(input)
}

/** Why `slug` cannot be an entry of `type`, or null when it can. */
export function reservedSlug(context: EditorContext, type: MultiType, slug: string): Response | null {
  // A page of the default locale at `/de` would sit where the locale `de` starts.
  if (isPages(type) && context.locale === undefined && context.locales?.others.includes(slug)) {
    return problem(409, 'reserved_slug', `"${slug}" cannot be used here: "/${slug}" is where the ${slug} language starts.`)
  }
  // The home page's own slug is handled where it matters: a site without a home page may create it.
  if (slug === HOME_SLUG || !reservedSlugs(typesOf(context), type).has(slug)) return null
  const archive = isPages(type) ? undefined : type.taxonomies.find((binding) => binding.archive === slug)
  const why =
    !isPages(type) && slug === PAGINATION_SEGMENT
      ? `"/${type.prefix}/${slug}" is where the listing's page numbers live.`
      : archive
        ? `"/${type.prefix}/${slug}" is where the archive pages of ${taxonomiesOf(context).get(archive.taxonomy)?.label ?? archive.taxonomy} start.`
        : `"/${slug}" is the address of another content type.`
  return problem(409, 'reserved_slug', `"${slug}" cannot be used here: ${why}`)
}

const sectionAnchors = (sections: readonly unknown[]): string[] =>
  sections.flatMap((section) =>
    typeof section === 'object' && section !== null && 'anchor' in section && typeof section.anchor === 'string' && section.anchor !== ''
      ? [section.anchor]
      : [],
  )

/** Draft, noindex and the time of the last change: what the listings show beside each document. */
async function listMeta(context: EditorContext, stored: StoredPage): Promise<ListMeta> {
  const time = await context.store.modified?.(stored.key).catch(() => undefined)
  return {
    ...(isDraft(stored.page) ? { draft: true } : {}),
    ...(stored.page.seo.noindex === true ? { noindex: true } : {}),
    ...(time === undefined ? {} : { updatedAt: new Date(time).toISOString() }),
  }
}

/**
 * For a content list on a site in more than one language: each document's translation in every other language (its
 * title), or null where none holds its key. The home and 404 pages are each other's in every language. Null on a site
 * in one language.
 */
async function entryTranslations(
  context: EditorContext,
  type: MultiType,
): Promise<((page: { slug: string; translation?: string }) => Record<string, string | null>) | null | Response> {
  const locales = rootOf(context).locales
  if (!locales || locales.list.length < 2) return null
  const here = context.locale ?? locales.default
  const others = new Map<string, { byKey: Map<string, string>; bySlug: Map<string, string> }>()
  for (const code of locales.list) {
    if (code === here) continue
    // Pages with the home and 404 pages, which are types of their own; another type's entries alone.
    const scope = contextIn(context, code)
    const loaded = isPages(type) ? await loadStoredPages(scope, { allowMissing: true }, type) : null
    if (loaded?.response) return loaded.response
    const list = loaded ? loaded.pages : await entriesIn(scope, type)
    if (list instanceof Response) return list
    const byKey = new Map<string, string>()
    const bySlug = new Map<string, string>()
    for (const { page } of list) {
      if (page.translation !== undefined) byKey.set(page.translation, page.title)
      bySlug.set(page.slug, page.title)
    }
    others.set(code, { byKey, bySlug })
  }
  const fixed = (slug: string) => isPages(type) && (slug === HOME_SLUG || isSystemPage(slug))
  return (page) =>
    Object.fromEntries(
      [...others].map(([code, { byKey, bySlug }]) => [
        code,
        fixed(page.slug) ? (bySlug.get(page.slug) ?? null) : page.translation === undefined ? null : (byKey.get(page.translation) ?? null),
      ]),
    )
}

/** The declared singles by type id, on a site in more than one language: see {@link SingleListItem}. */
async function singleItems(context: EditorContext): Promise<Record<string, SingleListItem>> {
  const locales = rootOf(context).locales
  if (!locales || locales.list.length < 2) return {}
  const here = context.locale ?? locales.default
  const others = locales.list.filter((code) => code !== here)
  /** The document in `code`, or null where there is no file. One that cannot be read goes by the label of its type. */
  const written = async (type: SingleType, code: string): Promise<Pick<Entry, 'title' | 'status' | 'fields'> | null> => {
    const unreadable: string[] = []
    const stored = await readStoredJson(contextIn(context, code), type.key, 'page', unreadable, type.id)
    return stored === undefined && unreadable.length === 0 ? null : { title: type.label, ...(stored as Entry | undefined) }
  }
  const declared = typesOf(context).singles.filter((type) => !type.builtIn)
  const items = declared.map(async (type): Promise<[string, SingleListItem]> => {
    const titles = others.map(async (code) => [code, (await written(type, code))?.title ?? null] as const)
    const translations = Object.fromEntries(await Promise.all(titles))
    // In the site's own language a single is always published, written or not.
    if (context.locale === undefined) return [type.id, { translations }]
    const own = await written(type, here)
    return [type.id, { ...(own === null ? { missing: true } : isDraft(own) ? { draft: true } : {}), translations }]
  })
  return Object.fromEntries(await Promise.all(items))
}

export async function getPages(context: EditorContext): Promise<Response> {
  const loaded = await loadStoredPages(context)
  if (loaded.response) return loaded.response
  const linked = await entryTranslations(context, typesOf(context).pages)
  if (linked instanceof Response) return linked
  const singles = await singleItems(context)
  return json(200, {
    pages: await Promise.all(
      loaded.pages.map(async (entry) => ({
        slug: entry.page.slug,
        title: entry.page.title,
        file: entry.fileName,
        system: isSystemPage(entry.page.slug),
        anchors: sectionAnchors(entry.page.sections),
        // Another locale's pages live under its prefix; the default's keep the address the editor works out itself.
        ...(context.locale === undefined ? {} : { path: at(context, entry.page.slug === HOME_SLUG ? '/' : `/${entry.page.slug}`) }),
        ...(entry.page.translation === undefined ? {} : { translation: entry.page.translation }),
        ...(linked ? { translations: linked(entry.page) } : {}),
        ...(await listMeta(context, entry)),
      })),
    ),
    ...(Object.keys(singles).length > 0 ? { singles } : {}),
  })
}

/** The entries of a declared type, in the type's sort order: what its listing page shows, drafts included. */
export async function getEntries(context: EditorContext, type: MultiType): Promise<Response> {
  const loaded = await loadStoredPages(context, {}, type)
  if (loaded.response) return loaded.response
  const own = loaded.pages.filter((entry) => documentType(context, type, entry.page.slug) === type)
  const files = new Map(own.map((entry) => [entry.page.slug, entry.fileName]))
  const metas = new Map(await Promise.all(own.map(async (entry) => [entry.page.slug, await listMeta(context, entry)] as const)))
  const sorted = sortEntries(
    type,
    own.map((entry) => entry.page),
    await siteLang(context),
  )
  const by = type.sort && type.sort.by !== 'title' ? type.sort.by : null
  const linked = await entryTranslations(context, type)
  if (linked instanceof Response) return linked
  return json(200, {
    entries: sorted.map((entry) => ({
      slug: entry.slug,
      title: entry.title,
      file: files.get(entry.slug),
      path: at(context, entryPath(type, entry.slug)),
      ...(entry.translation === undefined ? {} : { translation: entry.translation }),
      ...(linked ? { translations: linked(entry) } : {}),
      ...(by === null ? {} : { sortValue: entry.fields?.[by] }),
      anchors: sectionAnchors(entry.sections),
      ...metas.get(entry.slug),
    })),
  })
}

export async function getPage(context: EditorContext, slug: string, type: MultiType): Promise<Response> {
  const loaded = await loadStoredPages(context, {}, type)
  if (loaded.response) return loaded.response
  const found = loaded.pages.find((entry) => entry.page.slug === slug)
  if (!found) return problem(404, 'not_found', `No ${noun(type)} with slug "${slug}".`)
  return json(200, found.page)
}

export async function putPage(request: Request, context: EditorContext, slug: string, type: MultiType): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = validateEntry(context, type, slug, body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const page = parsed.data
  if (page.slug !== slug) {
    return problem(
      400,
      'slug_mismatch',
      `Slug in the body must be "${slug}". Rename the ${noun(type)} with POST ${entryRoute(type, slug)}/rename.`,
    )
  }
  const missing = await missingAssets(context, page)
  if (missing.length > 0) return validation(missing)
  const loaded = await loadStoredPages(context, {}, type)
  if (loaded.response) return loaded.response
  const found = loaded.pages.find((entry) => entry.page.slug === slug)
  if (!found) return problem(404, 'not_found', `No ${noun(type)} with slug "${slug}".`)
  const added = addedOrphans(context, found.page.sections, page.sections)
  if (added.length > 0) return validation(added)
  const terms = await entryTermIssues(context, type, page, found.page.terms)
  if (terms instanceof Response) return terms
  if (terms.length > 0) return validation(terms)
  await writeDocuments(context, [[found.key, page]])
  return json(200, page)
}

export async function createPage(request: Request, baseContext: EditorContext, type: MultiType): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = createEntryBodySchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const slug = parsed.data.slug
  const context = scoped(baseContext, entryScope(type, slug))

  if (isPages(type) && isSystemPage(slug)) {
    return problem(409, 'reserved_slug', `"${slug}" is a system page and cannot be created.`)
  }
  const reserved = reservedSlug(context, type, slug)
  if (reserved) return reserved
  const loaded = await loadStoredPages(context, { allowMissing: true }, type)
  if (loaded.response) return loaded.response
  const taken = await takenSlug(context, type, slug, loaded.pages)
  if (taken) return taken

  const drafted = draftPage(parsed.data, loaded.pages, context.sections, type)
  if (drafted.response) return drafted.response
  const validated = validateEntry(context, type, slug, drafted.page, true)
  if (!validated.success) return validation(fieldIssues(validated.error))
  // A new entry's sections hold only defaults, but its fields come from the request and may name an image.
  const missing = await missingAssets(context, validated.data)
  if (missing.length > 0) return validation(missing)
  const terms = await entryTermIssues(context, type, validated.data)
  if (terms instanceof Response) return terms
  if (terms.length > 0) return validation(terms)

  await writeDocuments(context, [[entryKey(type, slug), validated.data]])
  return json(201, validated.data)
}

/**
 * Why the entry at `from` cannot be renamed to `to`, whatever is stored: the type's rules, the pages with a slug of
 * their own, and the addresses other types have. Null when nothing is in the way. `/save` and `/rename` both ask.
 */
export function renameRefusal(context: EditorContext, type: MultiType, from: string, to: string): Response | null {
  if (!entryRules(context, type).rename) return locked('rename', type)
  if (isPages(type)) {
    if (from === HOME_SLUG) return problem(409, 'conflict', 'The home page is served at / and keeps the slug index.')
    if (isSystemPage(from) || isSystemPage(to)) {
      return problem(409, 'reserved_slug', 'System pages cannot be renamed, and no page can take their slug.')
    }
    // The home page is its own fixed document: no other page moves onto its slug. A site without one creates it.
    if (to === HOME_SLUG) {
      return problem(409, 'reserved_slug', 'The home page is fixed at /. Edit its content instead of moving another page there.')
    }
  }
  return reservedSlug(context, type, to)
}

/** The answer when an entry of `type`, or a file that is not listed as one, already has `slug`. Null when it is free. */
export async function takenSlug(
  context: EditorContext,
  type: MultiType,
  slug: string,
  stored: readonly StoredPage[],
): Promise<Response | null> {
  if (stored.some((entry) => entry.page.slug === slug)) {
    return problem(409, 'conflict', `A ${noun(type)} with slug "${slug}" already exists.`)
  }
  if (await context.store.exists(entryKey(type, slug))) return problem(409, 'conflict', `A file named ${slug}.json already exists.`)
  return null
}

export function lockedMessage(operation: 'rename' | 'delete', type: MultiType): string {
  const what = operation === 'rename' ? 'Renaming' : 'Deleting'
  return isPages(type)
    ? `${what} pages is turned off for this site (pages.${operation} in the bearminion() options).`
    : `${what} entries is turned off for ${type.label} (${operation}: false in its type options).`
}

const locked = (operation: 'rename' | 'delete', type: MultiType): Response =>
  problem(409, 'operation_locked', lockedMessage(operation, type))

/**
 * Deletes an entry. `redirect` (an address) sends visitors of the deleted one there, in the same write: one commit, so
 * restoring it brings the page back and takes the redirect away.
 */
export async function deletePage(context: EditorContext, slug: string, type: MultiType, redirect: string | null): Promise<Response> {
  if (!entryRules(context, type).delete) return locked('delete', type)
  if (isPages(type)) {
    if (slug === HOME_SLUG) {
      return problem(409, 'conflict', 'Refusing to delete the index page.')
    }
    if (isSystemPage(slug)) {
      return problem(409, 'reserved_slug', `"${slug}" is a system page and cannot be deleted.`)
    }
  }
  const loaded = await loadStoredPages(context, {}, type)
  if (loaded.response) return loaded.response
  const found = loaded.pages.find((entry) => entry.page.slug === slug)
  if (!found) return problem(404, 'not_found', `No ${noun(type)} with slug "${slug}".`)
  const address = at(context, entryPath(type, slug))
  const stored = await readRedirects(context)
  let writes: [string, unknown][] = []
  if (redirect !== null) {
    if (stored instanceof Response) return stored
    const row = redirectsSchema.safeParse({ redirects: [{ from: address, to: redirect }] })
    if (!row.success) return validation([{ path: 'redirect', message: fieldIssues(row.error)[0]?.message ?? 'Not an address.' }])
    const live = await publishedAddresses(context, { type, removed: slug })
    if (live instanceof Response) return live
    const next = addRedirect(stored, address, row.data.redirects[0]?.to ?? redirect)
    // Only the new row is this request's business: an older row that no longer works does not stop a delete.
    const issue = redirectIssues(next, live).find((item) => item.path.startsWith(`redirects.${next.length - 1}.`))
    if (issue) return validation([{ path: 'redirect', message: issue.message }])
    writes = redirectWrites(stored, flattenRedirects(next, live))
  } else if (!(stored instanceof Response)) writes = redirectWrites(stored, withoutTarget(stored, address))
  await writeDocuments(context, writes, [found.key])
  return json(200, { deleted: true, slug })
}

export async function renamePage(request: Request, context: EditorContext, slug: string, type: MultiType): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = renameSchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const nextSlug = parsed.data.slug
  const refused = renameRefusal(context, type, slug, nextSlug)
  if (refused) return refused
  if (nextSlug === slug) return problem(400, 'invalid_slug', 'The new slug is the same as the current slug.')

  const loaded = await loadStoredPages(context, {}, type)
  if (loaded.response) return loaded.response
  const found = loaded.pages.find((entry) => entry.page.slug === slug)
  if (!found) return problem(404, 'not_found', `No ${noun(type)} with slug "${slug}".`)
  const taken = await takenSlug(context, type, nextSlug, loaded.pages)
  if (taken) return taken

  const renamed = { ...found.page, slug: nextSlug }
  const validated = validateEntry(context, type, nextSlug, renamed)
  if (!validated.success) return validation(fieldIssues(validated.error))
  const redirects = await movedRedirects(context, type, found.page, validated.data, parsed.data.redirect === true)
  if (redirects instanceof Response) return redirects
  await writeDocuments(context, [[entryKey(type, nextSlug), validated.data], ...redirects], [found.key])
  return json(200, validated.data)
}

const renameSchema = z
  .object({
    slug: z.string(),
    /** Send the old address to the new one. */
    redirect: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (readSlug(value.slug) === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Slug must be lowercase kebab-case (the home page uses "index")',
        path: ['slug'],
      })
    }
  })

/** New sections of these types, each with its catalogue defaults and an id of its own. */
function startingSections(definitions: readonly SectionRegistry[string][]): SectionDraft[] {
  const sections: SectionDraft[] = []
  for (const definition of definitions) {
    const variant = definition.options.find((option) => option.name === 'variant')
    const tone = definition.options.find((option) => option.name === 'tone')
    sections.push({
      id: nextSectionId(sections, definition.type),
      type: definition.type,
      props: structuredClone(definition.defaults) as Record<string, unknown>,
      ...(variant?.type === 'enum' ? { variant: variant.default } : {}),
      ...(tone?.type === 'enum' ? { tone: tone.default } : {}),
    })
  }
  return sections
}

function draftPage(
  input: CreateEntryRequest,
  pages: readonly StoredPage[],
  registry: SectionRegistry,
  type: MultiType,
): { page: unknown; response?: undefined } | { page?: undefined; response: Response } {
  const slug = readSlug(input.slug)
  if (slug === null) return { response: badSlug() }
  const seo = { title: input.title, description: '', noindex: false, nofollow: false }
  const ownField = type.fields !== null && hasDraftField(fieldDefinitions(type.fields))
  // A draft is written the way its type keeps one. A copied entry brings its own fields, a published one's `draft: false` too.
  const started = <TPage extends object>(page: TPage): TPage => (input.status === 'draft' ? withDraft(page, true, ownField) : page)
  // A new entry starts with something in each required field, so it can be created from a title alone and filled in
  // afterwards. What the body sends wins; the type's schema still has the last word.
  const fields = type.fields || input.fields ? { fields: { ...(type.fields ? starterFields(type.fields) : {}), ...input.fields } } : {}
  const allowed = (name: string): boolean => type.sections === null || type.sections.includes(name)
  const drafted = (...definitions: SectionRegistry[string][]) =>
    started({ slug, title: input.title, seo, sections: startingSections(definitions), ...fields })

  if (input.template === undefined) {
    // The names were checked against the registry when the content model loaded.
    if (type.template) return { page: drafted(...type.template.flatMap((name) => registry[name] ?? [])) }
    const definition =
      (registry.hero && allowed('hero') ? registry.hero : undefined) ?? Object.values(registry).find((item) => allowed(item.type))
    if (!definition) {
      return { response: problem(400, 'unknown_template', 'No section types are registered.') }
    }
    return { page: drafted(definition) }
  }

  const definition = registry[input.template]
  if (definition) {
    if (!allowed(definition.type)) {
      return {
        response: problem(
          400,
          'unknown_template',
          `Section type "${definition.type}" is not allowed in ${type.label}. Allowed: ${(type.sections ?? []).join(', ')}.`,
        ),
      }
    }
    return { page: drafted(definition) }
  }

  const source = pages.find((entry) => entry.page.slug === input.template)
  if (!source) {
    return {
      response: problem(
        400,
        'unknown_template',
        `Unknown template "${input.template}". Use a section type or an existing ${noun(type)} slug.`,
      ),
    }
  }
  return {
    page: started({
      slug,
      title: input.title,
      seo,
      sections: structuredClone(source.page.sections),
      ...(input.fields === undefined && source.page.fields ? { fields: structuredClone(source.page.fields) } : fields),
    }),
  }
}

/**
 * A first value for each required field that has no default of its own: today for a date, the first choice of an
 * enum, and the empty value of anything else simple. A field this cannot fill is left out, and validation names it.
 */
function starterFields(schema: z.ZodObject): Record<string, unknown> {
  const starter: Record<string, unknown> = {}
  for (const field of fieldDefinitions(schema) ?? []) {
    const described = field.schema
    if (!field.required || described === null || 'default' in described) continue
    const choices = described.enum
    if (Array.isArray(choices) && choices.length > 0) starter[field.name] = choices[0]
    else if (described.type === 'string') {
      const today = new Date().toISOString()
      starter[field.name] = described.format === 'date' ? today.slice(0, 10) : described.format === 'date-time' ? today : ''
    } else if (described.type === 'number' || described.type === 'integer') starter[field.name] = 0
    else if (described.type === 'boolean') starter[field.name] = false
    else if (described.type === 'array') starter[field.name] = []
  }
  return starter
}
