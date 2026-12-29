import type { CreateEntryRequest } from './create-entry.js'
import type { UndoChange } from './undo-plan.js'
import type { RestoreResult, VersionCommit } from './versions-types.js'

/**
 * Request and response bodies of the dev editor API (`/__bearminion/api`). The server handlers and the
 * overlay's client both use these, so a changed shape is a type error on both sides.
 */

/** Every error response. `issues` is present on schema validation failures. */
export interface ApiProblem {
  error: string
  message: string
  issues?: ApiIssue[]
}

/** One validation failure: a dotted path into the document and a message. */
export interface ApiIssue {
  path: string
  message: string
  /** Present on `POST /save`, which validates the page and the site together. */
  file?: 'page' | 'site'
  /** Present on an undo: the path of the file. */
  document?: string
}

/** `GET /pages`. */
/** What the editor's listings show beside a document's title. All optional: older servers leave them out. */
export interface ListMeta {
  /** True when the document is a draft: left out of the build, the listings and the sitemap. */
  draft?: boolean
  /** True when the document is marked `noindex`. */
  noindex?: boolean
  /** When the file last changed (ISO 8601), when the content store can tell. */
  updatedAt?: string
}

export interface PageListItem extends ListMeta {
  slug: string
  title: string
  /** File name inside the pages directory. */
  file: string
  system?: boolean
  anchors?: string[]
  /** The page's address. Set in another locale (`/de/uber-uns`); in the default the editor works it out from the slug. */
  path?: string
  /** The key the page shares with its translations. */
  translation?: string
  /** On a site in more than one language, the page's translation in each other language (its title), or null. */
  translations?: Record<string, string | null>
}

/**
 * A declared single, by type id under `singles` in `GET /pages`, on a site in more than one language: what a page's own
 * entry says there. A single has one document per language, at the same file name.
 */
export interface SingleListItem {
  /** In another language than the site's own, where a single is published only once it is written: a draft there. */
  draft?: boolean
  /** In another language than the site's own: nobody has written it there yet. */
  missing?: boolean
  /** Its document in each other language (the title), or null where there is none. */
  translations: Record<string, string | null>
}

/** One type in `GET /types`. */
export interface ContentTypeInfo {
  id: string
  kind: 'single' | 'multi'
  label: string
  /** The address: `/about` for a single, `/blog/{slug}` for the entries of a multi type. */
  path: string
  /** True for the home page, the 404 page and `pages`, which every site has. */
  builtIn: boolean
  /** The type's own fields as JSON Schema, one per key, or null when it declares none. */
  fields: { name: string; required: boolean; schema: Record<string, unknown> | null; readOnly: boolean }[] | null
  /** The section types a document of this type may use, or null for all of them. */
  sections: string[] | null
  /** Multi types that declare one: the section types a new entry starts with. */
  template?: string[]
  /** Multi types only. Null keeps the order of the files. */
  sort?: { by: string; order: 'asc' | 'desc' } | null
  /** Multi types only. */
  listing?: { slug: string; perPage: number; path: string } | null
  rename?: boolean
  delete?: boolean
  /** Multi types only: the taxonomies the type binds, in the order the type declares them. */
  taxonomies?: TaxonomyBindingInfo[]
  /** Multi types on a site with locales: its addresses in each other language, which may be translated. */
  locales?: Record<string, LocalizedTypeInfo>
}

/** A multi type's addresses in one other language: `locales` in `GET /types`. */
export interface LocalizedTypeInfo {
  /** `/de/beitraege/{slug}`. */
  path: string
  listing: { slug: string; path: string } | null
  /** The archive segment of each taxonomy that has archives here, by taxonomy id. */
  archives: Record<string, string>
}

/** How a type uses a taxonomy: `taxonomies` of a multi type in `GET /types`. */
export interface TaxonomyBindingInfo {
  taxonomy: string
  required: boolean
  multiple: boolean
  /** The archive's address segment, or null when the terms have no pages under this type. */
  archive: string | null
  noindex: boolean
}

/** `GET /taxonomies`: a taxonomy and the types that bind it. */
export interface TaxonomyInfo {
  id: string
  label: string
  hierarchical: boolean
  types: (Omit<TaxonomyBindingInfo, 'taxonomy'> & { type: string; label: string })[]
}

