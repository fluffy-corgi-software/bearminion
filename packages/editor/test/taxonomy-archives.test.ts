import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { multi, reservedSlugs, resolveTypes, type Entry } from '../src/content-types.js'
import { githubStore } from '../src/github-store.js'
import { defineLocales } from '../src/locales.js'
import { missingRoutesMessage, staleRouteFile } from '../src/route-check.js'
import {
  archiveEntries,
  archivePath,
  entryContext,
  matchPath,
  routeAlternates,
  siteRoutes,
  type ArchiveRoute,
  type Route,
  type SiteContent,
} from '../src/routing.js'
import { stableStringify } from '../src/stable-json.js'
import { createStoreContent } from '../src/store-content.js'
import { defineTaxonomies, taxonomy, termPath, type Term } from '../src/taxonomies.js'
import { FakeGithub } from './fake-github.js'
import { sectionRegistry, siteDefinition } from './starter.js'

const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })
const post = (slug: string, date: string, terms?: Record<string, string[]>, extra: Partial<Entry> = {}): Entry => ({
  slug,
  title: slug,
  seo: seo(slug),
  sections: [],
  fields: { date },
  ...(terms ? { terms } : {}),
  ...extra,
})
const page = (slug: string, title = slug): Entry => ({ slug, title, seo: seo(title), sections: [] })

const taxonomies = defineTaxonomies({ categories: taxonomy({ hierarchical: true }), tags: taxonomy() })
const types = {
  blog: multi({
    fields: z.object({ date: z.iso.date() }),
    sort: { by: 'date', order: 'desc' },
    listing: { perPage: 2 },
    taxonomies: { categories: { archive: 'category' }, tags: { multiple: true, archive: 'tag', noindex: true } },
  }),
  news: multi({ taxonomies: { categories: {} } }),
}
const model = { sections: sectionRegistry, types, taxonomies }

const categories: Term[] = [
  { slug: 'culture', title: 'Culture', description: 'All of it.' },
  { slug: 'theatre', title: 'Theatre', parent: 'culture' },
  { slug: 'opera', title: 'Opera', parent: 'theatre' },
  { slug: 'sport', title: 'Sport' },
  { slug: 'empty', title: 'Empty' },
]
const content: SiteContent = {
  pages: [page('index', 'Home'), page('404', 'Not found')],
  entries: {
    blog: [
      post('a', '2026-01-01', { categories: ['culture'] }),
      post('b', '2026-01-02', { categories: ['theatre'], tags: ['premiere'] }),
      post('c', '2026-01-03', { categories: ['opera'] }),
      post('d', '2026-01-04', { categories: ['sport'] }),
      post('draft', '2026-01-05', { categories: ['sport'] }, { status: 'draft' }),
    ],
    news: [post('n', '2026-01-01', { categories: ['sport'] })],
  },
  terms: { categories, tags: [{ slug: 'premiere', title: 'Premiere' }] },
}

const archives = (routes: Route[]) => routes.filter((route): route is ArchiveRoute => route.kind === 'archive')

