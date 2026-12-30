import path from 'node:path'
import type { Browser } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchBrowser, openClean, startDevServer, type DevServer } from './dev-server'
import { copyStarter, type StarterCopy } from './site-copy'

/*
 * New entries in the editor: the New dialog starts from the type's `template`, and the entry that opens has its
 * sections; Duplicate starts from the entry it copies. Both start as drafts, here in the type's own `draft` field.
 * What the API writes underneath is covered by packages/editor/test/types-api.test.ts.
 */

const port = 4497
const origin = `http://127.0.0.1:${port}`
let site: StarterCopy
let server: DevServer | undefined
let browser: Browser

beforeAll(async () => {
  site = copyStarter({
    label: 'templates-ui',
    imports: "import { defineTypes, multi } from 'bearminion'\nimport { z } from 'zod'",
    model: [
      '  types: defineTypes({',
      "    news: multi({ fields: z.object({ draft: z.boolean().default(false) }), template: ['hero', 'text'], listing: {} }),",
      '  }),',
    ].join('\n'),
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

interface Saved {
  status?: string
  fields: { draft: boolean }
  sections: { type: string }[]
}

describe('a new entry', () => {
  it('opens with the sections of its type’s template', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    await page.getByRole('navigation', { name: 'Editor' }).getByRole('button', { name: 'News', exact: true }).click()
    await page.getByRole('button', { name: 'New entry' }).click()
    const dialog = page.getByRole('dialog', { name: 'New entry' })
    const template = dialog.getByRole('combobox', { name: 'Template' })
    expect(await template.inputValue()).toBe('')
    expect(await template.locator('option:checked').textContent()).toBe('Hero, Text')
    await dialog.getByRole('textbox', { name: 'Title' }).fill('Opening night')
    await dialog.getByRole('button', { name: 'Create entry' }).click()
    await page.waitForURL('**/news/opening-night*')
    await expect
      .poll(() => page.locator('[data-section-id]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-section-id'))))
      .toEqual(['hero', 'text'])
    const saved = site.readJson('content/news/opening-night.json') as unknown as Saved
    expect(saved.sections.map((section) => section.type)).toEqual(['hero', 'text'])
    expect([saved.status, saved.fields.draft]).toEqual([undefined, true])
    await page.close()
  }, 60_000)

  it('is a draft when it is a copy of a published one', async () => {
    site.writeJson('content/news/premiere.json', {
      slug: 'premiere',
      title: 'Premiere',
      seo: { title: 'Premiere', description: '' },
      sections: [],
      fields: { draft: false },
    })
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    await page.getByRole('navigation', { name: 'Editor' }).getByRole('button', { name: 'News', exact: true }).click()
    const row = (title: string) => page.getByRole('row', { name: `Select ${title}`, exact: false }).filter({ hasText: title })
    await expect.poll(() => row('Premiere').locator('.bm-status').innerText()).toBe('Published')
    await row('Premiere').hover()
    await row('Premiere').getByRole('button', { name: 'Duplicate' }).click()
    await expect.poll(() => row('Premiere (copy)').locator('.bm-status').innerText()).toBe('Draft')
    const copy = site.readJson('content/news/premiere-copy.json') as unknown as Saved
    expect([copy.status, copy.fields.draft]).toEqual([undefined, true])
    await page.close()
  }, 60_000)
})
