import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { loadContent } from '../src/astro.js'
import { contentCollections } from '../src/content.js'
import { createEntrySchema, multi, resolveTypes, single } from '../src/content-types.js'
import { ContentValidationError } from '../src/errors.js'
import { githubStore } from '../src/github-store.js'
import { defineLocales } from '../src/locales.js'
import { createPageSchema } from '../src/page.js'
import { taxonomyWarnings } from '../src/route-check.js'
import { stableStringify } from '../src/stable-json.js'
import { createStoreContent } from '../src/store-content.js'
import {
  createTermSchema,
  defineTaxonomies,
  resolveTaxonomies,
  taxonomy,
  termAncestors,
  termWarnings,
  termWarningsMessage,
  termsCollection,
  type Term,
} from '../src/taxonomies.js'
import { FakeGithub } from './fake-github.js'
import { contentModel, sectionRegistry, siteDefinition } from './starter.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixture = path.join(here, 'fixtures', 'locales')

const taxonomies = defineTaxonomies({
  categories: taxonomy({ label: 'Categories', hierarchical: true }),
  tags: taxonomy(),
})
const types = {
  blog: multi({
    listing: {},
    fields: z.object({ date: z.iso.date() }),
    taxonomies: { categories: { required: true, archive: 'category' }, tags: { multiple: true, archive: 'tag', noindex: true } },
  }),
  news: multi({ taxonomies: { categories: {} } }),
}
const model = { ...contentModel, types, taxonomies }

const temps: string[] = []
afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const writeJson = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2))
}

const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })
const entry = (slug: string, extra: Record<string, unknown> = {}) => ({ slug, title: slug, seo: seo(slug), sections: [], ...extra })

/** The locales fixture plus a blog with terms, in a fresh folder per test. */
function site(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-taxonomies-'))
  temps.push(dir)
  fs.cpSync(fixture, dir, { recursive: true })
  writeJson(path.join(dir, 'taxonomies/categories/culture.json'), { slug: 'culture', title: 'Culture' })
  writeJson(path.join(dir, 'taxonomies/categories/theatre.json'), { slug: 'theatre', title: 'Theatre', parent: 'culture' })
  writeJson(path.join(dir, 'taxonomies/tags/premiere.json'), { slug: 'premiere', title: 'Premiere' })
  writeJson(path.join(dir, 'blog/opening.json'), entry('opening', { fields: { date: '2026-12-01' }, terms: { categories: ['theatre'] } }))
  return dir
}

describe('taxonomy() and defineTaxonomies', () => {
  it('fill in labels and keep the declared order', () => {
    const resolved = resolveTaxonomies(model)
    expect(resolved.list).toEqual([
      { id: 'categories', label: 'Categories', hierarchical: true, dir: 'taxonomies/categories' },
      { id: 'tags', label: 'Tags', hierarchical: false, dir: 'taxonomies/tags' },
    ])
    expect(resolved.get('tags')?.hierarchical).toBe(false)
    expect(resolved.get('nope')).toBeUndefined()
  })

  it('refuse a bad option, id or reserved id where it is written', () => {
    expect(() => taxonomy({ nested: true } as never)).toThrow(/unknown option "nested"/)
    expect(() => taxonomy({ hierarchical: 'yes' } as never)).toThrow(/hierarchical must be true or false/)
    expect(() => taxonomy({ label: ' ' })).toThrow(/label must be a non-empty string/)
    expect(() => defineTaxonomies({ Tags: taxonomy() })).toThrow(/"Tags" must be lowercase kebab-case/)
    expect(() => defineTaxonomies({ site: taxonomy() })).toThrow(/"site" cannot be a taxonomy id/)
  })

  it('is empty, and changes nothing, for a model without taxonomies', () => {
    expect(resolveTaxonomies(contentModel).list).toEqual([])
    expect(resolveTypes(contentModel).pages.taxonomies).toEqual([])
  })
})