describe('archive routes', () => {
  it('list the entries of a term and the terms below it, in the listing’s order and pages', () => {
    const routes = archives(siteRoutes(model, content))
    expect(routes.map((route) => route.path)).toEqual([
      '/blog/category/culture',
      '/blog/category/culture/page/2',
      '/blog/category/culture/theatre',
      '/blog/category/culture/theatre/opera',
      '/blog/category/sport',
      '/blog/tag/premiere',
    ])
    const culture = routes[0]
    expect(culture?.entries.map((entry) => entry.slug)).toEqual(['c', 'b'])
    expect(culture?.pagination).toMatchObject({ page: 1, pages: 2, total: 3, next: '/blog/category/culture/page/2/', previous: null })
    expect(routes[1]?.entries.map((entry) => entry.slug)).toEqual(['a'])
    expect(routes[2]?.entries.map((entry) => entry.slug)).toEqual(['c', 'b'])
  })

  it('leave out terms without published entries, and drafts unless asked for', () => {
    const paths = archives(siteRoutes(model, content)).map((route) => route.path)
    expect(paths).not.toContain('/blog/category/empty')
    const sport = archives(siteRoutes(model, content, { drafts: true })).find((route) => route.term.slug === 'sport')
    expect(sport?.entries.map((entry) => entry.slug)).toEqual(['draft', 'd'])
  })

  it('give the term as the page, with its parents for breadcrumbs', () => {
    const opera = archives(siteRoutes(model, content)).find((route) => route.term.slug === 'opera')
    expect(opera?.ancestors).toEqual([
      { slug: 'culture', title: 'Culture', path: '/blog/category/culture/' },
      { slug: 'theatre', title: 'Theatre', path: '/blog/category/culture/theatre/' },
    ])
    expect(opera?.page).toEqual({ slug: 'opera', title: 'Opera', seo: seo('Opera'), sections: [] })
    const culture = archives(siteRoutes(model, content))[0]
    expect(culture?.page.seo.description).toBe('All of it.')
    expect(archives(siteRoutes(model, content))[1]?.page.seo.title).toBe('Culture - Page 2')
  })

  it('are noindex when the binding or the term says so', () => {
    const routes = archives(siteRoutes(model, content))
    expect(routes.find((route) => route.taxonomy === 'tags')?.page.seo.noindex).toBe(true)
    expect(routes.find((route) => route.term.slug === 'sport')?.page.seo.noindex).toBe(false)
    const hidden = {
      ...content,
      terms: {
        ...content.terms,
        categories: categories.map((term) => (term.slug === 'sport' ? { ...term, seo: { ...seo('Sport'), noindex: true } } : term)),
      },
    }
    expect(archives(siteRoutes(model, hidden)).find((route) => route.term.slug === 'sport')?.page.seo.noindex).toBe(true)
  })

  it('keep the term’s description when its SEO sets a social image but leaves the description empty', () => {
    const withSeo = {
      ...content,
      terms: {
        ...content.terms,
        categories: categories.map((term) =>
          term.slug === 'culture' ? { ...term, seo: { ...seo('Culture'), ogImage: 'src/assets/uploads/culture.png' } } : term,
        ),
      },
    }
    const culture = archives(siteRoutes(model, withSeo)).find((route) => route.term.slug === 'culture' && route.pagination.page === 1)
    expect(culture?.page.seo).toMatchObject({ description: 'All of it.', ogImage: 'src/assets/uploads/culture.png' })
  })

  it('take the sections and shared SEO of the taxonomy’s archive template, under the list on page 1 only', () => {
    const template = {
      title: 'Categories archive',
      seo: { ...seo('Template title'), description: 'Template words', ogImage: '/og/categories.png' },
      sections: [{ id: 'cta', type: 'text', text: 'More' }] as never[],
    }
    const routes = archives(siteRoutes(model, { ...content, archives: { categories: template } }))
    const culture = routes[0]
    expect(culture?.page.sections).toHaveLength(1)
    expect(routes[1]?.page.sections).toEqual([])
    // The words are the term's; the social image is the template's.
    expect(culture?.page.seo).toMatchObject({ title: 'Culture', description: 'All of it.', ogImage: '/og/categories.png', noindex: false })
    expect(culture?.description).toBe('All of it.')
    expect(routes.find((route) => route.term.slug === 'theatre')).not.toHaveProperty('description')
    const hidden = archives(
      siteRoutes(model, { ...content, archives: { categories: { ...template, seo: { ...template.seo, noindex: true } } } }),
    )
    expect(hidden.find((route) => route.term.slug === 'sport')?.page.seo.noindex).toBe(true)
    // Nofollow is shared the same way, even past a term whose own SEO says otherwise.
    const unfollowed = archives(
      siteRoutes(model, {
        ...content,
        archives: { categories: { ...template, seo: { ...template.seo, nofollow: true } } },
        terms: {
          ...content.terms,
          categories: categories.map((term) => (term.slug === 'culture' ? { ...term, seo: { ...seo('Culture'), nofollow: false } } : term)),
        },
      }),
    )
    expect(unfollowed.find((route) => route.term.slug === 'culture')?.page.seo.nofollow).toBe(true)
  })

  it('show a term without entries in the editor and astro dev, never in a build', () => {
    expect(archives(siteRoutes(model, content)).some((route) => route.term.slug === 'empty')).toBe(false)
    const empty = archives(siteRoutes(model, content, { drafts: true })).filter((route) => route.term.slug === 'empty')
    expect(empty.map((route) => [route.path, route.entries.length, route.pagination.pages])).toEqual([['/blog/category/empty', 0, 1]])
  })

  it('give a listing page its description, under its title', () => {
    const listed = {
      ...content,
      listings: { blog: { title: 'Blog', description: 'Notes from the stage.', seo: seo('Blog'), sections: [] } },
    }
    const listing = siteRoutes(model, listed).find((route) => route.kind === 'listing' && route.type === 'blog')
    expect(listing?.kind === 'listing' && listing.description).toBe('Notes from the stage.')
    expect(siteRoutes(model, content).find((route) => route.kind === 'listing')).not.toHaveProperty('description')
  })

  it('carry each listed entry’s terms, so a card can show them', () => {
    const route = archives(siteRoutes(model, content)).find((item) => item.term.slug === 'theatre')
    expect(route?.entries.find((entry) => entry.slug === 'b')?.terms).toEqual({ categories: ['theatre'], tags: ['premiere'] })
  })

  it('leave a site without taxonomies exactly as it was', () => {
    const plain = { sections: sectionRegistry, types: { blog: multi({ listing: {} }) } }
    const routes = siteRoutes(plain, { pages: [page('index')], entries: { blog: [page('x')] } })
    expect(routes.some((route) => route.kind === 'archive')).toBe(false)
    expect(routes.find((route) => route.kind === 'listing')?.entries[0]).not.toHaveProperty('terms')
  })

  it('live under each locale’s prefix and pair through the terms’ translation keys', () => {
    const withLocales = { ...model, locales: defineLocales({ default: 'en', list: ['en', 'de'] }) }
    const translated = {
      ...content,
      terms: { ...content.terms, categories: categories.map((term) => (term.slug === 'sport' ? { ...term, translation: 'sport' } : term)) },
      localized: {
        de: {
          pages: [page('index', 'Start')],
          entries: { blog: [post('x', '2026-01-01', { categories: ['sportarten'] })] },
          terms: { categories: [{ slug: 'sportarten', title: 'Sportarten', translation: 'sport' }] },
        },
      },
    }
    const routes = siteRoutes(withLocales, translated)
    const german = archives(routes).find((route) => route.locale === 'de')
    expect(german?.path).toBe('/de/blog/category/sportarten')
    expect(german?.entries[0]?.path).toBe('/de/blog/x/')
    const sport = archives(routes).find((route) => route.term.slug === 'sport')
    if (!sport) throw new Error('no archive')
    expect(routeAlternates(withLocales, routes, sport).map((item) => [item.locale, item.path, item.linked])).toEqual([
      ['en', '/blog/category/sport/', true],
      ['de', '/de/blog/category/sportarten/', true],
    ])
  })
})

