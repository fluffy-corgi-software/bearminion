import type {
  ApiIssue,
  ApiProblem,
  CommitRequest,
  CommitResult,
  ContentTypeInfo,
  TaxonomyInfo,
  TermInfo,
  DocumentAt,
  EntryListItem,
  GitInfo,
  CreateEntryRequest,
  PageListItem,
  RedirectList,
  SingleListItem,
  SiteStatus,
  SavedImageAlt,
  SaveImageAltRequest,
  SaveRequest,
  SaveResponse,
  SitePreview,
  TranslationsInfo,
  ReplacedImage,
  UploadedImage,
  UploadedVideo,
  UndoPlan,
  UndoRequest,
  UndoResult,
  VersionCommit,
  VersionFile,
  VersionPage,
} from '../api-types.js'
import type { PageDraft } from '../draft.js'
import type { UploadRules } from '../upload-rules.js'
import type { Catalog, SiteDraft } from './types.js'

export const API = '/__bearminion/api'

/** A response body, or the issues that explain why there is none. Network failures land here too. */
export type ApiResult<T> =
  | { ok: true; value: T }
  /** `body`: the whole answer, for routes whose problems carry more than a message (`409 term_in_use` names entries). */
  | { ok: false; status: number; message: string; issues: ApiIssue[]; error?: string; body?: Record<string, unknown> }

/** The locale the editor edits, when it is not the site's default: every request then carries `?locale=`. */
let requestLocale: string | null = null

/** Edit `code` (another locale), or the default with null. Set once the editor knows the address it opened on. */
export function setRequestLocale(code: string | null): void {
  requestLocale = code
}

/** The locale requests go to, or null for the default. */
export const currentLocale = (): string | null => requestLocale

/** `path` in the locale the editor edits: `/about` stays, `/de/about` in `de`, and the home page of `de` is `/de`. */
export function localeHref(path: string, code: string | null = requestLocale): string {
  if (code === null) return path
  return path === '/' ? `/${code}` : `/${code}${path}`
}

const withLocale = (path: string): string =>
  requestLocale === null ? path : `${path}${path.includes('?') ? '&' : '?'}locale=${encodeURIComponent(requestLocale)}`

async function request<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  let response: Response
  try {
    response = await fetch(`${API}${withLocale(path)}`, init)
  } catch {
    return failure(0, 'The dev server did not answer.')
  }
  const body: unknown = await response.json().catch(() => null)
  if (response.ok) return { ok: true, value: body as T }
  const problem = isProblem(body) ? body : null
  const message = problem?.message ?? `Request failed (${response.status}).`
  return {
    ok: false,
    status: response.status,
    message,
    issues: problem?.issues?.length ? problem.issues : [{ path: '(root)', message }],
    ...(problem ? { error: problem.error, body: problem as unknown as Record<string, unknown> } : {}),
  }
}

function failure(status: number, message: string): ApiResult<never> {
  return { ok: false, status, message, issues: [{ path: '(root)', message }] }
}

function isProblem(value: unknown): value is ApiProblem {
  return typeof value === 'object' && value !== null && 'message' in value && typeof value.message === 'string'
}

const sendJson = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

const segment = encodeURIComponent

export const getCatalog = () => request<Catalog>('/schema')
export const getSite = () => request<SiteDraft>('/site')
export const getPages = () => request<{ pages: PageListItem[]; singles?: Record<string, SingleListItem> }>('/pages')
/** The document the address shows, and of which content type it is. A listing page's document has no slug. */
export const getDocumentAt = (pathname: string) => request<DocumentAt<PageDraft>>(`/document?path=${segment(pathname)}`)
export const getTypes = () => request<{ types: ContentTypeInfo[] }>('/types')
export const getEntries = (type: string) => request<{ entries: EntryListItem[] }>(`/types/${segment(type)}/entries`)
/** Where the entries of a type are created and deleted. Pages keep their own route. */
const entriesPath = (type: string) => (type === 'pages' ? '/pages' : `/types/${segment(type)}/entries`)
export const createEntry = (type: string, body: CreateEntryRequest) => request<PageDraft>(entriesPath(type), sendJson('POST', body))
/** One entry (or page) as stored, and the whole of it written back: what a change of status from a list goes through. */
export const getEntry = (type: string, slug: string) => request<PageDraft>(`${entriesPath(type)}/${segment(slug)}`)
export const putEntry = (type: string, slug: string, page: PageDraft) =>
  request<PageDraft>(`${entriesPath(type)}/${segment(slug)}`, sendJson('PUT', page))
