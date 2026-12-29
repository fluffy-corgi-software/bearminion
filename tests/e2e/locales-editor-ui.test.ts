import fs from 'node:fs'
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
    imports: "import { defineLocales, defineTypes, multi, single } from 'bearminion'\nimport { z } from 'zod'",
    model: [
      "  locales: defineLocales({ default: 'en', list: ['en', 'de'] }),",
      '  types: defineTypes({',
      // The blog `add blog` makes: it keeps an entry's status in a field of its own.
      '    blog: multi({ fields: z.object({ date: z.iso.date(), draft: z.boolean().default(false) }), listing: {} }),',
      "    company: single({ path: '/company' }),",
      '  }),',
    ].join('\n'),
  })
  site.writeJson('content/site.json', { ...site.readJson('content/site.json'), lang: 'en' })
  const about = site.readJson('content/pages/about.json')
  site.writeJson('content/pages/about.json', { ...about, translation: 'about' })
  site.writeJson('content/de/pages/index.json', { ...site.readJson('content/pages/index.json'), title: 'Start' })
  site.writeJson('content/de/pages/uber-uns.json', { ...about, slug: 'uber-uns', title: 'Über uns', translation: 'about' })
  site.writeJson('content/de/pages/nur-deutsch.json', { ...about, slug: 'nur-deutsch', title: 'Nur Deutsch' })
  site.writeJson('content/singles/company.json', { ...about, slug: 'company', title: 'Company' })
  const post = { ...about, fields: { date: '2026-12-01', draft: false } }
  site.writeJson('content/blog/opening.json', { ...post, slug: 'opening', title: 'Opening' })
  // A translation as releases before made it: a status the blog's own field did not change.
  site.writeJson('content/de/blog/premiere.json', { ...post, slug: 'premiere', title: 'Premiere', status: 'draft' })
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

  const shot = async (page: Page, name: string) => {
    if (process.env.BEARMINION_E2E_SHOTS) await page.screenshot({ path: path.join(process.env.BEARMINION_E2E_SHOTS, name) })
  }
  const status = (page: Page, name: 'Published' | 'Draft') =>
    page.getByRole('radiogroup', { name: 'Status' }).getByRole('radio', { name, exact: true })
  /** The two marks a file can have: its `status`, and the blog's own field. */
  const marks = (file: string) => {
    const document = site.readJson(file) as { status?: string; fields?: { draft?: boolean } }
    return [document.status, document.fields?.draft]
  }
  /** The status a list shows for a document, and the bar that changes the ones ticked. */
  const listed = (page: Page, screen: 'Pages' | 'Blog') => {
    const list = page.locator('.bm-listing').first()
    return {
      open: () => nav(page).getByRole('button', { name: screen, exact: true }).click(),
      status: (title: string) =>
        list
          .getByRole('row', { name: `Select ${title}` })
          .locator('.bm-status')
          .innerText(),
      /** What the Translations column says about it in German: the title of the translation there, or that it has none. */
      german: (title: string) =>
        list
          .getByRole('row', { name: `Select ${title}` })
          .locator('[data-translations-cell] [data-locale="de"]')
          .getAttribute('title'),
      act: async (titles: string[], action: 'Publish' | 'Unpublish') => {
        for (const title of titles) await list.getByRole('checkbox', { name: `Select ${title}`, exact: true }).check()
        await list.getByRole('region', { name: 'Selection' }).getByRole('button', { name: action, exact: true }).click()
      },
    }
  }

  it('publishes the home page and a single of another language, on the Page tab and from the list', async () => {
    const [home, company] = ['content/de/pages/index.json', 'content/de/singles/company.json']
    // As `add locale` leaves the home page.
    site.writeJson(home, { ...site.readJson(home), status: 'draft' })
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await openClean(page, origin, '/de')
    await pageTab(page)
    expect(await status(page, 'Draft').getAttribute('aria-checked')).toBe('true')
    await shot(page, 'locale-home-draft.png')
    await status(page, 'Published').click()
    await page.keyboard.press('Control+s')
    await expect.poll(() => marks(home)).toEqual([undefined, undefined])
    // In the site's own language the home page is always published.
    await openClean(page, origin, '/')
    await pageTab(page)
    expect(await page.getByRole('radiogroup', { name: 'Status' }).count()).toBe(0)

    await openClean(page, origin, '/de/uber-uns')
    const pages = listed(page, 'Pages')
    await pages.open()
    await expect.poll(() => pages.status('Start')).toBe('Published')
    expect(await pages.status('Company')).toBe('Not translated')
    await shot(page, 'locale-list.png')
    // Nothing is written there yet, so there is nothing to unpublish: only the home page changes.
    await pages.act(['Start', 'Company'], 'Unpublish')
    await expect.poll(() => pages.status('Start')).toBe('Draft')
    expect(marks(home)).toEqual(['draft', undefined])
    expect(fs.existsSync(path.join(site.root, company))).toBe(false)

    await openClean(page, origin, '/company')
    await pages.open()
    await expect.poll(() => pages.german('Company')).toBe('Deutsch: not translated')
    await openClean(page, origin, '/company')
    const row = (await pageTab(page)).locator('[data-locale="de"]')
    await row.getByRole('button', { name: 'Add translation' }).click()
    const form = page.locator('[data-add-translation="de"]')
    await form.getByRole('textbox', { name: 'Title' }).fill('Firma')
    await form.getByRole('button', { name: 'Create draft' }).click()
    await page.waitForURL(`${origin}/de/company`)
    await expect.poll(() => status(page, 'Draft').getAttribute('aria-checked')).toBe('true')
    await openClean(page, origin, '/de/uber-uns')
    await pages.open()
    await expect.poll(() => pages.status('Company')).toBe('Draft')
    await pages.act(['Start', 'Company'], 'Publish')
    await expect.poll(() => pages.status('Company')).toBe('Published')
    expect([await pages.status('Start'), marks(home), marks(company)]).toEqual([
      'Published',
      [undefined, undefined],
      [undefined, undefined],
    ])
    await openClean(page, origin, '/about')
    await pages.open()
    await expect.poll(() => pages.german('Company')).toBe('Deutsch: Firma')
    await shot(page, 'locale-list-translations.png')
    await page.close()
  }, 120_000)

  it('publishes a translated post with one change, also one an earlier release made', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await openClean(page, origin, '/blog/opening')
    const row = (await pageTab(page)).locator('[data-locale="de"]')
    await row.getByRole('button', { name: 'Add translation' }).click()
    const form = page.locator('[data-add-translation="de"]')
    await form.getByRole('textbox', { name: 'Title' }).fill('Eröffnung')
    await form.getByRole('button', { name: 'Create draft' }).click()
    await page.waitForURL(`${origin}/de/blog/eroffnung`)
    const translation = 'content/de/blog/eroffnung.json'
    expect(marks(translation)).toEqual([undefined, true])
    await expect.poll(() => status(page, 'Draft').getAttribute('aria-checked')).toBe('true')
    await status(page, 'Published').click()
    await page.keyboard.press('Control+s')
    await expect.poll(() => marks(translation)).toEqual([undefined, false])

    const premiere = 'content/de/blog/premiere.json'
    expect(marks(premiere)).toEqual(['draft', false])
    await openClean(page, origin, '/de/uber-uns')
    const blog = listed(page, 'Blog')
    await blog.open()
    await expect.poll(() => blog.status('Premiere')).toBe('Draft')
    expect(await blog.status('Eröffnung')).toBe('Published')
    await blog.act(['Premiere'], 'Publish')
    await expect.poll(() => blog.status('Premiere')).toBe('Published')
    expect(marks(premiere)).toEqual([undefined, false])
    await page.close()
  }, 120_000)

  it('keeps an alt text per language for one image, and gives each page the one of its language', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    // From the German side: the window has every language all the same.
    await openClean(page, origin, '/de')
    await nav(page).getByRole('button', { name: 'Media', exact: true }).click()
    await page.getByRole('button', { name: 'Details of hero.png' }).click()
    const window = page.getByRole('dialog', { name: 'hero.png' })
    await window.getByRole('textbox', { name: 'Alt text, English' }).fill('An editor')
    expect(await window.innerText()).toContain('Also use it in the 1 place')
    await window.getByRole('textbox', { name: 'Alt text, Deutsch' }).fill('Ein Editor')
    expect(await window.innerText()).toContain('Also use it in the 2 places')
    if (process.env.BM_SHOT) await page.screenshot({ path: process.env.BM_SHOT })
    await window.getByRole('button', { name: 'Save alt text' }).click()
    const heroAlt = (key: string) =>
      (site.readJson(key) as { sections: { props: { image?: { alt: string } } }[] }).sections.find((section) => section.props.image)?.props
        .image?.alt
    await expect.poll(() => heroAlt('content/de/pages/index.json'), { timeout: 20_000 }).toBe('Ein Editor')
    expect(heroAlt('content/pages/index.json')).toBe('An editor')
    const src = 'src/assets/uploads/hero.png'
    expect(site.readJson('content/media.json')).toEqual({ images: { [src]: { alt: 'An editor' } } })
    expect(site.readJson('content/media.de.json')).toEqual({ images: { [src]: { alt: 'Ein Editor' } } })
    await page.close()
  }, 60_000)
})