describe('archive addresses', () => {
  const resolved = resolveTypes(model)
  const blog = resolved.get('blog')
  if (blog?.kind !== 'multi') throw new Error('fixture')

  it('are built under the listing, from the whole path of a term with parents', () => {
    expect(archivePath(blog, 'category', 'theatre')).toBe('/blog/category/theatre')
    expect(archivePath(blog, 'category', 'theatre', 3)).toBe('/blog/category/theatre/page/3')
    expect(archivePath(blog, 'category', ['culture', 'theatre'], 2)).toBe('/blog/category/culture/theatre/page/2')
    expect(termPath(categories, 'opera')).toEqual(['culture', 'theatre', 'opera'])
    expect(termPath(categories, 'culture')).toEqual(['culture'])
  })

  it('are matched from the address alone, for a reader that fetches one route', () => {
    expect(matchPath(resolved, '/blog/category/theatre')).toMatchObject({ kind: 'archive', term: 'theatre', page: 1 })
    expect(matchPath(resolved, '/blog/tag/premiere/page/2')).toMatchObject({ kind: 'archive', term: 'premiere', page: 2 })
    expect(matchPath(resolved, '/blog/category/theatre/page/1')).toBeNull()
    expect(matchPath(resolved, '/blog/page/2')).toMatchObject({ kind: 'listing', page: 2 })
    expect(matchPath(resolved, '/blog/topic/x')).toBeNull()
    expect(matchPath(resolved, '/blog/category/culture/theatre/opera/page/4')).toMatchObject({
      kind: 'archive',
      term: 'opera',
      terms: ['culture', 'theatre', 'opera'],
      page: 4,
    })
    // Deeper than three levels is no archive.
    expect(matchPath(resolved, '/blog/category/a/b/c/d')).toBeNull()
  })

  it('reserve the segment as an entry slug', () => {
    expect([...reservedSlugs(resolved, blog)]).toEqual(['page', 'category', 'tag'])
  })

  it('include the entries of terms below, and never loop', () => {
    const loop: Term[] = [
      { slug: 'a', title: 'A', parent: 'b' },
      { slug: 'b', title: 'B', parent: 'a' },
    ]
    expect(archiveEntries('categories', 'a', loop, [post('x', '2026-01-01', { categories: ['b'] })]).map((entry) => entry.slug)).toEqual([
      'x',
    ])
  })
})

