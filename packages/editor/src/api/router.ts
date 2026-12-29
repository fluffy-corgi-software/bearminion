import type { EditorContext } from '../editor-context.js'
import { localeContext } from '../locale-context.js'
import { API_PREFIX } from '../model.js'
import { isLocalRequest, isSameOriginRequest, readSlug } from '../request-guards.js'
import type { Alternate } from '../routing.js'
import { StoreError } from '../store-error.js'
import { badSlug, decodeSegment, methodNotAllowed, problem } from './body.js'
import { collectionRoute } from './collections.js'
import { rootOf, scoped, typesOf } from './context.js'
import { getImages, getVideos, postImage, postVideo, putImageAlt, removeImage, removeVideo, replaceImage } from './media.js'
import { createPage, deletePage, getPage, getPages, putPage, renamePage } from './pages.js'
import { postPreview, postSitePreview } from './preview.js'
import { getRedirects, removeRedirects, saveRedirect } from './redirects.js'
import { postSave } from './save.js'
import { getForms, getSchema, getSite, putSite } from './site.js'
import { getStatus } from './status.js'
import { taxonomyRoute } from './taxonomies.js'
import { translationRoute } from './translations.js'
import { getDocumentAt, typeRoute } from './types.js'
import { getGit, postCommit, versionsRoute } from './versions.js'

/*
 * The editor API's front door: who may ask, in which language, and the table of routes. Each file beside this one holds
 * the routes of one subject.
 */

/** One request, as a route's handler gets it. */
interface Call {
  request: Request
  /** The context of the language the request names. */
  context: EditorContext
  meta: HandleMeta
  url: URL
  method: string
  /** The path's segments after its first, still encoded: `["contact", "rename"]` for `/pages/contact/rename`. */
  rest: string[]
}

type Handler = (call: Call) => Response | Promise<Response>

interface Route {
  /** Segments after the API's prefix. `:name` takes any one segment; a last `*` takes the rest, none included. */
  path: string
  /** By method, in the order a 405 lists them. */
  methods?: Record<string, Handler>
  /** Instead of `methods`: the subject's own router, which knows its paths and methods. */
  handle?: Handler
  /** Why the path itself is no good, whatever the method. */
  refuse?: (call: Call) => Response | null
}

const segment = (call: Call): string => decodeSegment(call.rest[0] ?? '')

/** The page a `/pages/:slug` route is about. `badPageSlug` has turned away a slug that is none. */
function pageCall({ context, rest }: Call) {
  const slug = readSlug(rest[0] ?? '') as string
  return { slug, entry: scoped(context, { kind: 'page', slug }), pages: typesOf(context).pages }
}
const badPageSlug = ({ rest }: Call): Response | null => (readSlug(rest[0] ?? '') === null ? badSlug() : null)

/** One list for every language, so it is read and written through the default's context and its one scope. */
const redirectsOf = (context: EditorContext): EditorContext => scoped(rootOf(context), { kind: 'redirects' })

