import type { LocalizedTypeInfo } from '../api-types.js'
import { fieldDefinitions } from '../collections.js'
import { type ContentType, entryPath, HOME_SLUG, listingPath, type MultiType } from '../content-types.js'
import type { EditorContext } from '../editor-context.js'
import { readSlug } from '../request-guards.js'
import { matchPath } from '../routing.js'
import { badSlug, decodeSegment, json, methodNotAllowed, problem } from './body.js'
import { at, contextIn, entryScope, isPages, noun, rootOf, scoped, taxonomiesOf, typeIn, typesOf } from './context.js'
import { archiveDocument, getDocument, listingDocument, loadStoredPages, putDocument, readDocument, singleDocument } from './documents.js'
import { createPage, deletePage, entryRules, getEntries, getPage, putPage, renamePage } from './pages.js'

/*
 * `/types` and `/document`: the site's content types, the documents of each, and which one an address shows.
 */

/** What the editor and the API tell about each type: enough to draw its list, its form and its links. */
function describeTypes(context: EditorContext) {
  const types = typesOf(context)
  const shared = (type: ContentType) => ({
    id: type.id,
    kind: type.kind,
    label: type.label,
    fields: type.fields ? fieldDefinitions(type.fields) : null,
    sections: type.sections,
  })
  return [
    ...types.singles.map((type) => ({ ...shared(type), path: at(context, type.path), builtIn: type.builtIn })),
    ...types.multi.map((type) => ({
      ...shared(type),
      path: at(context, entryPath(type, '{slug}')),
      builtIn: isPages(type),
      ...(type.template ? { template: type.template } : {}),
      sort: type.sort,
      listing: type.listing ? { ...type.listing, path: at(context, listingPath(type)) } : null,
      rename: entryRules(context, type).rename,
      delete: entryRules(context, type).delete,
      taxonomies: type.taxonomies,
      ...(context.locales ? { locales: localizedType(context, type) } : {}),
    })),
  ]
}

/** A multi type's addresses in each other language, which may translate its path, listing and archive segments. */
function localizedType(context: EditorContext, type: MultiType): Record<string, LocalizedTypeInfo> {
  const codes = rootOf(context).locales?.others ?? []
  return Object.fromEntries(
    codes.map((code) => {
      const local = typeIn(context, code, type)
      const there = contextIn(context, code)
      return [
        code,
        {
          path: at(there, entryPath(local, '{slug}')),
          listing: local.listing ? { slug: local.listing.slug, path: at(there, listingPath(local)) } : null,
          archives: Object.fromEntries(
            local.taxonomies.flatMap((binding) => (binding.archive ? [[binding.taxonomy, binding.archive]] : [])),
          ),
        },
      ]
    }),
  )
}

/**
 * The document the address `path` shows, with what it is: `{ type, kind, slug, document }`. The editor opens with it,
 * so it need not know how addresses map to types. A listing answers the same document for each of its pages. The home
 * and 404 pages answer as entries of `pages`, where they are stored and edited.
 */
