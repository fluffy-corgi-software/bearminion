import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { multi } from '../src/content-types.js'
import { githubStore } from '../src/github-store.js'
import { localeStore, localizeScope } from '../src/locale-context.js'
import { defineLocales } from '../src/locales.js'
import { stableStringify } from '../src/stable-json.js'
import { createStoreContent } from '../src/store-content.js'
import type { ContentStore } from '../src/store-core.js'
import { FakeGithub } from './fake-github.js'
import { sectionRegistry, siteDefinition } from './starter.js'

const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })
const page = (slug: string, title: string, extra: Record<string, unknown> = {}) =>
  stableStringify({ slug, title, seo: seo(title), sections: [], ...extra })
const site = stableStringify({
  footer: { columns: [], text: 'Footer' },
  header: { links: [{ href: '/', label: 'Home' }] },
  lang: 'en',
  name: 'Demo',
  seo: { titleTemplate: '%s · Demo' },
  url: 'https://bearminion.example',
})

const model = {
  sections: sectionRegistry,
  site: siteDefinition,
  types: { blog: multi({ fields: z.object({ date: z.iso.date() }), listing: {} }) },
  locales: defineLocales({ default: 'en', list: ['en', 'de', 'fr'] }),
}

function repo() {
  const github = new FakeGithub({
    files: {
      'content/site.json': site,
      'content/site.de.json': stableStringify({ footer: { text: 'Fußzeile' } }),
      'content/pages/index.json': page('index', 'Home'),
      'content/pages/about.json': page('about', 'About', { translation: 'about' }),
      'content/pages/only-en.json': page('only-en', 'Only English'),
      'content/blog/hello.json': stableStringify({
        slug: 'hello',
        title: 'Hello',
        seo: seo('Hello'),
        sections: [],
        fields: { date: '2026-11-30' },
      }),
      'content/de/pages/index.json': page('index', 'Start'),
      'content/de/pages/uber-uns.json': page('uber-uns', 'Über uns', { translation: 'about' }),
      'content/de/blog/hallo.json': stableStringify({
        slug: 'hallo',
        title: 'Hallo',
        seo: seo('Hallo'),
        sections: [],
        fields: { date: '2026-11-30' },
      }),
    },
  })
  return github
}

describe('pull request scopes in another locale', () => {
  it('put the locale in the scope, and keep uploads shared', () => {
    expect(localizeScope('page:about', 'de')).toBe('page:de:about')
    expect(localizeScope('blog:_listing', 'de')).toBe('blog:de:_listing')
    expect(localizeScope('site', 'de')).toBe('site:de')
    expect(localizeScope('edits', 'pt-br')).toBe('edits:pt-br')
    expect(localizeScope('uploads', 'de')).toBe('uploads')
  })

  it('give each language its own branch and pull request, apart from the default page of a similar name', async () => {
    const github = repo()
    const store = githubStore({ repo: 'acme/site', token: 'token', fetch: github.fetch, mode: 'pr' }) as ContentStore & {
      scoped: (scope: string) => ContentStore
    }
    const german = localeStore(store, 'de')
    await german.scoped?.('page:about').apply([{ type: 'write', key: 'pages/uber-uns.json', text: '{"v":2}' }])
    await store.scoped('page:de-about').apply([{ type: 'write', key: 'pages/de-about.json', text: '{"v":1}' }])
    await german.scoped?.('site').apply([{ type: 'write', key: 'site.de.json', text: '{"v":3}' }])
    expect(github.text('content/de/pages/uber-uns.json', 'bearminion/page/de/about')).toBe('{"v":2}')
    expect(github.text('content/pages/de-about.json', 'bearminion/page-de-about')).toBe('{"v":1}')
    expect(github.text('content/site.de.json', 'bearminion/site-de')).toBe('{"v":3}')
    expect(github.pulls.map((pull) => pull.title).sort()).toEqual(['Edit page: about (de)', 'Edit page: de-about', 'Edit site (de)'])
  })
})

describe('live content of a hosted editor in another locale', () => {
  const content = () => {
    const github = repo()
    return createStoreContent(model, githubStore({ repo: 'acme/site', token: 'token', fetch: github.fetch }))
  }

  it('reads the page of the language at its address', async () => {
    const route = await content().getRoute('/de/uber-uns')
    expect(route).toMatchObject({ kind: 'page', type: 'pages', path: '/de/uber-uns', locale: 'de' })
    expect(route?.kind === 'page' && route.page.title).toBe('Über uns')
    expect(await content().getRoute('/de')).toMatchObject({ path: '/de', locale: 'de', page: { title: 'Start' } })
    expect(await content().getRoute('/de/about')).toBeUndefined()
  })

  it("prefixes a listing's addresses", async () => {
    const route = await content().getRoute('/de/blog')
    expect(route?.kind === 'listing' && route.entries.map((entry) => entry.path)).toEqual(['/de/blog/hallo/'])
  })

  it('reads the site with the overrides of the language', async () => {
    expect(await content().getSite('de')).toMatchObject({ lang: 'de', footer: { text: 'Fußzeile' } })
    expect(await content().getSite()).toMatchObject({ lang: 'en', footer: { text: 'Footer' } })
  })

  it('links the switcher to the translation, or to the home page of a language that has one', async () => {
    const live = content()
    const about = await live.getRoute('/about')
    if (!about) throw new Error('no route')
    expect(await live.getAlternates(about)).toEqual([
      { locale: 'en', path: '/about/', linked: true, current: true, default: true },
      { locale: 'de', path: '/de/uber-uns/', linked: true, current: false, default: false },
    ])
    const only = await live.getRoute('/only-en')
    if (!only) throw new Error('no route')
    expect((await live.getAlternates(only)).map((item) => [item.locale, item.path, item.linked])).toEqual([
      ['en', '/only-en/', true],
      ['de', '/de/', false],
    ])
    const home = await live.getRoute('/de')
    if (!home) throw new Error('no route')
    expect((await live.getAlternates(home)).map((item) => item.path)).toEqual(['/', '/de/'])
  })

  it('is what it was for a site in one language', async () => {
    const github = repo()
    const plain = createStoreContent(
      { ...model, locales: undefined },
      githubStore({ repo: 'acme/site', token: 'token', fetch: github.fetch }),
    )
    const about = await plain.getRoute('/about')
    expect(about?.locale).toBeUndefined()
    if (!about) throw new Error('no route')
    expect(await plain.getAlternates(about)).toEqual([])
    expect(await plain.getRoute('/de/uber-uns')).toBeUndefined()
  })
})
