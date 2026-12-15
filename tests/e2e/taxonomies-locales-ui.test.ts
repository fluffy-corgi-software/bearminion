import path from 'node:path'
import type { Browser, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchBrowser, openClean, startDevServer, type DevServer } from './dev-server'
import { copyStarter, type StarterCopy } from './site-copy'

/*
 * A term's translations in the editor, on a copy of the starter in English and German with a blog filed under
 * categories: the Translations card on a term's archive page and in the term dialog, and the language picker going from
 * archive to archive. What the API does underneath is covered by packages/editor/test/taxonomies-api.test.ts.
 */

const port = 4486
const origin = `http://127.0.0.1:${port}`
let site: StarterCopy
let server: DevServer | undefined
let browser: Browser

const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })

beforeAll(async () => {
  site = copyStarter({
    label: 'taxonomies-locales-ui',
    imports: "import { defineLocales, defineTaxonomies, defineTypes, multi, taxonomy } from 'bearminion'\nimport { z } from 'zod'",
    model: [
      "  locales: defineLocales({ default: 'en', list: ['en', 'de'] }),",
      '  types: defineTypes({',
      "    blog: multi({ fields: z.object({ date: z.iso.date() }), listing: {}, taxonomies: { categories: { archive: 'category' } } }),",
      '  }),',
      "  taxonomies: defineTaxonomies({ categories: taxonomy({ label: 'Categories' }) }),",
    ].join('\n'),
  })
  site.writeJson('content/site.json', { ...site.readJson('content/site.json'), lang: 'en' })
  site.writeJson('content/de/pages/index.json', { ...site.readJson('content/pages/index.json'), title: 'Start' })
  site.writeJson('content/taxonomies/categories/culture.json', { slug: 'culture', title: 'Culture', schemaVersion: 3 })
  site.writeJson('content/taxonomies/categories/music.json', { slug: 'music', title: 'Music', schemaVersion: 3 })
  site.writeJson('content/de/taxonomies/categories/kultur.json', { slug: 'kultur', title: 'Kultur', schemaVersion: 3 })
  site.writeJson('content/blog/opening.json', {
    slug: 'opening',
    title: 'Opening',
    seo: seo('Opening'),
    sections: [],
    fields: { date: '2026-12-01' },
    terms: { categories: ['culture'] },
    schemaVersion: 3,
  })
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

describe('a term’s translations in the editor UI', () => {
  it('links the term of an archive page to one in another language from its Page tab', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/blog/category/culture')
    await page.getByRole('tab', { name: 'Page', exact: true }).click()
    const row = page.locator('[data-translations="term"] [data-locale="de"]')
    await expect.poll(async () => row.textContent()).toContain('Not translated')
    await row.getByRole('combobox', { name: 'Link to a term in Deutsch' }).selectOption('kultur')
    await expect.poll(() => row.getByRole('button', { name: 'Kultur', exact: true }).count()).toBe(1)
    await expect.poll(() => site.readJson('content/taxonomies/categories/culture.json').translation).toBe('culture')
    expect(site.readJson('content/de/taxonomies/categories/kultur.json').translation).toBe('culture')
    await page.close()
  }, 60_000)

  it('goes from an archive to its translation’s archive with the language picker', async () => {
    // The test before linked Culture to Kultur.
    const page = await browser.newPage()
    await openClean(page, origin, '/blog/category/culture')
    await page.getByRole('button', { name: 'Language: English' }).click()
    await page.getByRole('menuitemradio', { name: 'Deutsch' }).click()
    await page.waitForURL(`${origin}/de/blog/category/kultur`)
    await page.close()
  }, 60_000)

  it('adds a translation on the term’s archive page, and a save keeps the key the card wrote', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    const ready = () =>
      page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'), null, { timeout: 30_000 })
    await nav(page).getByRole('group', { name: 'Taxonomies' }).getByRole('button', { name: 'Categories' }).click()
    const term = page.getByRole('main', { name: 'Categories' }).locator('[data-term="music"]')
    // The list says, for each other language, whether the term is translated there.
    const german = term.locator('[data-term-translations] [data-locale="de"]')
    await expect.poll(() => german.getAttribute('title')).toBe('Deutsch: not translated')
    expect(await german.textContent()).toBe('None')
    // A term with an archive is edited there: Edit opens it, and its translations are under the sections.
    const openArchive = async () => {
      await term.hover()
      const opened = page.waitForEvent('load', { timeout: 15_000 })
      await term.getByRole('button', { name: 'Edit' }).click()
      await opened
      await ready()
      await page.getByRole('tab', { name: 'Page', exact: true }).click()
    }
    await openArchive()
    const cards = page.locator('[data-term-frame="panel"]')
    expect(await cards.locator('[data-translations]').count()).toBe(0)
    const row = page.locator('[data-translations="term"] [data-locale="de"]')
    const written = page.waitForEvent('load', { timeout: 15_000 }).catch(() => undefined)
    await row.getByRole('button', { name: 'Add translation' }).click()
    const form = page.locator('[data-add-translation="de"]')
    await form.getByRole('textbox', { name: 'Title' }).fill('Musik')
    await form.getByRole('button', { name: 'Create term' }).click()
    await expect
      .poll(() => site.readJson('content/de/taxonomies/categories/musik.json'))
      .toMatchObject({ title: 'Musik', translation: 'music' })
    await written
    await ready()
    await nav(page).getByRole('group', { name: 'Taxonomies' }).getByRole('button', { name: 'Categories' }).click()
    await expect.poll(() => german.getAttribute('title')).toBe('Deutsch: Musik')
    expect(await german.textContent()).toContain('DE')
    await openArchive()
    // Unlink sits on the translation's row and unlinks that translation; this term keeps its key.
    // The dev server reloads the editor once the files the unlink wrote change; edit after that reload.
    const reloaded = page.waitForEvent('load', { timeout: 10_000 }).catch(() => undefined)
    await row.getByRole('button', { name: 'Unlink Musik (Deutsch)' }).click()
    await expect.poll(() => site.readJson('content/de/taxonomies/categories/musik.json').translation).toBeUndefined()
    await reloaded
    await ready()
    await page.getByRole('tab', { name: 'Page', exact: true }).click()
    await cards.locator('[data-term-fields]').getByRole('textbox', { name: 'Description' }).fill('Concerts.')
    await expect.poll(() => page.locator('.bm-save:enabled').count()).toBe(1)
    await page.locator('.bm-save').click()
    await expect.poll(() => site.readJson('content/taxonomies/categories/music.json')?.description).toBe('Concerts.')
    expect(site.readJson('content/taxonomies/categories/music.json').translation).toBe('music')
    await page.close()
  }, 120_000)
})
