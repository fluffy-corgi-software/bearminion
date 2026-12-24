import { createEntryBodySchema, type CreateEntryRequest } from './create-entry.js'
import { z } from 'zod'
import {
  type Collection,
  type EntryPatch,
  type Outcome,
  createEntry,
  deleteEntry,
  fieldDefinitions,
  listEntries,
  readEntry,
  renameEntry,
  updateEntry,
} from './collections.js'
import {
  HOME_SLUG,
  LISTING_MIGRATION_TYPE,
  NOT_FOUND_SLUG,
  PAGES_TYPE,
  PAGINATION_SEGMENT,
  createEntrySchema,
  createListingSchema,
  entryKey,
  entryPath,
  listingKey,
  listingPath,
  reservedSlugs,
  resolveTypes,
  sortEntries,
  type ContentType,
  type Entry,
  type MultiType,
  type ResolvedTypes,
  type SingleType,
} from './content-types.js'
import type { BlockEdit } from './entry-blocks.js'
import { type Alternate, type SiteContent, archivePath, isDraft, localeRoutes, matchPath } from './routing.js'
import {
  REDIRECTS_KEY,
  addRedirect,
  flattenRedirects,
  redirectInputSchema,
  redirectIssues,
  redirectsSchema,
  retarget,
  stampRedirects,
  storedStatus,
  withoutTarget,
  type Redirect,
} from './redirects.js'
import { currentSlashPolicy } from './public-path.js'
import { ContentReadError, ContentValidationError, type ContentIssue } from './errors.js'
import { imageBodyLimit, imageTooLarge, kindFromMime, sniffImage } from './image-sniff.js'
import { sniffVideo, videoBodyLimit, videoKindFromMime } from './video-sniff.js'
import type { EditorContext } from './editor-context.js'
import { imageMime } from './upload-names.js'
import type { ListMeta, LocalizedTypeInfo } from './api-types.js'
import { API_PREFIX, type SectionRegistry } from './model.js'
import type { CountRule, Option } from './section-options.js'
import type { OptionalContent } from './section-optional.js'
import type { FieldChoices, FieldIcons, ShowWhen } from './field-rules.js'
import { imageFields } from './section-fields.js'
import type { Wireframe } from './wireframe.js'
import { JSON_BODY_LIMIT, isLocalRequest, isSameOriginRequest, readSlug } from './request-guards.js'
import { formatBytes, type UploadRules } from './upload-rules.js'
import { nextSectionId, type SectionDraft } from './draft.js'
import { projectId } from './draft-store.js'
import { fieldIssues, validateEditorPage, validateSite, type FieldIssue } from './validate.js'
import { assetRefs, describePageRef, describeSiteRef, isAssetPath, missingAssetIssues, replaceAssetInJson } from './asset-paths.js'
import { COMMIT_MESSAGE_LIMIT, GitError, NO_GIT } from './git-types.js'
import { isProjectPath, isSha, VersionError, type VersionsPort } from './versions-types.js'
import { buildSiteStatus, builtRedirectDelivery, releaseCatalog } from './site-status.js'
import { VERSION } from './version.js'
import { PreviewUnavailableError } from './preview.js'
import { isSystemPage, withoutOrphanSections } from './page.js'
import { localeContext } from './locale-context.js'
import { LocalesError, localePath, localizeSite, localizedKey, splitSiteOverlay } from './locales.js'
import { isOrphanSection } from './section-schema.js'
import type { Site } from './site.js'
import { SCHEMA_VERSION_KEY, type DocumentKind } from './migrate.js'
import { stableStringify } from './stable-json.js'
import {
  ARCHIVE_MIGRATION_TYPE,
  archiveKey,
  createTermSchema,
  resolveTaxonomies,
  termAncestors,
  termKey,
  termPath,
  TaxonomiesError,
  type ResolvedBinding,
  type ResolvedTaxonomies,
  type Taxonomy,
  type Term,
} from './taxonomies.js'
import type { EntryTerms } from './page.js'
import { SITE_KEY } from './store-core.js'
import { StoreError, StoreKeyError } from './store-error.js'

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

interface StoredPage {
  /** Store key, `pages/<file>.json`. */
  key: string
  fileName: string
  page: Entry
}

/** The site's content types. A context built by hand without them has the built-in ones. */
const typesOf = (context: EditorContext): ResolvedTypes => context.types ?? resolveTypes({})

const isPages = (type: MultiType): boolean => type.id === PAGES_TYPE
/** The site's taxonomies. A context built by hand without them has none. */
const taxonomiesOf = (context: EditorContext): ResolvedTaxonomies => context.taxonomies ?? resolveTaxonomies({})
/** The address of `path` in the locale the request edits: `/about`, or `/de/about`. */
const at = (context: EditorContext, path: string): string => localePath(context.locales ?? null, context.locale, path)
/** The default locale's context: the one that reads `site.json` and every locale's files by their full keys. */
const rootOf = (context: EditorContext): EditorContext => context.defaultContext ?? context
/** The context that edits `code`, from any context of the same site. */
function contextIn(context: EditorContext, code: string): EditorContext {
  const root = rootOf(context)
  return code === root.locales?.default ? root : localeContext(root, code)
}
/** `type` with the addresses of `code`: its path, listing and archives there. */
function typeIn<TType extends ContentType>(context: EditorContext, code: string, type: TType): TType {
  return (typesOf(contextIn(context, code)).get(type.id) as TType | undefined) ?? type
}
const noun = (type: MultiType): string => (isPages(type) ? 'page' : 'entry')
/** The pull-request scope of one entry. Pages keep `page:<slug>`, so pull requests opened before types existed still match. */
const entryScope = (type: MultiType, slug: string): string => (isPages(type) ? `page:${slug}` : `${type.id}:${slug}`)
const entryRoute = (type: MultiType, slug: string): string => (isPages(type) ? `/pages/${slug}` : `/types/${type.id}/entries/${slug}`)

/** Rename and delete locks. The `pages` option of `bearminion()` rules pages; other types carry their own. */
function entryRules(context: EditorContext, type: MultiType): { rename: boolean; delete: boolean } {
  return isPages(type) ? context.pageRules : { rename: type.rename, delete: type.delete }
}

/** The type of a document stored in `type`'s folder: the home and 404 pages are stored among the pages. */
function documentType(context: EditorContext, type: MultiType, slug: string): ContentType {
  if (!isPages(type)) return type
  const types = typesOf(context)
  return slug === HOME_SLUG ? types.home : slug === NOT_FOUND_SLUG ? types.notFound : type
}

/** Validate an entry for the editor (orphaned sections kept), or strictly as the build would. */
function validateEntry(context: EditorContext, type: MultiType, slug: string, input: unknown, strict = false) {
  return createEntrySchema(context.sections, documentType(context, type, slug), { tolerateOrphans: !strict }).safeParse(input)
}