/** The first route whose path fits answers, so a fixed segment stands before a `:name` in its place. */
const ROUTES: readonly Route[] = [
  { path: 'schema', methods: { GET: ({ context }) => getSchema(context) } },
  {
    path: 'site',
    methods: {
      GET: ({ context }) => getSite(scoped(context, { kind: 'site' })),
      PUT: ({ request, context }) => putSite(request, scoped(context, { kind: 'site' })),
    },
  },
  {
    path: 'redirects',
    methods: {
      GET: ({ context }) => getRedirects(redirectsOf(context)),
      POST: ({ request, context }) => saveRedirect(request, redirectsOf(context), null),
      PUT: ({ request, context, url }) => saveRedirect(request, redirectsOf(context), url.searchParams.get('from') ?? ''),
      DELETE: ({ context, url }) => removeRedirects(redirectsOf(context), url.searchParams.getAll('from')),
    },
  },
  { path: 'save', methods: { POST: ({ request, context }) => postSave(request, scoped(context, { kind: 'edits' })) } },
  {
    path: 'pages',
    methods: {
      GET: ({ context }) => getPages(context),
      POST: ({ request, context }) => createPage(request, context, typesOf(context).pages),
    },
  },
  { path: 'collections/*', handle: ({ request, context, rest, method }) => collectionRoute(request, context, rest, method) },
  { path: 'types/*', handle: ({ request, context, rest, method, url }) => typeRoute(request, context, rest, method, url) },
  { path: 'translations/*', handle: ({ request, context, rest, method, url }) => translationRoute(request, context, rest, method, url) },
  { path: 'taxonomies/*', handle: ({ request, context, rest, method }) => taxonomyRoute(request, context, rest, method) },
  { path: 'document', methods: { GET: ({ context, url }) => getDocumentAt(context, url.searchParams.get('path') ?? '') } },
  { path: 'forms', methods: { GET: ({ context }) => getForms(context) } },
  { path: 'git', methods: { GET: ({ context }) => getGit(context) } },
  { path: 'git/commit', methods: { POST: ({ request, context }) => postCommit(request, context) } },
  {
    path: 'images',
    methods: {
      GET: ({ context, url }) => getImages(context, url.searchParams.get('usage') === '1'),
      POST: ({ request, context }) => postImage(request, scoped(context, { kind: 'uploads' })),
    },
  },
  // Not a file name: those have an extension. References in every language change together, so the default's context.
  {
    path: 'images/replace',
    methods: { POST: ({ request, context }) => replaceImage(request, scoped(rootOf(context), { kind: 'media' })) },
  },
  {
    path: 'images/:filename',
    methods: {
      PUT: (call) => putImageAlt(call.request, call.context, segment(call)),
      DELETE: (call) => removeImage(scoped(call.context, { kind: 'uploads' }), segment(call)),
    },
  },
  {
    path: 'videos',
    methods: { GET: ({ context }) => getVideos(context), POST: ({ request, context }) => postVideo(request, context) },
  },
  { path: 'videos/:filename', methods: { DELETE: (call) => removeVideo(call.context, segment(call)) } },
  { path: 'preview', methods: { POST: ({ request, context, meta }) => postPreview(request, context, meta) } },
  { path: 'preview/site', methods: { POST: ({ request, context, meta }) => postSitePreview(request, context, meta) } },
  { path: 'versions/*', handle: ({ request, context, rest, method, url }) => versionsRoute(request, context, rest, method, url) },
  { path: 'status', methods: { GET: ({ context }) => getStatus(context) } },
  {
    path: 'pages/:slug',
    refuse: badPageSlug,
    methods: {
      GET: (call) => {
        const { entry, slug, pages } = pageCall(call)
        return getPage(entry, slug, pages)
      },
      PUT: (call) => {
        const { entry, slug, pages } = pageCall(call)
        return putPage(call.request, entry, slug, pages)
      },
      DELETE: (call) => {
        const { entry, slug, pages } = pageCall(call)
        return deletePage(entry, slug, pages, call.url.searchParams.get('redirect'))
      },
    },
  },
  {
    path: 'pages/:slug/rename',
    refuse: badPageSlug,
    methods: {
      POST: (call) => {
        const { entry, slug, pages } = pageCall(call)
        return renamePage(call.request, entry, slug, pages)
      },
    },
  },
]

/** Whether `parts` fit the route's path. */
function fits(path: string, parts: readonly string[]): boolean {
  const pattern = path.split('/')
  const open = pattern.at(-1) === '*'
  if (open) pattern.pop()
  if (open ? parts.length < pattern.length : parts.length !== pattern.length) return false
  return pattern.every((name, index) => name.startsWith(':') || name === parts[index])
}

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
    return await answer(request, context, meta)
  } catch (error) {
    // A store that cannot do what was asked (a refused token, a protected branch) says why, so the page can show it.
    if (error instanceof StoreError) return problem(error.status, error.code, error.message)
    throw error
  }
}

async function answer(request: Request, baseContext: EditorContext, meta: HandleMeta): Promise<Response | null> {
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
  const route = ROUTES.find(({ path }) => fits(path, parts))
  if (!route) return problem(404, 'not_found', 'Unknown editor API route.')
  const call: Call = { request, context, meta, url, method: request.method.toUpperCase(), rest: parts.slice(1) }
  const refused = route.refuse?.(call)
  if (refused) return refused
  if (route.handle) return route.handle(call)
  const methods = route.methods ?? {}
  // `Object.hasOwn`: a method is a name the caller chose, such as `CONSTRUCTOR`.
  const handler = Object.hasOwn(methods, call.method) ? methods[call.method] : undefined
  return handler ? handler(call) : methodNotAllowed(Object.keys(methods))
}

function stripTrailingSlash(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) return pathname.replace(/\/+$/, '')
  return pathname
}
