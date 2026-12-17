import { SLUG_PATTERN } from './slug-pattern.js'
import { z } from 'zod'
import { textSchema } from './fields.js'
import { resolveTypes, type ContentTypes, type MultiType, type ResolvedTypes } from './content-types.js'
import type { SectionRegistry } from './model.js'
import { seoSchema, slugSchema, translationSchema } from './page.js'

export { entryTermsSchema } from './page.js'
import type { EntryTerms } from './page.js'
import { type ResolvedBinding, TaxonomiesError } from './taxonomy-bindings.js'

export { TaxonomiesError, type ResolvedBinding, type TaxonomyBinding } from './taxonomy-bindings.js'

/*
 * Taxonomies: shared lists of terms (categories, tags) that the entries of content types are filed under. A taxonomy is
 * declared once in the content model and bound to types in their own options (`multi({ taxonomies: { ... } })`). Each
 * term is a small document of its own, stored by its slug, and an entry keeps the slugs of its terms in `terms`, so
 * renaming a term never touches an entry. Pure: no Node, Astro or Vite imports, so the build, the editor API and a
 * hosted editor resolve the same taxonomies from the same config.
 */

/** Where the terms of every taxonomy live, relative to the content directory (or a locale's folder). */
export const TAXONOMIES_DIR = 'taxonomies'

/** How a taxonomy is declared: `taxonomy({ label: 'Categories', hierarchical: true })`. */
export interface TaxonomyOptions {
  /** Shown in the editor. Default: the id with a capital letter. */
  label?: string
  /** Terms may have a parent term, like categories. Default false: a flat list, like tags. */
  hierarchical?: boolean
}

/** The site's taxonomies by id. */
export type Taxonomies = Record<string, TaxonomyOptions>

export interface Taxonomy {
  id: string
  label: string
  hierarchical: boolean
  /** Store directory of the terms, relative to the content directory: `taxonomies/<id>`. */
  dir: string
}

/** A term: a category or a tag. Its slug is the key entries store. */
export interface Term {
  slug: string
  title: string
  description?: string
  /** Slug of the parent term. Hierarchical taxonomies only. */
  parent?: string
  /** Shared with the terms of other locales that translate this one. */
  translation?: string
  seo?: z.infer<typeof seoSchema>
}

export type { EntryTerms } from './page.js'

export interface ResolvedTaxonomies {
  /** In the order they were declared. Empty for a model with none. */
  list: readonly Taxonomy[]
  get(id: string): Taxonomy | undefined
  /** The types that bind `taxonomy`, with their binding, in the order the types were declared. */
  typesOf(taxonomy: string): readonly { type: MultiType; binding: ResolvedBinding }[]
}

const OPTION_KEYS = new Set(['label', 'hierarchical'])
/** Ids that would read as a store file, a pull-request scope or an editor route. */
const RESERVED_IDS = new Set(['site', 'page', 'pages', 'term', 'terms', 'edits', 'uploads', 'translations', 'listing'])

function defaultLabel(id: string): string {
  const words = id.replaceAll('-', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function checkTaxonomy(where: string, options: TaxonomyOptions): void {
  if (typeof options !== 'object' || options === null) throw new TaxonomiesError(`${where} needs an options object.`)
  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.has(key)) throw new TaxonomiesError(`${where} has an unknown option "${key}". Known: label, hierarchical.`)
  }
  if (options.label !== undefined && (typeof options.label !== 'string' || options.label.trim() === '')) {
    throw new TaxonomiesError(`${where}: label must be a non-empty string.`)
  }
  if (options.hierarchical !== undefined && typeof options.hierarchical !== 'boolean') {
    throw new TaxonomiesError(`${where}: hierarchical must be true or false.`)
  }
}

/** Declares a taxonomy. Checks its options now, so a typo fails where it was written. */
export function taxonomy(options: TaxonomyOptions = {}): TaxonomyOptions {
  checkTaxonomy('taxonomy()', options)
  return { ...options }
}

/** Declares the site's taxonomies. Checks the ids; bindings are checked against them when the model is resolved. */
export function defineTaxonomies<TTaxonomies extends Taxonomies>(taxonomies: TTaxonomies): TTaxonomies {
  resolveTaxonomies({ taxonomies })
  return taxonomies
}

export interface TaxonomiesInput {
  taxonomies?: Taxonomies
  types?: ContentTypes
  /** The site's section registry, passed on to `resolveTypes`. */
  sections?: SectionRegistry
}

const cache = new WeakMap<Taxonomies, WeakMap<ResolvedTypes, ResolvedTaxonomies>>()

/**
 * The site's taxonomies with every default filled in, and the types that bind each. Throws when a type binds a
 * taxonomy the model does not declare, with the type and the taxonomy to fix. Empty for a model with none.
 */
