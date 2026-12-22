import path from 'node:path'
import type { Browser } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchBrowser, openClean, startDevServer, type DevServer } from './dev-server'
import { copyStarter, type StarterCopy } from './site-copy'

/*
 * An entry's header (the starter's EntryHeader) in the editor: the title and the excerpt are typed on the page, a click on
 * the date opens its field in the sidebar, sidebar edits show in the header at once, and redrawing the sections leaves
 * the header in place.
 */

const port = 4492
const origin = `http://127.0.0.1:${port}`
let site: StarterCopy
let server: DevServer | undefined
let browser: Browser

beforeAll(async () => {
  site = copyStarter({
    label: 'entry-header-ui',
    imports: "import { defineTypes, multi } from 'bearminion'\nimport { z } from 'zod'",
    model: [
      '  types: defineTypes({',
      '    blog: multi({ fields: z.object({ date: z.iso.date(), excerpt: z.string().optional() }), listing: {} }),',
      '  }),',
    ].join('\n'),
  })
  site.writeJson('content/blog/opening.json', {
    slug: 'opening',
    title: 'Opening',
    seo: { title: 'Opening', description: '', noindex: false, nofollow: false },
    sections: [
      {
        id: 'hero',
        type: 'hero',
        variant: 'centered',
        tone: 'base',
        props: { heading: 'The first night.', primary: { href: '/', label: 'Home' } },
      },
    ],
    fields: { date: '2026-12-01' },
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

describe("an entry's header in the editor", () => {
  it('edits the title on the page, the excerpt and date from the sidebar, and keeps the header when the sections redraw', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin, '/blog/opening/')
    const header = page.locator('main#content > [data-entry-header]')
    const title = header.locator('[data-field="title"]')
    const excerpt = header.locator('[data-field="fields.excerpt"]')
    const date = header.locator('[data-field="fields.date"]')
    expect((await title.textContent())?.trim()).toBe('Opening')
    expect(await excerpt.isHidden()).toBe(true)

    await title.click()
    await title.fill('Opening night')
    await page.keyboard.press('Enter')

    // The date is picked in the sidebar, not typed on the page.
    await date.click()
    expect(await date.getAttribute('contenteditable')).toBeNull()
    const picker = page.locator('input[type="date"][data-editor-field="fields.date"]')
    await expect.poll(() => picker.evaluate((node) => (node.getRootNode() as Document | ShadowRoot).activeElement === node)).toBe(true)
    await picker.fill('2026-12-24')
    await expect.poll(() => date.textContent()).toContain('December 24, 2026')
    expect(await date.getAttribute('datetime')).toBe('2026-12-24')

    // Typed in the sidebar, the excerpt shows on the page at once; it was hidden while empty.
    await page.getByRole('textbox', { name: 'Excerpt' }).fill('A look at the first night.')
    await expect.poll(() => excerpt.isVisible()).toBe(true)
    expect((await excerpt.textContent())?.trim()).toBe('A look at the first night.')

    // Undo redraws the sections (the hero is a new element after it); the header stays, now without the excerpt.
    await page.locator('[data-section-id="hero"]').evaluate((node) => node.setAttribute('data-before-redraw', ''))
    await page.getByRole('button', { name: 'Undo', exact: true }).click({ timeout: 5000 })
    await page.locator('[data-section-id="hero"]:not([data-before-redraw])').waitFor()
    expect(await header.count()).toBe(1)
    await expect.poll(() => excerpt.isHidden()).toBe(true)
    expect(await excerpt.count()).toBe(1)
    await page.getByRole('button', { name: 'Redo', exact: true }).click({ timeout: 5000 })
    await expect.poll(() => excerpt.isVisible()).toBe(true)

    await page.locator('.bm-save').click()
    await expect.poll(() => site.readJson('content/blog/opening.json')?.title).toBe('Opening night')
    expect(site.readJson('content/blog/opening.json')?.fields).toEqual({ date: '2026-12-24', excerpt: 'A look at the first night.' })
    await page.close()
  }, 90_000)
})