/** Why `slug` cannot be an entry of `type`, or null when it can. */
function reservedSlug(context: EditorContext, type: MultiType, slug: string): Response | null {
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

function findCollection(context: EditorContext, id: string): Collection | null {
  const all = context.collections
  return all !== undefined && Object.hasOwn(all, id) ? (all[id] ?? null) : null
}

const entryPatchSchema = z
  .object({
    set: z.record(z.string(), z.unknown()).optional(),
    unset: z.array(z.string()).optional(),
    blocks: z
      .array(
        z
          .object({ id: z.string().optional(), markdown: z.string().optional() })
          .strict()
          .refine((block) => block.id !== undefined || block.markdown !== undefined, 'A block needs an id or markdown.'),
      )
      .optional(),
  })
  .strict()

const newEntrySchema = z
  .object({ slug: z.string(), fields: z.record(z.string(), z.unknown()).optional(), body: z.string().optional() })
  .strict()

const renameEntrySchema = z.object({ slug: z.string() }).strict()

function outcomeResponse<T>(result: Outcome<T>, status = 200): Response {
  if (result.ok) return json(status, result.value)
  if (result.issues) return validation(result.issues)
  return problem(result.status, result.code, result.message)
}

/** `/collections`, `/collections/<id>/entries`, `/collections/<id>/entries/<slug>` and `.../rename`. */
async function collectionRoute(request: Request, context: EditorContext, parts: string[], method: string): Promise<Response> {
  if (parts.length === 0) {
    if (method !== 'GET') return methodNotAllowed(['GET'])
    const collections = Object.values(context.collections ?? {}).map((item) => ({
      id: item.id,
      label: item.label,
      path: `${item.dir}/{slug}${item.ext}`,
      rename: item.rename,
      delete: item.delete,
      fields: fieldDefinitions(item.schema),
    }))
    return json(200, { collections })
  }
  const found = findCollection(context, decodeSegment(parts[0] ?? ''))
  if (found === null || parts[1] !== 'entries') return problem(404, 'not_found', 'Unknown collection or route.')

  if (parts.length === 2) {
    if (method === 'GET') {
      const listed = await listEntries(context.store, found)
      return json(200, { entries: listed.slugs.map((slug) => ({ slug })), skipped: listed.skipped })
    }
    if (method === 'POST') {
      const body = await readJsonBody(request)
      if (body.response) return body.response
      const parsed = newEntrySchema.safeParse(body.value)
      if (!parsed.success) return validation(fieldIssues(parsed.error))
      const entry = scoped(context, `collection:${found.id}:${parsed.data.slug}`)
      return outcomeResponse(await createEntry(entry.store, found, parsed.data), 201)
    }
    return methodNotAllowed(['GET', 'POST'])
  }

  const slug = readSlug(parts[2] ?? '')
  if (slug === null) return badSlug()
  const entry = scoped(context, `collection:${found.id}:${slug}`)

  if (parts.length === 3) {
    if (method === 'GET') return outcomeResponse(await readEntry(entry.store, found, slug))
    if (method === 'PUT') {
      const body = await readJsonBody(request)
      if (body.response) return body.response
      const parsed = entryPatchSchema.safeParse(body.value)
      if (!parsed.success) return validation(fieldIssues(parsed.error))
      return outcomeResponse(await updateEntry(entry.store, found, slug, parsed.data as EntryPatch & { blocks?: BlockEdit[] }))
    }
    if (method === 'DELETE') return outcomeResponse(await deleteEntry(entry.store, found, slug))
    return methodNotAllowed(['GET', 'PUT', 'DELETE'])
  }

  if (parts.length === 4 && parts[3] === 'rename') {
    if (method !== 'POST') return methodNotAllowed(['POST'])
    const body = await readJsonBody(request)
    if (body.response) return body.response
    const parsed = renameEntrySchema.safeParse(body.value)
    if (!parsed.success) return validation(fieldIssues(parsed.error))
    return outcomeResponse(await renameEntry(entry.store, found, slug, parsed.data.slug))
  }

  return problem(404, 'not_found', 'Unknown editor API route.')
}

/**
 * Which form handlers the sections post to, and whether their files exist right now. Read on every call, so a handler
 * created while `astro dev` runs shows up at once.
 */
async function getForms(context: EditorContext): Promise<Response> {
  const handlers: Record<string, { file: string | null }> = {}
  for (const definition of Object.values(context.sections)) {
    const name = definition.form
    if (!name || handlers[name]) continue
    const file = context.formFile?.(name) ?? null
    handlers[name] = { file: file ? relativeTo(context.root, file) : null }
  }
  return json(200, { enabled: context.formsDir != null, handlers })
}

function relativeTo(root: string, file: string): string {
  const prefix = root.endsWith('/') || root.endsWith('\\') ? root : `${root}/`
  return file.startsWith(prefix) ? file.slice(prefix.length).replaceAll('\\', '/') : file
}

/**
 * The context for editing one entry. A store that keeps each entry's pending edits apart (`githubStore` in `pr` mode)
 * hands out a view of its own; every other store is used as it is.
 */
function scoped(context: EditorContext, scope: string): EditorContext {
  const store = context.store.scoped?.(scope)
  return store ? { ...context, store } : context
}

async function getSchema(context: EditorContext): Promise<Response> {
  const sectionDefaults: Record<string, unknown> = {}
  const sectionLabels: Record<string, string> = {}
  const sectionDescriptions: Record<string, string> = {}
  const sectionWireframes: Record<string, Wireframe> = {}
  const sectionOptions: Record<string, readonly Option[]> = {}
  const optionalContent: Record<string, OptionalContent> = {}
  const contentCounts: Record<string, Record<string, CountRule>> = { ...context.site.counts }
  const fieldChoices: Record<string, FieldChoices> = {}
  const fieldIcons: Record<string, FieldIcons> = {}
  const showWhen: Record<string, ShowWhen> = {}
  const fieldImages: Record<string, string[]> = {}
  const sectionForms: Record<string, string> = {}
  for (const definition of Object.values(context.sections)) {
    const type = definition.type
    if (definition.form) sectionForms[type] = definition.form
    sectionDefaults[type] = definition.defaults
    sectionLabels[type] = definition.label
    sectionDescriptions[type] = definition.description
    sectionWireframes[type] = definition.wireframe
    sectionOptions[type] = definition.options
    optionalContent[type] = definition.optional
    if (Object.keys(definition.counts).length > 0) contentCounts[type] = { ...definition.counts }
    if (Object.keys(definition.choices).length > 0) fieldChoices[type] = definition.choices
    if (Object.keys(definition.icons).length > 0) fieldIcons[type] = definition.icons
    if (Object.keys(definition.showWhen).length > 0) showWhen[type] = definition.showWhen
    const images = imageFields(definition.schema)
    if (images.length > 0) fieldImages[type] = images
  }
  const locales = context.locales ?? null
  // With locales, `lang` is the default locale's and fixed; the switcher is one switch for the whole site. In another
  // locale every site control is a setting all languages share, so none is shown there.
  const siteOptions: readonly Option[] =
    context.locale !== undefined
      ? []
      : locales
        ? [
            ...context.site.options.filter((option) => option.name !== 'lang'),
            ...(locales.others.length > 0
              ? [{ name: 'languageSwitcher', label: 'Language switcher', type: 'boolean', default: false } as const]
              : []),
          ]
        : context.site.options
  return json(200, {
    sectionOptions,
    siteOptions,
    ...(locales ? { locales: { default: locales.default, list: locales.list, current: context.locale ?? locales.default } } : {}),
    siteLimits: context.site.limits,
    theme: context.theme,
    contentCounts,
    optionalContent,
    fieldChoices,
    fieldIcons,
    fieldImages,
    showWhen,
    sectionForms,
    pageRules: context.pageRules,
    slashPolicy: currentSlashPolicy(),
    ...(context.store.scoped ? { separateDrafts: true } : {}),
    sectionDefaults,
    sectionLabels,
    sectionDescriptions,
    sectionWireframes,
    projectId: projectId(context.root, await siteName(context)),
  })
}

async function siteName(context: EditorContext): Promise<string> {
  try {
    return (await readSite(context)).name
  } catch {
    return ''
  }
}

async function getSite(context: EditorContext): Promise<Response> {
  try {
    return json(200, await readSite(context))
  } catch (error) {
    return contentFailure(error)
  }
}

async function putSite(request: Request, context: EditorContext): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = validateSite(body.value, context.site)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const missing = await missingAssets(context, parsed.data)
  if (missing.length > 0) return validation(missing)
  const planned = await planSiteSave(context, parsed.data)
  if (planned.issues.length > 0) return validation(planned.issues)
  await writeDocuments(context, planned.writes, planned.removals)
  return json(200, planned.site)
}

/** A locale's site overrides and the redirects. They are written as they are: no schema version. */
const UNVERSIONED_KEY = /^(?:site\.[a-z0-9-]+|redirects)\.json$/

/**
 * Where a validated site goes. In the default locale: `site.json`, with `lang` held to the default locale when the site
 * has locales. In another: only the texts and links that differ from the default's, to `site.<code>.json`; a change
 * to a setting every language shares is refused, and the answer is the merged site the editor shows.
 */
