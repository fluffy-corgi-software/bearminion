import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { handleEditorRequest } from '../src/api.js'
import { alternatesAt } from '../src/store-content.js'
import { multi, resolveTypes, resolveTypesIn, single } from '../src/content-types.js'
import { defineLocales, resolveLocales } from '../src/locales.js'
import { createMigrator } from '../src/migrate.js'
import { API_PREFIX, type EditorContext } from '../src/options.js'
import { isDraft } from '../src/routing.js'
import { stableStringify } from '../src/stable-json.js'
import { createFileStore } from '../src/store.js'
import { defaultTheme } from '../src/theme.js'
import { sectionRegistry, siteDefinition } from './starter.js'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })
const hero = () => ({ id: 'hero', type: 'hero', props: structuredClone(sectionRegistry.hero.defaults) })
const page = (slug: string, title: string, extra: Record<string, unknown> = {}) => ({
  slug,
  title,
  seo: seo(title),
  sections: [hero()],
  ...extra,
})

const types = { blog: multi({ fields: z.object({ date: z.iso.date() }), listing: {} }) }
const locales = defineLocales({ default: 'en', list: ['en', 'de'] })

function write(context: EditorContext, key: string, value: unknown) {
  const file = path.join(context.contentDir, key)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, stableStringify(value))
}

function seed(withLocales = true): EditorContext {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-locales-api-'))
  directories.push(root)
  const contentDir = path.join(root, 'content')
  const uploadsDir = path.join(root, 'src', 'assets', 'uploads')
  const videosDir = path.join(root, 'public', 'videos')
  const pageRules = { rename: true, delete: true }
  const context: EditorContext = {
    root,
    contentDir,
    uploadsDir,
    videosDir,
    maxVideoBytes: 50 * 1_048_576,
    maxImageBytes: 5 * 1_048_576,
    imageConvert: null,
    pageRules,
    sections: sectionRegistry,
    site: siteDefinition,
    types: resolveTypes({ types, sections: sectionRegistry }, pageRules),
    locales: withLocales ? resolveLocales({ locales, types }) : null,
    store: createFileStore({ root, contentDir, uploadsDir, videosDir }),
    migrator: createMigrator(),
    theme: defaultTheme,
    git: false,
  }
  write(context, 'site.json', {
    footer: { columns: [], text: 'Footer' },
    header: { links: [{ href: '/', label: 'Home' }] },
    lang: 'en',
    name: 'Demo',
    seo: { titleTemplate: '%s · Demo' },
    url: 'https://bearminion.example',
  })
  write(context, 'pages/index.json', page('index', 'Home'))
  write(context, 'pages/404.json', page('404', 'Not found'))
  write(context, 'pages/about.json', page('about', 'About'))
  write(context, 'de/pages/index.json', page('index', 'Start'))
  write(context, 'de/pages/nur-de.json', page('nur-de', 'Nur Deutsch'))
  return context
}