/** A term as `GET /taxonomies/:id/terms` lists it. */
export interface TermInfo {
  slug: string
  title: string
  description?: string
  parent?: string
  translation?: string
  /** Every SEO field a page has, for the term's archive pages. */
  seo?: {
    title: string
    description: string
    noindex?: boolean
    nofollow?: boolean
    ogImage?: string
    canonical?: string
    jsonLd?: Record<string, unknown>[]
  }
  /** Pages and entries of this language that name the term. */
  used?: number
  /** On a site in more than one language, the term's translation in each other language, or null where it has none. */
  translations?: Record<string, string | null>
}

/** `409 term_in_use`: who still names the term. */
export interface TermInUse {
  count: number
  usedBy: { type: string; slug: string; title: string }[]
  /** Pull-request mode: entries waiting in open pull requests were not counted. */
  pendingNotCounted?: boolean
}

/** `GET /document?path=…`: the document an address shows, and what it is. */
export interface DocumentAt<TDocument = unknown> {
  /** Id of the content type. The home and 404 pages answer as `pages`. */
  type: string
  kind: 'entry' | 'single' | 'listing' | 'archive'
  /** An archive: the taxonomy whose archive template `document` is. `type` is the type whose entries it lists. */
  taxonomy?: string
  /** The entry's slug, the single's address segment, the listing's slug, or an archive's term. */
  slug: string
  /** The page number, for a listing. */
  page?: number
  document: TDocument
}

/** `GET /types/:id/entries`. */
export interface EntryListItem extends ListMeta {
  slug: string
  title: string
  file: string
  /** The entry's address, such as `/blog/first-post`. */
  path: string
  /** The value the list is ordered by, when that is one of the type's fields. */
  sortValue?: unknown
  anchors: string[]
  /** The key the entry shares with its translations. */
  translation?: string
  /** On a site in more than one language, the entry's translation in each other language (its title), or null. */
  translations?: Record<string, string | null>
}

/** The site's languages, in `GET /schema`. Absent for a site in one language. */
export interface LocalesInfo {
  default: string
  /** Every locale, the default first. */
  list: string[]
  /** The locale the request edits. */
  current: string
}

/** One language in `GET /translations`. */
export interface TranslationRow {
  locale: string
  /** The language the request edits. */
  current: boolean
  /** True when this language has the document: the same single, or an entry sharing its translation key. */
  linked: boolean
  slug: string | null
  title: string | null
  path: string | null
  draft: boolean
}

/**
 * `GET /translations?type=&slug=` (or `?taxonomy=&slug=` for a term): the document in every language, and the unlinked
 * entries or terms it could link to.
 */
export interface TranslationsInfo {
  /** The content type asked about. Absent for a term. */
  type?: string
  /** The taxonomy of the term asked about. */
  taxonomy?: string
  key: string | null
  locales: TranslationRow[]
  /** Per other locale, its entries of the type (or terms of the taxonomy) that no translation claims yet. Empty for singles. */
  candidates: Record<string, { slug: string; title: string }[]>
}

/** `GET /images` entries and the body of a successful `POST /images`. */
export interface UploadedImage {
  filename: string
  /** Project-relative path, the value image fields store. */
  path: string
  bytes?: number
  /** When the file last changed, as an ISO date. Local editor only: GitHub's list of files does not say. */
  updatedAt?: string
  /** The library's alt text for the image, in the language of the request. Absent while nobody wrote one. */
  alt?: string
  /** With `GET /images?usage=1`: where the saved content uses the image ("Home page › Hero"). */
  usages?: string[]
  /** With `?usage=1`: the same places, in the same order, with their address and alt text. */
  uses?: ImageUse[]
  /** On a site in several languages: the library's alt texts by language, those that have one. */
  alts?: Record<string, string>
}

/** One place that shows an image. */
export interface ImageUse {
  where: string
  /** Its address. Absent for what is no page of its own: the site settings, an archive template, a term. */
  path?: string
  /** On a site in several languages: the one whose alt text belongs here. */
  locale?: string
  /** The alt text it has there. Absent where there is none to have, such as a social preview image. */
  alt?: string
}