describe('archives in the hosted editor', () => {
  it('are read from the repository, one route at a time', async () => {
    const files: Record<string, string> = {
      'content/site.json': stableStringify({
        name: 'Demo',
        url: 'https://demo.example',
        lang: 'en',
        seo: {},
        header: { links: [] },
        footer: { columns: [] },
      }),
    }
    for (const term of categories) files[`content/taxonomies/categories/${term.slug}.json`] = stableStringify(term)
    for (const entry of content.entries?.blog ?? []) files[`content/blog/${entry.slug}.json`] = stableStringify(entry)
    const github = new FakeGithub({ files })
    const reader = createStoreContent(
      { ...model, site: siteDefinition },
      githubStore({ repo: 'acme/site', token: 't', fetch: github.fetch }),
    )
    // A term with parents is only at its whole path.
    expect(await reader.getRoute('/blog/category/theatre')).toBeUndefined()
    const route = await reader.getRoute('/blog/category/culture/theatre')
    expect(route?.kind).toBe('archive')
    expect(route?.kind === 'archive' && route.entries.map((entry) => entry.slug)).toEqual(['c', 'b'])
    // The editor shows a term's archive before anything is filed under it, so it can be set up.
    const empty = await reader.getRoute('/blog/category/empty')
    expect(empty?.kind === 'archive' && empty.entries).toEqual([])
    expect(await reader.getRoute('/blog/category/nope')).toBeUndefined()
  })

  it('take the archive template from the repository, never as a term', async () => {
    const files: Record<string, string> = {
      'content/site.json': stableStringify({
        name: 'Demo',
        url: 'https://demo.example',
        lang: 'en',
        seo: {},
        header: { links: [] },
        footer: { columns: [] },
      }),
      'content/taxonomies/categories/_archive.json': stableStringify({ title: 'Categories archive', seo: seo('Categories'), sections: [] }),
    }
    for (const term of categories) files[`content/taxonomies/categories/${term.slug}.json`] = stableStringify(term)
    for (const entry of content.entries?.blog ?? []) files[`content/blog/${entry.slug}.json`] = stableStringify(entry)
    const github = new FakeGithub({ files })
    const reader = createStoreContent(
      { ...model, site: siteDefinition },
      githubStore({ repo: 'acme/site', token: 't', fetch: github.fetch }),
    )
    expect((await reader.getTerms('categories')).map((term) => term.slug)).not.toContain('_archive')
    const route = await reader.getRoute('/blog/category/sport')
    expect(route?.kind === 'archive' && route.page.title).toBe('Sport')
  })
})

