import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { loadContent, loadLocaleSite } from '../src/astro.js'
import { defineTypes, multi, single } from '../src/content-types.js'
import { ContentValidationError } from '../src/errors.js'
import {
  createTranslator,
  defineLocales,
  localeDir,
  localePath,
  localizedKey,
  mergeSiteOverlay,
  resolveLocales,
  siteKey,
  siteOverlayIssues,
  translationClashes,
} from '../src/locales.js'
import { createPageSchema } from '../src/page.js'
import { contentModel, sectionRegistry, siteDefinition } from './starter.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixture = path.join(here, 'fixtures', 'locales')
const starterContent = path.resolve(here, '../../../templates/default/content')
const locales = defineLocales({ default: 'en', list: ['en', 'de', 'fr'] })
const model = { ...contentModel, locales }

const temps: string[] = []
afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

/** A copy of the fixture to change, so each failure is tried on its own. */
function copyFixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-locales-'))
  temps.push(dir)
  fs.cpSync(fixture, dir, { recursive: true })
  return dir
}

const writeJson = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2))
}
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>

describe('defineLocales', () => {
  it('takes any lowercase language tags, the default among them', () => {
    expect(defineLocales({ default: 'pt-br', list: ['pt-br', 'ja', 'de'] })).toEqual({ default: 'pt-br', list: ['pt-br', 'ja', 'de'] })
  })

  it.each([
    [{ default: 'en', list: [] }, 'list must name every locale'],
    [{ default: 'en', list: ['de'] }, 'the default "en" must also be in list'],
    [{ default: 'en', list: ['en', 'EN'] }, '"EN" is not a locale code'],
    [{ default: 'en', list: ['en', 'de', 'de'] }, '"de" is listed twice'],
    [{ default: 'en', list: ['en'], fallback: 'en' }, 'unknown option "fallback"'],
    [{ default: 'english', list: ['english'] }, '"english" is not a locale code'],
  ])('rejects %j', (options, message) => {
    expect(() => defineLocales(options as never)).toThrow(message)
  })
})

describe('resolveLocales', () => {
  it('is null for a site without locales, so nothing changes', () => {
    expect(resolveLocales({ types: undefined })).toBeNull()
  })

  it('puts the default first and lists the others', () => {
    const resolved = resolveLocales({ locales: defineLocales({ default: 'de', list: ['en', 'de'] }) })
    expect(resolved?.list).toEqual(['de', 'en'])
    expect(resolved?.others).toEqual(['en'])
    expect(resolved?.has('en')).toBe(true)
    expect(resolved?.has('fr')).toBe(false)
  })

  it.each([
    [{ de: multi() }, 'the folder of the type "de"'],
    [{ news: multi({ path: '/de/{slug}' }) }, 'the addresses of the type "news"'],
    [{ news: multi({ listing: { slug: 'de' } }) }, 'the listing of the type "news"'],
    [{ about: single({ path: '/de' }) }, 'the single "about"'],
  ])('rejects a locale that clashes with %j', (types, holder) => {
    expect(() => resolveLocales({ types: defineTypes(types), locales: defineLocales({ default: 'en', list: ['en', 'de'] }) })).toThrow(
      holder,
    )
  })

  it('lets the default locale share a name with anything, since it has no folder or prefix', () => {
    expect(resolveLocales({ types: defineTypes({ en: multi() }), locales: defineLocales({ default: 'en', list: ['en'] }) })).not.toBeNull()
  })
})

describe('keys and addresses', () => {
  const resolved = resolveLocales(model)

  it('keep the default where a site without locales has it', () => {
    expect(localizedKey(resolved, 'en', 'pages/about.json')).toBe('pages/about.json')
    expect(localizedKey(null, 'de', 'pages/about.json')).toBe('pages/about.json')
    expect(siteKey(resolved, 'en')).toBe('site.json')
    expect(localePath(resolved, 'en', '/about')).toBe('/about')
    expect(localeDir(resolved, undefined)).toBe('')
  })

  it('move the others one folder and one segment down', () => {
    expect(localizedKey(resolved, 'de', 'pages/uber-uns.json')).toBe('de/pages/uber-uns.json')
    expect(localizedKey(resolved, 'de', 'blog/_listing.json')).toBe('de/blog/_listing.json')
    expect(siteKey(resolved, 'de')).toBe('site.de.json')
    expect(localePath(resolved, 'de', '/uber-uns')).toBe('/de/uber-uns')
    expect(localePath(resolved, 'de', '/')).toBe('/de')
  })

  it('refuse a locale the site does not have', () => {
    expect(() => localizedKey(resolved, 'it', 'pages/a.json')).toThrow('"it" is not one of the site\'s locales: en, de, fr')
  })
})