export function resolveTaxonomies(model: TaxonomiesInput): ResolvedTaxonomies {
  const types = resolveTypes(model)
  const input = model.taxonomies
  if (input !== undefined) {
    const cached = cache.get(input)?.get(types)
    if (cached) return cached
  }
  const result = build(input ?? {}, types)
  if (input !== undefined) {
    let perTypes = cache.get(input)
    if (!perTypes) {
      perTypes = new WeakMap()
      cache.set(input, perTypes)
    }
    perTypes.set(types, result)
  }
  return result
}

function build(input: Taxonomies, types: ResolvedTypes): ResolvedTaxonomies {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TaxonomiesError('`taxonomies` must be an object of taxonomies by id.')
  }
  const list: Taxonomy[] = []
  for (const [id, options] of Object.entries(input)) {
    const where = `taxonomies.${id}`
    if (!SLUG_PATTERN.test(id)) throw new TaxonomiesError(`the taxonomy id "${id}" must be lowercase kebab-case.`)
    if (RESERVED_IDS.has(id)) throw new TaxonomiesError(`"${id}" cannot be a taxonomy id.`)
    checkTaxonomy(where, options)
    list.push({ id, label: options.label ?? defaultLabel(id), hierarchical: options.hierarchical === true, dir: `${TAXONOMIES_DIR}/${id}` })
  }
  // A type named like the terms' folder would store its entries among them.
  if (list.length > 0 && types.get(TAXONOMIES_DIR)) {
    throw new TaxonomiesError(`types.${TAXONOMIES_DIR}: the folder content/${TAXONOMIES_DIR}/ holds the terms. Give the type another id.`)
  }
  const byId = new Map(list.map((item) => [item.id, item] as const))
  const users = new Map<string, { type: MultiType; binding: ResolvedBinding }[]>(list.map((item) => [item.id, []]))
  for (const type of types.multi) {
    for (const binding of type.taxonomies) {
      const found = users.get(binding.taxonomy)
      if (!found) {
        const known = list.length > 0 ? ` Known: ${list.map((item) => item.id).join(', ')}.` : ' The model declares none.'
        throw new TaxonomiesError(`types.${type.id}.taxonomies names "${binding.taxonomy}", which is not a declared taxonomy.${known}`)
      }
      found.push({ type, binding })
    }
  }
  return { list, get: (id) => byId.get(id), typesOf: (id) => users.get(id) ?? [] }
}

/**
 * The Astro collection of a taxonomy's terms, entry id = slug: `bm-terms-tags`, or `bm-de-terms-tags` for another
 * locale. Prefixed, since a type and a taxonomy may share an id and a type's collection is named by its id.
 */
export function termsCollection(taxonomy: string, locale?: string): string {
  return locale === undefined ? `bm-terms-${taxonomy}` : `bm-${locale}-terms-${taxonomy}`
}

/**
 * The file of a taxonomy's archive template, beside its terms: the sections and SEO every archive page of the taxonomy
 * shares. An underscore cannot start a term's slug, so no term can take the name.
 */
export const ARCHIVE_FILE = '_archive.json'

/** What a migration is told an archive template is, in place of a taxonomy id. */
export const ARCHIVE_MIGRATION_TYPE = 'archive'

/** The entry id of the archive template in a taxonomy's terms collection (`termsCollection`). */
export const ARCHIVE_ENTRY = '_archive'

/** Store key of a taxonomy's archive template. */
export function archiveKey(taxonomy: Taxonomy): string {
  return `${taxonomy.dir}/${ARCHIVE_FILE}`
}

/** Store key of a term. The slug must already be validated. */
export function termKey(taxonomy: Taxonomy, slug: string): string {
  return `${taxonomy.dir}/${slug}.json`
}

const termSchemas = new WeakMap<Taxonomy, z.ZodType<Term>>()

/** How many levels a hierarchical taxonomy may have: a top term, a term under it and one under that. */
export const MAX_TERM_DEPTH = 3

/** The key a term of a hierarchical taxonomy cannot take: it is the stem of an archive's page numbers. */
const PAGE_TERM = 'page'

/** Validates a term of `taxonomy`. Only a hierarchical taxonomy's terms may have a parent. */
export function createTermSchema(taxonomy: Taxonomy): z.ZodType<Term> {
  const cached = termSchemas.get(taxonomy)
  if (cached) return cached
  const schema = z
    .object({
      slug: slugSchema,
      title: textSchema,
      description: z.string().optional(),
      ...(taxonomy.hierarchical ? { parent: slugSchema.optional() } : {}),
      translation: translationSchema.optional(),
      seo: seoSchema.optional(),
    })
    .strict()
    .superRefine((term, ctx) => {
      // `/blog/category/news/page/2` is page 2 of news: a term named `page` under it could not have an address.
      if (taxonomy.hierarchical && term.slug === PAGE_TERM) {
        ctx.addIssue({ code: 'custom', message: `"${PAGE_TERM}" cannot be the key of a term with parents or children.`, path: ['slug'] })
      }
      if ('parent' in term && term.parent === term.slug) {
        ctx.addIssue({ code: 'custom', message: 'A term cannot be its own parent.', path: ['parent'] })
      }
    }) as unknown as z.ZodType<Term>
  termSchemas.set(taxonomy, schema)
  return schema
}

