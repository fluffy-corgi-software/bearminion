import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { LISTINGS_COLLECTION, LOCALE_SITES_COLLECTION, contentCollections } from '../src/content.js'
import { defineTypes, multi, resolveTypesIn, single, type Entry } from '../src/content-types.js'
import { defineLocales, localizeSite, mergeSiteOverlay, LocalesError } from '../src/locales.js'
import { missingRoutes, missingRoutesMessage, staleRouteFile } from '../src/route-check.js'
import { entryContext, hreflangLinks, routeAlternates, siteRoutes, type Route, type SiteContent } from '../src/routing.js'
import { stableStringify } from '../src/stable-json.js'
import { loadContent } from '../src/load.js'
import { contentModel, siteDefinition } from './starter.js'

const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })
const doc = (slug: string, extra: Partial<Entry> = {}): Entry => ({ slug, title: slug, seo: seo(slug), sections: [], ...extra })

const types = defineTypes({
  blog: multi({ fields: z.object({ date: z.iso.date() }), sort: { by: 'date', order: 'desc' }, listing: { perPage: 1 } }),
  team: single({ path: '/team' }),
})
const model = { types, locales: defineLocales({ default: 'en', list: ['en', 'de', 'fr'] }) }
const post = (slug: string, date: string, translation?: string) => doc(slug, { fields: { date }, ...(translation ? { translation } : {}) })

const content: SiteContent = {
  pages: [doc('index'), doc('404'), doc('about', { translation: 'about' }), doc('only-en')],
  entries: { blog: [post('hello', '2026-01-01', 'hello'), post('second', '2026-02-01')] },
  singles: { team: doc('team') },
  localized: {
    de: {
      pages: [doc('index'), doc('404'), doc('uber-uns', { translation: 'about' }), doc('nur-de'), doc('entwurf', { status: 'draft' })],
      entries: { blog: [post('hallo', '2026-01-01', 'hello')] },
      singles: {},
    },
    // A language whose home page is still a draft is not published yet.
    fr: { pages: [doc('index', { status: 'draft' }), doc('a-propos', { translation: 'about' })] },
  },
}

const byPath = (routes: readonly Route[], pathname: string) => {
  const route = routes.find((candidate) => candidate.path === pathname)
  if (!route) throw new Error(`no route ${pathname}`)
  return route
}

describe('siteRoutes with locales', () => {
  const routes = siteRoutes(model, content)

  it('keeps the default addresses and puts the others under their prefix', () => {
    expect(routes.map((route) => `${route.locale} ${route.path}`)).toEqual([
      'en /',
      'en /404',
      'en /team',
      'en /about',
      'en /only-en',
      'en /blog',
      'en /blog/page/2',
      'en /blog/second',
      'en /blog/hello',
      'de /de',
      'de /de/uber-uns',
      'de /de/nur-de',
      'de /de/blog',
      'de /de/blog/hallo',
      'fr /fr/a-propos',
    ])
  })

  it('prefixes the addresses inside a listing too', () => {
    const listing = byPath(routes, '/de/blog')
    expect(listing.kind === 'listing' && listing.entries.map((entry) => entry.path)).toEqual(['/de/blog/hallo/'])
    const second = byPath(routes, '/blog/page/2')
    expect(second.kind === 'listing' && second.pagination.previous).toBe('/blog/')
  })

  it('lists drafts of another language in dev', () => {
    const paths = siteRoutes(model, content, { drafts: true }).map((route) => route.path)
    expect(paths).toContain('/de/entwurf')
    expect(paths).toContain('/fr')
  })

  it('is what it was for a site without locales, which never reads localized', () => {
    const plain = siteRoutes({ types }, content)
    expect(plain.every((route) => route.locale === undefined)).toBe(true)
    expect(plain.map((route) => route.path)).toEqual(routes.filter((route) => route.locale === 'en').map((route) => route.path))
  })

  it('names both documents when a language repeats an address', () => {
    const clash = { ...content, localized: { de: { pages: [doc('index'), doc('blog')], entries: { blog: [doc('eins')] } } } }
    expect(() => siteRoutes({ ...model, types: defineTypes({ blog: multi({ listing: {} }) }) }, clash)).toThrow(
      'Two documents share the address "/de/blog"',
    )
  })
})

