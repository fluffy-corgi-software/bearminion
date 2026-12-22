import { SLUG_PATTERN } from './slug-pattern.js'
import { z } from 'zod'
import { textSchema } from './fields.js'
import { jsonLdSchema } from './json-ld.js'
import { addLinkIdIssues } from './link-ids.js'
import type { SectionRegistry } from './model.js'
import { createSectionSchema, createTolerantSectionSchema, isOrphanSection, type BaseSection, type SectionOf } from './section-schema.js'

/** Section ids and optional anchors must be unique on a page. Link ids must not reuse an anchor. */
export function addSectionIdentityIssues(sections: readonly unknown[], ctx: z.RefinementCtx): void {
  const ids = new Set<string>()
  const anchors = new Set<string>()
  sections.forEach((section, index) => {
    if (typeof section !== 'object' || section === null) return
    const id = 'id' in section && typeof section.id === 'string' ? section.id : undefined
    const anchor = 'anchor' in section && typeof section.anchor === 'string' ? section.anchor : undefined
    if (id !== undefined) {
      if (ids.has(id)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate section id "${id}"`,
          path: [index, 'id'],
        })
      }
      ids.add(id)
    }
    if (anchor !== undefined) {
      if (anchors.has(anchor)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate anchor "${anchor}"`,
          path: [index, 'anchor'],
        })
      }
      anchors.add(anchor)
    }
  })
  addLinkIdIssues(sections, ctx)
}

export { jsonLdSchema }

export const seoSchema = z
  .object({
    title: textSchema,
    description: z.string(),
    ogImage: z.string().min(1).optional(),
    /** When true, the page is left out of the sitemap and emits `noindex`. */
    noindex: z.boolean().default(false),
    nofollow: z.boolean().default(false),
    /** Absolute URL or site-relative path. Overrides the generated canonical. */
    canonical: z.string().min(1).optional(),
    /** Replaces the generated `WebPage` JSON-LD when set. */
    jsonLd: jsonLdSchema.optional(),
  })
  .strict()

/**
 * Pages the site needs but the user does not create: the editor lists them apart, edits their content,
 * and refuses to create, delete, rename or promote them to the home page.
 */
export const SYSTEM_PAGES = ['404'] as const

/**
 * Which page operations the editor allows. Both default to true. A locked operation is refused by the API, whoever
 * asks (the editor, a script, an assistant), and its controls are hidden in the editor.
 */
export interface PageRules {
  /** Change a page's slug, which changes its address. */
  rename: boolean
  delete: boolean
}

export const DEFAULT_PAGE_RULES: PageRules = { rename: true, delete: true }

/** Check the `pages` option and fill in its defaults. */
export function resolvePageRules(input: Partial<PageRules> | undefined): PageRules {
  if (input === undefined) return DEFAULT_PAGE_RULES
  for (const [key, value] of Object.entries(input)) {
    if (key !== 'rename' && key !== 'delete')
      throw new Error(`bearminion(): unknown option pages.${key}. Use pages.rename or pages.delete.`)
    if (typeof value !== 'boolean') throw new Error(`bearminion(): pages.${key} must be true or false.`)
  }
  return { rename: input.rename ?? true, delete: input.delete ?? true }
}

export function isSystemPage(slug: string): boolean {
  return (SYSTEM_PAGES as readonly string[]).includes(slug)
}

/** Whether a page is built. A draft is left out of `astro build`, the listings and the sitemap; `astro dev` still shows it. */
export const pageStatusSchema = z.enum(['published', 'draft'])
export type PageStatus = z.infer<typeof pageStatusSchema>

/** The key pages share when they translate each other: any slug-like name, unique per type and locale. */
export const translationSchema = z.string().regex(SLUG_PATTERN, 'A translation key is lowercase kebab-case, like a slug')

export const slugSchema = z.string().regex(SLUG_PATTERN, 'Slug must be lowercase kebab-case (the home page uses "index")')

/** The slugs of an entry's terms, by taxonomy id: `{ categories: ['theatre'], tags: ['premiere'] }`. */
export type EntryTerms = Record<string, string[]>

/**
 * The `terms` of a page or entry: term slugs by taxonomy id, each list without repeats. Which taxonomies a type may use,
 * and how many terms, depends on the site's config, so those rules are checked by {@link termWarnings} and the editor,
 * never by the schema: a site that unbinds a taxonomy keeps building.
 */
export const entryTermsSchema = z
  .record(z.string().regex(SLUG_PATTERN, 'A taxonomy id is lowercase kebab-case'), z.array(slugSchema))
  .superRefine((terms, ctx) => {
    for (const [id, slugs] of Object.entries(terms)) {
      const seen = new Set<string>()
      slugs.forEach((slug, index) => {
        if (seen.has(slug)) ctx.addIssue({ code: 'custom', message: `"${slug}" is listed twice.`, path: [id, index] })
        seen.add(slug)
      })
    }
  })

const cache = new WeakMap<SectionRegistry, z.ZodType>()
const tolerantCache = new WeakMap<SectionRegistry, z.ZodType>()

/** Validates a page document: its own fields, and every section against the registry. Cached per registry. */
export function createPageSchema<TRegistry extends SectionRegistry>(registry: TRegistry): z.ZodType<Page<SectionOf<TRegistry>>> {
  const cached = cache.get(registry)
  if (cached) return cached as z.ZodType<Page<SectionOf<TRegistry>>>
  const schema = buildPageSchema(createSectionSchema(registry))
  cache.set(registry, schema)
  return schema as unknown as z.ZodType<Page<SectionOf<TRegistry>>>
}

/** The editor's page schema: sections of a type the registry no longer defines are kept, not rejected. */
export function createTolerantPageSchema(registry: SectionRegistry): z.ZodType<Page> {
  const cached = tolerantCache.get(registry)
  if (cached) return cached as z.ZodType<Page>
  const schema = buildPageSchema(createTolerantSectionSchema(registry))
  tolerantCache.set(registry, schema)
  return schema as unknown as z.ZodType<Page>
}

function buildPageSchema(section: z.ZodType) {
  return z
    .object({
      slug: slugSchema,
      title: textSchema,
      /** Absent means published, so files from before page status read as they always did. */
      status: pageStatusSchema.optional(),
      /** Pages of other locales with the same key are its translations. Absent: no linked translation. */
      translation: translationSchema.optional(),
      /** The page's terms by taxonomy id. Absent: filed under none. */
      terms: entryTermsSchema.optional(),
      seo: seoSchema,
      sections: z.array(section).superRefine((sections, ctx) => {
        addSectionIdentityIssues(sections, ctx)
      }),
    })
    .strict()
}

export type Seo = z.infer<typeof seoSchema>

/** A page. Pass the registry's section union (`SectionOf<typeof registry>`) to type its sections. */
export interface Page<TSection extends BaseSection = BaseSection> {
  slug: string
  title: string
  /** Absent means published. */
  status?: PageStatus
  /** Shared with the pages of other locales that translate this one. */
  translation?: string
  /** Term slugs by taxonomy id. */
  terms?: EntryTerms
  seo: Seo
  sections: TSection[]
}

/**
 * The page without sections whose `type` the registry does not define. A tolerant page (see
 * `tolerateOrphans`) may hold them; a site renders the result so it never meets a section it cannot draw.
 */
export function withoutOrphanSections<TPage extends { sections: readonly unknown[] }>(page: TPage, registry: SectionRegistry): TPage {
  const sections = page.sections.filter((section) => !isOrphanSection(registry, section))
  return sections.length === page.sections.length ? page : { ...page, sections }
}
