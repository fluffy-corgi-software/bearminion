/**
 * The pure logic behind the editor's taxonomy screens and an entry's term pickers: tree order, parent choices, and
 * writing an entry's `terms` so a no-op stays a no-op. No DOM, so it is tested without a browser.
 */
import type { ContentTypeInfo, TermInfo } from './api-types.js'
import type { EntryTerms } from './page.js'

export interface TermOption {
  slug: string
  title: string
  /** How many parents sit above the term. 0 for a flat taxonomy. */
  depth: number
}

/**
 * The terms in tree order, each parent followed by its children, siblings by title. A term whose parent is missing or
 * part of a loop is listed at the top level, so nothing on disk is ever hidden from the editor.
 */
export function termTree(terms: readonly TermInfo[], locale = 'en'): TermOption[] {
  const bySlug = new Map(terms.map((term) => [term.slug, term] as const))
  const children = new Map<string | undefined, TermInfo[]>()
  for (const term of terms) {
    const parent = term.parent !== undefined && bySlug.has(term.parent) && term.parent !== term.slug ? term.parent : undefined
    const list = children.get(parent) ?? []
    list.push(term)
    children.set(parent, list)
  }
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  const result: TermOption[] = []
  const seen = new Set<string>()
  const walk = (parent: string | undefined, depth: number) => {
    const list = [...(children.get(parent) ?? [])].sort((a, b) => collator.compare(a.title, b.title))
    for (const term of list) {
      if (seen.has(term.slug)) continue
      seen.add(term.slug)
      result.push({ slug: term.slug, title: term.title, depth })
      walk(term.slug, depth + 1)
    }
  }
  walk(undefined, 0)
  // Terms in a parent loop are reachable from no root: list them flat at the end.
  for (const term of terms) if (!seen.has(term.slug)) result.push({ slug: term.slug, title: term.title, depth: 0 })
  return result
}

/** The terms `slug` may take as its parent: any term but itself and the terms below it, which would make a loop. */
export function parentChoices(terms: readonly TermInfo[], slug: string | null): TermInfo[] {
  if (slug === null) return [...terms]
  const below = new Set<string>([slug])
  let grew = true
  while (grew) {
    grew = false
    for (const term of terms) {
      if (term.parent !== undefined && below.has(term.parent) && !below.has(term.slug)) {
        below.add(term.slug)
        grew = true
      }
    }
  }
  return terms.filter((term) => !below.has(term.slug))
}

/**
 * The entry's `terms` with `slugs` for `taxonomy`. An empty list removes the taxonomy, and an empty `terms` is removed
 * from the entry, so clearing what was never set leaves the document as it was.
 */
export function withTerms(current: EntryTerms | undefined, taxonomy: string, slugs: readonly string[]): EntryTerms | undefined {
  const { [taxonomy]: _replaced, ...rest } = current ?? {}
  const next: EntryTerms = slugs.length > 0 ? { ...rest, [taxonomy]: [...slugs] } : rest
  return Object.keys(next).length > 0 ? next : undefined
}

/** The slugs an entry names that are not terms of the taxonomy: shown so they can be removed, never dropped silently. */
export function unknownTerms(slugs: readonly string[], terms: readonly TermInfo[]): string[] {
  const known = new Set(terms.map((term) => term.slug))
  return slugs.filter((slug) => !known.has(slug))
}

/** "Used by 1 entry", "Used by 12 entries", "Not used". */
export function usageLabel(used: number): string {
  if (used === 0) return 'Not used'
  return used === 1 ? 'Used by 1 entry' : `Used by ${used} entries`
}

/**
 * The term whose archive is at `pathname` (`/blog/category/theatre`, `/de/blog/category/theater/page/2`), from the
 * types' listings and bindings alone, or null. For the inspector, which has no document to open on an archive.
 */
export function archiveAt(types: readonly ContentTypeInfo[], pathname: string): { type: string; taxonomy: string; term: string } | null {
  const parts = pathname.split('/').filter((part) => part !== '')
  // With locales, another language's addresses start with its code: try the address with and without it.
  for (const rest of [parts, parts.slice(1)]) {
    if (rest.length !== 3 && !(rest.length === 5 && rest[3] === 'page')) continue
    const [listing, segment, term] = rest
    for (const type of types) {
      if (type.kind !== 'multi' || type.listing?.slug !== listing) continue
      const binding = type.taxonomies?.find((item) => item.archive === segment)
      if (binding && term) return { type: type.id, taxonomy: binding.taxonomy, term }
    }
  }
  return null
}
