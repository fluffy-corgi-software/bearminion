import path from 'node:path'
import type { Browser, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchBrowser, openClean, startDevServer, type DevServer } from './dev-server'
import { copyStarter, type StarterCopy } from './site-copy'

/*
 * The editor's language picker and Translations card in a browser, on a copy of the starter in English and German.
 * What the API does underneath is covered by locales-dev.test.ts, which needs no browser.
 */

const port = 4483
const origin = `http://127.0.0.1:${port}`
let site: StarterCopy
let server: DevServer | undefined
let browser: Browser

beforeAll(async () => {
  site = copyStarter({
    label: 'locales-ui',
    imports: "import { defineLocales } from 'bearminion'",
    model: "  locales: defineLocales({ default: 'en', list: ['en', 'de'] }),",
  })
  site.writeJson('content/site.json', { ...site.readJson('content/site.json'), lang: 'en' })
  const about = site.readJson('content/pages/about.json')
  site.writeJson('content/pages/about.json', { ...about, translation: 'about' })
  site.writeJson('content/de/pages/index.json', { ...site.readJson('content/pages/index.json'), title: 'Start' })
  site.writeJson('content/de/pages/uber-uns.json', { ...about, slug: 'uber-uns', title: 'Über uns', translation: 'about' })
  site.writeJson('content/de/pages/nur-deutsch.json', { ...about, slug: 'nur-deutsch', title: 'Nur Deutsch' })
  server = await startDevServer({
    port,
    root: site.root,
    contentDir: path.join(site.root, 'content'),
    uploadsDir: path.join(site.root, 'src/assets/uploads'),
  })
  browser = await launchBrowser()
}, 120_000)

afterAll(async () => {
  await browser?.close()
  server?.stop()
  site?.remove()
})

const nav = (page: Page) => page.getByRole('navigation', { name: 'Editor' })

async function pageTab(page: Page) {
  await page.getByRole('tab', { name: 'Page', exact: true }).click()
  return page.locator('[data-translations]')
}

describe('locales in the editor UI', () => {
  it('switches the language to the translation of the open page', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/about')
    const picker = page.getByRole('button', { name: 'Language: English' })
    expect(await picker.textContent()).toBe('EN')
    await picker.click()
    const menu = page.getByRole('menu', { name: 'Language' })
    expect(await menu.getByRole('menuitemradio', { name: 'English' }).getAttribute('aria-checked')).toBe('true')
    // Escape closes the list, not the page, and the keyboard picks from it.
    await page.keyboard.press('Escape')
    expect(await menu.count()).toBe(0)
    expect(await picker.evaluate((node) => (node.getRootNode() as ShadowRoot).activeElement === node)).toBe(true)
    await page.keyboard.press('Enter')
    await menu.waitFor()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await page.waitForURL(`${origin}/de/uber-uns`)
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
    await page.getByRole('button', { name: 'Language: Deutsch' }).waitFor()
    // Beside the navigation on a listing too, where the bar holds nothing else.
    await page.getByRole('navigation', { name: 'Editor' }).getByRole('button', { name: 'Pages', exact: true }).click()
    const [nav, cell] = await Promise.all([
      page.getByRole('navigation', { name: 'Editor' }).boundingBox(),
      page.getByRole('button', { name: 'Language: Deutsch' }).boundingBox(),
    ])
    expect(cell?.x).toBe((nav?.x ?? 0) + (nav?.width ?? 0))
    expect(await page.getByRole('button', { name: 'Language: Deutsch' }).textContent()).toBe('DEDeutsch')
    await page.close()
  }, 60_000)

  it('shows the translations of the open page, and links an untranslated one', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/de/uber-uns')
    const card = await pageTab(page)
    await expect.poll(async () => card.locator('[data-locale="en"]').textContent()).toContain('About')

    await openClean(page, origin, '/de/nur-deutsch')
    const missing = (await pageTab(page)).locator('[data-locale="en"]')
    await expect.poll(async () => missing.textContent()).toContain('Not translated')
    // About is linked to Über uns already, so only the other English pages are offered.
    const link = missing.getByRole('combobox', { name: 'Link to a page in English' })
    await link.selectOption('preview')
    // The two now share a key: the open page's slug, since neither had one.
    await expect.poll(() => site.readJson('content/de/pages/nur-deutsch.json').translation).toBe('nur-deutsch')
    expect(site.readJson('content/pages/preview.json').translation).toBe('nur-deutsch')
    // The English row now has an Unlink of its own, which unlinks the English page.
    await missing.getByRole('button', { name: /^Unlink / }).click()
    await expect.poll(() => site.readJson('content/pages/preview.json').translation).toBeUndefined()
    expect(site.readJson('content/de/pages/nur-deutsch.json').translation).toBe('nur-deutsch')
    await page.close()
  }, 60_000)

  it('says in the pages list which pages are translated into each other language', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/about')
    await nav(page).getByRole('button', { name: 'Pages', exact: true }).click()
    const list = page.locator('.bm-listing').first()
    await expect.poll(() => list.getByRole('columnheader', { name: 'Translations' }).count()).toBe(1)
    const about = list.locator('tr', { hasText: 'About' }).locator('[data-translations-cell] [data-locale="de"]')
    await expect.poll(() => about.getAttribute('title')).toBe('Deutsch: Über uns')
    const preview = list.locator('tr', { hasText: 'Preview' }).locator('[data-translations-cell] [data-locale="de"]')
    expect(await preview.textContent()).toBe('None')
    await page.close()
  }, 60_000)

  it('adds a translation as a draft and opens it', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    // The home page pairs by file: German already has one, so its row links to it.
    const card = await pageTab(page)
    await expect.poll(async () => card.locator('[data-locale="de"]').textContent()).toContain('Start')
    await page.close()

    // A copy of About without its translation key: Contact starts untranslated.
    const { translation: _key, ...about } = site.readJson('content/pages/about.json')
    site.writeJson('content/pages/contact.json', { ...about, slug: 'contact', title: 'Contact' })
    const next = await browser.newPage()
    await openClean(next, origin, '/contact')
    const row = (await pageTab(next)).locator('[data-locale="de"]')
    await row.getByRole('button', { name: 'Add translation' }).click()
    const form = next.locator('[data-add-translation="de"]')
    await form.getByRole('textbox', { name: 'Title' }).fill('Kontakt')
    await form.getByRole('button', { name: 'Create draft' }).click()
    await next.waitForURL(`${origin}/de/kontakt`)
    expect(site.readJson('content/de/pages/kontakt.json')).toMatchObject({ status: 'draft', title: 'Kontakt' })
    await next.close()
  }, 60_000)
})