describe('bindings', () => {
  it('resolve on the type with their defaults', () => {
    const blog = resolveTypes(model).get('blog')
    expect(blog?.kind === 'multi' && blog.taxonomies).toEqual([
      { taxonomy: 'categories', required: true, multiple: false, archive: 'category', noindex: false },
      { taxonomy: 'tags', required: false, multiple: true, archive: 'tag', noindex: true },
    ])
  })

  it('list the types of each taxonomy', () => {
    const resolved = resolveTaxonomies(model)
    expect(resolved.typesOf('categories').map((item) => item.type.id)).toEqual(['blog', 'news'])
    expect(resolved.typesOf('tags').map((item) => item.type.id)).toEqual(['blog'])
  })

  it('may file pages, without archives', () => {
    const withPages = { ...model, types: { ...types, pages: multi({ taxonomies: { tags: {} } }) } }
    expect(
      resolveTaxonomies(withPages)
        .typesOf('tags')
        .map((item) => item.type.id),
    ).toEqual(['pages', 'blog'])
    expect(() => resolveTypes({ types: { pages: { taxonomies: { tags: { archive: 'tag' } } } } })).toThrow(
      /built-in pages type has no listing, so its terms cannot have archive pages/,
    )
  })

  it.each([
    ['an unknown option', { tags: { archive: 'tag', many: true } }, /unknown option "many"/],
    ['a non-boolean flag', { tags: { multiple: 'yes' } }, /multiple must be true or false/],
    ['a binding that is not an object', { tags: true }, /must be an object/],
    ['an archive that is not a segment', { tags: { archive: '/tag' } }, /archive must be one lowercase kebab-case segment/],
    ['the pagination segment', { tags: { archive: 'page' } }, /"page" is where the listing's page numbers live/],
    ['two archives at one segment', { tags: { archive: 'x' }, categories: { archive: 'x' } }, /"x" is already the archive of "tags"/],
    ['noindex without an archive', { tags: { noindex: true } }, /no archive pages to keep out/],
  ])('refuse %s', (_name, bindings, message) => {
    expect(() => multi({ listing: {}, taxonomies: bindings as never })).toThrow(message)
  })

  it('need a listing for an archive', () => {
    expect(() => multi({ taxonomies: { tags: { archive: 'tag' } } })).toThrow(/archive pages live under the type's listing/)
  })

  it('are refused on a single', () => {
    expect(() => single({ path: '/about', taxonomies: {} } as never)).toThrow(/a single is one document/)
  })

  it('must name a declared taxonomy', () => {
    expect(() => resolveTaxonomies({ types: { blog: multi({ taxonomies: { topics: {} } }) }, taxonomies })).toThrow(
      /types\.blog\.taxonomies names "topics", which is not a declared taxonomy\. Known: categories, tags\./,
    )
    expect(() => resolveTaxonomies({ types: { blog: multi({ taxonomies: { topics: {} } }) } })).toThrow(/The model declares none\./)
  })

  it('keep the terms folder from a type of the same name', () => {
    expect(() => resolveTaxonomies({ types: { taxonomies: multi() }, taxonomies })).toThrow(/content\/taxonomies\/ holds the terms/)
    // Without taxonomies the folder is free, so a site that already has such a type keeps building.
    expect(() => resolveTaxonomies({ types: { taxonomies: multi() } })).not.toThrow()
  })
})

describe('terms', () => {
  const categories = resolveTaxonomies(model).get('categories')
  const tags = resolveTaxonomies(model).get('tags')
  if (!categories || !tags) throw new Error('fixture')

  it('take a parent only in a hierarchical taxonomy, never themselves', () => {
    expect(createTermSchema(categories).safeParse({ slug: 'theatre', title: 'Theatre', parent: 'culture' }).success).toBe(true)
    expect(createTermSchema(tags).safeParse({ slug: 'premiere', title: 'Premiere', parent: 'news' }).success).toBe(false)
    const own = createTermSchema(categories).safeParse({ slug: 'theatre', title: 'Theatre', parent: 'theatre' })
    expect(own.success === false && own.error.issues[0]?.message).toBe('A term cannot be its own parent.')
  })

  it('take a description, SEO and a translation key, and nothing else', () => {
    const full = { slug: 'premiere', title: 'Premiere', description: 'First nights.', translation: 'premiere', seo: seo('Premieres') }
    expect(createTermSchema(tags).parse(full)).toEqual(full)
    // Sections belong to the taxonomy's archive template, shared by every term.
    expect(createTermSchema(tags).safeParse({ slug: 'premiere', title: 'Premiere', sections: [] }).success).toBe(false)
    expect(createTermSchema(tags).safeParse({ slug: 'premiere', title: 'Premiere', blocks: [] }).success).toBe(false)
    expect(createTermSchema(tags).safeParse({ slug: 'Premiere', title: 'Premiere' }).success).toBe(false)
  })

  it('give each term its chain of parents, nearest first', () => {
    const terms: Term[] = [
      { slug: 'culture', title: 'Culture' },
      { slug: 'stage', title: 'Stage', parent: 'culture' },
      { slug: 'theatre', title: 'Theatre', parent: 'stage' },
    ]
    expect(Object.fromEntries(termAncestors(categories, terms))).toEqual({ culture: [], stage: ['culture'], theatre: ['stage', 'culture'] })
  })

  it('refuse a parent loop or a parent that is not a term', () => {
    const loop: Term[] = [
      { slug: 'a', title: 'A', parent: 'b' },
      { slug: 'b', title: 'B', parent: 'a' },
    ]
    expect(() => termAncestors(categories, loop)).toThrow(/the parents of "a" loop \(a > b > a\)/)
    expect(() => termAncestors(categories, [{ slug: 'a', title: 'A', parent: 'gone' }])).toThrow(
      /"a" has the parent "gone", which is not a term of categories/,
    )
  })

  it('go at most three levels deep', () => {
    const deep: Term[] = [
      { slug: 'a', title: 'A' },
      { slug: 'b', title: 'B', parent: 'a' },
      { slug: 'c', title: 'C', parent: 'b' },
      { slug: 'd', title: 'D', parent: 'c' },
    ]
    expect(() => termAncestors(categories, deep.slice(0, 3))).not.toThrow()
    expect(() => termAncestors(categories, deep)).toThrow(/"d" is 4 levels deep \(a > b > c > d\); categories allows 3/)
  })

  it('cannot take the key page where terms nest: it is the stem of page numbers', () => {
    expect(createTermSchema(categories).safeParse({ slug: 'page', title: 'Page' }).success).toBe(false)
    expect(createTermSchema(tags).safeParse({ slug: 'page', title: 'Page' }).success).toBe(true)
  })
})

describe('terms on pages and entries', () => {
  it('are optional, and a document without them reads as before', () => {
    const page = entry('about')
    expect(createPageSchema(sectionRegistry).parse(page)).toEqual(page)
    expect('terms' in createPageSchema(sectionRegistry).parse(page)).toBe(false)
  })

  it('are term slugs by taxonomy, each listed once', () => {
    const schema = createPageSchema(sectionRegistry)
    expect(schema.parse(entry('about', { terms: { tags: ['a', 'b'] } })).terms).toEqual({ tags: ['a', 'b'] })
    expect(schema.safeParse(entry('about', { terms: { tags: ['a', 'a'] } })).success).toBe(false)
    expect(schema.safeParse(entry('about', { terms: { tags: ['Not A Slug'] } })).success).toBe(false)
    expect(schema.safeParse(entry('about', { terms: { Tags: ['a'] } })).success).toBe(false)
  })

  it('are accepted on the entries of a type with fields of its own', () => {
    const blog = resolveTypes(model).get('blog')
    if (!blog) throw new Error('fixture')
    const parsed = createEntrySchema(sectionRegistry, blog).parse(entry('x', { fields: { date: '2026-12-01' }, terms: { tags: ['a'] } }))
    expect(parsed.terms).toEqual({ tags: ['a'] })
  })
})

describe('loadContent with taxonomies', () => {
  it('reads the terms of each taxonomy, and an empty taxonomy has none', () => {
    const dir = site()
    fs.rmSync(path.join(dir, 'taxonomies/tags'), { recursive: true })
    const content = loadContent(dir, model)
    expect(content.terms).toEqual({
      categories: [
        { slug: 'culture', title: 'Culture' },
        { slug: 'theatre', title: 'Theatre', parent: 'culture' },
      ],
      tags: [],
    })
    expect(content.entries.blog?.[0]?.terms).toEqual({ categories: ['theatre'] })
  })

  it('reads a taxonomy’s archive template beside its terms, never as a term', () => {
    const dir = site()
    fs.writeFileSync(
      path.join(dir, 'taxonomies/categories/_archive.json'),
      JSON.stringify({ title: 'Categories archive', seo: seo('Categories'), sections: [] }),
    )
    const content = loadContent(dir, model)
    expect(content.terms?.categories?.map((term) => term.slug)).toEqual(['culture', 'theatre'])
    expect(content.archives).toEqual({ categories: { title: 'Categories archive', seo: seo('Categories'), sections: [] } })
  })

  it('has no terms key for a model without taxonomies', () => {
    expect(
      'terms' in
        loadContent(site(), { ...contentModel, types: { blog: multi({ listing: {}, fields: z.object({ date: z.iso.date() }) }) } }),
    ).toBe(false)
  })

  it('reads the terms of every locale from its own folder', () => {
    const dir = site()
    writeJson(path.join(dir, 'de/taxonomies/tags/premiere.json'), { slug: 'premiere', title: 'Premiere', translation: 'premiere' })
    const content = loadContent(dir, { ...model, locales: defineLocales({ default: 'en', list: ['en', 'de'] }) })
    expect(content.localized?.de?.terms?.tags).toEqual([{ slug: 'premiere', title: 'Premiere', translation: 'premiere' }])
    expect(content.localized?.de?.terms?.categories).toEqual([])
  })

  it('names the file of an invalid term', () => {
    const dir = site()
    writeJson(path.join(dir, 'taxonomies/tags/bad.json'), { slug: 'bad', title: 'Bad', parent: 'premiere' })
    expect(() => loadContent(dir, model)).toThrow(ContentValidationError)
    expect(() => loadContent(dir, model)).toThrow(/bad\.json/)
  })

  it('refuses a parent loop, two terms with one slug and a translation key used twice', () => {
    const loop = site()
    writeJson(path.join(loop, 'taxonomies/categories/culture.json'), { slug: 'culture', title: 'Culture', parent: 'theatre' })
    expect(() => loadContent(loop, model)).toThrow(/loop/)

    const twice = site()
    writeJson(path.join(twice, 'taxonomies/tags/copy.json'), { slug: 'premiere', title: 'Copy' })
    expect(() => loadContent(twice, model)).toThrow(/Duplicate slug "premiere"/)

    const keys = site()
    writeJson(path.join(keys, 'taxonomies/tags/a.json'), { slug: 'a', title: 'A', translation: 'x' })
    writeJson(path.join(keys, 'taxonomies/tags/b.json'), { slug: 'b', title: 'B', translation: 'x' })
    expect(() => loadContent(keys, model)).toThrow(/The terms a, b all use the translation key "x"/)
  })

  it('builds with terms the config cannot honour, and reports them', () => {
    const dir = site()
    writeJson(
      path.join(dir, 'blog/odd.json'),
      entry('odd', { fields: { date: '2026-12-02' }, terms: { categories: ['theatre', 'culture'], tags: ['gone'], topics: ['x'] } }),
    )
    writeJson(path.join(dir, 'pages/about.json'), entry('about', { terms: { tags: ['premiere'] } }))
    const content = loadContent(dir, model)
    const warnings = termWarnings(model, content)
    expect(warnings).toEqual([
      { type: 'pages', slug: 'about', taxonomy: 'tags', message: 'Pages does not use the taxonomy "tags".' },
      { type: 'blog', slug: 'odd', taxonomy: 'categories', message: 'Blog allows one term of "categories", and this has 2.' },
      { type: 'blog', slug: 'odd', taxonomy: 'tags', message: '"gone" is not a term of "tags".' },
      { type: 'blog', slug: 'odd', taxonomy: 'topics', message: '"topics" is not a declared taxonomy.' },
    ])
    expect(termWarningsMessage(warnings)).toContain('  blog/odd: "gone" is not a term of "tags".')
  })

  it('gives the build one message for every locale, and none without taxonomies', () => {
    const dir = site()
    writeJson(path.join(dir, 'de/blog/x.json'), entry('x', { fields: { date: '2026-12-02' }, terms: { tags: ['gone'] } }))
    const message = taxonomyWarnings({ ...model, locales: defineLocales({ default: 'en', list: ['en', 'de'] }) }, dir)
    expect(message).toContain('blog/x: "gone" is not a term of "tags".')
    expect(taxonomyWarnings(model, site())).toBeUndefined()
    expect(taxonomyWarnings(contentModel, dir)).toBeUndefined()
  })

  it('leaves a missing required term to the editor', () => {
    const dir = site()
    writeJson(path.join(dir, 'blog/plain.json'), entry('plain', { fields: { date: '2026-12-03' } }))
    expect(termWarnings(model, loadContent(dir, model))).toEqual([])
  })
})

describe('contentCollections with taxonomies', () => {
  const contentDir = path.resolve(here, '../../../templates/default/content')

  it('adds a terms collection per taxonomy, and per taxonomy and locale', () => {
    const { types: collections } = contentCollections(
      { ...model, locales: defineLocales({ default: 'en', list: ['en', 'de'] }) },
      { contentDir },
    )
    expect(Object.keys(collections)).toEqual(
      expect.arrayContaining([termsCollection('categories'), termsCollection('tags'), termsCollection('tags', 'de')]),
    )
    expect(termsCollection('tags')).toBe('bm-terms-tags')
    expect(termsCollection('tags', 'de')).toBe('bm-de-terms-tags')
    const schema = collections[termsCollection('categories')]?.schema
    expect(schema?.parse({ slug: 'theatre', title: 'Theatre', parent: 'culture', schemaVersion: 1 })).toEqual({
      slug: 'theatre',
      title: 'Theatre',
      parent: 'culture',
    })
  })

  it('adds nothing for a model without taxonomies', () => {
    const names = Object.keys(contentCollections({ ...contentModel, types: { blog: multi({ listing: {} }) } }, { contentDir }).types)
    expect(names.some((name) => name.includes('terms'))).toBe(false)
  })
})

describe('createStoreContent with taxonomies', () => {
  const files = {
    'content/site.json': stableStringify({
      name: 'Demo',
      url: 'https://demo.example',
      lang: 'en',
      seo: {},
      header: { links: [] },
      footer: { columns: [] },
    }),
    'content/taxonomies/categories/culture.json': stableStringify({ slug: 'culture', title: 'Culture', schemaVersion: 1 }),
    'content/taxonomies/categories/theatre.json': stableStringify({
      slug: 'theatre',
      title: 'Theatre',
      parent: 'culture',
      schemaVersion: 1,
    }),
    'content/de/taxonomies/tags/premiere.json': stableStringify({ slug: 'premiere', title: 'Premiere', schemaVersion: 1 }),
  }
  const hosted = {
    sections: sectionRegistry,
    site: siteDefinition,
    types,
    taxonomies,
    locales: defineLocales({ default: 'en', list: ['en', 'de'] }),
  }
  const reader = (extra: Record<string, string> = {}) => {
    const github = new FakeGithub({ files: { ...files, ...extra } })
    return createStoreContent(hosted, githubStore({ repo: 'acme/site', token: 't', fetch: github.fetch }))
  }

  it('reads the terms from the repository, in every locale', async () => {
    const content = reader()
    expect(await content.getTerms('categories')).toEqual([
      { slug: 'culture', title: 'Culture' },
      { slug: 'theatre', title: 'Theatre', parent: 'culture' },
    ])
    expect(await content.getTerms('tags')).toEqual([])
    expect(await content.getTerms('tags', 'de')).toEqual([{ slug: 'premiere', title: 'Premiere' }])
  })

  it('checks them the way the build does', async () => {
    await expect(
      reader({
        'content/taxonomies/categories/culture.json': stableStringify({ slug: 'culture', title: 'Culture', parent: 'theatre' }),
      }).getTerms('categories'),
    ).rejects.toThrow(/loop/)
    await expect(
      reader({ 'content/taxonomies/tags/x.json': stableStringify({ slug: 'x', title: 'X', parent: 'y' }) }).getTerms('tags'),
    ).rejects.toThrow(ContentValidationError)
    await expect(reader().getTerms('topics')).rejects.toThrow(/"topics" is not a declared taxonomy/)
  })
})