describe('the route file check', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
  })
  const root = (source: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-route-file-'))
    dirs.push(dir)
    fs.mkdirSync(path.join(dir, 'src/pages'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'src/pages/[...slug].astro'), source)
    return dir
  }

  it('names the taxonomy files when only archive pages are missing from a build', () => {
    const full = { ...model, site: siteDefinition }
    expect(missingRoutesMessage(['/blog/category/theatre', '/blog/tag/premiere/page/2'], full)).toMatch(/add taxonomy --files-only/)
    expect(missingRoutesMessage(['/blog/category/theatre', '/blog/first'], full)).toMatch(/add type --files-only/)
  })

  it('names a route file from before archives when the model has them', () => {
    const stale = staleRouteFile({ ...model, site: siteDefinition }, root("getRoute route.kind === 'listing'"))
    expect(stale?.lacks).toBe('archives')
    expect(stale?.message).toMatch(/add taxonomy --files-only/)
    expect(staleRouteFile({ ...model, site: siteDefinition }, root("getRoute route.kind === 'archive'"))).toBeUndefined()
    const noArchives = { ...model, site: siteDefinition, types: { blog: multi({ listing: {}, taxonomies: { tags: {} } }) } }
    expect(staleRouteFile(noArchives, root("getRoute route.kind === 'listing'"))).toBeUndefined()
  })
})

describe('an entry’s context', () => {
  const routeOf = (routes: Route[], path: string) => {
    const found = routes.find((route) => route.path === path)
    if (!found) throw new Error(path)
    return found
  }

  it('links back to the listing, to the previous and next entries, and to its terms’ archives with their parents', () => {
    const routes = siteRoutes(model, content)
    const context = entryContext(model, content, routeOf(routes, '/blog/c'))
    expect(context?.listing).toEqual({ path: '/blog/', title: 'Blog' })
    // Newest first: d is before c, b after it.
    expect([context?.previous?.slug, context?.next?.slug]).toEqual(['d', 'b'])
    expect(context?.terms).toEqual([
      {
        taxonomy: 'categories',
        label: 'Categories',
        slug: 'opera',
        title: 'Opera',
        path: '/blog/category/culture/theatre/opera/',
        parents: [
          { slug: 'culture', title: 'Culture', path: '/blog/category/culture/' },
          { slug: 'theatre', title: 'Theatre', path: '/blog/category/culture/theatre/' },
        ],
      },
    ])
    const b = entryContext(model, content, routeOf(routes, '/blog/b'))
    expect(b?.terms.map((term) => [term.taxonomy, term.slug, term.path])).toEqual([
      ['categories', 'theatre', '/blog/category/culture/theatre/'],
      ['tags', 'premiere', '/blog/tag/premiere/'],
    ])
  })

  it('has no archive links where the binding has no archive, and nothing for pages', () => {
    const routes = siteRoutes(model, content)
    expect(entryContext(model, content, routeOf(routes, '/news/n'))?.terms).toEqual([
      { taxonomy: 'categories', label: 'Categories', slug: 'sport', title: 'Sport', path: null, parents: [] },
    ])
    expect(entryContext(model, content, routeOf(routes, '/'))).toBeUndefined()
    expect(entryContext(model, content, routeOf(routes, '/blog'))).toBeUndefined()
  })

  it('is read the same way from the repository by the hosted editor', async () => {
    const files: Record<string, string> = {
      'content/site.json': stableStringify({
        name: 'Demo',
        url: 'https://demo.example',
        lang: 'en',
        seo: {},
        header: { links: [] },
        footer: { columns: [] },
      }),
    }
    for (const term of categories) files[`content/taxonomies/categories/${term.slug}.json`] = stableStringify(term)
    for (const entry of content.entries?.blog ?? []) files[`content/blog/${entry.slug}.json`] = stableStringify(entry)
    const github = new FakeGithub({ files })
    const reader = createStoreContent(
      { ...model, site: siteDefinition },
      githubStore({ repo: 'acme/site', token: 't', fetch: github.fetch }),
    )
    const route = await reader.getRoute('/blog/c')
    if (!route) throw new Error('no route')
    const context = await reader.getEntryContext(route)
    // The editor sees drafts: `draft` (newest) is before d, so c's neighbours are the same as in a build.
    expect([context?.previous?.slug, context?.next?.slug]).toEqual(['d', 'b'])
    expect(context?.terms[0]?.path).toBe('/blog/category/culture/theatre/opera/')
  })
})
