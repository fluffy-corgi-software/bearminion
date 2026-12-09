/**
 * The pure logic behind the editor's taxonomy screens and an entry's term pickers: tree order, parent choices, and
 * writing an entry's `terms` so a no-op stays a no-op. No DOM, so it is tested without a browser.
 */
import type { ContentTypeInfo, TermInfo } from './api-types.js'
import type { EntryTerms } from './page.js'
import { fillPattern, isPattern } from './seo-patterns.js'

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

/** How many levels a hierarchical taxonomy may have (`MAX_TERM_DEPTH` of the API). */
export const MAX_TERM_LEVELS = 3

/**
 * The terms `slug` may take as its parent: not itself or a term below it, which would make a loop, and none so deep that
 * the term, or the terms under it, would go past {@link MAX_TERM_LEVELS}. `slug` null is a new term (no terms under it).
 */
export function parentChoices(terms: readonly TermInfo[], slug: string | null): TermInfo[] {
  const bySlug = new Map(terms.map((term) => [term.slug, term] as const))
  // The level of a term: 1 at the top. A missing parent or a loop stops the count.
  const level = (term: TermInfo): number => {
    let count = 1
    const seen = new Set([term.slug])
    for (let parent = term.parent; parent !== undefined && !seen.has(parent) && bySlug.has(parent); parent = bySlug.get(parent)?.parent) {
      seen.add(parent)
      count++
    }
    return count
  }
  const below = new Map<string, number>(slug === null ? [] : [[slug, 1]])
  let grew = slug !== null
  while (grew) {
    grew = false
    for (const term of terms) {
      const above = term.parent === undefined ? undefined : below.get(term.parent)
      if (above !== undefined && !below.has(term.slug)) {
        below.set(term.slug, above + 1)
        grew = true
      }
    }
  }
  // Levels the moved term takes with what is under it: 1 for a term with no children.
  const height = Math.max(1, ...below.values())
  return terms.filter((term) => !below.has(term.slug) && level(term) + height <= MAX_TERM_LEVELS)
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
 * The term whose archive is at `pathname` (`/blog/category/theatre`, `/blog/category/culture/theatre`, `/de/blog/category/theater/page/2`), from the
 * types' listings and bindings alone, or null. For the inspector, which has no document to open on an archive.
 */
export function archiveAt(types: readonly ContentTypeInfo[], pathname: string): { type: string; taxonomy: string; term: string } | null {
  const parts = pathname.split('/').filter((part) => part !== '')
  // With locales, another language's addresses start with its code: try the address with and without it.
  for (const rest of [parts, parts.slice(1)]) {
    const paged = rest.length >= 5 && rest.at(-2) === 'page' && /^[1-9][0-9]*$/.test(rest.at(-1) ?? '')
    const keys = rest.slice(2, paged ? -2 : undefined)
    // A term of a hierarchical taxonomy is at its whole path, `/blog/category/culture/theatre`: the last key is the term.
    if (keys.length < 1 || keys.length > 3) continue
    const [listing, segment] = rest
    const term = keys.at(-1)
    for (const type of types) {
      if (type.kind !== 'multi' || !term) continue
      // Another language may translate the listing and archive segments: its own are the ones that count there.
      const local = rest === parts ? undefined : type.locales?.[parts[0] ?? '']
      if (local) {
        if (local.listing?.slug !== listing) continue
        const taxonomy = Object.entries(local.archives).find(([, archive]) => archive === segment)?.[0]
        if (taxonomy) return { type: type.id, taxonomy, term }
        continue
      }
      if (type.listing?.slug !== listing) continue
      const binding = type.taxonomies?.find((item) => item.archive === segment)
      if (binding) return { type: type.id, taxonomy: binding.taxonomy, term }
    }
  }
  return null
}

/**
 * Where the archive of `slug` (with `parent` as its parent, for a term being edited) is in the default language: under
 * the first type that gives the taxonomy archives, at the term's whole path (`/blog/category/culture/theatre`). Null
 * when no type does.
 */
export function termArchivePath(
  types: readonly ContentTypeInfo[],
  taxonomy: string,
  terms: readonly TermInfo[],
  slug: string,
  parent?: string,
): string | null {
  for (const type of types) {
    const binding = type.kind === 'multi' ? type.taxonomies?.find((item) => item.taxonomy === taxonomy && item.archive) : undefined
    if (!binding?.archive || !type.listing) continue
    const bySlug = new Map(terms.map((term) => [term.slug, term] as const))
    const keys = [slug]
    let above = parent
    while (above !== undefined && keys.length < 3 && !keys.includes(above)) {
      keys.unshift(above)
      above = bySlug.get(above)?.parent
    }
    return `/${type.listing.slug}/${binding.archive}/${keys.join('/')}`
  }
  return null
}

/** A term as a picker lists it: its parents' titles and its own, `Culture › Theatre`. */
export function termLabel(terms: readonly TermInfo[], slug: string): string {
  const bySlug = new Map(terms.map((term) => [term.slug, term] as const))
  const titles: string[] = []
  const seen = new Set<string>()
  for (
    let current = bySlug.get(slug);
    current && !seen.has(current.slug);
    current = current.parent ? bySlug.get(current.parent) : undefined
  ) {
    seen.add(current.slug)
    titles.unshift(current.title)
  }
  return titles.length > 0 ? titles.join(' › ') : slug
}

/** Lower case, without accents: `Łódź` finds `lodz`, `Teatr` finds `teatr`. */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .toLowerCase()
    .trim()
}