export async function getDocumentAt(context: EditorContext, requested: string): Promise<Response> {
  const types = typesOf(context)
  // `/de/uber-uns` in `de` is the page `uber-uns`: the prefix says the language, the rest is the address.
  const prefix = context.locale === undefined ? null : `/${context.locale}`
  const pathname =
    prefix === null ? requested : requested === prefix ? '/' : requested.startsWith(`${prefix}/`) ? requested.slice(prefix.length) : ''
  const match = pathname.startsWith('/') ? matchPath(types, pathname) : null
  if (match === null) return problem(404, 'not_found', `No content at "${requested}".`)
  if (match.kind === 'archive') {
    // An archive page is its term, the entries filed under it and the taxonomy's template: the template is what opens.
    const taxonomy = taxonomiesOf(context).get(match.binding.taxonomy)
    if (!taxonomy) return problem(404, 'not_found', `No content at "${requested}".`)
    const read = await readDocument(scoped(context, { kind: 'archive', taxonomy: taxonomy.id }), archiveDocument(context, taxonomy))
    if (read.response) return read.response
    return json(200, {
      type: match.type.id,
      kind: 'archive',
      taxonomy: taxonomy.id,
      slug: match.term,
      page: match.page,
      document: read.document,
    })
  }
  if (match.kind === 'listing') {
    const { type } = match
    const read = await readDocument(scoped(context, { kind: 'listing', type: type.id }), listingDocument(context, type))
    if (read.response) return read.response
    return json(200, { type: type.id, kind: 'listing', slug: type.listing?.slug ?? type.prefix, page: match.page, document: read.document })
  }
  if (match.kind === 'single' && !match.type.builtIn) {
    const { type } = match
    const read = await readDocument(scoped(context, { kind: 'single', type: type.id }), singleDocument(context, type))
    if (read.response) return read.response
    return json(200, { type: type.id, kind: 'single', slug: type.slug, document: read.document })
  }
  const type = match.kind === 'entry' ? match.type : types.pages
  const slug = match.kind === 'entry' ? match.slug : match.type.slug
  // `/index` is not an address: the home page is at `/`.
  if (match.kind === 'entry' && isPages(type) && slug === HOME_SLUG) return problem(404, 'not_found', `No content at "${requested}".`)
  const loaded = await loadStoredPages(scoped(context, entryScope(type, slug)), {}, type)
  if (loaded.response) return loaded.response
  const found = loaded.pages.find((entry) => entry.page.slug === slug)
  if (!found) return problem(404, 'not_found', `No ${noun(type)} with slug "${slug}".`)
  return json(200, { type: type.id, kind: 'entry', slug, document: found.page })
}

/**
 * `/types`, `/types/<id>/document` (a single), `/types/<id>/listing`, `/types/<id>/entries`,
 * `/types/<id>/entries/<slug>` and `.../rename`. `/pages` is the same as `/types/pages/entries`, plus the home and 404 pages.
 */
export async function typeRoute(request: Request, context: EditorContext, parts: string[], method: string, url: URL): Promise<Response> {
  if (parts.length === 0) {
    if (method !== 'GET') return methodNotAllowed(['GET'])
    return json(200, { types: describeTypes(context) })
  }
  const type = typesOf(context).get(decodeSegment(parts[0] ?? ''))
  if (!type) return problem(404, 'not_found', 'Unknown content type.')

  if (type.kind === 'single') {
    if (parts.length !== 2 || parts[1] !== 'document') return problem(404, 'not_found', 'Unknown editor API route.')
    const entry = scoped(context, type.builtIn ? { kind: 'page', slug: type.slug } : { kind: 'single', type: type.id })
    const target = singleDocument(entry, type)
    if (method === 'GET') return getDocument(entry, target)
    if (method === 'PUT') return putDocument(request, entry, target, type.slug)
    return methodNotAllowed(['GET', 'PUT'])
  }

  if (parts.length === 2 && parts[1] === 'listing') {
    if (!type.listing) return problem(404, 'not_found', `${type.label} has no listing page (listing in its type options).`)
    const entry = scoped(context, { kind: 'listing', type: type.id })
    const target = listingDocument(entry, type)
    if (method === 'GET') return getDocument(entry, target)
    if (method === 'PUT') return putDocument(request, entry, target)
    return methodNotAllowed(['GET', 'PUT'])
  }

  if (parts[1] !== 'entries') return problem(404, 'not_found', 'Unknown editor API route.')

  if (parts.length === 2) {
    if (method === 'GET') return getEntries(context, type)
    if (method === 'POST') return createPage(request, context, type)
    return methodNotAllowed(['GET', 'POST'])
  }

  const slug = readSlug(parts[2] ?? '')
  if (slug === null) return badSlug()
  const entry = scoped(context, entryScope(type, slug))

  if (parts.length === 3) {
    if (method === 'GET') return getPage(entry, slug, type)
    if (method === 'PUT') return putPage(request, entry, slug, type)
    if (method === 'DELETE') return deletePage(entry, slug, type, url.searchParams.get('redirect'))
    return methodNotAllowed(['GET', 'PUT', 'DELETE'])
  }

  if (parts.length === 4 && parts[3] === 'rename') {
    if (method === 'POST') return renamePage(request, entry, slug, type)
    return methodNotAllowed(['POST'])
  }

  return problem(404, 'not_found', 'Unknown editor API route.')
}