/** The same for the one document of a single. */
export const getSingle = (type: string) => request<PageDraft>(`/types/${segment(type)}/document`)
export const putSingle = (type: string, page: PageDraft) => request<PageDraft>(`/types/${segment(type)}/document`, sendJson('PUT', page))
/** Delete an entry; with `redirect`, its address leads there from then on. */
export const deleteEntry = (type: string, slug: string, redirect?: string) =>
  request<{ deleted: true; slug: string }>(
    `${entriesPath(type)}/${segment(slug)}${redirect === undefined ? '' : `?redirect=${segment(redirect)}`}`,
    { method: 'DELETE' },
  )

/** The site's redirects, the same list in every language. */
export const getRedirects = () => request<RedirectList>('/redirects')
/** Add a row, or with `editing` (its old address as stored) change one. Every answer is the whole list. */
export const saveRedirect = (row: Pick<RedirectList['redirects'][number], 'from' | 'to' | 'status'>, editing?: string) =>
  editing === undefined
    ? request<RedirectList>('/redirects', sendJson('POST', row))
    : request<RedirectList>(`/redirects?from=${segment(editing)}`, sendJson('PUT', row))
export const removeRedirects = (from: readonly string[]) =>
  request<RedirectList>(`/redirects?${from.map((address) => `from=${segment(address)}`).join('&')}`, { method: 'DELETE' })

/** Validate and write the page (with any rename or move to home) and the site together. */
export const saveDraft = (body: SaveRequest<PageDraft, SiteDraft>) =>
  request<SaveResponse<PageDraft, SiteDraft>>('/save', sendJson('POST', body))

export const previewPage = (page: PageDraft, motion: boolean, type?: string) =>
  request<{ html: string }>('/preview', sendJson('POST', { page, motion, ...(type === undefined ? {} : { type }) }))
export const previewSite = (site: SiteDraft, pathname: string) =>
  request<SitePreview>('/preview/site', sendJson('POST', { site, pathname }))

export const getImages = (usage = false) =>
  request<{ images: UploadedImage[]; limits?: UploadRules }>(usage ? '/images?usage=1' : '/images')
export const deleteImage = (filename: string) =>
  request<{ deleted: true; filename: string }>(`/images/${segment(filename)}`, { method: 'DELETE' })
/** Points everything saved that shows `from` at `to`, in every language. Both are paths. */
export const replaceImageEverywhere = (from: string, to: string) =>
  request<ReplacedImage>('/images/replace', sendJson('POST', { from, to }))
/** The library's alt text for an image. With `apply`, also where the saved content uses it without one of its own. */
export const saveImageAlt = (filename: string, body: SaveImageAltRequest) =>
  request<SavedImageAlt>(`/images/${segment(filename)}`, sendJson('PUT', body))
export function uploadImage(file: File) {
  const body = new FormData()
  body.set('file', file)
  return request<UploadedImage>('/images', { method: 'POST', body })
}

/**
 * True when the dev server, or the hosted editor, has no file behind a local image's preview address. Anything else,
 * no answer included, is not "missing".
 */
export async function isFileMissing(previewUrl: string): Promise<boolean> {
  try {
    return (await fetch(previewUrl, { method: 'HEAD', cache: 'no-store' })).status === 404
  } catch {
    return false
  }
}

