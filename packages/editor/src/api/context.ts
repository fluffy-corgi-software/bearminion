import { type ContentType, type MultiType, PAGES_TYPE, type ResolvedTypes, resolveTypes } from '../content-types.js'
import type { EditorContext } from '../editor-context.js'
import { localeContext } from '../locale-context.js'
import { localePath } from '../locales.js'
import { type PrScope, scopeKey } from '../pr-scope.js'
import { type ResolvedTaxonomies, resolveTaxonomies } from '../taxonomies.js'

/*
 * What the routes ask of a context: its types, its locales, and the view of the store one document is edited in.
 */

/** The site's content types. A context built by hand without them has the built-in ones. */
export const typesOf = (context: EditorContext): ResolvedTypes => context.types ?? resolveTypes({})

export const isPages = (type: MultiType): boolean => type.id === PAGES_TYPE

/** The site's taxonomies. A context built by hand without them has none. */
export const taxonomiesOf = (context: EditorContext): ResolvedTaxonomies => context.taxonomies ?? resolveTaxonomies({})

/** The address of `path` in the locale the request edits: `/about`, or `/de/about`. */
export const at = (context: EditorContext, path: string): string => localePath(context.locales ?? null, context.locale, path)

/** The default locale's context: the one that reads `site.json` and every locale's files by their full keys. */
export const rootOf = (context: EditorContext): EditorContext => context.defaultContext ?? context

/** The context that edits `code`, from any context of the same site. */
export function contextIn(context: EditorContext, code: string): EditorContext {
  const root = rootOf(context)
  return code === root.locales?.default ? root : localeContext(root, code)
}

/** `type` with the addresses of `code`: its path, listing and archives there. */
export function typeIn<TType extends ContentType>(context: EditorContext, code: string, type: TType): TType {
  return (typesOf(contextIn(context, code)).get(type.id) as TType | undefined) ?? type
}

export const noun = (type: MultiType): string => (isPages(type) ? 'page' : 'entry')

/** The pull-request scope of one entry. Pages have a kind of their own: their pull requests are older than the types. */
export const entryScope = (type: MultiType, slug: string): PrScope =>
  isPages(type) ? { kind: 'page', slug } : { kind: 'entry', type: type.id, slug }

export const entryRoute = (type: MultiType, slug: string): string =>
  isPages(type) ? `/pages/${slug}` : `/types/${type.id}/entries/${slug}`

/**
 * The context for editing one entry. A store that keeps each entry's pending edits apart (`githubStore` in `pr` mode)
 * hands out a view of its own; every other store is used as it is. `from`: the entry's scope until this save moves it.
 */
export function scoped(context: EditorContext, scope: PrScope, from?: PrScope): EditorContext {
  const store = context.store.scoped?.(scopeKey(scope), from && scopeKey(from))
  return store ? { ...context, store } : context
}
