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
    // Tags have no archive pages: the heading says so, and a term has no View.
    await expect.poll(() => screen.locator('[data-archives]').getAttribute('data-archives')).toBe('off')
    await expect.poll(async () => screen.locator('[data-term="premiere"]').textContent()).toContain('Used by 1 entry')
    await screen.getByRole('button', { name: 'New term' }).click()
    // The term opens as a screen of its own, like the site settings, and stays open once added.
    const form = page.getByRole('region', { name: 'New term in Tags' })
    await form.getByRole('textbox', { name: 'Title' }).fill('Family days')
    // The term is saved with the editor's Save, like a page or the site settings.
    await expect.poll(() => page.locator('.bm-save:enabled').count()).toBe(1)
    await page.locator('.bm-save').click()
    await expect.poll(() => site.readJson('content/taxonomies/tags/family-days.json')?.title).toBe('Family days')
    const added = page.getByRole('region', { name: 'Edit term · Family days' })
    await added.getByRole('button', { name: 'Tags' }).click()
    await expect.poll(async () => screen.locator('[data-term="family-days"]').textContent()).toContain('Not used')
    await page.close()
  }, 60_000)

  it('edits a term with an archive on its archive page, every SEO setting included', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    await nav(page).getByRole('group', { name: 'Taxonomies' }).getByRole('button', { name: 'Categories' }).click()
    const row = page.getByRole('main', { name: 'Categories' }).locator('[data-term="theatre"]')
    await row.hover()
    // Edit opens the term's archive page, where its cards are on the Page tab, and the taxonomy stays current in the nav.
    const opened = page.waitForEvent('load', { timeout: 15_000 })
    await row.getByRole('button', { name: 'Edit' }).click()
    await opened
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'), null, { timeout: 30_000 })
    expect(new URL(page.url()).pathname).toBe('/blog/category/culture/theatre/')
    expect(await nav(page).locator('[aria-current="page"]').textContent()).toContain('Categories')
    await page.getByRole('tab', { name: 'Page', exact: true }).click()
    const form = page.getByRole('region', { name: 'Edit term · Theatre' })
    // The search result shows the archive's address and, until the SEO says otherwise, the term's words.
    // The address in the form the site publishes: the starter writes pages as folders, so with a trailing slash.
    await expect.poll(() => form.locator('.bm-serp-url').textContent()).toContain('blog/category/culture/theatre/')
    // SEO is edited in the same dialog as a page's, and Apply hands it to the term's screen, which saves it.
    await form.locator('[data-term-seo]').getByRole('button', { name: 'Edit SEO' }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit SEO' })
    await expect.poll(() => dialog.locator('.bm-serp-url').textContent()).toContain('blog/category/culture/theatre')
    const search = dialog.locator('[data-seo="search"]')
    await search.getByRole('textbox', { name: 'Description' }).fill('Plays and stage.')
    await search.getByRole('textbox', { name: 'Canonical' }).fill('/theatre-guide')
    await dialog
      .locator('[data-seo="indexing"]')
      .getByRole('switch', { name: /^noindex/ })
      .check()
    await dialog.locator('[data-seo="structured-data"] textarea').fill('{"@context":"https://schema.org","@type":"CollectionPage"}')
    await dialog.getByRole('button', { name: 'Apply' }).click()
    await expect.poll(() => form.locator('.bm-seo-badge').allTextContents()).toEqual(['noindex', 'canonical', 'JSON-LD · 1'])
    expect(site.readJson('content/taxonomies/categories/theatre.json')?.seo).toBeUndefined()
    // Leaving through the navigation with changes asks first; Cancel stays on the term.
    await nav(page).getByRole('button', { name: 'Tags' }).click()
    const discard = page.getByRole('alertdialog', { name: 'Discard changes' })
    await discard.getByRole('button', { name: 'Cancel' }).click()
    await expect.poll(() => form.count()).toBe(1)
    // The dev server reloads the editor once the file is written; read the list after that reload.
    const reloaded = page.waitForEvent('load', { timeout: 15_000 }).catch(() => undefined)
    await page.keyboard.press('Control+s')
    await expect
      .poll(() => site.readJson('content/taxonomies/categories/theatre.json')?.seo)
      .toEqual({
        title: 'Theatre',
        description: 'Plays and stage.',
        canonical: '/theatre-guide',
        noindex: true,
        nofollow: false,
        jsonLd: [{ '@context': 'https://schema.org', '@type': 'CollectionPage' }],
      })
    expect(site.readJson('content/taxonomies/categories/theatre.json')?.parent).toBe('culture')
    // Saved, the screen is clean again and the top bar says so.
    await expect.poll(() => page.locator('.bm-save-clean').count()).toBe(1)
    // The list tells a term with its own SEO from one that takes it from its words, and shows noindex.
    await reloaded
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'), null, { timeout: 30_000 })
    await nav(page).getByRole('button', { name: 'Categories' }).click()
    const list = page.getByRole('main', { name: 'Categories' })
    // The heading says the terms have archive pages; each row's View opens its term's.
    expect(await list.locator('[data-archives]').getAttribute('data-archives')).toBe('on')
    await list.locator('[data-term="theatre"]').hover()
    expect(await list.locator('[data-term="theatre"]').getByRole('link', { name: 'View' }).getAttribute('href')).toBe(
      '/blog/category/culture/theatre/',
    )
    await expect.poll(() => list.locator('[data-term="theatre"] [data-term-seo-state]').getAttribute('data-term-seo-state')).toBe('custom')
    expect(await list.locator('[data-term="theatre"] [data-term-seo-state]').textContent()).toContain('noindex')
    expect(await list.locator('[data-term="culture"] [data-term-seo-state]').getAttribute('data-term-seo-state')).toBe('auto')
    // What every archive shares is a site setting: Settings → SEO, a row per taxonomy with archives, written at once.
    expect(await list.getByRole('button', { name: 'Archive SEO' }).count()).toBe(0)
    await nav(page).getByRole('button', { name: 'SEO', exact: true }).click()
    const archives = page.locator('[data-archive-seo]')
    expect(await archives.locator('[data-taxonomy]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-taxonomy')))).toEqual([
      'categories',
    ])
    await archives.getByRole('button', { name: 'Edit the Categories archive SEO' }).click()
    const shared = page.getByRole('dialog', { name: 'Edit SEO' })
    expect(await shared.locator('[data-seo="search"]').count()).toBe(0)
    await shared
      .locator('[data-seo="indexing"]')
      .getByRole('switch', { name: /^nofollow/ })
      .check()
    await shared.getByRole('textbox', { name: /^Title pattern/ }).fill('{title} – articles')
    await shared.getByRole('button', { name: 'Save', exact: true }).click()
    await expect
      .poll(
        () => (site.readJson('content/taxonomies/categories/_archive.json') as { seo?: { nofollow?: boolean } } | undefined)?.seo?.nofollow,
      )
      .toBe(true)
    await expect.poll(() => archives.locator('[data-taxonomy="categories"]').textContent()).toContain('nofollow')
    expect((site.readJson('content/taxonomies/categories/_archive.json') as { seo: { title: string } }).seo.title).toBe(
      '{title} – articles',
    )
    await page.close()
  }, 90_000)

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

  it('deletes the selected terms at once, and keeps and names a term an entry uses', async () => {
    site.writeJson('content/taxonomies/tags/spare-one.json', { slug: 'spare-one', title: 'Spare one', schemaVersion: 3 })
    site.writeJson('content/taxonomies/tags/spare-two.json', { slug: 'spare-two', title: 'Spare two', schemaVersion: 3 })
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    await nav(page).getByRole('group', { name: 'Taxonomies' }).getByRole('button', { name: 'Tags' }).click()
    const list = page.getByRole('main', { name: 'Tags' })
    await expect.poll(() => list.locator('[data-term="spare-two"]').count()).toBe(1)
    // Open air is on Opening since the test before.
    for (const name of ['Spare one', 'Spare two', 'Open air']) await list.getByRole('checkbox', { name: `Select ${name}` }).check()
    const bar = list.getByRole('region', { name: 'Selection' })
    expect(await bar.textContent()).toContain('3 selected')
    await bar.getByRole('button', { name: 'Delete' }).click()
    const confirm = page.getByRole('alertdialog', { name: 'Delete 2 terms' })
    expect(await confirm.textContent()).toContain('Kept: Open air (used by 1 entry)')
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(() => list.locator('[data-term="spare-one"], [data-term="spare-two"]').count()).toBe(0)
    expect(fs.existsSync(path.join(site.root, 'content/taxonomies/tags/spare-one.json'))).toBe(false)
    expect(fs.existsSync(path.join(site.root, 'content/taxonomies/tags/open-air.json'))).toBe(true)
    expect(await list.getByRole('region', { name: 'Selection' }).count()).toBe(0)
    await page.close()
  }, 60_000)

  it('opens the taxonomy’s archive template on a term’s archive page', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/blog/category/culture')
    await page.getByRole('tab', { name: 'Page', exact: true }).click()
    // The archive's own cards come first, then the sections every archive shares; no template heading, note or shared SEO.
    const term = page.locator('[data-term-frame="panel"]')
    await expect.poll(() => term.locator('.bm-group').first().textContent()).toContain('Archive · Culture')
    expect(await term.getByRole('textbox', { name: 'Title' }).inputValue()).toBe('Culture')
    // Every archive of the taxonomy shares the template, so the top bar names the term.
    expect(await page.locator('.bm-topbar-title').textContent()).toBe('Culture')
    const groups = await page.locator('.bm-group').allTextContents()
    expect(groups.some((group) => group.includes('Archive template') || group.includes('Shared SEO'))).toBe(false)
    expect(groups.findIndex((group) => group.includes('Shared sections'))).toBeGreaterThan(
      groups.findIndex((group) => group.includes('Archive ·')),
    )
    expect(await page.locator('[data-archive-note]').count()).toBe(0)
    // One search result, the term's, as the build makes it.
    expect(await page.locator('.bm-serp-title').count()).toBe(1)
    await expect.poll(() => page.locator('.bm-serp-title').textContent()).toMatch(/^Culture/)
    // Saving the term from here writes its file, with the editor's Save.
    await term.getByRole('textbox', { name: 'Description' }).fill('Plays and concerts.')
    await expect.poll(() => page.locator('.bm-save:enabled').count()).toBe(1)
    const reloaded = page.waitForEvent('load', { timeout: 15_000 }).catch(() => undefined)
    await page.keyboard.press('Control+s')
    await expect.poll(() => site.readJson('content/taxonomies/categories/culture.json')?.description).toBe('Plays and concerts.')
    await reloaded
    await page.close()
  }, 60_000)
})
