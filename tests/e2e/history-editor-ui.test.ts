import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Browser, Page } from 'playwright'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { launchBrowser, openClean, startDevServer, type DevServer } from './dev-server'
import { copyStarter, type StarterCopy } from './site-copy'

/*
 * The History screen on a git repository: choosing what of a commit to undo, and what the page and the files are after
 * it. What can be undone and what is refused is covered by packages/editor/test/undo-plan.test.ts and undo-api.test.ts.
 */

const port = 4502
const origin = `http://127.0.0.1:${port}`
const HOME = 'content/pages/index.json'
const ABOUT = 'content/pages/about.json'
let site: StarterCopy
let server: DevServer | undefined
let browser: Browser
/** The commit every test starts from. */
let base = ''

interface PageFile {
  title: string
  seo: Record<string, unknown>
  sections: { type: string; props: Record<string, unknown> }[]
}
/** The editor may still be reading the repository for a page that has just closed, so this waits for git's lock. */
const git = (...args: string[]): string => {
  for (let left = 40; ; left -= 1) {
    try {
      return execFileSync('git', args, { cwd: site.root, encoding: 'utf8', stdio: 'pipe' }).trim()
    } catch (error) {
      if (left === 0 || !String(error).includes('index.lock')) throw error
      execFileSync('sleep', ['0.05'])
    }
  }
}
const commit = (message: string) => {
  git('add', '-A')
  git('commit', '-q', '-m', message)
}
const readPage = (file: string) => site.readJson(file) as unknown as PageFile
const heroOf = (page: PageFile) => {
  const hero = page.sections.find((section) => section.type === 'hero')
  if (!hero) throw new Error('The page has no hero.')
  return hero
}

/**
 * One commit that changes two pages, then one that edits the first of them again. Made before the server starts: files
 * that change several times within a moment are not always read again in the end, and their page is then a 404.
 */
beforeAll(async () => {
  site = copyStarter({ label: 'history-ui' })
  fs.writeFileSync(path.join(site.root, '.gitignore'), 'node_modules\n.astro\n.editor\n')
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'ann@example.com')
  git('config', 'user.name', 'Ann')
  git('config', 'commit.gpgsign', 'false')
  commit('Start')
  const home = readPage(HOME)
  const { props } = heroOf(home)
  props.heading = 'A heading to undo'
  delete props.marks
  site.writeJson(HOME, home)
  site.writeJson(ABOUT, { ...readPage(ABOUT), title: 'About us' })
  commit('Two pages')
  site.writeJson(HOME, { ...home, seo: { ...home.seo, title: 'A later title' } })
  commit('Later')
  base = git('rev-parse', 'HEAD')
  server = await startDevServer({
    port,
    root: site.root,
    contentDir: path.join(site.root, 'content'),
    uploadsDir: path.join(site.root, 'src/assets/uploads'),
    env: { BEARMINION_GIT: 'true' },
  })
  browser = await launchBrowser()
}, 120_000)

afterAll(async () => {
  await browser?.close()
  server?.stop()
  site?.remove()
})

beforeEach(() => {
  git('reset', '-q', '--hard', base)
})

async function openCommit(page: Page, message: string) {
  await page.getByRole('navigation', { name: 'Editor' }).getByRole('button', { name: 'History', exact: true }).click()
  const history = page.getByRole('main', { name: 'History' })
  await history.getByRole('navigation', { name: 'Versions' }).getByRole('button', { name: message }).click()
  await history.getByRole('heading', { name: message, level: 2 }).waitFor()
  return history
}