/**
 * The terms a picker offers for `query`, in tree order, each with its label: every term whose label or key holds the
 * query (accents and case aside), or all of them for an empty query.
 */
export function searchTerms(terms: readonly TermInfo[], query: string, locale = 'en'): { slug: string; label: string }[] {
  const wanted = foldText(query)
  return termTree(terms, locale)
    .map((option) => ({ slug: option.slug, label: termLabel(terms, option.slug) }))
    .filter((option) => wanted === '' || foldText(option.label).includes(wanted) || option.slug.includes(wanted))
}

/** Whether `query` names a term already, by title (accents and case aside) or key: then there is nothing to create. */
export function namesTerm(terms: readonly TermInfo[], query: string): boolean {
  const wanted = foldText(query)
  return terms.some((term) => foldText(term.title) === wanted || term.slug === wanted)
}

/** What a bulk delete of `selected` does: the terms it deletes, children before their parents, and the ones it keeps. */
export interface TermDeletePlan {
  delete: TermInfo[]
  keep: { term: TermInfo; reason: string }[]
}

/**
 * Plans deleting the selected terms. A term that entries use stays, and so does a parent with a term under it that is
 * not deleted too: the server refuses both, so the editor says so before asking, not after.
 */
export function termDeletePlan(terms: readonly TermInfo[], selected: ReadonlySet<string>): TermDeletePlan {
  const children = new Map<string, TermInfo[]>()
  for (const term of terms) {
    if (term.parent === undefined) continue
    children.set(term.parent, [...(children.get(term.parent) ?? []), term])
  }
  const depth = (term: TermInfo): number => {
    let level = 0
    let above = term.parent
    const seen = new Set<string>()
    while (above !== undefined && !seen.has(above)) {
      seen.add(above)
      level += 1
      above = terms.find((item) => item.slug === above)?.parent
    }
    return level
  }
  // Deepest first: whether a parent can go depends on its children going.
  const chosen = terms.filter((term) => selected.has(term.slug)).sort((a, b) => depth(b) - depth(a))
  const going = new Set<string>()
  const plan: TermDeletePlan = { delete: [], keep: [] }
  for (const term of chosen) {
    const used = term.used ?? 0
    const staying = (children.get(term.slug) ?? []).filter((child) => !going.has(child.slug))
    if (used > 0) plan.keep.push({ term, reason: usageLabel(used).replace(/^Used/, 'used') })
    else if (staying.length > 0) plan.keep.push({ term, reason: `${staying.map((child) => child.title).join(', ')} under it` })
    else {
      going.add(term.slug)
      plan.delete.push(term)
    }
  }
  return plan
}

/** SEO as a page stores it: what {@link archiveSeo} reads from the template and the term and gives back. */
export interface ArchiveSeoFields {
  title: string
  description: string
  noindex?: boolean
  nofollow?: boolean
  [key: string]: unknown
}

/**
 * The SEO a term's archive is built with, and what the editor previews for it: what every archive shares from the
 * template (social image, canonical rules, JSON-LD), then the term's own words, then the term's own SEO. An empty SEO
 * description falls back to the term's description, as an empty SEO title does to its title. Noindex from the binding,
 * the template or the term wins, and so does nofollow from the template or the term. The template's title and
 * description, when they hold a placeholder (`{title} – articles`), are the defaults the term's own SEO replaces.
 */
export function archiveSeo(
  template: ArchiveSeoFields | undefined,
  term: { title: string; description?: string; seo?: Partial<ArchiveSeoFields> },
  bindingNoindex = false,
): ArchiveSeoFields {
  // The template's title and description are patterns ({title}, {description}) or, without a placeholder, unused.
  const values = { title: term.title, description: term.description ?? '' }
  const title = (isPattern(template?.title) && fillPattern(template.title, values)) || term.title
  const description = (isPattern(template?.description) && fillPattern(template.description, values)) || (term.description ?? '')
  const empty = { title, description: '', noindex: false, nofollow: false }
  const { title: _title, description: _description, ...shared } = template ?? empty
  const seo: ArchiveSeoFields = {
    ...shared,
    ...empty,
    description,
    ...(term.seo as Partial<ArchiveSeoFields> | undefined),
  } as ArchiveSeoFields
  if (typeof seo.title !== 'string' || seo.title.trim() === '') seo.title = title
  if (seo.description === '' && description) seo.description = description
  if (bindingNoindex || template?.noindex || term.seo?.noindex) seo.noindex = true
  // Shared like noindex: what the Archive SEO sets holds for every archive, whatever a term's own SEO says.
  if (template?.nofollow || term.seo?.nofollow) seo.nofollow = true
  return seo
}
