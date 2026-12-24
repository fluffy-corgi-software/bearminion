import type { LocalizedTypeInfo } from './api-types.js'
import { badSlug, decodeSegment, json, methodNotAllowed, problem } from './api/body.js'
import { collectionRoute } from './api/collections.js'
import { at, contextIn, entryScope, isPages, noun, rootOf, scoped, taxonomiesOf, typeIn, typesOf } from './api/context.js'
import {
  archiveDocument,
  getDocument,
  listingDocument,
  loadStoredPages,
  putDocument,
  readDocument,
  singleDocument,
} from './api/documents.js'
import { getImages, getVideos, MEDIA_SCOPE, postImage, postVideo, removeImage, removeVideo, replaceImage } from './api/media.js'
import { createPage, deletePage, entryRules, getEntries, getPage, getPages, putPage, renamePage } from './api/pages.js'
import { postPreview, postSitePreview } from './api/preview.js'
import { getRedirects, removeRedirects, saveRedirect } from './api/redirects.js'
import { postSave } from './api/save.js'
import { getForms, getSchema, getSite, putSite } from './api/site.js'
import { taxonomyRoute } from './api/taxonomies.js'
import { translationRoute } from './api/translations.js'
import { getGit, postCommit, versionsRoute } from './api/versions.js'
import { fieldDefinitions } from './collections.js'
import { type ContentType, entryPath, HOME_SLUG, listingPath, type MultiType } from './content-types.js'
import type { EditorContext } from './editor-context.js'
import { localeContext } from './locale-context.js'
import { API_PREFIX } from './model.js'
import { isLocalRequest, isSameOriginRequest, readSlug } from './request-guards.js'
import { type Alternate, matchPath } from './routing.js'
import { buildSiteStatus, releaseCatalog } from './site-status.js'
import { StoreError } from './store-error.js'
import { VERSION } from './version.js'

export { VERSION_PAGE_SIZE } from './api/versions.js'

export interface HandleMeta {
  /**
   * Hosted editor only. The caller has already signed the person in and checked that they may edit, so the localhost
   * check is replaced by a same-origin check. Never set it on a route that has no sign-in in front of it: with it,
   * anyone who can reach the handler can write the content.
   */
  authenticated?: boolean
  /**
   * TCP peer address. Pass it from the dev server.
   * When it is omitted, only Host and Origin are checked.
   */
  remoteAddress?: string | null
  /**
   * Dev-only. Renders draft JSON to HTML without writing it.
   * Omit it outside `astro dev`.
   */
  renderPreview?: (page: unknown, motion: boolean) => Promise<string>
  /** Dev-only. Renders the header and footer of a draft site. Optional: a project without it keeps reload-to-see. */
  renderSitePreview?: (site: unknown, pathname: string, alternates?: Alternate[]) => Promise<{ header: string; footer: string }>
}

/**
 * Dev-server API. Returns null when the URL is not under {@link API_PREFIX}
 * so other middleware can continue. Every write is schema-checked first.
 */
export async function handleEditorRequest(request: Request, context: EditorContext, meta: HandleMeta = {}): Promise<Response | null> {
  try {
    return await route(request, context, meta)
  } catch (error) {
    // A store that cannot do what was asked (a refused token, a protected branch) says why, so the page can show it.
    if (error instanceof StoreError) return problem(error.status, error.code, error.message)
    throw error
  }
}

