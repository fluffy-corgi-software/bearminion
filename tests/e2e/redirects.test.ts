import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Browser, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchBrowser, openClean, startDevServer, type DevServer } from './dev-server'
import { copyStarter, productionEnv, type StarterCopy } from './site-copy'

/*
 * Redirects from the editor to the built site: the Redirects screen, deleting a page with and without a redirect,
 * renaming one, then `astro build`. The rules and the API are covered by packages/editor/test/redirects.test.ts.
 */

const port = 4491
const origin = `http://127.0.0.1:${port}`
let site: StarterCopy
let server: DevServer | undefined
let browser: Browser

const redirects = () =>
  fs.existsSync(path.join(site.root, 'content/redirects.json')) ? site.readJson('content/redirects.json').redirects : []
const exists = (file: string) => fs.existsSync(path.join(site.root, file))
const nav = (page: Page) => page.getByRole('navigation', { name: 'Editor' })

beforeAll(async () => {
  site = copyStarter({ label: 'redirects' })
  const about = site.readJson('content/pages/about.json')
  for (const slug of ['offer', 'news', 'draft'])
    site.writeJson(`content/pages/${slug}.json`, { ...about, slug, title: `The ${slug}`, ...(slug === 'draft' ? { status: 'draft' } : {}) })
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

/** Opens the delete dialog of a page from the Pages list. */
async function askDelete(page: Page, title: string) {
  await nav(page)
    .getByRole('button', { name: /^Pages/ })
    .click()
  const row = page.getByRole('main', { name: 'Pages' }).getByRole('row').filter({ hasText: title })
  await row.hover()
  await row.getByRole('button', { name: 'Delete' }).click()
  return page.getByRole('alertdialog', { name: 'Delete page' })
}

describe('redirects', () => {
  it('are added by hand on their own screen, which keeps a refused row and says why', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    await nav(page).getByRole('button', { name: 'Redirects' }).click()
    const screen = page.getByRole('main', { name: 'Redirects' })
    await screen.getByText('No redirects yet.').waitFor()
    await screen.getByRole('button', { name: 'Add redirect' }).click()
    await screen.getByRole('combobox', { name: 'New address, row 1' }).fill('/nope')
    await screen.getByRole('textbox', { name: 'Old address, row 1' }).fill('/summer-2024/')
    await page.locator('.bm-save').click()
    await screen.getByText('There is no published page at /nope.').waitFor()
    expect(redirects()).toEqual([])
    await screen.getByRole('combobox', { name: 'New address, row 1' }).fill('/offer/')
    await page.locator('.bm-save').click()
    await expect.poll(redirects).toEqual([{ from: '/summer-2024', to: '/offer' }])
    // Leaving with a change asks first.
    await screen.getByRole('button', { name: 'Add redirect' }).click()
    await nav(page)
      .getByRole('button', { name: /^Pages/ })
      .click()
    await page.getByRole('alertdialog', { name: 'Discard changes' }).getByRole('button', { name: 'Discard' }).click()
    await page.getByRole('main', { name: 'Pages' }).waitFor()
    // The dev server already sends visitors on.
    const answer = await fetch(`${origin}/summer-2024`, { redirect: 'manual' })
    expect([answer.status, answer.headers.get('location')]).toEqual([302, '/offer/'])
    await page.close()
  }, 60_000)

  it('are offered when a page is deleted: refused address, then added', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    const dialog = await askDelete(page, 'The offer')
    await dialog.getByRole('radio', { name: 'Add redirect' }).click()
    await dialog.getByRole('combobox').fill('/nope')
    await dialog.getByRole('button', { name: 'Delete and redirect' }).click()
    await dialog.getByText('There is no published page at /nope.').waitFor()
    expect(exists('content/pages/offer.json')).toBe(true)
    await dialog.getByRole('combobox').fill('/about/')
    await dialog.getByRole('button', { name: 'Delete and redirect' }).click()
    await expect.poll(redirects).toEqual([
      { from: '/summer-2024', to: '/about' },
      { from: '/offer', to: '/about' },
    ])
    expect(exists('content/pages/offer.json')).toBe(false)
    await page.close()
  }, 60_000)

  it('can be skipped, and are not offered for a draft', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    let dialog = await askDelete(page, 'The draft')
    expect(await dialog.getByRole('radiogroup').count()).toBe(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    dialog = await askDelete(page, 'The news')
    expect(await dialog.getByRole('radio', { name: 'Skip' }).getAttribute('aria-checked')).toBe('true')
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(() => exists('content/pages/news.json')).toBe(false)
    expect(redirects()).toHaveLength(2)
    await page.close()
  }, 60_000)

  it('follow a page whose slug changes', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/about/')
    await page.getByRole('tab', { name: 'Page', exact: true }).click()
    await page.getByRole('textbox', { name: 'Slug' }).fill('about-us')
    expect(await page.getByRole('checkbox', { name: 'Redirect /about/ to the new address' }).isChecked()).toBe(true)
    await page.locator('.bm-save').click()
    await expect.poll(redirects).toEqual([
      { from: '/summer-2024', to: '/about-us' },
      { from: '/offer', to: '/about-us' },
      { from: '/about', to: '/about-us' },
    ])
    await page.waitForURL(/\/about-us\/?$/)
    await page.close()
  }, 60_000)

  it('are in the built site, without the ones that cannot work', () => {
    site.writeJson('content/redirects.json', { redirects: [...(redirects() as unknown[]), { from: '/gone', to: '/nowhere' }] })
    const log = execFileSync(process.execPath, [path.join(site.root, 'node_modules/astro/bin/astro.mjs'), 'build'], {
      cwd: site.root,
      stdio: 'pipe',
      env: productionEnv(),
    }).toString()
    for (const slug of ['summer-2024', 'offer', 'about'])
      expect(fs.readFileSync(path.join(site.root, 'dist', slug, 'index.html'), 'utf8')).toContain('content="0;url=/about-us/"')
    expect(exists('dist/gone')).toBe(false)
    expect(log).toContain('Redirect left out, /gone to /nowhere: There is no published page at /nowhere.')
    expect(fs.readFileSync(path.join(site.root, 'dist/sitemap-0.xml'), 'utf8')).not.toContain('/offer/')
  }, 120_000)
})
