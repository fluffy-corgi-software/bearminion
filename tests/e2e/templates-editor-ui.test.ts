import path from 'node:path'
import type { Browser } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchBrowser, openClean, startDevServer, type DevServer } from './dev-server'
import { copyStarter, type StarterCopy } from './site-copy'

/*
 * A content type's `template` in the editor: the New dialog starts from it, and the entry that opens has its sections.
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
    imports: "import { defineTypes, multi } from 'bearminion'",
    model: "  types: defineTypes({ news: multi({ template: ['hero', 'text'], listing: {} }) }),",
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

describe('a new entry of a type with a template', () => {
  it('opens with the template’s sections', async () => {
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
    const saved = site.readJson('content/news/opening-night.json') as { sections: { type: string }[] }
    expect(saved.sections.map((section) => section.type)).toEqual(['hero', 'text'])
    await page.close()
  }, 60_000)
})