async function call(context: EditorContext, method: string, route: string, body?: unknown): Promise<Response> {
  const headers = new Headers({ host: '127.0.0.1:4321' })
  if (body !== undefined) headers.set('content-type', 'application/json')
  const request = new Request(`http://127.0.0.1:4321${API_PREFIX}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const response = await handleEditorRequest(request, context, { remoteAddress: '127.0.0.1' })
  if (!response) throw new Error('not an API route')
  return response
}

const data = async <T = Record<string, unknown>>(response: Response): Promise<T> => (await response.json()) as T
const stored = (context: EditorContext, key: string) => JSON.parse(fs.readFileSync(path.join(context.contentDir, key), 'utf8'))
const exists = (context: EditorContext, key: string) => fs.existsSync(path.join(context.contentDir, key))

describe('the editor API in another locale', () => {
  it("draws the site preview's header with the page in each language, for the switcher", async () => {
    const context = seed()
    context.alternatesAt = alternatesAt({ sections: sectionRegistry, site: siteDefinition, types, locales }, context.store)
    const seen: unknown[] = []
    const renderSitePreview = async (_site: unknown, _pathname: string, alternates?: unknown) => {
      seen.push(alternates)
      return { header: '', footer: '' }
    }
    const site = await data(await call(context, 'GET', '/site'))
    const headers = new Headers({ host: '127.0.0.1:4321', 'content-type': 'application/json' })
    const request = new Request(`http://127.0.0.1:4321${API_PREFIX}/preview/site`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ site, pathname: '/about' }),
    })
    const response = await handleEditorRequest(request, context, { remoteAddress: '127.0.0.1', renderSitePreview })
    expect(response?.status).toBe(200)
    expect(seen[0]).toEqual([
      { locale: 'en', path: '/about/', linked: true, current: true, default: true },
      { locale: 'de', path: '/de/', linked: false, current: false, default: false },
    ])
  })

  it('refuses a locale the site does not have, and a site without locales takes none', async () => {
    expect((await call(seed(), 'GET', '/pages?locale=fr')).status).toBe(400)
    expect((await call(seed(false), 'GET', '/pages?locale=de')).status).toBe(400)
  })

  it('lists and opens the pages of the language, with their addresses', async () => {
    const context = seed()
    const { pages } = await data<{ pages: { slug: string; path?: string }[] }>(await call(context, 'GET', '/pages?locale=de'))
    expect(pages.map((item) => [item.slug, item.path])).toEqual([
      ['index', '/de'],
      ['nur-de', '/de/nur-de'],
    ])
    const plain = await data<{ pages: { slug: string; path?: string }[] }>(await call(context, 'GET', '/pages'))
    expect(plain.pages.every((item) => item.path === undefined)).toBe(true)
    const opened = await data(await call(context, 'GET', `/document?locale=de&path=${encodeURIComponent('/de/nur-de')}`))
    expect(opened).toMatchObject({ type: 'pages', kind: 'entry', slug: 'nur-de' })
    expect(await data(await call(context, 'GET', '/document?locale=de&path=%2Fde'))).toMatchObject({ slug: 'index' })
  })

  it('gives the type paths of the language', async () => {
    const { types: described } = await data<{ types: { id: string; path: string; listing?: { path: string } }[] }>(
      await call(seed(), 'GET', '/types?locale=de'),
    )
    const blog = described.find((type) => type.id === 'blog')
    expect(blog?.path).toBe('/de/blog/{slug}')
    expect(blog?.listing?.path).toBe('/de/blog')
  })

  it('creates and saves pages in the language folder only', async () => {
    const context = seed()
    expect((await call(context, 'POST', '/pages?locale=de', { slug: 'kontakt', title: 'Kontakt' })).status).toBe(201)
    expect(exists(context, 'de/pages/kontakt.json')).toBe(true)
    expect(exists(context, 'pages/kontakt.json')).toBe(false)
    const document = stored(context, 'de/pages/kontakt.json')
    const saved = await call(context, 'POST', '/save?locale=de', {
      page: { from: 'kontakt', document: { ...document, title: 'Kontakt!' } },
    })
    expect(saved.status).toBe(200)
    expect(stored(context, 'de/pages/kontakt.json').title).toBe('Kontakt!')
  })

  it("keeps a default page off a locale's address", async () => {
    const response = await call(seed(), 'POST', '/pages', { slug: 'de', title: 'De' })
    expect(response.status).toBe(409)
    expect((await data(response)).message).toContain('where the de language starts')
  })
})

