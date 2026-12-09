import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/*
 * The starter built in two languages (plus a third with no content yet): a copy of templates/default with
 * `locales` in its content model, German pages in content/de/, and the language switcher on or off.
 */

const template = path.resolve(import.meta.dirname, '../../templates/default')
let root = ''

const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')) as Record<string, unknown>
const writeJson = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), `${JSON.stringify(value, null, 2)}\n`)
}
const html = (file: string) => fs.readFileSync(path.join(root, 'dist', file), 'utf8')
const hreflang = (file: string) =>
  [...html(file).matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`)

function productionEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'production' }
  for (const name of ['DEV', 'PROD', 'MODE', 'SSR', 'BASE_URL', 'VITEST', 'VITEST_MODE', 'VITEST_POOL_ID', 'VITEST_WORKER_ID', 'TEST'])
    delete env[name]
  return env
}

function build(): void {
  fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true })
  execFileSync(process.execPath, [path.join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'], {
    cwd: root,
    stdio: 'pipe',
    // A production build: vitest's own variables (NODE_ENV=test, DEV, MODE…) would make Astro build as dev, with drafts.
    env: productionEnv(),
  })
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-locales-'))
  fs.cpSync(template, root, { recursive: true, filter: (source) => !/[/\\](node_modules|dist|\.astro)$/.test(source) })
  fs.symlinkSync(path.join(template, 'node_modules'), path.join(root, 'node_modules'), 'dir')

  const model = path.join(root, 'src/lib/content-model.ts')
  const source = fs
    .readFileSync(model, 'utf8')
    .replace("import { defineTheme } from 'bearminion'", "import { defineLocales, defineTheme } from 'bearminion'")
    .replace('  schemaVersion: 3,', "  locales: defineLocales({ default: 'en', list: ['en', 'de', 'fr'] }),\n  schemaVersion: 3,")
  fs.writeFileSync(model, source)

  writeJson('content/site.json', { ...readJson('content/site.json'), lang: 'en', languageSwitcher: true })
  writeJson('content/site.de.json', { name: 'BärMinion', seo: { description: 'Auf Deutsch.' } })
  const about = readJson('content/pages/about.json')
  writeJson('content/pages/about.json', { ...about, translation: 'about' })
  writeJson('content/de/pages/index.json', { ...readJson('content/pages/index.json'), title: 'Start' })
  writeJson('content/de/pages/uber-uns.json', { ...about, slug: 'uber-uns', title: 'Über uns', translation: 'about' })
  writeJson('content/de/pages/nur-deutsch.json', { ...about, slug: 'nur-deutsch', title: 'Nur Deutsch' })
  writeJson('content/de/pages/entwurf.json', { ...about, slug: 'entwurf', title: 'Entwurf', status: 'draft' })
  writeJson('src/i18n/de.json', { skipToContent: 'Zum Inhalt springen' })
  build()
}, 180_000)

afterAll(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true })
})

describe('a starter site in two languages', () => {
  it('builds every published page of each language at its address, and no draft or empty language', () => {
    for (const file of ['index.html', 'about/index.html', 'de/index.html', 'de/uber-uns/index.html', 'de/nur-deutsch/index.html']) {
      expect(fs.existsSync(path.join(root, 'dist', file)), file).toBe(true)
    }
    expect(fs.existsSync(path.join(root, 'dist/de/entwurf')), 'draft').toBe(false)
    expect(fs.existsSync(path.join(root, 'dist/fr')), 'fr').toBe(false)
    expect(fs.existsSync(path.join(root, 'dist/de/404')), 'de 404').toBe(false)
  })

  it('draws each language in its own language with its own site settings and theme texts', () => {
    expect(html('de/uber-uns/index.html')).toContain('<html lang="de"')
    expect(html('de/uber-uns/index.html')).toContain('Zum Inhalt springen')
    // site.de.json renames the site; the page's own description wins over the site's, as in every language.
    expect(html('de/uber-uns/index.html')).toContain('aria-label="BärMinion home"')
    expect(html('about/index.html')).toContain('aria-label="BearMinion home"')
    expect(html('about/index.html')).toContain('<html lang="en"')
    expect(html('about/index.html')).toContain('Skip to content')
  })

  it('links translations with hreflang and x-default, and leaves a page without one alone', () => {
    const expected = ['en https://example.com/about/', 'de https://example.com/de/uber-uns/', 'x-default https://example.com/about/']
    expect(hreflang('about/index.html')).toEqual(expected)
    expect(hreflang('de/uber-uns/index.html')).toEqual(expected)
    expect(hreflang('de/nur-deutsch/index.html')).toEqual([])
  })

  it("points the switcher at the translation, or at the other language's home page", () => {
    expect(html('about/index.html')).toMatch(/href="\/de\/uber-uns\/" hreflang="de"/)
    expect(html('de/nur-deutsch/index.html')).toMatch(/href="\/" hreflang="en"/)
    // French has no published home page yet, so it is not offered.
    expect(html('index.html')).not.toMatch(/hreflang="fr"/)
  })

  it('lists the alternates in the sitemap', () => {
    const sitemap = html('sitemap-0.xml')
    expect(sitemap).toContain(
      '<loc>https://example.com/de/uber-uns/</loc><xhtml:link rel="alternate" hreflang="en" href="https://example.com/about/"/>',
    )
    expect(sitemap).toContain('<loc>https://example.com/de/nur-deutsch/</loc></url>')
  })

  it('hides only the switcher when the setting is off: the pages and hreflang stay', () => {
    const { languageSwitcher: _on, ...site } = readJson('content/site.json')
    writeJson('content/site.json', site)
    build()
    expect(html('index.html')).not.toContain('data-language-switcher')
    expect(html('de/uber-uns/index.html')).not.toContain('data-language-switcher')
    expect(fs.existsSync(path.join(root, 'dist/de/uber-uns/index.html'))).toBe(true)
    expect(hreflang('about/index.html')).toHaveLength(3)
  }, 180_000)
})