async function planSiteSave(
  context: EditorContext,
  site: Site,
): Promise<{ writes: [string, unknown][]; removals: string[]; issues: FieldIssue[]; site: Site }> {
  const locales = context.locales ?? null
  // Off is the default: only `true` is stored.
  const tidy = (site as { languageSwitcher?: boolean }).languageSwitcher === false ? withoutKey(site, 'languageSwitcher') : site
  if (context.locale === undefined || !locales) {
    const lang = ((tidy as { lang?: string }).lang ?? 'en').toLowerCase()
    if (locales && lang !== locales.default) {
      return {
        writes: [],
        removals: [],
        issues: [{ path: 'lang', message: `The site's language is its default locale, "${locales.default}", set in the content model.` }],
        site: tidy,
      }
    }
    return { writes: [[SITE_KEY, tidy]], removals: [], issues: [], site: tidy }
  }
  const base = await readSite(rootOf(context))
  const split = splitSiteOverlay(base, tidy)
  const other = locales.default
  const issues: FieldIssue[] = [
    ...split.shared.map((path) => ({
      path,
      message: `${path} is the same in every language. Change it in the ${other} version of the site.`,
    })),
    ...split.removed.map((path) => ({ path, message: `A language can change ${path} but not remove it. Write the text instead.` })),
  ]
  const key = `site.${context.locale}.json`
  const empty = Object.keys(split.overlay).length === 0
  const exists = empty ? await context.store.exists(key) : false
  return {
    writes: empty ? [] : [[key, split.overlay]],
    removals: exists ? [key] : [],
    issues,
    site: localizeSite(context.site, base, split.overlay, context.locale),
  }
}

function withoutKey<T extends object>(value: T, key: string): T {
  const { [key]: _dropped, ...rest } = value as Record<string, unknown>
  return rest as T
}

/**
 * The parsed document at `key`, upgraded to the current version, or undefined when it is missing or cannot be read.
 * `unreadable` collects the keys of the files that are there but told us nothing.
 */
async function readStoredJson(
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

/** Write documents in the layout every file uses (sorted keys, two spaces, trailing newline). */
async function writeDocuments(
  context: EditorContext,
  documents: readonly (readonly [key: string, value: unknown])[],
  removals: readonly string[] = [],
): Promise<void> {
  await context.store.apply([
    ...documents.map(([key, value]) => ({
      type: 'write' as const,
      key,
      text: stableStringify(UNVERSIONED_KEY.test(key) ? value : context.migrator.stamp(value as object)),
    })),
    ...removals.map((key) => ({ type: 'remove' as const, key })),
  ])
}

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

/**
 * Save the editor draft in one request: a page (with its rename, when the slug changed) and the site. Every document is validated before anything is written, and all writes and
 * removals go to the store as one `apply`, so a failure never leaves a page renamed with stale content
 * or the page saved without the site.
 */
async function postSave(request: Request, context: EditorContext): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = saveSchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))

  const writes: [key: string, value: unknown][] = []
  const removals: string[] = []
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
      const missing = site.success ? await missingAssets(context, site.data) : []
      if (!site.success) failures.push(...tagIssues(fieldIssues(site.error), 'site'))
      else if (missing.length > 0) failures.push(...tagIssues(missing, 'site'))
      else {
        const planned = await planSiteSave(context, site.data)
        if (planned.issues.length > 0) failures.push(...tagIssues(planned.issues, 'site'))
        writes.push(...planned.writes)
        removals.push(...planned.removals)
        result.site = planned.site
      }
    }
  }

  if (parsed.data.page !== undefined) {
    const { type: typeId, listing, archive, from, redirect, document, newTerms } = parsed.data.page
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
      writes.push(...planned.writes)
      removals.push(...planned.removals)
      result.page = planned.page
    }
  }

  if (failures.length > 0) return validation(failures)

  // A file whose name does not match its slug can be both moved away from and written to; keep the write.
  const written = new Set(writes.map(([key]) => key))
  await writeDocuments(
    context,
    writes,
    removals.filter((key) => !written.has(key)),
  )
  return json(200, result)
}

type PagePlan =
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

const commitSchema = z
  .object({
    message: z.string().max(COMMIT_MESSAGE_LIMIT),
    paths: z.array(z.string().min(1).max(512)).max(500).optional(),
  })
  .strict()

async function getGit(context: EditorContext): Promise<Response> {
  return json(200, await (context.commits ?? NO_GIT).info())
}

async function postCommit(request: Request, context: EditorContext): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = commitSchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  try {
    return json(201, await (context.commits ?? NO_GIT).commit(parsed.data.message, parsed.data.paths))
  } catch (error) {
    if (!(error instanceof GitError)) throw error
    const status = error.code === 'failed' ? 500 : error.code === 'invalid' ? 400 : 409
    return problem(status, `git_${error.code}`, error.message)
  }
}

/* ---------- version history: the commits of the content and the uploads ---------- */

export const VERSION_PAGE_SIZE = 30

const restoreSchema = z.object({ paths: z.array(z.string().min(1).max(512)).max(500).optional() }).strict()

/** Folders besides the content and uploads whose commits count: the Markdown collections. */
const historyFolders = (context: EditorContext): string[] => Object.values(context.collections ?? {}).map((collection) => collection.dir)

/** The files of a commit that are shown beside the images. */
const MEDIA_TYPES: Record<string, string> = {
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
}

function versionProblem(error: unknown): Response {
  if (!(error instanceof VersionError)) throw error
  const status = { not_repo: 409, not_found: 404, dirty: 409, empty: 409, invalid: 400, failed: 500 }[error.code]
  return problem(status, `versions_${error.code}`, error.message)
}

/**
 * `GET /versions` (`?cursor=`), `GET /versions/<sha>`, `GET /versions/<sha>/file?path=` and
 * `POST /versions/<sha>/restore`. A context without a version port (no repository behind it) answers 404 `no_versions`.
 */
async function versionsRoute(request: Request, context: EditorContext, parts: string[], method: string, url: URL): Promise<Response> {
  const port: VersionsPort | undefined = context.versions
  if (!port) return problem(404, 'no_versions', 'There is no commit history here: the content is not in a repository.')
  const also = historyFolders(context)
  try {
    if (parts.length === 0) {
      if (method !== 'GET') return methodNotAllowed(['GET'])
      const cursor = url.searchParams.get('cursor') ?? undefined
      const page = await port.list({ limit: VERSION_PAGE_SIZE, also, ...(cursor ? { cursor } : {}) })
      return json(200, page)
    }
    const sha = parts[0] ?? ''
    if (!isSha(sha)) return problem(400, 'invalid_sha', 'Not a commit id.')
    if (parts.length === 1) {
      if (method !== 'GET') return methodNotAllowed(['GET'])
      const found = await port.get(sha, also)
      return found ? json(200, found) : problem(404, 'not_found', 'There is no such commit.')
    }
    if (parts.length === 2 && parts[1] === 'file') {
      if (method !== 'GET') return methodNotAllowed(['GET'])
      const file = url.searchParams.get('path') ?? ''
      if (!isProjectPath(file)) return problem(400, 'invalid_path', 'Not a file in the project.')
      const bytes = await port.read(sha, file)
      if (bytes === undefined) return problem(404, 'not_found', 'The file did not exist in that commit.')
      const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase()
      return new Response(bytes as BodyInit, {
        status: 200,
        headers: {
          'content-type': imageMime(file) ?? MEDIA_TYPES[ext] ?? 'text/plain; charset=utf-8',
          // A commit never changes: what it held can be cached for good.
          'cache-control': 'private, max-age=31536000, immutable',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        },
      })
    }
    if (parts.length === 2 && parts[1] === 'restore') {
      if (method !== 'POST') return methodNotAllowed(['POST'])
      const body = await readJsonBody(request)
      if (body.response) return body.response
      const parsed = restoreSchema.safeParse(body.value ?? {})
      if (!parsed.success) return validation(fieldIssues(parsed.error))
      return json(201, await port.restore(sha, { also, ...(parsed.data.paths ? { paths: parsed.data.paths } : {}) }))
    }
    return problem(404, 'not_found', 'Unknown editor API route.')
  } catch (error) {
    return versionProblem(error)
  }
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

async function getPages(context: EditorContext): Promise<Response> {
  const loaded = await loadStoredPages(context)
  if (loaded.response) return loaded.response
  const linked = await entryTranslations(context, typesOf(context).pages)
  if (linked instanceof Response) return linked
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
  })
}