describe('site settings per locale', () => {
  it('reads the default settings with the overrides laid over them', async () => {
    const context = seed()
    write(context, 'site.de.json', { footer: { text: 'Fußzeile' } })
    const site = await data<{ lang: string; footer: { text: string }; name: string }>(await call(context, 'GET', '/site?locale=de'))
    expect(site).toMatchObject({ lang: 'de', name: 'Demo', footer: { text: 'Fußzeile' } })
  })

  it('writes only the texts that differ, and no file when nothing does', async () => {
    const context = seed()
    const site = await data<Record<string, unknown>>(await call(context, 'GET', '/site?locale=de'))
    const footer = site.footer as Record<string, unknown>
    const saved = await call(context, 'POST', '/save?locale=de', { site: { ...site, footer: { ...footer, text: 'Fußzeile' } } })
    expect(saved.status).toBe(200)
    expect(stored(context, 'site.de.json')).toEqual({ footer: { text: 'Fußzeile' } })
    expect(stored(context, 'site.json').footer.text).toBe('Footer')
    // Back to the default's text: the overrides are gone.
    expect((await call(context, 'PUT', '/site?locale=de', site)).status).toBe(200)
    expect(exists(context, 'site.de.json')).toBe(false)
  })

  it('refuses a change to a setting every language shares', async () => {
    const context = seed()
    const site = await data<Record<string, unknown>>(await call(context, 'GET', '/site?locale=de'))
    const response = await call(context, 'PUT', '/site?locale=de', { ...site, theme: { mode: 'dark', motion: true } })
    expect(response.status).toBe(400)
    expect(JSON.stringify(await data(response))).toContain('theme is the same in every language')
    expect(exists(context, 'site.de.json')).toBe(false)
  })

  it('holds lang to the default locale, and keeps the switcher off unless it is on', async () => {
    const context = seed()
    const site = await data<Record<string, unknown>>(await call(context, 'GET', '/site'))
    expect((await call(context, 'PUT', '/site', { ...site, lang: 'de' })).status).toBe(400)
    expect((await call(context, 'PUT', '/site', { ...site, languageSwitcher: false })).status).toBe(200)
    expect(stored(context, 'site.json').languageSwitcher).toBeUndefined()
    expect((await call(context, 'PUT', '/site', { ...site, languageSwitcher: true })).status).toBe(200)
    expect(stored(context, 'site.json').languageSwitcher).toBe(true)
  })

  it('tells the editor the locales, drops the lang control, and has no site controls in another language', async () => {
    const context = seed()
    const schema = await data<{ locales: unknown; siteOptions: { name: string }[] }>(await call(context, 'GET', '/schema'))
    expect(schema.locales).toEqual({ default: 'en', list: ['en', 'de'], current: 'en' })
    const names = schema.siteOptions.map((option) => option.name)
    expect(names).not.toContain('lang')
    expect(names).toContain('languageSwitcher')
    const there = await data<{ locales: { current: string }; siteOptions: unknown[] }>(await call(context, 'GET', '/schema?locale=de'))
    expect(there.locales.current).toBe('de')
    expect(there.siteOptions).toEqual([])
    const plain = await data<{ locales?: unknown; siteOptions: { name: string }[] }>(await call(seed(false), 'GET', '/schema'))
    expect(plain.locales).toBeUndefined()
    expect(plain.siteOptions.map((option) => option.name)).toContain('lang')
  })
})