async function route(request: Request, baseContext: EditorContext, meta: HandleMeta): Promise<Response | null> {
  const url = new URL(request.url)
  const pathname = stripTrailingSlash(url.pathname)
  if (pathname !== API_PREFIX && !pathname.startsWith(`${API_PREFIX}/`)) return null

  if (meta.authenticated) {
    // The caller has signed the person in. What is left to check here is that the request is not cross-site.
    if (!isSameOriginRequest(request.headers, request.url)) return problem(403, 'forbidden', 'The editor API refuses cross-site requests.')
  } else if (!isLocalRequest(request.headers, meta.remoteAddress)) {
    return problem(403, 'forbidden', 'The editor API only accepts requests from localhost.')
  }

  // `?locale=de` edits the documents of another language. Without it, or with the default, everything is as before.
  const requested = url.searchParams.get('locale')
  let context = baseContext
  if (requested !== null && requested !== '') {
    const locales = baseContext.locales
    if (!locales?.has(requested)) {
      return problem(
        400,
        'unknown_locale',
        `"${requested}" is not one of the site's locales${locales ? `: ${locales.list.join(', ')}` : ''}.`,
      )
    }
    if (requested !== locales.default) context = localeContext(baseContext, requested)
  }

  const parts = pathname
    .slice(API_PREFIX.length)
    .replace(/^\//, '')
    .split('/')
    .filter((part) => part !== '')
  const method = request.method.toUpperCase()

  if (parts.length === 1 && parts[0] === 'schema') {
    if (method === 'GET') return getSchema(context)
    return methodNotAllowed(['GET'])
  }

  if (parts.length === 1 && parts[0] === 'site') {
    if (method === 'GET') return getSite(scoped(context, 'site'))
    if (method === 'PUT') return putSite(request, scoped(context, 'site'))
    return methodNotAllowed(['GET', 'PUT'])
  }

  if (parts.length === 1 && parts[0] === 'redirects') {
    // One list for every language, so it is read and written through the default's context and its one scope.
    const shared = scoped(rootOf(context), 'redirects')
    if (method === 'GET') return getRedirects(shared)
    if (method === 'POST') return saveRedirect(request, shared, null)
    if (method === 'PUT') return saveRedirect(request, shared, url.searchParams.get('from') ?? '')
    if (method === 'DELETE') return removeRedirects(shared, url.searchParams.getAll('from'))
    return methodNotAllowed(['GET', 'POST', 'PUT', 'DELETE'])
  }

  if (parts.length === 1 && parts[0] === 'save') {
    if (method === 'POST') return postSave(request, scoped(context, 'edits'))
    return methodNotAllowed(['POST'])
  }

  if (parts.length === 1 && parts[0] === 'pages') {
    if (method === 'GET') return getPages(context)
    if (method === 'POST') return createPage(request, context, typesOf(context).pages)
    return methodNotAllowed(['GET', 'POST'])
  }

  if (parts[0] === 'collections') return collectionRoute(request, context, parts.slice(1), method)

  if (parts[0] === 'types') return typeRoute(request, context, parts.slice(1), method, url)

  if (parts[0] === 'translations') return translationRoute(request, context, parts.slice(1), method, url)

  if (parts[0] === 'taxonomies') return taxonomyRoute(request, context, parts.slice(1), method)

  if (parts.length === 1 && parts[0] === 'document') {
    if (method === 'GET') return getDocumentAt(context, url.searchParams.get('path') ?? '')
    return methodNotAllowed(['GET'])
  }

  if (parts.length === 1 && parts[0] === 'forms') {
    if (method === 'GET') return getForms(context)
    return methodNotAllowed(['GET'])
  }

  if (parts.length === 1 && parts[0] === 'git') {
    if (method === 'GET') return getGit(context)
    return methodNotAllowed(['GET'])
  }

  if (parts.length === 2 && parts[0] === 'git' && parts[1] === 'commit') {
    if (method === 'POST') return postCommit(request, context)
    return methodNotAllowed(['POST'])
  }

  if (parts.length === 1 && parts[0] === 'images') {
    if (method === 'GET') return getImages(scoped(context, 'uploads'), new URL(request.url).searchParams.get('usage') === '1')
    if (method === 'POST') return postImage(request, scoped(context, 'uploads'))
    return methodNotAllowed(['GET', 'POST'])
  }

  // Not a file name: those have an extension. References in every language change together, so the default's context.
  if (parts.length === 2 && parts[0] === 'images' && parts[1] === 'replace') {
    if (method === 'POST') return replaceImage(request, scoped(rootOf(context), MEDIA_SCOPE))
    return methodNotAllowed(['POST'])
  }

  if (parts.length === 2 && parts[0] === 'images') {
    if (method === 'DELETE') return removeImage(scoped(context, 'uploads'), decodeSegment(parts[1] ?? ''))
    return methodNotAllowed(['DELETE'])
  }

  if (parts.length === 1 && parts[0] === 'videos') {
    if (method === 'GET') return getVideos(context)
    if (method === 'POST') return postVideo(request, context)
    return methodNotAllowed(['GET', 'POST'])
  }

  if (parts.length === 2 && parts[0] === 'videos') {
    if (method === 'DELETE') return removeVideo(context, decodeSegment(parts[1] ?? ''))
    return methodNotAllowed(['DELETE'])
  }

  if (parts.length === 1 && parts[0] === 'preview') {
    if (method === 'POST') return postPreview(request, context, meta)
    return methodNotAllowed(['POST'])
  }

  if (parts.length === 2 && parts[0] === 'preview' && parts[1] === 'site') {
    if (method === 'POST') return postSitePreview(request, context, meta)
    return methodNotAllowed(['POST'])
  }

  if (parts[0] === 'versions') return versionsRoute(request, context, parts.slice(1), method, url)

  if (parts.length === 1 && parts[0] === 'status') {
    if (method !== 'GET') return methodNotAllowed(['GET'])
    // A hosted editor has no copy of the site's files to compare: it lists the sections the site registers, and the
    // release's others when its build read them.
    const catalog = releaseCatalog()
    return json(
      200,
      context.siteStatus
        ? await context.siteStatus()
        : buildSiteStatus({ version: VERSION, mode: 'hosted', sections: context.sections, ...(catalog ? { catalog } : {}) }),
    )
  }

  if (parts.length === 2 && parts[0] === 'pages') {
    const slug = readSlug(parts[1] ?? '')
    if (slug === null) return badSlug()
    const entry = scoped(context, `page:${slug}`)
    const pages = typesOf(context).pages
    if (method === 'GET') return getPage(entry, slug, pages)
    if (method === 'PUT') return putPage(request, entry, slug, pages)
    if (method === 'DELETE') return deletePage(entry, slug, pages, url.searchParams.get('redirect'))
    return methodNotAllowed(['GET', 'PUT', 'DELETE'])
  }

  if (parts.length === 3 && parts[0] === 'pages' && parts[2] === 'rename') {
    const slug = readSlug(parts[1] ?? '')
    if (slug === null) return badSlug()
    if (method === 'POST') return renamePage(request, scoped(context, `page:${slug}`), slug, typesOf(context).pages)
    return methodNotAllowed(['POST'])
  }

  return problem(404, 'not_found', 'Unknown editor API route.')
}

/** The pull-request scope of a type's listing page. */
const LISTING_SCOPE = '_listing'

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
async function getDocumentAt(context: EditorContext, requested: string): Promise<Response> {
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
    const read = await readDocument(scoped(context, 'edits'), archiveDocument(context, taxonomy))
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
    const read = await readDocument(scoped(context, `${type.id}:${LISTING_SCOPE}`), listingDocument(context, type))
    if (read.response) return read.response
    return json(200, { type: type.id, kind: 'listing', slug: type.listing?.slug ?? type.prefix, page: match.page, document: read.document })
  }
  if (match.kind === 'single' && !match.type.builtIn) {
    const { type } = match
    const read = await readDocument(scoped(context, type.id), singleDocument(context, type))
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
async function typeRoute(request: Request, context: EditorContext, parts: string[], method: string, url: URL): Promise<Response> {
  if (parts.length === 0) {
    if (method !== 'GET') return methodNotAllowed(['GET'])
    return json(200, { types: describeTypes(context) })
  }
  const type = typesOf(context).get(decodeSegment(parts[0] ?? ''))
  if (!type) return problem(404, 'not_found', 'Unknown content type.')

  if (type.kind === 'single') {
    if (parts.length !== 2 || parts[1] !== 'document') return problem(404, 'not_found', 'Unknown editor API route.')
    const entry = scoped(context, type.builtIn ? `page:${type.slug}` : type.id)
    const target = singleDocument(entry, type)
    if (method === 'GET') return getDocument(entry, target)
    if (method === 'PUT') return putDocument(request, entry, target, type.slug)
    return methodNotAllowed(['GET', 'PUT'])
  }

  if (parts.length === 2 && parts[1] === 'listing') {
    if (!type.listing) return problem(404, 'not_found', `${type.label} has no listing page (listing in its type options).`)
    const entry = scoped(context, `${type.id}:${LISTING_SCOPE}`)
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

function stripTrailingSlash(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) return pathname.replace(/\/+$/, '')
  return pathname
}