describe('the History screen', () => {
  it('undoes the ticked changes of an older commit, and keeps what came later', async () => {
    // Narrow enough for the window to lie over the navigation: its checkboxes have to be on top.
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } })
    await openClean(page, origin, '/')
    const heading = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    await heading.filter({ hasText: 'A heading to undo' }).waitFor()
    const history = await openCommit(page, 'Two pages')
    await history.getByRole('button', { name: 'Undo changes…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Choose what to undo' })
    await dialog.getByRole('button', { name: 'Undo 2 changes' }).waitFor()
    const title = dialog.getByRole('checkbox', { name: 'About us: Title' })
    expect(await title.isChecked()).toBe(true)
    await title.uncheck()
    expect(await dialog.getByRole('checkbox', { name: 'Select all' }).evaluate((box: HTMLInputElement) => box.indeterminate)).toBe(true)
    await dialog.getByRole('button', { name: 'Undo 1 change' }).click()

    await history.getByRole('heading', { name: /^Undo 1 change from [0-9a-f]+$/, level: 2 }).waitFor()
    await page.getByText(/^Undid 1 change from [0-9a-f]+ in commit [0-9a-f]+\.$/).waitFor()
    expect(heroOf(readPage(HOME)).props.heading).toBe('Say what you do in one line.')
    expect(readPage(HOME).seo.title).toBe('A later title')
    expect(readPage(ABOUT).title).toBe('About us')
    expect(git('log', '--format=%s').split('\n')).toHaveLength(4)
    expect(git('show', '--name-only', '--format=', 'HEAD')).toBe(HOME)
    expect(git('status', '--porcelain')).toBe('')
    // The page itself, once the editor has loaded it again.
    await page.keyboard.press('Escape')
    await heading.filter({ hasText: 'Say what you do in one line.' }).waitFor()
    await page.close()
  })

  it('leaves a page a draft unless its status is ticked too', async () => {
    const about = readPage(ABOUT)
    site.writeJson(ABOUT, { ...about, title: 'About, not ready', status: 'draft' })
    commit('Take About offline')
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin, '/about')
    const history = await openCommit(page, 'Take About offline')
    // What the commit did, in the words of the Page tab.
    const row = history.locator('.bm-diff-row', { hasText: 'Status' })
    await row.waitFor()
    expect(await row.locator('.bm-diff-chip').allTextContents()).toEqual(['Before: published', 'After: draft'])
    await history.getByRole('button', { name: 'Undo changes…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Choose what to undo' })
    const status = dialog.getByRole('checkbox', { name: /: Status$/ })
    await status.waitFor()
    expect(await status.isChecked()).toBe(false)
    const change = dialog.locator('.bm-undo-row', { hasText: 'Status' })
    expect(await change.locator('.bm-badge').textContent()).toBe('Publishes it')
    expect(await change.locator('.bm-diff-chip').allTextContents()).toEqual(['Now: draft', 'After the undo: published'])
    if (process.env.BEARMINION_E2E_SHOTS) await page.screenshot({ path: path.join(process.env.BEARMINION_E2E_SHOTS, 'undo-publishes.png') })
    // "Select all" stands for what is safe to undo at once, and leaves it alone.
    const all = dialog.getByRole('checkbox', { name: 'Select all' })
    await all.uncheck()
    await all.check()
    expect(await status.isChecked()).toBe(false)
    const undoOne = async () => {
      // About is the open page, so the editor loads it again.
      const loaded = page.waitForEvent('load')
      await dialog.getByRole('button', { name: 'Undo 1 change' }).click()
      await loaded
      await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
    }
    await undoOne()
    expect(readPage(ABOUT)).toMatchObject({ title: about.title, status: 'draft' })

    await openCommit(page, 'Take About offline')
    await history.getByRole('button', { name: 'Undo changes…' }).click()
    await status.check()
    await undoOne()
    // As it was before the commit, the content version the editor writes aside.
    expect({ ...readPage(ABOUT), schemaVersion: undefined }).toEqual(about)
    await page.close()
  })

  it('asks about unsaved edits first, and comes back to the same commit', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin, '/')
    const heading = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    await heading.click()
    await page.keyboard.press('End')
    await page.keyboard.type(' now')
    const history = await openCommit(page, 'Two pages')
    await history.getByRole('button', { name: 'Undo changes…' }).click()
    const question = page.getByRole('alertdialog', { name: 'Unsaved changes' })
    await question.getByRole('button', { name: 'Discard' }).click()
    await question.waitFor({ state: 'detached' })
    await history.getByRole('heading', { name: 'Two pages', level: 2 }).waitFor()
    await history.getByRole('button', { name: 'Undo changes…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Choose what to undo' })
    await dialog.getByRole('button', { name: 'Undo 2 changes' }).waitFor()
    // Escape closes the window alone.
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    expect(await history.isVisible()).toBe(true)
    expect(git('log', '--format=%s').split('\n')).toHaveLength(3)
    await page.close()
  })
})
