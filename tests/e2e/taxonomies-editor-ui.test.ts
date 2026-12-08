import fs from 'node:fs'
import path from 'node:path'
import type { Browser, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchBrowser, openClean, startDevServer, type DevServer } from './dev-server'
import { copyStarter, type StarterCopy } from './site-copy'

/*
 * Taxonomies in the editor: the Taxonomies group in the navigation, a taxonomy's terms screen (add, refuse to delete a
 * term in use) and an entry's term pickers, saved with the entry. What the API does underneath is covered by
 * packages/editor/test/taxonomies-api.test.ts, which needs no browser.
 */

const port = 4484
const origin = `http://127.0.0.1:${port}`
let site: StarterCopy
let server: DevServer | undefined
let browser: Browser

const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })

beforeAll(async () => {
  site = copyStarter({
    label: 'taxonomies-ui',
    imports: "import { defineTaxonomies, defineTypes, multi, taxonomy } from 'bearminion'\nimport { z } from 'zod'",
    model: [
      '  types: defineTypes({',
      '    blog: multi({',
      '      fields: z.object({ date: z.iso.date() }),',
      '      listing: {},',
      "      taxonomies: { categories: { required: true, archive: 'category' }, tags: { multiple: true } },",
      '    }),',
      '  }),',
      "  taxonomies: defineTaxonomies({ categories: taxonomy({ label: 'Categories', hierarchical: true }), tags: taxonomy({ label: 'Tags' }) }),",
    ].join('\n'),
  })
  site.writeJson('content/taxonomies/categories/culture.json', { slug: 'culture', title: 'Culture', schemaVersion: 3 })
  site.writeJson('content/taxonomies/categories/theatre.json', { slug: 'theatre', title: 'Theatre', parent: 'culture', schemaVersion: 3 })
  site.writeJson('content/taxonomies/tags/premiere.json', { slug: 'premiere', title: 'Premiere', schemaVersion: 3 })
  site.writeJson('content/blog/opening.json', {
    slug: 'opening',
    title: 'Opening',
    seo: seo('Opening'),
    sections: [],
    fields: { date: '2026-12-01' },
    terms: { categories: ['culture'], tags: ['premiere'] },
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

describe('taxonomies in the editor UI', () => {
  it('lists the taxonomies in the navigation and adds a term', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    const group = nav(page).getByRole('group', { name: 'Taxonomies' })
    await group.getByRole('button', { name: 'Tags' }).click()
    const screen = page.getByRole('main', { name: 'Tags' })
    await expect.poll(async () => screen.locator('[data-term="premiere"]').textContent()).toContain('Used by 1 entry')
    await screen.getByRole('button', { name: 'New term' }).click()
    const dialog = page.getByRole('dialog', { name: 'New term' })
    await dialog.getByRole('textbox', { name: 'Title' }).fill('Family days')
    await dialog.getByRole('button', { name: 'Add term' }).click()
    await expect.poll(() => site.readJson('content/taxonomies/tags/family-days.json')?.title).toBe('Family days')
    await expect.poll(async () => screen.locator('[data-term="family-days"]').textContent()).toContain('Not used')
    await page.close()
  }, 60_000)

  it('edits a term’s SEO where the taxonomy has archive pages', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    await nav(page).getByRole('group', { name: 'Taxonomies' }).getByRole('button', { name: 'Categories' }).click()
    const row = page.getByRole('main', { name: 'Categories' }).locator('[data-term="theatre"]')
    await row.hover()
    await row.getByRole('button', { name: 'Edit' }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit term' })
    const seoGroup = dialog.getByRole('group', { name: 'Search engines' })
    await seoGroup.getByRole('textbox', { name: 'Meta description' }).fill('Plays and stage.')
    await seoGroup.getByRole('checkbox', { name: /Hide the archive pages/ }).check()
    await dialog.getByRole('button', { name: 'Save term' }).click()
    await expect
      .poll(() => site.readJson('content/taxonomies/categories/theatre.json')?.seo)
      .toEqual({ title: 'Theatre', description: 'Plays and stage.', noindex: true, nofollow: false })
    expect(site.readJson('content/taxonomies/categories/theatre.json')?.parent).toBe('culture')
    await page.close()
  }, 60_000)

  it('refuses to delete a term in use and names the entry', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    await nav(page).getByRole('group', { name: 'Taxonomies' }).getByRole('button', { name: 'Tags' }).click()
    const row = page.locator('[data-term="premiere"]')
    // Row actions show on hover, as in the content listings.
    await row.hover()
    await row.getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('alertdialog', { name: 'Delete term' }).getByRole('button', { name: 'Delete', exact: true }).click()
    const refusal = page.locator('[data-term-refusal]')
    await expect.poll(async () => refusal.textContent()).toContain('Opening')
    expect(site.readJson('content/taxonomies/tags/premiere.json')).toBeDefined()
    await page.close()
  }, 60_000)

  it('files an entry under terms from its Page tab and saves them with it', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/blog/opening')
    await page.getByRole('tab', { name: 'Page', exact: true }).click()
    const form = page.locator('[data-terms-form]')
    // Categories: search, pick from the tree by path. No new category from here.
    const categories = form.getByRole('combobox', { name: /Categories/ })
    await categories.fill('thea')
    await expect.poll(() => page.getByRole('option', { name: 'Culture › Theatre' }).count()).toBe(1)
    expect(await page.getByRole('option', { name: 'Add “thea”' }).count()).toBe(0)
    await page.getByRole('option', { name: 'Culture › Theatre' }).click()
    await expect.poll(() => form.locator('[data-taxonomy="categories"] [data-chip]').allTextContents()).toEqual(['Culture › Theatre×'])
    // Tags: remove one, then type a new one, written with the entry.
    const tags = form.locator('[data-taxonomy="tags"]')
    await tags.getByRole('button', { name: 'Remove Premiere' }).click()
    await tags.getByRole('combobox', { name: /Tags/ }).fill('Open air')
    await expect.poll(() => page.getByRole('option', { name: 'Add “Open air”' }).count()).toBe(1)
    await page.keyboard.press('Enter')
    await expect.poll(() => tags.locator('[data-chip]').allTextContents()).toEqual(['Open air×'])
    await page.keyboard.press('Control+s')
    await expect.poll(() => site.readJson('content/blog/opening.json').terms).toEqual({ categories: ['theatre'], tags: ['open-air'] })
    expect(site.readJson('content/taxonomies/tags/open-air.json')).toMatchObject({ slug: 'open-air', title: 'Open air' })
    await page.close()
  }, 60_000)

  it('deletes a term once no entry uses it any more', async () => {
    // The test before took Premiere off Opening, its only entry.
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    await nav(page).getByRole('group', { name: 'Taxonomies' }).getByRole('button', { name: 'Tags' }).click()
    const row = page.locator('[data-term="premiere"]')
    await expect.poll(() => row.textContent()).toContain('Not used')
    await row.hover()
    await row.getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('alertdialog', { name: 'Delete term' }).getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(() => row.count()).toBe(0)
    expect(fs.existsSync(path.join(site.root, 'content/taxonomies/tags/premiere.json'))).toBe(false)
    await page.close()
  }, 60_000)

  it('opens the taxonomy’s archive template on a term’s archive page', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/blog/category/culture')
    await page.getByRole('tab', { name: 'Page', exact: true }).click()
    await expect.poll(() => page.locator('[data-archive-note]').textContent()).toContain('The archive of Culture')
    await expect.poll(() => page.locator('.bm-group').first().textContent()).toContain('Archive template')
    // The search result shows the term's words, as the build gives them, not the template's.
    await expect.poll(() => page.locator('.bm-serp-title').textContent()).toMatch(/^Culture/)
    await page.close()
  }, 60_000)
})