describe('site overrides', () => {
  it('accept texts and links', () => {
    expect(
      siteOverlayIssues({
        name: 'Firma',
        seo: { description: 'x', titleTemplate: '%s · Firma' },
        header: { links: [] },
        footer: { columns: [], legal: '©' },
        consent: { title: 'Cookies' },
        brandLogo: { alt: 'Firma' },
      }),
    ).toEqual([])
  })

  it('refuse what is one setting for the whole site', () => {
    expect(
      siteOverlayIssues({
        theme: { mode: 'dark' },
        lang: 'de',
        languageSwitcher: true,
        seo: { robots: false },
        header: { variant: 'x' },
      }).map((issue) => issue.path.join('.')),
    ).toEqual(['theme', 'lang', 'languageSwitcher', 'seo.robots', 'header.variant'])
    expect(siteOverlayIssues([])).toHaveLength(1)
  })

  it('merge objects key by key and replace lists', () => {
    expect(
      mergeSiteOverlay(
        { name: 'Co', header: { variant: 'bar', links: [{ label: 'A' }, { label: 'B' }] }, seo: { description: 'en' } },
        { header: { links: [{ label: 'Z' }] }, seo: { description: 'de' } },
      ),
    ).toEqual({ name: 'Co', header: { variant: 'bar', links: [{ label: 'Z' }] }, seo: { description: 'de' } })
  })
})

describe('translation keys', () => {
  it('are optional on a page and look like slugs', () => {
    const schema = createPageSchema(sectionRegistry)
    const page = { slug: 'about', title: 'About', seo: { title: 'About', description: 'About' }, sections: [] }
    expect(schema.safeParse(page).success).toBe(true)
    expect(schema.safeParse({ ...page, translation: 'about-us' }).success).toBe(true)
    expect(schema.safeParse({ ...page, translation: 'About Us' }).success).toBe(false)
  })

  it('name one document per locale', () => {
    expect(
      translationClashes([
        { slug: 'a', translation: 'x' },
        { slug: 'b', translation: 'x' },
        { slug: 'c' },
        { slug: 'd', translation: 'y' },
      ]),
    ).toEqual([{ key: 'x', slugs: ['a', 'b'] }])
  })
})