/**
 * The chain of parents above each term of a hierarchical taxonomy, nearest first, checked: a parent that is not a term
 * of the taxonomy, a loop (A in B in A), or a term deeper than {@link MAX_TERM_DEPTH} levels is an error naming the
 * terms. Terms without a parent have an empty chain.
 */
export function termAncestors(taxonomy: Taxonomy, terms: readonly Term[]): Map<string, string[]> {
  const bySlug = new Map(terms.map((term) => [term.slug, term] as const))
  const result = new Map<string, string[]>()
  for (const term of terms) {
    const chain: string[] = []
    let current = term.parent
    while (current !== undefined) {
      if (current === term.slug || chain.includes(current)) {
        throw new TaxonomiesError(`${taxonomy.id}: the parents of "${term.slug}" loop (${[term.slug, ...chain, current].join(' > ')}).`)
      }
      const parent = bySlug.get(current)
      if (!parent) {
        throw new TaxonomiesError(`${taxonomy.id}: "${term.slug}" has the parent "${current}", which is not a term of ${taxonomy.id}.`)
      }
      chain.push(current)
      current = parent.parent
    }
    if (chain.length >= MAX_TERM_DEPTH) {
      throw new TaxonomiesError(
        `${taxonomy.id}: "${term.slug}" is ${chain.length + 1} levels deep (${[...chain].reverse().join(' > ')} > ${term.slug}); ${taxonomy.id} allows ${MAX_TERM_DEPTH}.`,
      )
    }
    result.set(term.slug, chain)
  }
  return result
}

/**
 * The keys from the top term down to `slug`: `['culture', 'theatre']` for theatre under culture. The address of a
 * term's archive is this path. A term whose parents cannot be followed (not loaded yet) gets what could be followed.
 */
export function termPath(terms: readonly Term[], slug: string): string[] {
  const bySlug = new Map(terms.map((term) => [term.slug, term] as const))
  const path = [slug]
  for (let parent = bySlug.get(slug)?.parent; parent !== undefined && !path.includes(parent) && path.length <= MAX_TERM_DEPTH; ) {
    path.unshift(parent)
    parent = bySlug.get(parent)?.parent
  }
  return path
}

/** A problem with the terms an entry names. The build reports it and carries on; the editor refuses to save it. */
export interface TermWarning {
  /** Id of the entry's type: `pages`, `blog`. */
  type: string
  slug: string
  taxonomy: string
  message: string
}

/** What {@link termWarnings} reads: the documents of one locale and its terms. */
export interface TermUsage {
  pages: readonly { slug: string; terms?: EntryTerms }[]
  entries?: Readonly<Record<string, readonly { slug: string; terms?: EntryTerms }[]>>
  terms?: Readonly<Record<string, readonly Term[]>>
}

/**
 * Terms an entry names that the build cannot honour: a taxonomy its type does not bind, a term that does not exist, or
 * several terms where the binding allows one. `required` is left to the editor, so binding a required taxonomy to a type
 * with entries never fails a build.
 */
export function termWarnings(model: TaxonomiesInput, content: TermUsage): TermWarning[] {
  const types = resolveTypes(model)
  const taxonomies = resolveTaxonomies(model)
  const warnings: TermWarning[] = []
  const check = (type: MultiType, document: { slug: string; terms?: EntryTerms }) => {
    for (const [id, slugs] of Object.entries(document.terms ?? {})) {
      const warn = (message: string) => warnings.push({ type: type.id, slug: document.slug, taxonomy: id, message })
      const binding = type.taxonomies.find((item) => item.taxonomy === id)
      if (!taxonomies.get(id)) {
        warn(`"${id}" is not a declared taxonomy.`)
        continue
      }
      if (!binding) {
        warn(`${type.label} does not use the taxonomy "${id}".`)
        continue
      }
      if (!binding.multiple && slugs.length > 1) warn(`${type.label} allows one term of "${id}", and this has ${slugs.length}.`)
      const known = new Set((content.terms?.[id] ?? []).map((term) => term.slug))
      for (const slug of slugs) if (!known.has(slug)) warn(`"${slug}" is not a term of "${id}".`)
    }
  }
  const pageTypeOf = (slug: string) => (slug === types.home.slug || slug === types.notFound.slug ? undefined : types.pages)
  for (const page of content.pages) {
    const type = pageTypeOf(page.slug)
    if (type) check(type, page)
  }
  for (const type of types.multi) {
    if (type === types.pages) continue
    for (const entry of content.entries?.[type.id] ?? []) check(type, entry)
  }
  return warnings
}

/** One line per warning, for the build log. */
export function termWarningsMessage(warnings: readonly TermWarning[]): string {
  const lines = warnings.slice(0, 20).map((warning) => `  ${warning.type}/${warning.slug}: ${warning.message}`)
  const more = warnings.length > 20 ? [`  and ${warnings.length - 20} more`] : []
  return ['Some entries name terms the site cannot use. They are left out until fixed:', ...lines, ...more].join('\n')
}