/** The hosted editor's sign-in routes. The dev server has none. */
const AUTH = '/__bearminion/auth'

/** Who is signed in to the hosted editor, or `null` on the dev server, signed out, or with no answer. */
export async function getAccount(): Promise<{ login: string; id: number } | null> {
  try {
    const response = await fetch(`${AUTH}/session`, { cache: 'no-store' })
    if (!response.ok) return null
    const body: unknown = await response.json()
    if (typeof body !== 'object' || body === null || !('login' in body) || typeof body.login !== 'string') return null
    return { login: body.login, id: 'id' in body && typeof body.id === 'number' ? body.id : 0 }
  } catch {
    return null
  }
}

/** The page the editor opens after signing out, with a link back to this address through sign-in. */
export const signedOutHref = (returnTo: string): string => `${AUTH}/signed-out?returnTo=${encodeURIComponent(returnTo)}`

/** Ends the hosted session: the server clears the cookie and revokes the GitHub token. False when it did not answer. */
export async function signOut(): Promise<boolean> {
  try {
    return (await fetch(`${AUTH}/logout`, { method: 'POST' })).ok
  } catch {
    return false
  }
}

export const getVideos = () => request<{ videos: UploadedVideo[]; maxBytes: number }>('/videos')
export const deleteVideo = (filename: string) =>
  request<{ deleted: true; filename: string }>(`/videos/${segment(filename)}`, { method: 'DELETE' })
export function uploadVideo(file: File) {
  const body = new FormData()
  body.set('file', file)
  return request<UploadedVideo>('/videos', { method: 'POST', body })
}

/**
 * What `/translations` is about: a document of a content type (`type`, and for an entry its `slug`), or a term of a
 * taxonomy (`taxonomy` and `slug`), in the locale being edited.
 */
export type TranslationQuery = { type: string; slug?: string } | { taxonomy: string; slug: string }

const translationParams = (query: TranslationQuery) =>
  'taxonomy' in query
    ? `taxonomy=${segment(query.taxonomy)}&slug=${segment(query.slug)}`
    : `type=${segment(query.type)}${query.slug === undefined ? '' : `&slug=${segment(query.slug)}`}`

/** The document or term in every language. */
export const getTranslations = (query: TranslationQuery) => request<TranslationsInfo>(`/translations?${translationParams(query)}`)
/** Copy the document or term to `locale`, linked to it: a document as a draft. Answers where the copy is (null: a term without archive pages). */
export const createTranslation = (body: TranslationQuery & { locale: string; newSlug?: string; title?: string }) =>
  request<{ locale: string; slug: string; path: string | null }>('/translations', sendJson('POST', body))
/** Link the entry or term to `other`, one of the same kind in `locale`. */
export const linkTranslation = (body: TranslationQuery & { slug: string; locale: string; other: string }) =>
  request<{ key: string }>('/translations/link', sendJson('POST', body))
/**
 * Take the entry or term `slug` out of its translation set: the open one, or with `locale` one of its translations
 * there. The others stay linked to each other.
 */
export const unlinkTranslation = (body: TranslationQuery & { slug: string; locale?: string }) =>
  request<{ unlinked: string }>('/translations/unlink', sendJson('POST', body))

/** The site's taxonomies and the types that bind them. */
export const getTaxonomies = () => request<{ taxonomies: TaxonomyInfo[] }>('/taxonomies')
const termsPath = (taxonomy: string) => `/taxonomies/${segment(taxonomy)}/terms`
/** The terms of a taxonomy in the language being edited, each with how many entries use it. */
/** A taxonomy's archive template, as stored or its default: what every archive of its terms shares. */
export const getArchiveTemplate = (taxonomy: string) => request<PageDraft>(`/taxonomies/${segment(taxonomy)}/archive`)
export const putArchiveTemplate = (taxonomy: string, page: PageDraft) =>
  request<PageDraft>(`/taxonomies/${segment(taxonomy)}/archive`, sendJson('PUT', page))