describe('loadContent with locales', () => {
  it('loads a site without locales exactly as before', () => {
    const content = loadContent(starterContent, contentModel)
    expect(content.localized).toBeUndefined()
    expect(Object.keys(content).sort()).toEqual(['entries', 'listings', 'pages', 'singles', 'site'])
  })

  it('loads the default at the top and each other locale on its own', () => {
    const content = loadContent(fixture, model)
    expect(content.site.name).toBe('Fixture')
    expect(content.pages.map((page) => page.slug)).toEqual(['about', 'index'])
    expect(Object.keys(content.localized ?? {})).toEqual(['de', 'fr'])

    const de = content.localized?.de
    expect(de?.site.name).toBe('Fixture DE')
    expect(de?.site.lang).toBe('de')
    expect(de?.site.seo.description).toBe('Deutsche Beschreibung.')
    // What the overrides leave out comes from site.json.
    expect(de?.site.seo.titleTemplate).toBe('%s · Fixture')
    expect(de?.site.header.links.map((link) => link.href)).toEqual(['/de'])
    expect(de?.pages.map((page) => [page.slug, page.translation])).toEqual([
      ['index', undefined],
      ['nur-deutsch', undefined],
      ['uber-uns', 'about'],
    ])
  })

  it('gives a locale nobody has written for yet the site settings and no pages', () => {
    const fr = loadContent(fixture, model).localized?.fr
    expect(fr?.pages).toEqual([])
    expect(fr?.site.name).toBe('Fixture')
    expect(fr?.site.lang).toBe('fr')
  })

  it('fails when site.json is in another language than the default', () => {
    const dir = copyFixture()
    writeJson(path.join(dir, 'site.json'), { ...readJson(path.join(dir, 'site.json')), lang: 'de' })
    expect(() => loadContent(dir, model)).toThrow('lang is "de" but the default locale is "en"')
  })

  it('takes a site.json without lang as en', () => {
    const dir = copyFixture()
    const { lang: _lang, ...site } = readJson(path.join(dir, 'site.json'))
    writeJson(path.join(dir, 'site.json'), site)
    expect(() => loadContent(dir, model)).not.toThrow()
    expect(() => loadContent(dir, { ...contentModel, locales: defineLocales({ default: 'de', list: ['de'] }) })).toThrow(
      'lang is "en (not set)"',
    )
  })

  it('fails when a page sits where a locale starts', () => {
    const dir = copyFixture()
    writeJson(path.join(dir, 'pages', 'de.json'), {
      ...readJson(path.join(dir, 'pages', 'about.json')),
      slug: 'de',
      translation: undefined,
    })
    expect(() => loadContent(dir, model)).toThrow('the page "de" is at /de, where the locale "de" starts')
  })

  it('fails on a site override of a setting every language shares, naming the file', () => {
    const dir = copyFixture()
    writeJson(path.join(dir, 'site.de.json'), { theme: { mode: 'dark' } })
    try {
      loadContent(dir, model)
      expect.fail('expected the overrides to be refused')
    } catch (error) {
      expect(error).toBeInstanceOf(ContentValidationError)
      expect((error as ContentValidationError).filePath).toBe(path.join(dir, 'site.de.json'))
      expect((error as ContentValidationError).issues[0]?.message).toContain('"theme" is the same for every language')
    }
  })

  it('checks overridden values against the site schema', () => {
    const dir = copyFixture()
    writeJson(path.join(dir, 'site.de.json'), { header: { links: [{ label: 'Start' }] } })
    expect(() => loadLocaleSite(dir, 'de', siteDefinition)).toThrow(ContentValidationError)
  })

  it('fails on two pages of one locale with the same translation key', () => {
    const dir = copyFixture()
    writeJson(path.join(dir, 'de', 'pages', 'nur-deutsch.json'), {
      ...readJson(path.join(dir, 'de', 'pages', 'nur-deutsch.json')),
      translation: 'about',
    })
    expect(() => loadContent(dir, model)).toThrow(ContentValidationError)
  })

  it('fails on a translation key on a home page', () => {
    const dir = copyFixture()
    writeJson(path.join(dir, 'de', 'pages', 'index.json'), {
      ...readJson(path.join(dir, 'de', 'pages', 'index.json')),
      translation: 'home',
    })
    expect(() => loadContent(dir, model)).toThrow(ContentValidationError)
  })

  it('loads the entries of a type per locale', () => {
    const dir = copyFixture()
    const blog = { ...model, types: defineTypes({ blog: multi({ fields: z.object({ date: z.iso.date() }) }) }) }
    const entry = {
      slug: 'hallo',
      title: 'Hallo',
      seo: { title: 'Hallo', description: 'Hallo' },
      sections: [],
      fields: { date: '2026-11-29' },
      translation: 'hello',
    }
    writeJson(path.join(dir, 'de', 'blog', 'hallo.json'), entry)
    const content = loadContent(dir, blog)
    expect(content.entries.blog).toEqual([])
    expect(content.localized?.de?.entries.blog?.map((item) => item.slug)).toEqual(['hallo'])
    writeJson(path.join(dir, 'de', 'blog', 'hallo-2.json'), { ...entry, slug: 'hallo-2' })
    expect(() => loadContent(dir, blog)).toThrow(ContentValidationError)
  })
})

describe('createTranslator', () => {
  const dictionaries = { en: { next: 'Next', page: 'Page {n} of {total}' }, de: { next: 'Weiter' } }

  it('reads the locale, then the fallback, then the key itself, and reports each gap once', () => {
    const missing: string[] = []
    const t = createTranslator({ dictionaries, locale: 'de', fallback: 'en', onMissing: (key, locale) => missing.push(`${locale}:${key}`) })
    expect(t('next')).toBe('Weiter')
    expect(t('page', { n: 2, total: 5 })).toBe('Page 2 of 5')
    expect(t('page', { n: 3 })).toBe('Page 3 of {total}')
    expect(t('nowhere')).toBe('nowhere')
    expect(missing).toEqual(['de:page', 'de:nowhere'])
  })
})
