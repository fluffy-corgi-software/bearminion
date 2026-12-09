import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startDevServer, type DevServer } from './dev-server'
import { copyStarter, type StarterCopy } from './site-copy'

/*
 * Locales end to end, without a browser: `astro dev` on a copy of the starter in English and German, the editor API
 * adding, linking and unlinking translations as the editor's Translations card does, and the pages the dev server
 * draws with the language switcher off and on.
 */

const port = 4482
const origin = `http://127.0.0.1:${port}`
let site: StarterCopy
let server: DevServer | undefined

const api = async (method: string, route: string, body?: unknown) => {
  const response = await fetch(`${origin}/__bearminion/api${route}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: (await response.json().catch(() => null)) as Record<string, unknown> }
}
/** The page once the dev server's collections have caught up with the files and `test` holds. */
async function until(pathname: string, test: (text: string, status: number) => boolean, label: string): Promise<string> {
  let last = { status: 0, text: '' }
  const started = Date.now()
  while (Date.now() - started < 20_000) {
    const response = await fetch(`${origin}${pathname}`)
    last = { status: response.status, text: await response.text() }
    if (test(last.text, last.status)) return last.text
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error(`${label}: ${pathname} answered ${last.status}\n${server?.logs().slice(-2000) ?? ''}`)
}
const switcherLinks = (text: string) =>
  [...text.matchAll(/data-language-switcher[\s\S]*?<\/nav>/g)][0]?.[0].match(/href="[^"]+" hreflang="[a-z-]+"/g) ?? []

beforeAll(async () => {
  site = copyStarter({
    label: 'locales-dev',
    imports: "import { defineLocales } from 'bearminion'",
    model: "  locales: defineLocales({ default: 'en', list: ['en', 'de'] }),",
  })
  site.writeJson('content/site.json', { ...site.readJson('content/site.json'), lang: 'en' })
  server = await startDevServer({
    port,
    root: site.root,
    contentDir: path.join(site.root, 'content'),
    uploadsDir: path.join(site.root, 'src/assets/uploads'),
  })
}, 60_000)

afterAll(() => {
  server?.stop()
  site?.remove()
})

describe('locales in the editor', () => {
  it('tells the editor the languages', async () => {
    const { body } = await api('GET', '/schema?locale=de')
    expect(body.locales).toEqual({ default: 'en', list: ['en', 'de'], current: 'de' })
  })

  it('adds the German home page and a translation of About, as drafts the dev server shows', async () => {
    expect((await api('POST', '/translations', { slug: 'index', locale: 'de' })).status).toBe(201)
    const about = await api('POST', '/translations', { slug: 'about', locale: 'de', newSlug: 'uber-uns', title: 'Über uns' })
    expect(about.status).toBe(201)
    expect(about.body.path).toBe('/de/uber-uns')
    expect(site.readJson('content/de/pages/uber-uns.json')).toMatchObject({ status: 'draft', translation: 'about' })
    const page = await until('/de/uber-uns', (_, status) => status === 200, 'German page')
    expect(page).toContain('<html lang="de"')
    // The editor runs there too: the overlay is injected on every page in dev.
    expect(page).toContain('astro:scripts/page.js')
  })

  it('opens the German page as a document of the German pages', async () => {
    const { body } = await api('GET', `/document?locale=de&path=${encodeURIComponent('/de/uber-uns')}`)
    expect(body).toMatchObject({ type: 'pages', kind: 'entry', slug: 'uber-uns' })
  })

  it('publishes the German page through a save in German', async () => {
    const { status: _status, ...document } = site.readJson('content/de/pages/uber-uns.json')
    expect((await api('POST', '/save?locale=de', { page: { from: 'uber-uns', document } })).status).toBe(200)
    expect(site.readJson('content/de/pages/uber-uns.json').status).toBeUndefined()
  })

  it('shows no switcher until the site turns it on, then links the translation', async () => {
    const before = await until('/about', (text) => text.includes('hreflang="de"'), 'hreflang')
    expect(before).not.toContain('data-language-switcher')
    const settings = await api('GET', '/site')
    expect((await api('PUT', '/site', { ...settings.body, languageSwitcher: true })).status).toBe(200)
    const after = await until('/about', (text) => text.includes('data-language-switcher'), 'switcher')
    expect(switcherLinks(after)).toEqual(['href="/about/" hreflang="en"', 'href="/de/uber-uns/" hreflang="de"'])
  })

  it('sends a page that is only in German to the English home page', async () => {
    expect((await api('POST', '/pages?locale=de', { slug: 'nur-deutsch', title: 'Nur Deutsch' })).status).toBe(201)
    const page = await until(
      '/de/nur-deutsch',
      (text, status) => status === 200 && text.includes('data-language-switcher'),
      'German-only page',
    )
    expect(switcherLinks(page)[0]).toBe('href="/" hreflang="en"')
  })

  it('unlinks and links translations as the Translations card does', async () => {
    expect((await api('POST', '/translations/link', { slug: 'about', locale: 'de', other: 'nur-deutsch' })).status).toBe(409)
    expect((await api('POST', '/translations/unlink?locale=de', { slug: 'uber-uns' })).status).toBe(200)
    const linked = await api('POST', '/translations/link', { slug: 'about', locale: 'de', other: 'nur-deutsch' })
    expect(linked.status).toBe(200)
    const about = await until('/about', (text) => text.includes('href="/de/nur-deutsch/" hreflang="de"'), 'relinked')
    expect(about).toContain('href="/de/nur-deutsch/" hreflang="de"')
    const { body } = await api('GET', '/translations?type=pages&slug=about')
    expect((body.locales as { locale: string; slug: string }[]).map((row) => [row.locale, row.slug])).toEqual([
      ['en', 'about'],
      ['de', 'nur-deutsch'],
    ])
  })

  it('keeps German texts in site.de.json and refuses a shared setting there', async () => {
    const german = await api('GET', '/site?locale=de')
    const footer = german.body.footer as Record<string, unknown>
    expect((await api('PUT', '/site?locale=de', { ...german.body, footer: { ...footer, text: 'Über diese Firma.' } })).status).toBe(200)
    expect(site.readJson('content/site.de.json')).toEqual({ footer: { text: 'Über diese Firma.' } })
    await until('/de', (text) => text.includes('Über diese Firma.'), 'German footer')
    const shared = await api('PUT', '/site?locale=de', { ...german.body, theme: { ...(german.body.theme as object), mode: 'dark' } })
    expect(shared.status).toBe(400)
  })
})