describe('addresses translated per language', () => {
  const translated = defineTypes({
    blog: multi({
      fields: z.object({ date: z.iso.date() }),
      listing: { perPage: 10 },
      taxonomies: { categories: { archive: 'category' } },
      locales: { de: { path: '/beitraege/{slug}', archives: { categories: 'kategorie' } } },
    }),
    team: single({ path: '/team', locales: { de: { path: '/mannschaft' } } }),
  })
  const local = {
    types: translated,
    taxonomies: { categories: { label: 'Categories' } },
    locales: defineLocales({ default: 'en', list: ['en', 'de'] }),
  }
  const site: SiteContent = {
    pages: [doc('index'), doc('404')],
    entries: { blog: [post('hello', '2026-01-01', 'hello')] },
    singles: { team: doc('team') },
    terms: { categories: [{ slug: 'culture', title: 'Culture' }] },
    localized: {
      de: {
        pages: [doc('index')],
        entries: { blog: [{ ...post('hallo', '2026-01-01', 'hello'), terms: { categories: ['kultur'] } }] },
        singles: { team: doc('team') },
        terms: { categories: [{ slug: 'kultur', title: 'Kultur' }] },
      },
    },
  }
  const routes = siteRoutes(local, site)
  const paths = routes.map((route) => route.path)

  it('serves another language’s entries, listing, archives and singles at its own segments', () => {
    expect(paths).toEqual(
      expect.arrayContaining(['/blog/hello', '/blog', '/team', '/de/beitraege/hallo', '/de/beitraege', '/de/mannschaft']),
    )
    expect(paths).toContain('/de/beitraege/kategorie/kultur')
    expect(paths.some((path) => path.startsWith('/de/blog'))).toBe(false)
    expect(resolveTypesIn(local, 'de').get('blog')).toMatchObject({ prefix: 'beitraege' })
    expect(resolveTypesIn(local, 'en').get('blog')).toMatchObject({ prefix: 'blog' })
  })

  it('links an entry to the listing and archives of its own language, and to its translation', () => {
    const hallo = byPath(routes, '/de/beitraege/hallo')
    const context = entryContext(local, site, hallo)
    expect(context?.listing?.path).toBe('/de/beitraege/')
    expect(context?.terms[0]?.path).toBe('/de/beitraege/kategorie/kultur/')
    expect(routeAlternates(local, routes, hallo).find((item) => item.locale === 'en')?.path).toBe('/blog/hello/')
  })

  it('takes only the site’s other languages, and only what a language may change', () => {
    const wrong = { ...local, types: { blog: { path: '/blog/{slug}', locales: { fr: { path: '/billets/{slug}' } } } } }
    expect(() => siteRoutes(wrong, site)).toThrow(/"fr", which is not one of the site's languages/)
    const own = { ...local, types: { blog: { path: '/blog/{slug}', locales: { en: { path: '/posts/{slug}' } } } } }
    expect(() => siteRoutes(own, site)).toThrow(/the default language/)
    expect(() => defineTypes({ blog: multi({ locales: { de: { label: 'Beiträge' } as never } }) })).toThrow(/ /)
    // Two types on one address is refused in a translated language too.
    expect(() =>
      resolveTypesIn(
        { types: { blog: { path: '/blog/{slug}', locales: { de: { path: '/news/{slug}' } } }, news: { path: '/news/{slug}' } } },
        'de',
      ),
    ).toThrow(/ /)
  })
})

describe('routeAlternates', () => {
  const routes = siteRoutes(model, content)
  const alternates = (pathname: string) => routeAlternates(model, routes, byPath(routes, pathname))

  it('links translations that share a key, and leaves out a language whose home is not published', () => {
    expect(alternates('/about')).toEqual([
      { locale: 'en', path: '/about/', linked: true, current: true, default: true },
      { locale: 'de', path: '/de/uber-uns/', linked: true, current: false, default: false },
    ])
  })

  it("sends a page without a translation to the other language's home page", () => {
    expect(alternates('/de/nur-de')).toEqual([
      { locale: 'en', path: '/', linked: false, current: false, default: true },
      { locale: 'de', path: '/de/nur-de/', linked: true, current: true, default: false },
    ])
    expect(alternates('/only-en').map((item) => [item.path, item.linked])).toEqual([
      ['/only-en/', true],
      ['/de/', false],
    ])
  })

  it('pairs home pages, singles and listing pages by type, and listing pages by number', () => {
    expect(alternates('/').map((item) => item.path)).toEqual(['/', '/de/'])
    expect(alternates('/team').map((item) => [item.path, item.linked])).toEqual([
      ['/team/', true],
      ['/de/', false],
    ])
    expect(alternates('/blog').map((item) => item.path)).toEqual(['/blog/', '/de/blog/'])
    expect(alternates('/blog/page/2').map((item) => [item.path, item.linked])).toEqual([
      ['/blog/page/2/', true],
      ['/de/', false],
    ])
    expect(alternates('/blog/hello').map((item) => item.path)).toEqual(['/blog/hello/', '/de/blog/hallo/'])
  })

  it('is empty for a site without locales', () => {
    const plain = siteRoutes({ types }, content)
    expect(routeAlternates({ types }, plain, byPath(plain, '/about'))).toEqual([])
  })
})

describe('hreflangLinks', () => {
  const routes = siteRoutes(model, content)

  it('lists the linked pages and x-default, only for a page in more than one language', () => {
    expect(hreflangLinks(routeAlternates(model, routes, byPath(routes, '/de/uber-uns')))).toEqual([
      { hreflang: 'en', path: '/about/' },
      { hreflang: 'de', path: '/de/uber-uns/' },
      { hreflang: 'x-default', path: '/about/' },
    ])
    expect(hreflangLinks(routeAlternates(model, routes, byPath(routes, '/de/nur-de')))).toEqual([])
  })
})

describe('localizeSite', () => {
  const site = loadContent(path.resolve(__dirname, '../../../templates/default/content'), contentModel).site

  it('reads back what the site schema wrote, so the default settings pass again unchanged', () => {
    const { lang: _lang, ...rest } = localizeSite(siteDefinition, site, {}, 'de')
    const { lang: _base, ...base } = site
    expect(rest).toEqual(base)
  })

  it('takes a translated name without the marks of the other text, and sets lang', () => {
    const marked = { ...site, name: 'BearMinion', nameMarks: [{ start: 4, end: 10, style: 'serif' as const }] }
    const de = localizeSite(siteDefinition, marked as typeof site, { name: 'Bär' }, 'de')
    expect(de.name).toBe('Bär')
    expect(de.nameMarks).toBeUndefined()
    expect(de.lang).toBe('de')
    expect(mergeSiteOverlay({ name: 'A', nameMarks: [1] }, { name: 'B', nameMarks: [2] })).toEqual({ name: 'B', nameMarks: [2] })
  })

  it('refuses a setting every language shares', () => {
    expect(() => localizeSite(siteDefinition, site, { theme: { mode: 'dark' } }, 'de')).toThrow(LocalesError)
  })
})

describe('contentCollections with locales', () => {
  it('adds the collections of each other language, and nothing for a site without locales', () => {
    const plain = contentCollections({ ...contentModel, types }, { contentDir: os.tmpdir() })
    expect(Object.keys(plain.types).sort()).toEqual(['blog', 'bm-listings', 'bm-singles'])
    const localized = contentCollections({ ...contentModel, ...model }, { contentDir: os.tmpdir() })
    expect(Object.keys(localized.types).sort()).toEqual(
      [
        'blog',
        'bm-de-listings',
        'bm-de-pages',
        'bm-de-singles',
        'bm-de-type-blog',
        'bm-fr-listings',
        'bm-fr-pages',
        'bm-fr-singles',
        'bm-fr-type-blog',
        LISTINGS_COLLECTION,
        LOCALE_SITES_COLLECTION,
        'bm-singles',
      ].sort(),
    )
  })
})

describe('route checks with locales', () => {
  const directories: string[] = []
  afterEach(() => {
    for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
  })
  const localesOnly = { ...contentModel, locales: defineLocales({ default: 'en', list: ['en', 'de'] }) }

  function project(files: Record<string, unknown>): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-locale-check-'))
    directories.push(root)
    const site = {
      footer: { columns: [] },
      header: { links: [{ href: '/', label: 'Home' }] },
      name: 'Demo',
      seo: { titleTemplate: '%s · Demo' },
      url: 'https://bearminion.example',
    }
    const all = { 'content/site.json': site, 'content/pages/index.json': doc('index'), ...files }
    for (const [key, value] of Object.entries(all)) {
      const file = path.join(root, key)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, typeof value === 'string' ? value : stableStringify(value))
    }
    return root
  }

  it("reports another language's pages the build did not write, with the locales upgrade", () => {
    const root = project({ 'content/de/pages/index.json': doc('index'), 'content/de/pages/uber-uns.json': doc('uber-uns') })
    const missing = missingRoutes(localesOnly, path.join(root, 'content'), ['/', ''])
    expect(missing).toEqual(['/de', '/de/uber-uns'])
    expect(missingRoutesMessage(missing, localesOnly)).toContain('npx bearminion add locale --files-only')
    expect(missingRoutes(localesOnly, path.join(root, 'content'), ['/', '/de/', 'de/uber-uns/index.html'])).toEqual([])
  })

  it('flags a route file from before locales in dev, and nothing for a site without them', () => {
    const root = project({ 'src/pages/[...slug].astro': 'const route = await getRoute(pathname)\n' })
    expect(staleRouteFile(localesOnly, root)).toEqual({ lacks: 'locales', message: expect.stringContaining('from before locales') })
    expect(staleRouteFile(contentModel, root)).toBeUndefined()
    fs.writeFileSync(path.join(root, 'src/pages/[...slug].astro'), 'routeAlternates(contentModel, all, route)\n')
    expect(staleRouteFile(localesOnly, root)).toBeUndefined()
  })
})
