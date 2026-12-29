import { PAGES_TYPE } from './content-types.js'

/*
 * Pull-request scopes: what one pull request of the hosted editor is about. In `pr` mode a scope has a branch and a pull
 * request of its own, and later edits of the same scope add to it. The key names the scope to a store
 * (`ContentStore.scoped`) and to the `pullRequest` option, and the branch is made from the key: neither may change, or
 * an open pull request is no longer found and the next save opens a second one.
 */

export type PrScope =
  /** One page, the home and 404 pages included. */
  | { kind: 'page'; slug: string }
  /** One entry of a content type the site declares. */
  | { kind: 'entry'; type: string; slug: string }
  /** The listing page of a type. */
  | { kind: 'listing'; type: string }
  /** The one document of a single the site declares. */
  | { kind: 'single'; type: string }
  | { kind: 'term'; taxonomy: string; slug: string }
  /** A taxonomy's archive template. */
  | { kind: 'archive'; taxonomy: string }
  /** One entry of a Markdown collection. */
  | { kind: 'collection'; collection: string; slug: string }
  /**
   * Shared ones: the site settings, the redirects, uploads, the image library (alt texts, and images
   * replaced everywhere), links between translations, and
   * `edits` for a save of the editor's draft.
   */
  | { kind: 'site' | 'redirects' | 'uploads' | 'media' | 'translations' | 'edits' }

/** One entry. Pages have a kind of their own: their pull requests are older than the types. */
export const entryScope = (type: { id: string }, slug: string): PrScope =>
  type.id === PAGES_TYPE ? { kind: 'page', slug } : { kind: 'entry', type: type.id, slug }

/** The one document of a single: the home and 404 pages are pages, the others go by their type. */
export const singleScope = (type: { id: string; slug: string; builtIn: boolean }): PrScope =>
  type.builtIn ? { kind: 'page', slug: type.slug } : { kind: 'single', type: type.id }

/** The scope as a store takes it. Another language's code is added by `localizeScope`: `page:de:about`. */
export function scopeKey(scope: PrScope): string {
  switch (scope.kind) {
    case 'page':
      return `page:${scope.slug}`
    case 'entry':
      return `${scope.type}:${scope.slug}`
    case 'listing':
      return `${scope.type}:_listing`
    case 'single':
      return scope.type
    case 'term':
      return `term:${scope.taxonomy}:${scope.slug}`
    case 'archive':
      return `archive:${scope.taxonomy}`
    case 'collection':
      return `collection:${scope.collection}:${scope.slug}`
    default:
      return scope.kind
  }
}

/** The branch of a scope's first pull request. Later ones, once it is closed, add `-2`, `-3`. */
export function branchFor(key: string): string {
  // `collection:<id>:<slug>` keeps its parts apart: `blog-en` + `x` and `blog` + `en-x` must not share a branch. So does
  // an entry of another language, `page:de:about`, which must not meet the default's page `de-about`.
  if (key.startsWith('collection:') || key.split(':').length >= 3) {
    const parts = key
      .split(':')
      .map((piece) =>
        piece
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40),
      )
      .filter((piece) => piece !== '')
    return `bearminion/${parts.join('/')}`
  }
  const part = key
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return `bearminion/${part === '' ? 'edit' : part}`
}