/** `PUT /images/:filename`: the library's alt text for one image. */
export interface SaveImageAltRequest {
  /** For the language of the request, or by language code. An empty text removes it. */
  alt: string | Record<string, string>
  /** Also write it where the image is used without an alt text of its own, in one write with the library's. */
  apply?: boolean
}

export interface SavedImageAlt {
  filename: string
  path: string
  /** Where the alt text was written, in the words of `usages`. Empty without `apply`. */
  applied: string[]
  /** The content files written, `media.json` included. Empty when nothing changed. */
  files: string[]
}

/** `POST /images/replace`: every place that showed `from` now shows `to`. */
export interface ReplacedImage {
  from: string
  to: string
  /** Where it was replaced, in the words of `usages`. */
  usages: string[]
  /** The content files written. */
  files: string[]
  /**
   * The places among them whose alt text still says what `from` showed: the library has none for `to`, and a save
   * refuses these without one. Everywhere else such a text is gone.
   */
  staleAlts: string[]
}

/** `GET /videos` entries and the body of a successful `POST /videos`. */
export interface UploadedVideo {
  filename: string
  /** Project-relative path of the file. */
  path: string
  /** What a Media section's `video` field holds, such as `/videos/demo-1a2b3c4d.mp4`. */
  url: string
  bytes?: number
}

export type { RestoreResult, VersionCommit, VersionFile, VersionPage } from './versions-types.js'
export type { UndoChange, UndoState } from './undo-plan.js'

/** One file of a commit, with what the commit changed in it. */
export interface UndoFile {
  path: string
  /** The commit moved the document from here. */
  from?: string
  /** As in `VersionFile`. */
  key?: string
  asset?: true
  /** The document's title. */
  title?: string
  changes: UndoChange[]
}

/** `GET /versions/<sha>/undo`: each change of the commit against the files as they are now. */
export interface UndoPlan {
  commit: VersionCommit
  files: UndoFile[]
  /** Sent back with the picked changes: the undo is refused when one of the files changed in between. */
  fingerprint: string
}

/** `POST /versions/<sha>/undo`. */
export interface UndoRequest {
  /** Ids of the changes to undo. */
  changes: string[]
  fingerprint: string
}

export interface UndoResult extends RestoreResult {
  /** How many changes were undone. */
  changes: number
}
export type { SectionState, SiteFilesStatus, SiteStatus, StatusSection } from './site-status.js'

/** `POST /save`. At least one of `page` and `site`. */
export interface SaveRequest<TPage = unknown, TSite = unknown> {
  page?: {
    /** The id of the entry's content type. Default `pages`. */
    type?: string
    /** True when `document` is the listing page of `type`. */
    listing?: boolean
    /** Slug the page is stored under now. When `document.slug` differs, the page is renamed. A single and a listing page need none. */
    from?: string
    /** The id of a taxonomy when `document` is its archive template. */
    archive?: string
    /** Terms of flat taxonomies to create with an entry that names them (a tag typed in its picker). */
    newTerms?: { taxonomy: string; slug: string; title: string }[]
    /** With a changed slug: send the old address to the new one. */
    redirect?: boolean
    document: TPage
  }
  site?: TSite
}

/** How the site's redirects reach visitors: see `redirectDelivery()`. */
export type RedirectDelivery = 'own' | 'ready' | 'vercel'

/** Every answer of `/redirects`: the rows, and what stops any of them from working (`redirects.0.to`). */
export interface RedirectList {
  redirects: { from: string; to: string; status?: 301 | 302 | 307 | 308; createdAt?: string; updatedAt?: string }[]
  issues: ApiIssue[]
  /** Absent when the API cannot tell. */
  delivery?: RedirectDelivery
}

/** `POST /save` response: the documents as stored. */
export interface SaveResponse<TPage = unknown, TSite = unknown> {
  page?: TPage
  site?: TSite
}

export type { CreateEntryRequest }
/** The earlier name of {@link CreateEntryRequest}. */
export type CreatePageRequest = CreateEntryRequest

/** `POST /git/commit`. */
export interface CommitRequest {
  message: string
  paths?: string[]
}

export interface CommitResult {
  commit: string
  files: number
}

/** `POST /preview/site`. */
export interface SitePreview {
  header: string
  footer: string
}

export type { ChangedFile, GitInfo } from './git.js'