export const getTerms = (taxonomy: string) => request<{ terms: TermInfo[]; pendingNotCounted?: boolean }>(termsPath(taxonomy))
export const createTerm = (taxonomy: string, body: Omit<TermInfo, 'used'>) => request<TermInfo>(termsPath(taxonomy), sendJson('POST', body))
export const saveTerm = (taxonomy: string, term: TermInfo) => {
  const { used: _used, ...stored } = term
  return request<TermInfo>(`${termsPath(taxonomy)}/${segment(term.slug)}`, sendJson('PUT', stored))
}
/** Refused with `term_in_use` (`TermInUse` in `body`) while entries use it, or `term_has_children`. */
export const deleteTerm = (taxonomy: string, slug: string) =>
  request<{ deleted: true; slug: string }>(`${termsPath(taxonomy)}/${segment(slug)}`, { method: 'DELETE' })
export const renameTerm = (taxonomy: string, slug: string, next: string) =>
  request<TermInfo>(`${termsPath(taxonomy)}/${segment(slug)}/rename`, sendJson('POST', { slug: next }))

export const getGit = () => request<GitInfo>('/git')
/** Whether the form handlers the sections post to exist in `src/forms`. */
export const getForms = () => request<{ enabled: boolean; handlers: Record<string, { file: string | null }> }>('/forms')
export const commit = (body: CommitRequest) => request<CommitResult>('/git/commit', sendJson('POST', body))

/** The bearminion version and the site's sections compared with this release: Site status. */
export const getSiteStatus = () => request<SiteStatus>('/status')

/** The newest bearminion on npm, or null when npm cannot be reached. */
export async function latestVersion(): Promise<string | null> {
  try {
    const response = await fetch('https://registry.npmjs.org/bearminion/latest', { headers: { accept: 'application/json' } })
    if (!response.ok) return null
    const body = (await response.json()) as { version?: unknown }
    return typeof body.version === 'string' ? body.version : null
  } catch {
    return null
  }
}

/** Commits of the content and the uploads, newest first; `cursor` from the previous page for older ones. */
export const listVersions = (cursor?: string) => request<VersionPage>(`/versions${cursor ? `?cursor=${segment(cursor)}` : ''}`)
/** One commit and the content files it changed. */
export const getVersion = (sha: string) => request<{ commit: VersionCommit; files: VersionFile[] }>(`/versions/${segment(sha)}`)
/** Where the bytes of `path` at commit `sha` are served: an image's `src`. */
export const versionFileUrl = (sha: string, path: string) => `${API}/versions/${segment(sha)}/file?path=${segment(path)}`

/** The text of `path` at `sha`: a string, `undefined` when it did not exist there, or `null` when it could not be read. */
export async function getVersionText(sha: string, path: string): Promise<string | undefined | null> {
  try {
    const response = await fetch(versionFileUrl(sha, path))
    if (response.status === 404) return undefined
    return response.ok ? await response.text() : null
  } catch {
    return null
  }
}

/** A commit that waits on a pull request is undone in it, so its branch goes along. */
const undoPath = ({ sha, branch }: Pick<VersionCommit, 'sha' | 'branch'>) =>
  `/versions/${segment(sha)}/undo${branch === undefined ? '' : `?branch=${segment(branch)}`}`
/** What `commit` changed, against the files as they are now. */
export const getUndo = (commit: Pick<VersionCommit, 'sha' | 'branch'>) => request<UndoPlan>(undoPath(commit))
/** Undo the picked changes of `commit`, in one new commit. */
export const undoVersion = (commit: Pick<VersionCommit, 'sha' | 'branch'>, body: UndoRequest) =>
  request<UndoResult>(undoPath(commit), sendJson('POST', body))
