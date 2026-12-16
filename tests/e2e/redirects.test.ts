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

interface Row {
  from: string
  to: string
  createdAt?: string
  updatedAt?: string
}
const rows = () => (exists('content/redirects.json') ? site.readJson('content/redirects.json').redirects : []) as Row[]
/** The rows without their dates. */
const redirects = () => rows().map(({ from, to }) => ({ from, to }))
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
  it('are added and changed in a dialog, which stays open with the reason when a row is refused', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    await nav(page).getByRole('button', { name: 'Redirects' }).click()
    const screen = page.getByRole('main', { name: 'Redirects' })
    await screen.getByText('No redirects yet.').waitFor()
    // The starter has vercel.ts, so nothing is left to set up there.
    expect(await screen.locator('[data-redirect-delivery]').getAttribute('data-redirect-delivery')).toBe('ready')
    // Which hosts answer by themselves is in the tooltip, not on the screen.
    const hosts = screen.getByRole('tooltip', { includeHidden: true })
    expect(await hosts.isVisible()).toBe(false)
    await screen.getByRole('button', { name: 'How redirects reach visitors' }).hover()
    await expect.poll(() => hosts.isVisible()).toBe(true)
    expect(await hosts.textContent()).toContain('Vercel, Netlify and Cloudflare')
    await page.mouse.move(0, 0)
    await screen.getByRole('button', { name: 'New redirect' }).click()
    let dialog = page.getByRole('dialog', { name: 'New redirect' })
    await dialog.getByRole('textbox', { name: 'From' }).fill('/summer-2024/')
    const to = dialog.getByRole('combobox', { name: 'To' })
    await to.fill('/nope')
    await dialog.getByText('No published page matches.').waitFor()
    // Escape closes the list, not the dialog.
    await to.press('Escape')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await dialog.getByText('There is no published page at /nope.').waitFor()
    expect(redirects()).toEqual([])
    // What is no address at all is refused on the spot, without asking the server.
    let asked = 0
    page.on('request', (request) => (asked += request.method() === 'POST' && request.url().includes('/redirects') ? 1 : 0))
    await to.fill('https://shop.example.org/a b')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await dialog.getByText('or a whole link starting with https://').waitFor()
    expect([asked, await to.getAttribute('aria-invalid')]).toEqual([0, 'true'])
    const border = () => to.evaluate((input) => getComputedStyle(input).borderTopColor)
    const marked = await border()
    await to.fill('/')
    await expect.poll(border).not.toBe(marked)
    // The list narrows by title; drafts are not in it.
    await to.fill('the ')
    await expect.poll(() => dialog.getByRole('option').allTextContents()).toEqual(['The news/news/', 'The offer/offer/'])
    await dialog.getByRole('option', { name: /The news/ }).click()
    expect(await to.inputValue()).toBe('/news/')
    const type = dialog.getByRole('combobox', { name: 'Type' })
    expect(await type.textContent()).toContain('Temporary307')
    await type.click()
    expect(await dialog.getByRole('option').count()).toBe(4)
    await dialog.getByRole('option', { name: /302/ }).click()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect.poll(redirects).toEqual([{ from: '/summer-2024', to: '/news' }])
    const row = screen.locator('[data-redirect="/summer-2024"]')
    await expect.poll(() => row.textContent()).toContain('Added just now')
    expect(await row.textContent()).toContain('Temporary 302')
    expect(await row.getByRole('link').count()).toBe(0)

    await row.hover()
    await row.getByRole('button', { name: 'Edit /summer-2024' }).click()
    dialog = page.getByRole('dialog', { name: 'Edit redirect' })
    await dialog.getByRole('combobox', { name: 'To' }).click()
    // Opened on a filled field, the list is whole. Arrows and Enter pick without saving.
    await expect.poll(() => dialog.getByRole('option').count()).toBeGreaterThan(2)
    await dialog.getByRole('combobox', { name: 'To' }).fill('offer')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    expect(await dialog.getByRole('combobox', { name: 'To' }).inputValue()).toBe('/offer/')
    await page.keyboard.press('Enter')
    await expect.poll(redirects).toEqual([{ from: '/summer-2024', to: '/offer' }])
    await expect.poll(() => row.textContent()).toContain('Updated just now')
    expect(Object.keys(rows()[0] ?? {}).sort()).toEqual(['createdAt', 'from', 'status', 'to', 'updatedAt'])
    // The dev server already sends visitors on.
    const answer = await fetch(`${origin}/summer-2024`, { redirect: 'manual' })
    expect([answer.status, answer.headers.get('location')]).toEqual([302, '/offer/'])
    await page.close()
  }, 60_000)

  it('are searched, sorted, paged and deleted together', async () => {
    const before = site.readJson('content/redirects.json')
    const many = Array.from({ length: 120 }, (_, index) => ({
      from: `/old-${index}`,
      to: index === 7 ? '/gone' : '/offer',
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    }))
    site.writeJson('content/redirects.json', { redirects: many })
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    await nav(page).getByRole('button', { name: 'Redirects' }).click()
    const screen = page.getByRole('main', { name: 'Redirects' })
    const first = () => screen.locator('[data-redirect]').first().getAttribute('data-redirect')
    await expect.poll(first).toBe('/old-119')
    await screen.getByText('1–10 of 120 redirects').waitFor()
    await screen.getByRole('button', { name: '12', exact: true }).click()
    await expect.poll(first).toBe('/old-9')
    await screen.getByRole('button', { name: 'From' }).click()
    await expect.poll(first).toBe('/old-0')
    await screen.getByRole('tab', { name: /Not working/ }).click()
    await screen.getByText('1–1 of 1 redirects').waitFor()
    await screen.getByText('There is no published page at /gone.').waitFor()
    await screen.getByRole('tab', { name: /^All/ }).click()
    await screen.getByRole('searchbox', { name: 'Search redirects' }).fill('old-11')
    await screen.getByText('1–10 of 11 redirects').waitFor()
    await screen.getByRole('checkbox', { name: 'Select every row on this page' }).check()
    await screen.getByRole('region', { name: 'Selection' }).getByRole('button', { name: 'Delete' }).click()
    await page.getByRole('alertdialog', { name: 'Delete 10 redirects' }).getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.poll(() => rows().length).toBe(110)
    site.writeJson('content/redirects.json', before)
    await page.close()
  }, 60_000)

  it('are offered when a page is deleted: refused address, then added', async () => {
    const page = await browser.newPage()
    await openClean(page, origin, '/')
    const dialog = await askDelete(page, 'The offer')
    expect(await dialog.getByRole('combobox').isDisabled()).toBe(true)
    await dialog.getByRole('checkbox', { name: 'Redirect the old address' }).check()
    await dialog.getByRole('combobox').fill('/nope')
    await dialog.getByRole('button', { name: 'Delete and redirect' }).click()
    await dialog.getByText('There is no published page at /nope.').waitFor()
    expect(exists('content/pages/offer.json')).toBe(true)
    // No address at all is refused without asking the server, and the field is marked.
    let asked = 0
    page.on('request', (request) => (asked += request.method() === 'DELETE' ? 1 : 0))
    const to = dialog.getByRole('combobox')
    const border = () => to.evaluate((input) => getComputedStyle(input).borderTopColor)
    await to.fill('https://shop.example.org/a b')
    await dialog.getByRole('button', { name: 'Delete and redirect' }).click()
    await dialog.getByText('or a whole link starting with https://').waitFor()
    const marked = await border()
    // The page being deleted, spelled with an accent, is still that page.
    await to.fill('/óffer')
    await expect.poll(border).not.toBe(marked)
    await dialog.getByRole('button', { name: 'Delete and redirect' }).click()
    await dialog.getByText('That is the address being deleted.').waitFor()
    expect(asked).toBe(0)
    // A whole link to the site itself, as pasted from the address bar.
    await to.fill('https://example.com/about/')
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
    expect(await dialog.getByRole('checkbox').count()).toBe(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    dialog = await askDelete(page, 'The news')
    expect(await dialog.getByRole('checkbox', { name: 'Redirect the old address' }).isChecked()).toBe(false)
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

  it('are a _redirects file instead of pages when Netlify builds the site', () => {
    site.writeJson('content/redirects.json', { redirects: [{ from: '/summer-2024', to: '/about-us', status: 307 }] })
    execFileSync(process.execPath, [path.join(site.root, 'node_modules/astro/bin/astro.mjs'), 'build'], {
      cwd: site.root,
      stdio: 'pipe',
      env: { ...productionEnv(), NETLIFY: 'true' },
    })
    expect(fs.readFileSync(path.join(site.root, 'dist/_redirects'), 'utf8')).toBe(
      '/summer-2024/ /about-us/ 302\n/summer-2024 /about-us/ 302\n',
    )
    expect(exists('dist/summer-2024')).toBe(false)
  }, 120_000)
})