describe('translations', () => {
  it('adds a translation as a draft in the other language and links the two', async () => {
    const context = seed()
    const response = await call(context, 'POST', '/translations', { slug: 'about', locale: 'de', newSlug: 'uber-uns', title: 'Über uns' })
    expect(response.status).toBe(201)
    expect(await data(response)).toMatchObject({ locale: 'de', slug: 'uber-uns', key: 'about', path: '/de/uber-uns' })
    expect(stored(context, 'de/pages/uber-uns.json')).toMatchObject({
      slug: 'uber-uns',
      title: 'Über uns',
      status: 'draft',
      translation: 'about',
    })
    expect(stored(context, 'pages/about.json').translation).toBe('about')
    expect((await call(context, 'POST', '/translations', { slug: 'about', locale: 'de', newSlug: 'noch-einmal' })).status).toBe(409)
  })

  it('lists the page in every language, with what it could link to', async () => {
    const context = seed()
    await call(context, 'POST', '/translations', { slug: 'about', locale: 'de', newSlug: 'uber-uns' })
    const info = await data<{ key: string; locales: unknown[]; candidates: Record<string, { slug: string }[]> }>(
      await call(context, 'GET', '/translations?type=pages&slug=about'),
    )
    expect(info.key).toBe('about')
    expect(info.locales).toEqual([
      { locale: 'en', current: true, linked: true, slug: 'about', title: 'About', path: '/about', draft: false },
      { locale: 'de', current: false, linked: true, slug: 'uber-uns', title: 'About', path: '/de/uber-uns', draft: true },
    ])
    expect(info.candidates.de?.map((item) => item.slug)).toEqual(['nur-de'])
    const fromDe = await data<{ locales: { locale: string; slug: string | null }[] }>(
      await call(context, 'GET', '/translations?locale=de&type=pages&slug=uber-uns'),
    )
    expect(fromDe.locales.map((row) => [row.locale, row.slug])).toEqual([
      ['en', 'about'],
      ['de', 'uber-uns'],
    ])
  })

  it('links a page to one that exists in the other language, and unlinks it', async () => {
    const context = seed()
    const linked = await call(context, 'POST', '/translations/link', { slug: 'about', locale: 'de', other: 'nur-de' })
    expect(linked.status).toBe(200)
    expect(stored(context, 'pages/about.json').translation).toBe('about')
    expect(stored(context, 'de/pages/nur-de.json').translation).toBe('about')
    expect((await call(context, 'POST', '/translations/unlink?locale=de', { slug: 'nur-de' })).status).toBe(200)
    expect(stored(context, 'de/pages/nur-de.json').translation).toBeUndefined()
    expect(stored(context, 'pages/about.json').translation).toBe('about')
  })

  it('refuses to link two pages of one language to the same page', async () => {
    const context = seed()
    write(context, 'de/pages/zweite.json', page('zweite', 'Zweite'))
    await call(context, 'POST', '/translations/link', { slug: 'about', locale: 'de', other: 'nur-de' })
    const again = await call(context, 'POST', '/translations/link', { slug: 'about', locale: 'de', other: 'zweite' })
    expect(again.status).toBe(409)
  })

  it('refuses to copy a single whose required fields were never filled in, writing nothing', async () => {
    const context = seed()
    const withTeam = { ...types, team: single({ path: '/team', label: 'Team', fields: z.object({ since: z.iso.date() }) }) }
    context.types = resolveTypes({ types: withTeam, sections: sectionRegistry }, context.pageRules)
    context.locales = resolveLocales({ locales, types: withTeam })
    const refused = await call(context, 'POST', '/translations', { type: 'team', slug: 'team', locale: 'de' })
    expect(refused.status).toBe(400)
    expect((await data<{ issues: { path: string }[] }>(refused)).issues.map((issue) => issue.path)).toEqual(['fields.since'])
    expect(exists(context, 'de/singles/team.json')).toBe(false)

    write(context, 'singles/team.json', page('team', 'Team', { fields: { since: '2020-01-01' } }))
    expect((await call(context, 'POST', '/translations', { type: 'team', slug: 'team', locale: 'de' })).status).toBe(201)
    expect(stored(context, 'de/singles/team.json')).toMatchObject({ slug: 'team', fields: { since: '2020-01-01' } })
  })

  it('copies the home page by file, as a draft, once', async () => {
    const context = seed()
    fs.rmSync(path.join(context.contentDir, 'de/pages/index.json'))
    const response = await call(context, 'POST', '/translations', { slug: 'index', locale: 'de' })
    expect(response.status).toBe(201)
    expect(await data(response)).toMatchObject({ path: '/de' })
    expect(stored(context, 'de/pages/index.json')).toMatchObject({ slug: 'index', status: 'draft' })
    expect(stored(context, 'de/pages/index.json').translation).toBeUndefined()
    expect((await call(context, 'POST', '/translations', { slug: 'index', locale: 'de' })).status).toBe(409)
  })

  it('translates an entry of a type into its folder in the other language', async () => {
    const context = seed()
    write(context, 'blog/hello.json', { ...page('hello', 'Hello'), fields: { date: '2026-11-30' } })
    const response = await call(context, 'POST', '/translations', { type: 'blog', slug: 'hello', locale: 'de', newSlug: 'hallo' })
    expect(response.status).toBe(201)
    expect(await data(response)).toMatchObject({ path: '/de/blog/hallo' })
    expect(stored(context, 'de/blog/hallo.json')).toMatchObject({ translation: 'hello', fields: { date: '2026-11-30' } })
  })

  it('starts a translation as a draft the way its type stores one, so publishing it needs one change', async () => {
    const context = seed()
    const own = { ...types, blog: multi({ fields: z.object({ date: z.iso.date(), draft: z.boolean().default(false) }), listing: {} }) }
    context.types = resolveTypes({ types: own, sections: sectionRegistry }, context.pageRules)
    context.locales = resolveLocales({ locales, types: own })
    write(context, 'blog/hello.json', { ...page('hello', 'Hello'), fields: { date: '2026-11-30', draft: false } })
    const response = await call(context, 'POST', '/translations', { type: 'blog', slug: 'hello', locale: 'de', newSlug: 'hallo' })
    expect(response.status).toBe(201)
    const copy = stored(context, 'de/blog/hallo.json')
    expect(copy).toMatchObject({ translation: 'hello', fields: { date: '2026-11-30', draft: true } })
    expect(copy).not.toHaveProperty('status')
    const listed = async () =>
      (await data<{ entries: { slug: string; draft?: boolean }[] }>(await call(context, 'GET', '/types/blog/entries?locale=de'))).entries
    expect(await listed()).toMatchObject([{ slug: 'hallo', draft: true }])
    // The one switch the type has is all it takes: no second mark is left to keep it out of the build.
    const route = '/types/blog/entries/hallo?locale=de'
    const opened = await data<{ fields: object }>(await call(context, 'GET', route))
    const saved = await call(context, 'PUT', route, { ...opened, fields: { ...opened.fields, draft: false } })
    expect(saved.status).toBe(200)
    expect(isDraft(stored(context, 'de/blog/hallo.json'))).toBe(false)
    expect((await listed())[0]).not.toHaveProperty('draft')
  })

  it('gives a new translation of the 404 page no status: it has none to change later', async () => {
    const context = seed()
    expect((await call(context, 'POST', '/translations', { slug: '404', locale: 'de' })).status).toBe(201)
    expect(stored(context, 'de/pages/404.json')).not.toHaveProperty('status')
  })

  it('lists each single with its translations, and in another language whether it is published there', async () => {
    const context = seed()
    const withSingles = {
      ...types,
      team: single({ path: '/team', label: 'Team' }),
      prices: single({ path: '/prices' }),
      press: single({ path: '/press', label: 'Press' }),
    }
    context.types = resolveTypes({ types: withSingles, sections: sectionRegistry }, context.pageRules)
    context.locales = resolveLocales({ locales, types: withSingles })
    write(context, 'singles/team.json', page('team', 'Our team'))
    write(context, 'singles/prices.json', page('prices', 'Prices'))
    expect((await call(context, 'POST', '/translations', { type: 'team', locale: 'de', title: 'Das Team' })).status).toBe(201)
    write(context, 'de/singles/prices.json', page('prices', 'Preise'))
    const singles = async (query = '') => (await data<{ singles?: unknown }>(await call(context, 'GET', `/pages${query}`))).singles
    // In the site's own language a single is always published, written or not.
    expect(await singles()).toEqual({
      team: { translations: { de: 'Das Team' } },
      prices: { translations: { de: 'Preise' } },
      press: { translations: { de: null } },
    })
    expect(await singles('?locale=de')).toEqual({
      team: { draft: true, translations: { en: 'Our team' } },
      prices: { translations: { en: 'Prices' } },
      press: { missing: true, translations: { en: null } },
    })
    // A file that cannot be read is there all the same, so it is neither missing nor untranslated.
    fs.writeFileSync(path.join(context.contentDir, 'de/singles/press.json'), '{')
    expect(await singles()).toMatchObject({ press: { translations: { de: 'Press' } } })
    expect(await singles('?locale=de')).toMatchObject({ press: { translations: { en: null } } })
    expect(((await singles('?locale=de')) as Record<string, object>).press).not.toHaveProperty('missing')
  })

  it('lists each page and entry with its translation in every other language, for the lists', async () => {
    const context = seed()
    await call(context, 'POST', '/translations/link', { slug: 'about', locale: 'de', other: 'nur-de' })
    const { pages } = await data<{ pages: { slug: string; translations?: Record<string, string | null> }[] }>(
      await call(context, 'GET', '/pages'),
    )
    const of = (slug: string) => pages.find((item) => item.slug === slug)?.translations
    expect(of('about')).toEqual({ de: 'Nur Deutsch' })
    // The home page is the home page in every language, without a key.
    expect(of('index')).toEqual({ de: expect.any(String) })
    const german = await data<{ pages: { slug: string; translations?: Record<string, string | null> }[] }>(
      await call(context, 'GET', '/pages?locale=de'),
    )
    expect(german.pages.find((item) => item.slug === 'nur-de')?.translations).toEqual({ en: 'About' })
    write(context, 'blog/hello.json', { ...page('hello', 'Hello'), fields: { date: '2026-11-30' } })
    const { entries } = await data<{ entries: { slug: string; translations?: Record<string, string | null> }[] }>(
      await call(context, 'GET', '/types/blog/entries'),
    )
    expect(entries.find((item) => item.slug === 'hello')?.translations).toEqual({ de: null })
    const single = await data<{ pages: object[] }>(await call(seed(false), 'GET', '/pages'))
    expect(single.pages[0]).not.toHaveProperty('translations')
  })

  it('opens and links entries at the addresses their language gives them', async () => {
    const context = seed()
    const translated = {
      blog: multi({ fields: z.object({ date: z.iso.date() }), listing: {}, locales: { de: { path: '/beitraege/{slug}' } } }),
    }
    const rules = { rename: true, delete: true }
    const local: EditorContext = {
      ...context,
      types: resolveTypes({ types: translated, sections: sectionRegistry }, rules),
      typesIn: (code) => resolveTypesIn({ types: translated, sections: sectionRegistry }, code, rules),
    }
    write(local, 'blog/hello.json', { ...page('hello', 'Hello'), fields: { date: '2026-11-30' } })
    const created = await call(local, 'POST', '/translations', { type: 'blog', slug: 'hello', locale: 'de', newSlug: 'hallo' })
    expect(await data(created)).toMatchObject({ path: '/de/beitraege/hallo' })
    const opened = await call(local, 'GET', `/document?locale=de&path=${encodeURIComponent('/de/beitraege/hallo')}`)
    expect(await data(opened)).toMatchObject({ type: 'blog', kind: 'entry', slug: 'hallo' })
    expect((await call(local, 'GET', `/document?locale=de&path=${encodeURIComponent('/de/blog/hallo')}`)).status).toBe(404)
    const info = await data<{ locales: { locale: string; path: string | null }[] }>(
      await call(local, 'GET', '/translations?type=blog&slug=hello'),
    )
    expect(info.locales.map((row) => [row.locale, row.path])).toEqual([
      ['en', '/blog/hello'],
      ['de', '/de/beitraege/hallo'],
    ])
    const { entries } = await data<{ entries: { path: string }[] }>(await call(local, 'GET', '/types/blog/entries?locale=de'))
    expect(entries[0]?.path).toBe('/de/beitraege/hallo')
  })

  it('has no translations on a site in one language', async () => {
    expect((await call(seed(false), 'GET', '/translations?slug=about')).status).toBe(404)
  })
})

describe('images in every language', () => {
  it('counts an image that only a page of another language uses', async () => {
    const context = seed()
    const file = path.join(context.uploadsDir, 'only-de.png')
    fs.mkdirSync(context.uploadsDir, { recursive: true })
    fs.writeFileSync(
      file,
      Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
    )
    const bild = page('bild', 'Bild')
    ;(bild.sections[0] as { props: Record<string, unknown> }).props.image = { src: 'src/assets/uploads/only-de.png', alt: '' }
    write(context, 'de/pages/bild.json', bild)
    const { images } = await data<{ images: { filename: string; usages: string[] }[] }>(await call(context, 'GET', '/images?usage=1'))
    expect(images.find((image) => image.filename === 'only-de.png')?.usages).toEqual([expect.stringContaining('(de)')])
    expect((await call(context, 'DELETE', '/images/only-de.png')).status).toBe(409)
    expect(fs.existsSync(file)).toBe(true)
  })
})