/** The language strings are ordered in: the site's own (`site.json` `lang`), so a listing reads right to its visitors. */
async function siteLang(context: EditorContext): Promise<string> {
  try {
    const lang = ((await readSite(context)) as { lang?: unknown }).lang
    return typeof lang === 'string' && lang !== '' ? lang : 'en'
  } catch {
    return 'en'
  }
}

/** The entries of a declared type, in the type's sort order: what its listing page shows, drafts included. */
async function getEntries(context: EditorContext, type: MultiType): Promise<Response> {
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

async function getPage(context: EditorContext, slug: string, type: MultiType): Promise<Response> {
  const loaded = await loadStoredPages(context, {}, type)
  if (loaded.response) return loaded.response
  const found = loaded.pages.find((entry) => entry.page.slug === slug)
  if (!found) return problem(404, 'not_found', `No ${noun(type)} with slug "${slug}".`)
  return json(200, found.page)
}

const orphanKey = (section: { id: string; type: string }): string => `${section.id}:${section.type}`

/** The editor may keep an orphaned section the stored document already has, but never add one. */
function addedOrphans(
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

async function putPage(request: Request, context: EditorContext, slug: string, type: MultiType): Promise<Response> {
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

async function createPage(request: Request, baseContext: EditorContext, type: MultiType): Promise<Response> {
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
function renameRefusal(context: EditorContext, type: MultiType, from: string, to: string): Response | null {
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
async function takenSlug(context: EditorContext, type: MultiType, slug: string, stored: readonly StoredPage[]): Promise<Response | null> {
  if (stored.some((entry) => entry.page.slug === slug)) {
    return problem(409, 'conflict', `A ${noun(type)} with slug "${slug}" already exists.`)
  }
  if (await context.store.exists(entryKey(type, slug))) return problem(409, 'conflict', `A file named ${slug}.json already exists.`)
  return null
}

function locked(operation: 'rename' | 'delete', type: MultiType): Response {
  const what = operation === 'rename' ? 'Renaming' : 'Deleting'
  const message = isPages(type)
    ? `${what} pages is turned off for this site (pages.${operation} in the bearminion() options).`
    : `${what} entries is turned off for ${type.label} (${operation}: false in its type options).`
  return problem(409, 'operation_locked', message)
}

/**
 * Deletes an entry. `redirect` (an address) sends visitors of the deleted one there, in the same write: one commit, so
 * restoring it brings the page back and takes the redirect away.
 */
async function deletePage(context: EditorContext, slug: string, type: MultiType, redirect: string | null): Promise<Response> {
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

async function renamePage(request: Request, context: EditorContext, slug: string, type: MultiType): Promise<Response> {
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

/*
 * Redirects: `GET /redirects`, `POST` to add a row, `PUT` and `DELETE` with `?from=` to change and remove. Deleting and
 * renaming an entry change the list too, in their own write, so no redirect is ever committed without the change that
 * needs it.
 */

/** The rows of `redirects.json`, none while there is no such file, or why they cannot be read. */
async function readRedirects(context: EditorContext): Promise<Redirect[] | Response> {
  let raw: unknown
  try {
    const text = await context.store.read(REDIRECTS_KEY)
    if (text === undefined) return []
    raw = JSON.parse(text)
  } catch (error) {
    if (error instanceof StoreError) throw error
    return problem(422, 'invalid_json', `${REDIRECTS_KEY} is not valid JSON.`)
  }
  const parsed = redirectsSchema.safeParse(raw)
  if (parsed.success) return parsed.data.redirects
  return json(422, { error: 'validation', message: `Invalid content in ${REDIRECTS_KEY}.`, issues: fieldIssues(parsed.error) })
}

/** The write that turns the stored rows into `next`, dated now where they changed. None when nothing did. */
function redirectWrites(stored: readonly Redirect[], next: readonly Redirect[]): [string, unknown][] {
  const dated = stampRedirects(stored, next, new Date().toISOString())
  return stableStringify(stored) === stableStringify(dated) ? [] : [[REDIRECTS_KEY, { redirects: dated }]]
}

/** An entry about to be deleted, or stored under another slug as `added`. */
interface EntryChange {
  type: MultiType
  removed: string
  added?: Entry
}

/**
 * The address of every published page in every language, by the rules the build uses. With `change`, as they are once
 * the entry the request deletes or renames is.
 */
async function publishedAddresses(context: EditorContext, change?: EntryChange): Promise<Set<string> | Response> {
  const locales = context.locales ?? null
  const here = context.locale ?? locales?.default
  const live = new Set<string>()
  for (const code of locales?.list ?? [undefined]) {
    const scope = code === here || code === undefined ? context : contextIn(context, code)
    const types = typesOf(scope)
    const entriesOf = async (type: MultiType): Promise<Entry[] | Response> => {
      const loaded = await loadStoredPages(scope, { allowMissing: true }, type)
      if (loaded.response) return loaded.response
      const entries = loaded.pages.map((stored) => stored.page)
      if (scope !== context || change?.type.id !== type.id) return entries
      return [...entries.filter((entry) => entry.slug !== change.removed), ...(change.added ? [change.added] : [])]
    }
    const pages = await entriesOf(types.pages)
    if (pages instanceof Response) return pages
    const entries: Record<string, Entry[]> = {}
    for (const type of types.multi) {
      if (type === types.pages) continue
      const found = await entriesOf(type)
      if (found instanceof Response) return found
      entries[type.id] = found
    }
    const singles: Record<string, Entry> = {}
    for (const type of types.singles) {
      if (type.builtIn) continue
      const stored = await readStoredJson(scope, type.key, 'page')
      if (stored !== undefined) singles[type.id] = stored as Entry
    }
    const terms: Record<string, Term[]> = {}
    for (const taxonomy of taxonomiesOf(scope).list) {
      const found = await readTerms(scope, taxonomy)
      if (found instanceof Response) return found
      terms[taxonomy.id] = found.map(({ term }) => term)
    }
    const content: SiteContent = { pages, entries, singles, terms }
    const other = locales && code !== undefined && code !== locales.default ? { locales, code } : null
    for (const route of localeRoutes(types, content, {}, other)) live.add(route.path)
  }
  return live
}

/** What a rename writes to the redirects: rows that led to the old address follow the entry, and with `wanted` a row for it. */
async function movedRedirects(
  context: EditorContext,
  type: MultiType,
  before: Entry,
  after: Entry,
  wanted: boolean,
): Promise<[string, unknown][] | Response> {
  const from = at(context, entryPath(type, before.slug))
  const to = at(context, entryPath(type, after.slug))
  const stored = await readRedirects(context)
  // A draft has no public address: nobody has the old one, and the new one is not there yet.
  const add = wanted && !isDraft(before) && !isDraft(after)
  if (stored instanceof Response) return add ? stored : []
  if (!add) return redirectWrites(stored, retarget(stored, from, to))
  const live = await publishedAddresses(context, { type, removed: before.slug, added: after })
  if (live instanceof Response) return live
  return redirectWrites(stored, flattenRedirects(addRedirect(stored, from, to), live))
}

/** The rows, and what stops any of them from working. */
async function getRedirects(context: EditorContext, status = 200): Promise<Response> {
  const redirects = await readRedirects(context)
  if (redirects instanceof Response) return redirects
  const delivery = context.redirectDelivery?.() ?? builtRedirectDelivery()
  const extra = delivery === undefined ? {} : { delivery }
  if (redirects.length === 0) return json(status, { redirects, issues: [], ...extra })
  const live = await publishedAddresses(context)
  if (live instanceof Response) return live
  return json(status, { redirects, issues: redirectIssues(redirects, live), ...extra })
}

/**
 * Adds a row (`editing` null), or changes the one whose old address is `editing`. Answers the whole list. Only this row
 * is checked: another that no longer works does not stop the save.
 */
async function saveRedirect(request: Request, context: EditorContext, editing: string | null): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = redirectInputSchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const stored = await readRedirects(context)
  if (stored instanceof Response) return stored
  const { from, to, status } = parsed.data
  const at = editing === null ? stored.length : stored.findIndex((item) => item.from === editing)
  if (at === -1) return problem(404, 'not_found', `There is no redirect from "${editing}".`)
  if (stored.some((item, index) => index !== at && item.from === from)) {
    return validation([{ path: 'from', message: `${from} already has a redirect.` }])
  }
  const next = [...stored]
  const { status: before, ...old } = stored[at] ?? {}
  next[at] = { ...old, from, to, ...storedStatus(status ?? before) }
  const live = await publishedAddresses(context)
  if (live instanceof Response) return live
  const issue = redirectIssues(next, live).find((item) => item.path.startsWith(`redirects.${at}.`))
  if (issue) return validation([{ path: issue.path.slice(issue.path.lastIndexOf('.') + 1), message: issue.message }])
  await saveRedirects(context, stored, flattenRedirects(next, live))
  return getRedirects(context, editing === null ? 201 : 200)
}

async function removeRedirects(context: EditorContext, from: readonly string[]): Promise<Response> {
  const stored = await readRedirects(context)
  if (stored instanceof Response) return stored
  const missing = from.find((address) => !stored.some((item) => item.from === address))
  if (from.length === 0 || missing !== undefined) return problem(404, 'not_found', `There is no redirect from "${missing ?? ''}".`)
  await saveRedirects(
    context,
    stored,
    stored.filter((item) => !from.includes(item.from)),
  )
  return getRedirects(context)
}

async function saveRedirects(context: EditorContext, stored: readonly Redirect[], next: readonly Redirect[]): Promise<void> {
  const writes = redirectWrites(stored, next)
  if (writes.length > 0) await writeDocuments(context, writes)
}

/** The pull-request scope of a type's listing page. */
const LISTING_SCOPE = '_listing'

const emptySeo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })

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

interface StoredDocument {
  key: string
  schema: z.ZodType<{ sections: { id: string; type: string }[] }>
  /** What a migration is told the document is. */
  migrateAs: string
  /** What is served while the file does not exist yet, or undefined when the file must exist. */
  fallback: unknown
}

function singleDocument(context: EditorContext, type: SingleType): StoredDocument {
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

function listingDocument(context: EditorContext, type: MultiType): StoredDocument {
  return {
    key: listingKey(type),
    schema: createListingSchema(context.sections, { tolerateOrphans: true }) as StoredDocument['schema'],
    migrateAs: LISTING_MIGRATION_TYPE,
    fallback: { title: type.label, seo: emptySeo(type.label), sections: [] },
  }
}

/** A taxonomy's archive template: the sections and SEO shared by the archive pages of all its terms. */
function archiveDocument(context: EditorContext, taxonomy: Taxonomy): StoredDocument {
  const title = `${taxonomy.label} archive`
  return {
    key: archiveKey(taxonomy),
    schema: createListingSchema(context.sections, { tolerateOrphans: true }) as StoredDocument['schema'],
    migrateAs: ARCHIVE_MIGRATION_TYPE,
    fallback: { title, seo: emptySeo(title), sections: [] },
  }
}

type ReadDocument =
  | { document: unknown; stored: { sections: { id: string; type: string }[] } | null; response?: undefined }
  | { response: Response }

async function readDocument(context: EditorContext, target: StoredDocument): Promise<ReadDocument> {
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

async function getDocument(context: EditorContext, target: StoredDocument): Promise<Response> {
  const read = await readDocument(context, target)
  return read.response ?? json(200, read.document)
}

/** Plan the save of a document that has one fixed place: a single, or a type's listing page. The first save creates the file. */
async function planFixedSave(context: EditorContext, target: StoredDocument, input: unknown, slug?: string): Promise<PagePlan> {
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

async function putDocument(request: Request, context: EditorContext, target: StoredDocument, slug?: string): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const planned = await planFixedSave(context, target, body.value, slug)
  if (planned.issues) return validation(planned.issues)
  if (planned.response) return planned.response
  await writeDocuments(context, planned.writes)
  return json(200, planned.page)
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

/*
 * Taxonomies: `/taxonomies`, `/taxonomies/<id>/terms`, `/taxonomies/<id>/terms/<slug>` and `.../rename`. Terms are
 * stored per locale like pages (`?locale=` edits that language's terms). A term in use is never deleted or re-keyed:
 * the answer names the entries that use it, so nothing is left pointing at a term that is gone.
 */

/** The pull-request scope of one term: `term:<taxonomy>:<slug>`, branch `bearminion/term/<taxonomy>/<slug>`. */
const termScope = (taxonomy: Taxonomy, slug: string): string => `term:${taxonomy.id}:${slug}`

/** How many entries a 409 lists by name. The count is always complete. */
const USED_BY_LIMIT = 20

interface StoredTerm {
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
async function readTerms(context: EditorContext, taxonomy: Taxonomy): Promise<StoredTerm[] | Response> {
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
async function termUses(context: EditorContext, taxonomy: Taxonomy): Promise<Map<string, TermUse[]> | Response> {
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
const pendingUsesHidden = (context: EditorContext): boolean => context.store.scoped !== undefined

/** `hidden`: the store keeps edits in pull requests, whose uses of the term were not counted. */
function inUse(slug: string, operation: 'delete' | 'rename' | 'move', uses: readonly TermUse[], hidden: boolean): Response {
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
function termConflicts(taxonomy: Taxonomy, term: Term, others: readonly Term[]): FieldIssue[] {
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

async function taxonomyRoute(request: Request, context: EditorContext, parts: string[], method: string): Promise<Response> {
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
  const entry = scoped(context, `archive:${taxonomy.id}`)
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
function subtree(terms: readonly Term[], slug: string): Set<string> {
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
async function entryTermIssues(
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

/** The entries of `type` in a locale (the home and 404 pages left out of `pages`), or why they cannot be read. */
async function entriesIn(context: EditorContext, type: MultiType): Promise<StoredPage[] | Response> {
  const loaded = await loadStoredPages(context, { allowMissing: true }, type)
  if (loaded.response) return loaded.response
  return loaded.pages.filter((entry) => documentType(context, type, entry.page.slug) === type)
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
const translationScope = (context: EditorContext): EditorContext => scoped(rootOf(context), 'translations')

/** The full store key of `key` (as the handlers write it) in `code`, for one write across languages. */
function fullKey(context: EditorContext, code: string, key: string): string {
  return localizedKey(rootOf(context).locales ?? null, code, key)
}

/**
 * `/translations`: which documents translate the one at `?type=&slug=` (GET), a new translation of it in another
 * language as a draft (POST), and linking it to a page that exists there or unlinking it (POST `link`, `unlink`).
 * Writes that touch two languages are one store apply.
 */
async function translationRoute(request: Request, context: EditorContext, parts: string[], method: string, url: URL): Promise<Response> {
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
  // A translation starts as a draft, so nothing half-translated is published.
  const retitled = (page: Entry, slug: string): Entry => {
    const title = input.title ?? page.title
    return { ...structuredClone(page), slug, title, seo: { ...page.seo, title: input.title ?? page.seo.title }, status: 'draft' }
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

const previewBodySchema = z
  .object({
    page: z.unknown(),
    /** The id of the document's content type. Default `pages`. */
    type: z.string().optional(),
    motion: z.boolean().optional(),
  })
  .strict()

async function postPreview(request: Request, context: EditorContext, meta: HandleMeta): Promise<Response> {
  if (!meta.renderPreview) {
    return problem(501, 'preview_unavailable', 'Live preview is not available here: no theme preview renderer is wired in.')
  }
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const payload = previewBodySchema.safeParse(body.value)
  if (!payload.success) return validation(fieldIssues(payload.error))
  const type = payload.data.type === undefined ? null : typesOf(context).get(payload.data.type)
  if (type === undefined) return problem(404, 'not_found', `Unknown content type "${payload.data.type}".`)
  const parsed = type
    ? createEntrySchema(context.sections, type, { tolerateOrphans: true }).safeParse(payload.data.page)
    : validateEditorPage(payload.data.page, context.sections)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  // The site cannot render a section it does not define, so the preview leaves orphaned sections out.
  const renderable = withoutOrphanSections(parsed.data, context.sections)
  try {
    const html = await meta.renderPreview(renderable, payload.data.motion ?? true)
    return json(200, { html })
  } catch (error) {
    if (error instanceof PreviewUnavailableError) return problem(501, 'preview_unavailable', error.message)
    const message = error instanceof Error ? error.message : 'Preview failed.'
    console.error('[bearminion] preview failed', error)
    return problem(500, 'preview_failed', message)
  }
}

const sitePreviewBodySchema = z.object({ site: z.unknown(), pathname: z.string().max(2048) }).strict()

async function postSitePreview(request: Request, context: EditorContext, meta: HandleMeta): Promise<Response> {
  if (!meta.renderSitePreview) {
    return problem(501, 'preview_unavailable', 'Live site preview is not available in this project.')
  }
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const payload = sitePreviewBodySchema.safeParse(body.value)
  if (!payload.success) return validation(fieldIssues(payload.error))
  const parsed = validateSite(payload.data.site, context.site)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  try {
    // The header's language switcher needs the page in every language: the same links the page itself was drawn with.
    const alternates = (await context.alternatesAt?.(payload.data.pathname)) ?? []
    return json(200, await meta.renderSitePreview(parsed.data, payload.data.pathname, alternates))
  } catch (error) {
    if (error instanceof PreviewUnavailableError) return problem(501, 'preview_unavailable', error.message)
    const message = error instanceof Error ? error.message : 'Preview failed.'
    console.error('[bearminion] site preview failed', error)
    return problem(500, 'preview_failed', message)
  }
}

/** The uploaded images and the upload rules. With `?usage=1`, each image also says where the saved content uses it. */
async function getImages(context: EditorContext, withUsage = false): Promise<Response> {
  const limits: UploadRules = { maxBytes: context.maxImageBytes, convert: context.imageConvert }
  const images = await context.store.uploads.list()
  if (!withUsage) return json(200, { images, limits })
  const { bySrc } = await imageUsages(context)
  return json(200, { images: images.map((image) => ({ ...image, usages: bySrc.get(image.path) ?? [] })), limits })
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return ''
  }
}

/** Image paths that a saved file must not point at, because the file is not there. */
async function missingAssets(context: EditorContext, document: unknown): Promise<FieldIssue[]> {
  const { store } = context
  if (!store.assetExists) return []
  return missingAssetIssues(document, (src) => store.assetExists?.(src) ?? Promise.resolve(true))
}

/**
 * Every stored document that is drawn as a page, read raw so one that fails validation still counts: the entries and
 * the listing page of each type, and the singles the site declares. The home and 404 pages are among the pages.
 */
async function storedDocuments(
  context: EditorContext,
  unreadable?: string[],
): Promise<{ key: string; name: string; document: Record<string, unknown> }[]> {
  const types = typesOf(context)
  const keys: [key: string, name: string][] = []
  for (const type of types.multi) {
    for (const file of (await context.store.list(type.dir)) ?? []) {
      if (file.endsWith('.json') && !file.startsWith('.')) keys.push([`${type.dir}/${file}`, file.replace(/\.json$/, '')])
    }
  }
  for (const type of types.singles) if (!type.builtIn) keys.push([type.key, type.label])
  const found: { key: string; name: string; document: Record<string, unknown> }[] = []
  const keep = (key: string, name: string, document: unknown) => {
    if (typeof document === 'object' && document !== null) found.push({ key, name, document: document as Record<string, unknown> })
  }
  for (const [key, name] of keys) keep(key, name, await readStoredJson(context, key, 'page', unreadable))
  // A taxonomy's archive template and its terms have sections and SEO images of their own.
  for (const taxonomy of taxonomiesOf(context).list) {
    // Named after the taxonomy: the template's own title is a pattern, such as "{term} articles".
    const archive = await readStoredJson(context, archiveKey(taxonomy), 'page', unreadable, ARCHIVE_MIGRATION_TYPE)
    if (typeof archive === 'object' && archive !== null)
      keep(archiveKey(taxonomy), `${taxonomy.label} archive`, { ...archive, title: `${taxonomy.label} archive` })
    for (const file of (await context.store.list(taxonomy.dir)) ?? []) {
      if (!file.endsWith('.json') || /^[._]/.test(file)) continue
      const term = await readStoredJson(context, `${taxonomy.dir}/${file}`, 'term', unreadable, taxonomy.id)
      const title = typeof term === 'object' && term !== null && 'title' in term && typeof term.title === 'string' ? term.title : file
      if (typeof term === 'object' && term !== null)
        keep(`${taxonomy.dir}/${file}`, `${taxonomy.label} › ${title}`, { ...term, title: `${taxonomy.label} › ${title}` })
    }
  }
  return found
}

interface ImageUsages {
  /** Where each image is used, by its path. */
  bySrc: Map<string, string[]>
  /** The files that use each image, by its path. Full store keys. */
  files: Map<string, Set<string>>
  /** Files that could not be read, so what they use is unknown. Full store keys. */
  unreadable: string[]
  /** The store's own error, when that is why. */
  failure?: StoreError
}

/**
 * Every image the saved content uses, with where: "Home page › Hero", "Site settings › brand logo". Read from the raw
 * files in one pass, so a page that fails validation still counts. Unsaved drafts are not on disk: the editor checks its
 * own drafts before it asks to delete, and saving a draft that still points at a deleted image fails validation.
 */
async function imageUsages(context: EditorContext): Promise<ImageUsages> {
  const root = rootOf(context)
  const labels = Object.fromEntries(Object.values(root.sections).map((definition) => [definition.type, definition.label]))
  const bySrc = new Map<string, string[]>()
  const unreadable: string[] = []
  let failure: StoreError | undefined
  const files = new Map<string, Set<string>>()
  const add = (src: string, where: string, key: string) => {
    bySrc.set(src, [...(bySrc.get(src) ?? []), where])
    files.set(src, (files.get(src) ?? new Set()).add(key))
  }
  const site = await readStoredJson(root, SITE_KEY, 'site', unreadable)
  for (const ref of assetRefs(site)) add(ref.src, describeSiteRef(ref), SITE_KEY)
  // Every language uses the one image library, so an image a German page shows is in use too.
  const locales = root.locales ?? null
  for (const code of locales?.list ?? [undefined]) {
    const scope = code === undefined ? root : contextIn(root, code)
    const tag = code === undefined || code === locales?.default ? '' : ` (${code})`
    if (code !== undefined && code !== locales?.default) {
      // Overrides carry no schema version, so they are read as they are.
      const key = `site.${code}.json`
      let overlay: unknown
      try {
        const text = await root.store.read(key)
        overlay = text === undefined ? undefined : JSON.parse(text)
      } catch (error) {
        if (error instanceof StoreError) failure ??= error
        unreadable.push(key)
      }
      for (const ref of assetRefs(overlay)) add(ref.src, `${describeSiteRef(ref)}${tag}`, key)
    }
    const fullKey = (key: string) => (tag === '' ? key : `${code}/${key}`)
    const unreadableHere: string[] = []
    for (const { key, name, document: page } of await storedDocuments(scope, unreadableHere)) {
      const title = 'title' in page && typeof page.title === 'string' ? page.title : name
      const sections = 'sections' in page && Array.isArray(page.sections) ? (page.sections as { type: string }[]) : []
      for (const ref of assetRefs(page)) add(ref.src, `${describePageRef(ref, { title, sections }, labels)}${tag}`, fullKey(key))
    }
    unreadable.push(...unreadableHere.map(fullKey))
  }
  return { bySrc, files, unreadable, ...(failure ? { failure } : {}) }
}

async function removeImage(context: EditorContext, filename: string): Promise<Response> {
  const image = (await context.store.uploads.list()).find((item) => item.filename === filename)
  if (!image) return problem(404, 'not_found', 'No uploaded image has that name.')
  const { bySrc, unreadable, failure } = await imageUsages(context)
  const usages = bySrc.get(image.path) ?? []
  if (usages.length > 0) {
    return json(409, {
      error: 'in_use',
      message: `${filename} is still used: ${usages.join('; ')}. Choose another image there and save, then delete it.`,
      usages,
    })
  }
  // A file nobody can read may use the image. Deleting it is for good, so that has to be settled first.
  if (failure) throw failure
  if (unreadable.length > 0) {
    return json(409, {
      error: 'usage_unknown',
      message: `${filename} was not deleted: ${unreadable.join(', ')} cannot be read, so it may still be used there. Fix ${unreadable.length === 1 ? 'that file' : 'those files'} first.`,
      unreadable,
    })
  }
  if (!(await context.store.uploads.remove(filename))) {
    return problem(404, 'not_found', 'No uploaded image has that name.')
  }
  return json(200, { deleted: true, filename })
}

/** The pull-request scope of a replaced image: it touches many documents at once, so no single entry's fits. */
const MEDIA_SCOPE = 'media'

const replaceImageSchema = z.object({ from: z.string(), to: z.string() }).strict()

/**
 * Points everything that shows the image `from` at `to`, in one write: the same places `imageUsages` counts, in every
 * language. Only the paths change. The old file stays, unused, until someone deletes it.
 */
async function replaceImage(request: Request, context: EditorContext): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = replaceImageSchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const { from, to } = parsed.data
  const malformed = Object.entries(parsed.data).filter(([, src]) => !isAssetPath(src))
  if (malformed.length > 0)
    return validation(malformed.map(([path]) => ({ path, message: 'Give the path of an image, like src/assets/uploads/photo.png.' })))
  if (from === to) return problem(400, 'same_image', 'That is the image being replaced. Choose another one.')
  const { store } = context
  const present = store.assetExists ? await store.assetExists(to) : (await store.uploads.list()).some((image) => image.path === to)
  if (!present) return problem(404, 'not_found', `Image file not found: ${to}.`)

  const { bySrc, files, unreadable, failure } = await imageUsages(context)
  // A file nobody can read may show the image too. "Everywhere" has to be true.
  if (failure) throw failure
  if (unreadable.length > 0) {
    return json(409, {
      error: 'usage_unknown',
      message: `Nothing was replaced: ${unreadable.join(', ')} cannot be read, so the image may be used there too. Fix ${unreadable.length === 1 ? 'that file' : 'those files'} first.`,
      unreadable,
    })
  }
  const keys = [...(files.get(from) ?? [])].sort()
  if (keys.length === 0) return problem(409, 'not_used', 'Nothing uses that image, so there is nothing to replace.')
  const operations = await Promise.all(
    keys.map(async (key) => ({ type: 'write' as const, key, text: replaceAssetInJson((await store.read(key)) ?? '{}', from, to) })),
  )
  await store.apply(operations)
  return json(200, { from, to, usages: bySrc.get(from) ?? [], files: keys })
}

const NO_VIDEOS = 'This content store does not take video uploads.'

async function getVideos(context: EditorContext): Promise<Response> {
  if (!context.store.videos) return json(200, { videos: [], maxBytes: context.maxVideoBytes })
  return json(200, { videos: await context.store.videos.list(), maxBytes: context.maxVideoBytes })
}

/** Every string in a JSON value. */
function* strings(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value
  else if (Array.isArray(value)) for (const item of value) yield* strings(item)
  else if (typeof value === 'object' && value !== null) for (const item of Object.values(value)) yield* strings(item)
}

/**
 * Where saved content links the video at `url`, named like the image usages: "Home page › Media". Every language uses
 * the one video folder, so a video only a German page shows is in use too.
 */
async function videoUsages(context: EditorContext, url: string): Promise<string[]> {
  const root = rootOf(context)
  const labels = Object.fromEntries(Object.values(root.sections).map((definition) => [definition.type, definition.label]))
  const usages: string[] = []
  const site = await readStoredJson(root, SITE_KEY, 'site')
  if ([...strings(site)].includes(url)) usages.push('Site settings')
  const locales = root.locales ?? null
  for (const code of locales?.list ?? [undefined]) {
    const scope = code === undefined ? root : contextIn(root, code)
    const tag = code === undefined || code === locales?.default ? '' : ` (${code})`
    if (tag !== '') {
      // Overrides carry no schema version, so they are read as they are.
      const text = await root.store.read(`site.${code}.json`)
      let overlay: unknown
      try {
        overlay = text === undefined ? undefined : JSON.parse(text)
      } catch {
        overlay = undefined
      }
      if ([...strings(overlay)].includes(url)) usages.push(`Site settings${tag}`)
    }
    for (const { name, document: page } of await storedDocuments(scope)) {
      const title = 'title' in page && typeof page.title === 'string' ? page.title : name
      const sections = 'sections' in page && Array.isArray(page.sections) ? (page.sections as { type?: string }[]) : []
      for (const section of sections) {
        if ([...strings(section)].includes(url)) usages.push(`${title} › ${labels[section.type ?? ''] ?? section.type ?? 'section'}${tag}`)
      }
      // A type's own fields sit beside the sections, not in them.
      if ('fields' in page && [...strings(page.fields)].includes(url)) usages.push(`${title} › fields${tag}`)
    }
  }
  return usages
}

async function removeVideo(context: EditorContext, filename: string): Promise<Response> {
  const videos = context.store.videos
  if (!videos) return problem(404, 'not_found', NO_VIDEOS)
  const video = (await videos.list()).find((item) => item.filename === filename)
  if (!video) return problem(404, 'not_found', 'No uploaded video has that name.')
  const usages = await videoUsages(context, video.url)
  if (usages.length > 0) {
    return json(409, {
      error: 'in_use',
      message: `${filename} is still used: ${usages.join('; ')}. Choose another video there and save, then delete it.`,
      usages,
    })
  }
  if (!(await videos.remove(filename))) return problem(404, 'not_found', 'No uploaded video has that name.')
  return json(200, { deleted: true, filename })
}

async function postVideo(request: Request, context: EditorContext): Promise<Response> {
  const videos = context.store.videos
  if (!videos) return problem(404, 'not_found', NO_VIDEOS)
  const limitMb = Math.round(context.maxVideoBytes / 1_048_576)
  const tooLarge = () =>
    problem(413, 'too_large', `Videos must be ${limitMb}MB or smaller. Link a hosted video instead, or compress this one.`)
  const length = contentLength(request)
  if (length !== null && length > videoBodyLimit(context.maxVideoBytes)) return tooLarge()
  const type = request.headers.get('content-type') ?? ''
  if (!type.toLowerCase().includes('multipart/form-data')) {
    return problem(415, 'unsupported_media_type', 'Upload the video as multipart/form-data.')
  }
  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return problem(400, 'invalid_upload', 'The upload body could not be read.')
  }
  const entry = form.get('file')
  if (!(entry instanceof File)) return problem(400, 'invalid_upload', 'Expected a multipart file field named "file".')
  if (entry.size > context.maxVideoBytes) return tooLarge()
  const bytes = new Uint8Array(await entry.arrayBuffer())
  if (bytes.byteLength > context.maxVideoBytes) return tooLarge()
  const declared = videoKindFromMime(entry.type)
  const sniffed = sniffVideo(bytes)
  if (declared === null || sniffed === null || declared !== sniffed) {
    return problem(415, 'unsupported_media_type', 'Upload an mp4, webm, mov or ogv video whose contents match the declared type.')
  }
  try {
    return json(201, await videos.save({ originalName: entry.name, bytes, kind: sniffed }))
  } catch (error) {
    return problem(500, 'write_failed', error instanceof Error ? error.message : 'Upload failed.')
  }
}

async function postImage(request: Request, context: EditorContext): Promise<Response> {
  const tooLarge = () => problem(413, 'too_large', `Images must be ${formatBytes(context.maxImageBytes)} or smaller.`)
  const length = contentLength(request)
  if (length !== null && length > imageBodyLimit(context.maxImageBytes)) return tooLarge()
  const type = request.headers.get('content-type') ?? ''
  if (!type.toLowerCase().includes('multipart/form-data')) {
    return problem(415, 'unsupported_media_type', 'Upload the image as multipart/form-data.')
  }

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return problem(400, 'invalid_upload', 'The upload body could not be read.')
  }
  const entry = form.get('file')
  if (!(entry instanceof File)) {
    return problem(400, 'invalid_upload', 'Expected a multipart file field named "file".')
  }
  if (imageTooLarge(entry.size, context.maxImageBytes)) return tooLarge()

  const bytes = new Uint8Array(await entry.arrayBuffer())
  if (imageTooLarge(bytes.byteLength, context.maxImageBytes)) return tooLarge()
  const declared = kindFromMime(entry.type)
  const sniffed = sniffImage(bytes)
  if (declared === null || sniffed === null || declared !== sniffed) {
    return problem(415, 'unsupported_media_type', 'Upload a png, jpeg, webp, gif, or avif file whose contents match the declared type.')
  }

  try {
    const saved = await context.store.uploads.save({ originalName: entry.name, bytes, kind: sniffed })
    return json(201, saved)
  } catch (error) {
    if (error instanceof StoreError) throw error
    const message = error instanceof Error ? error.message : 'Upload failed.'
    return problem(500, 'write_failed', message)
  }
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
  const status = input.status === 'draft' ? { status: 'draft' as const } : {}
  // A new entry starts with something in each required field, so it can be created from a title alone and filled in
  // afterwards. What the body sends wins; the type's schema still has the last word.
  const fields = type.fields || input.fields ? { fields: { ...(type.fields ? starterFields(type.fields) : {}), ...input.fields } } : {}
  const allowed = (name: string): boolean => type.sections === null || type.sections.includes(name)
  const drafted = (...definitions: SectionRegistry[string][]) => ({
    slug,
    title: input.title,
    seo,
    sections: startingSections(definitions),
    ...status,
    ...fields,
  })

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
    page: {
      slug,
      title: input.title,
      ...status,
      seo,
      sections: structuredClone(source.page.sections),
      ...(input.fields === undefined && source.page.fields ? { fields: structuredClone(source.page.fields) } : fields),
    },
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

async function loadStoredPages(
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

async function readSite(context: EditorContext): Promise<Site> {
  if (context.locale !== undefined && context.defaultContext) return readLocaleSite(context, context.locale)
  const raw = await context.store.read(SITE_KEY)
  if (raw === undefined) {
    throw new ContentReadError(SITE_KEY, `Content file not found: ${SITE_KEY}`, { missing: true })
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new ContentReadError(SITE_KEY, `Invalid JSON in ${SITE_KEY}: ${message}`)
  }
  const upgraded = context.migrator.upgrade(parsed, 'site')
  if (!upgraded.ok) {
    throw new ContentValidationError(SITE_KEY, [{ path: [SCHEMA_VERSION_KEY], message: upgraded.message }])
  }
  const result = validateSite(upgraded.value, context.site)
  if (!result.success) {
    const issues: ContentIssue[] = result.error.issues.map((issue) => ({
      path: [...issue.path],
      message: issue.message,
    }))
    throw new ContentValidationError(SITE_KEY, issues)
  }
  return result.data
}

/** Another locale's site: the default's settings with `site.<code>.json` laid over them. */
async function readLocaleSite(context: EditorContext, code: string): Promise<Site> {
  const base = await readSite(rootOf(context))
  const key = `site.${code}.json`
  const raw = await context.store.read(key)
  let overlay: unknown = {}
  if (raw !== undefined) {
    try {
      overlay = JSON.parse(raw) as unknown
    } catch (error) {
      throw new ContentReadError(key, `Invalid JSON in ${key}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  try {
    return localizeSite(context.site, base, overlay, code)
  } catch (error) {
    if (error instanceof LocalesError) throw new ContentValidationError(key, [{ path: [], message: error.message }])
    if (error instanceof z.ZodError) {
      throw new ContentValidationError(
        key,
        error.issues.map((issue) => ({ path: [...issue.path], message: issue.message })),
      )
    }
    throw error
  }
}

async function readJsonBody(
  request: Request,
): Promise<{ value: unknown; response?: undefined } | { value?: undefined; response: Response }> {
  const length = contentLength(request)
  if (length !== null && length > JSON_BODY_LIMIT) {
    return { response: problem(413, 'too_large', 'JSON body exceeds 1MB.') }
  }
  const type = (request.headers.get('content-type') ?? '').toLowerCase()
  if (type.includes('multipart/form-data')) {
    return { response: problem(415, 'unsupported_media_type', 'This route expects a JSON body.') }
  }
  let text: string
  try {
    text = await request.text()
  } catch {
    return { response: problem(400, 'invalid_json', 'The request body could not be read.') }
  }
  if (new TextEncoder().encode(text).byteLength > JSON_BODY_LIMIT) {
    return { response: problem(413, 'too_large', 'JSON body exceeds 1MB.') }
  }
  try {
    return { value: JSON.parse(text) as unknown }
  } catch {
    return { response: problem(400, 'invalid_json', 'Request body is not valid JSON.') }
  }
}

function contentLength(request: Request): number | null {
  const header = request.headers.get('content-length')
  if (header === null || header === '') return null
  const value = Number(header)
  if (!Number.isFinite(value) || value < 0) return null
  return value
}

function contentFailure(error: unknown): Response {
  // A store failure is not a problem with the content; the request handler answers it with the store's own status.
  if (error instanceof StoreError) throw error
  if (error instanceof ContentValidationError) {
    return json(422, {
      error: 'validation',
      message: error.message,
      issues: error.issues.map((issue) => ({
        path: issue.path.length > 0 ? issue.path.map((part) => String(part)).join('.') : '(root)',
        message: issue.message,
      })),
    })
  }
  if (error instanceof ContentReadError) {
    return problem(error.missing ? 404 : 400, error.missing ? 'not_found' : 'invalid_json', error.message)
  }
  const message = error instanceof Error ? error.message : 'Unexpected error.'
  return problem(500, 'write_failed', message)
}

/** Name the document an issue belongs to, for the save route that validates a page and the site together. */
function tagIssues(issues: FieldIssue[], file: 'page' | 'site'): FieldIssue[] {
  return issues.map((issue) => ({ ...issue, file }))
}

function validation(issues: FieldIssue[]): Response {
  return json(400, { error: 'validation', message: 'The document failed schema validation.', issues })
}

function badSlug(): Response {
  return problem(400, 'invalid_slug', 'Slug must be lowercase kebab-case and must not contain a path.')
}

function methodNotAllowed(allow: string[]): Response {
  return json(405, { error: 'method_not_allowed', message: `Allowed: ${allow.join(', ')}.` }, { allow: allow.join(', ') })
}

function problem(status: number, error: string, message: string): Response {
  return json(status, { error, message })
}

function json(status: number, body: unknown, extra?: Record<string, string>): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  if (extra) {
    for (const [key, value] of Object.entries(extra)) headers.set(key, value)
  }
  return new Response(JSON.stringify(body), { status, headers })
}

function stripTrailingSlash(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) return pathname.replace(/\/+$/, '')
  return pathname
}
