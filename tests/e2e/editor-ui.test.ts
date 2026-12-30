import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Browser, Page } from 'playwright'
import { consentCopy } from '../../templates/default/src/lib/consent'
import { launchBrowser, openClean, startDevServer, starter, waitFor, type DevServer } from './dev-server'

const port = 4477
const origin = `http://127.0.0.1:${port}`
const heading = 'Content lives in git now.'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

describe('editor overlay', () => {
  let browser: Browser
  let server: DevServer | undefined
  let contentDir = ''
  let uploadsDir = ''
  /** The pages as the starter's content draws them. */
  const served = new Map<string, string>()

  beforeAll(async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-e2e-'))
    contentDir = path.join(root, 'content')
    uploadsDir = path.join(starter, 'src', 'assets', 'e2e-uploads')
    fs.cpSync(path.join(starter, 'content'), contentDir, { recursive: true })
    fs.rmSync(uploadsDir, { recursive: true, force: true })
    fs.mkdirSync(uploadsDir, { recursive: true })
    server = await startDevServer({ port, contentDir, uploadsDir })
    browser = await launchBrowser()
    for (const pathname of ['/', '/about']) served.set(pathname, await html(pathname))
  }, 120_000)

  /**
   * Each test starts from the starter's content, also after one that failed halfway: its page is closed and its saves
   * are undone, then the dev server is given the time to serve the pages as they were.
   */
  afterEach(async () => {
    for (const context of browser.contexts()) await context.close()
    if (!restoreContent(path.join(starter, 'content'), contentDir)) return
    const started = Date.now()
    for (const [pathname, before] of served) {
      while ((await html(pathname)) !== before) {
        if (Date.now() - started > 20_000) throw new Error(`the dev server does not serve ${pathname} as it was before the test`)
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
    }
    // The server's file watcher takes two writes of a file in quick succession for one and can miss the second: let it
    // finish with these before a test writes the same file.
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }, 30_000)

  afterAll(async () => {
    await browser?.close()
    server?.stop()
    if (contentDir) fs.rmSync(path.dirname(contentDir), { recursive: true, force: true })
    if (uploadsDir) fs.rmSync(uploadsDir, { recursive: true, force: true })
  })

  it('edits a hero title, adds a section, and uploads an image', async () => {
    // Wide enough that the hero image is not under the inspector, which stays open across the save reload.
    const page = await browser.newPage({ viewport: { width: 1700, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    // The upload at the end leaves the draft dirty, and a Vite reload can then raise a beforeunload prompt that
    // `page.close()` dismisses, or closes with the page, before `accept()` lands. That race is not a failure;
    // anything else still is.
    page.on('dialog', (dialog) => {
      dialog.accept().catch((error: unknown) => {
        const closed = error instanceof Error && /already handled|has been closed/.test(error.message)
        if (!closed && !page.isClosed()) throw error
      })
    })
    await page.goto(`${origin}/`, { waitUntil: 'networkidle' })
    await editorNav(page).waitFor()

    const title = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    await title.click({ position: { x: 12, y: 8 } })
    await title.fill(heading)
    // A save reloads the page. Wait for that reload, or the next clicks land on the page it replaces.
    const reloaded = page.waitForEvent('load')
    await page.keyboard.press('Control+s')

    const indexPath = path.join(contentDir, 'pages', 'index.json')
    await waitFor(() => fs.readFileSync(indexPath, 'utf8').includes(heading), 'saved heading missing from index.json')
    await reloaded
    await page.locator('[data-field="sections.0.props.heading"]', { hasText: heading }).waitFor()

    // The section toolbar appears on hover.
    await page.locator('[data-section-id="hero"]').hover()
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Add below' }).click()
    await page.getByRole('listbox', { name: 'Add section' }).getByRole('button', { name: 'Call to action' }).click()
    await page.locator('[data-section-id="cta-2"]').waitFor()
    // Wait for the reload itself: the page before it already has data-bearminion-ready, so a click right after
    // the save can land on that page and be lost when it reloads.
    const reloadedAgain = page.waitForEvent('load')
    await page.keyboard.press('Control+s')
    await waitFor(() => fs.readFileSync(indexPath, 'utf8').includes('"id": "cta-2"'), 'added section missing from index.json')
    await reloadedAgain
    // The save reloads the page: wait for the editor to be ready again.
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))

    // The hero's image field is on the inspector's Section tab; the hero is selected when the page opens.
    await openInspector(page)
    await page.getByRole('tab', { name: 'Section' }).click()
    await page.locator('[data-editor-field="sections.0.props.image"]').waitFor()
    await page.locator('[data-section-id="hero"] [data-field="sections.0.props.image.alt"]').click()
    const upload = path.join(os.tmpdir(), 'bearminion-pixel.png')
    fs.writeFileSync(upload, png)
    await page.getByRole('dialog', { name: 'Choose image' }).getByRole('tab', { name: 'Upload' }).click()
    await page.getByLabel('Upload image').setInputFiles(upload)
    await waitFor(() => fs.readdirSync(uploadsDir).some((name) => name.endsWith('.png')), 'uploaded image missing from disk')
    await page.locator('[data-editor-field="sections.0.props.image"] img').waitFor()
    expect(errors, server?.logs()).toEqual([])
    await page.close()
  }, 90_000)

  it('renders rich text, switches a variant without reload, and edits an anchor', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${origin}/`, { waitUntil: 'networkidle' })
    const sub = page.locator('[data-section-id="hero"] [data-field="sections.0.props.sub"]')
    await sub.locator('strong').waitFor()
    expect(await sub.locator('strong').innerText()).toBe('one key phrase in bold')
    expect(await sub.locator('a').getAttribute('rel')).toContain('noopener')
    expect(await sub.innerText()).not.toContain('**')
    await shot(page, 'rich_text_rendered.png')

    await shot(page, 'variant_before.png')
    let navigated = false
    page.on('framenavigated', () => {
      navigated = true
    })
    await page.locator('[data-section-id="hero"]').click({ position: { x: 24, y: 80 } })
    await openInspector(page)
    await page.getByRole('tab', { name: 'Section' }).click()
    await shot(page, 'anchor_field_sidebar.png')
    await page.getByRole('textbox', { name: /^Anchor/ }).fill('top')
    await page.locator('#top').waitFor()
    expect(await page.locator('#top').getAttribute('data-section-id')).toBe('hero')
    await choose(page, 'Variant', 'Centered')
    await page.locator('[data-section-id="hero"] .text-center').waitFor()
    expect(navigated).toBe(false)
    await shot(page, 'variant_after.png')
    await page.keyboard.press('Control+s')
    const indexPath = path.join(contentDir, 'pages', 'index.json')
    await waitFor(() => fs.readFileSync(indexPath, 'utf8').includes('"anchor": "top"'), 'anchor missing from index.json')
    expect(errors, server?.logs()).toEqual([])
    await page.close()
  }, 90_000)

  it('shows nested navigation and anchor choices in the link picker', async () => {
    // Wide enough that the canvas between the navigation and the inspector still gets the desktop header.
    const page = await browser.newPage({ viewport: { width: 1700, height: 900 } })
    await page.goto(`${origin}/`, { waitUntil: 'networkidle' })
    const desktopNav = page.locator('header nav[aria-label="Primary"]').first()
    // The starter's first header link has one child, "How it works".
    // Hidden until hover, so a CSS locator: getByRole skips hidden links.
    const nested = desktopNav.locator('a', { hasText: 'How it works' })
    // Wait rather than count once: the test before this one saves, and the dev server may still be settling.
    await nested.waitFor({ state: 'attached', timeout: 15_000 }).catch(async () => {
      throw new Error(`No "How it works" link in the header nav. The nav was:\n${await desktopNav.innerHTML().catch(() => '(no nav)')}`)
    })
    expect(await nested.count()).toBe(1)
    await desktopNav.getByRole('link', { name: /^Features/ }).hover()
    await nested.waitFor({ state: 'visible' })
    await shot(page, 'nested_nav_dropdown.png')
    await openInspector(page)
    await openScreen(page, 'Navigation')
    await page.getByRole('combobox', { name: 'Link target' }).first().click()
    await page.getByRole('option', { name: '#features' }).first().waitFor()
    await page.getByRole('option', { name: '#faq' }).first().waitFor()
    await shot(page, 'link_picker_anchors.png')
    // As in every list of the editor, accents make no difference to the search.
    await page.getByRole('searchbox', { name: 'Search link targets' }).fill('Féatures')
    await expect
      .poll(() =>
        page
          .getByRole('option')
          .allInnerTexts()
          .then((options) => options.join()),
      )
      .toContain('#features')
    await page.close()
  }, 90_000)

  it('renders a newly uploaded image without a reload', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${origin}/`, { waitUntil: 'networkidle' })
    await page.locator('[data-section-id="hero"] [data-field="sections.0.props.image.alt"]').click()
    const field = page.locator('[data-editor-field="sections.0.props.image"]')
    expect(await page.getByRole('tab', { name: 'Images' }).count()).toBe(0)
    const upload = path.join(os.tmpdir(), `bearminion-live-${Date.now()}.png`)
    fs.writeFileSync(upload, png)
    // Clicking the image on the page opens the picker straight away, over the page.
    const picker = page.getByRole('dialog', { name: 'Choose image' })
    await picker.waitFor()
    expect(await field.isVisible()).toBe(false)
    await picker.getByRole('tab', { name: 'Upload' }).click()
    await picker.getByLabel('Upload image').setInputFiles(upload)
    await picker.waitFor({ state: 'detached' })
    await waitFor(() => fs.readdirSync(uploadsDir).some((name) => name.includes('bearminion-live-')), 'live upload missing from disk')
    const filename = fs.readdirSync(uploadsDir).find((name) => name.includes('bearminion-live-'))
    if (!filename) throw new Error('live upload missing from disk')
    const image = page.locator('[data-section-id="hero"] img')
    await image.waitFor({ state: 'visible' })
    expect(await image.getAttribute('src')).toMatch(/__bearminion\/assets|\/_image/)
    expect(await field.isVisible()).toBe(false)
    await openInspector(page)
    await page.getByRole('tab', { name: 'Section' }).click()
    await field.waitFor()
    await shot(page, 'image_field.png')
    await field.getByRole('button', { name: 'Remove image' }).click()
    await image.waitFor({ state: 'detached' })
    await field.getByRole('button', { name: 'Add image' }).click()
    await picker.getByRole('tab', { name: 'Library' }).click()
    await picker.getByRole('button', { name: filename, exact: false }).first().click()
    await image.waitFor({ state: 'visible' })
    // The unsaved draft points at the upload, so the picker refuses to delete it and names where it is used.
    await field.getByRole('button', { name: 'Change image' }).click()
    await picker.getByRole('tab', { name: 'Library' }).click()
    await picker.getByRole('button', { name: `Delete ${filename}` }).click()
    await picker.getByRole('button', { name: 'Delete image' }).click()
    await picker.getByText(`${filename} is still used`, { exact: false }).waitFor()
    expect(fs.existsSync(path.join(uploadsDir, filename))).toBe(true)
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'detached' })
    // Once the draft no longer uses it, the delete goes through.
    await field.getByRole('button', { name: 'Remove image' }).click()
    await image.waitFor({ state: 'detached' })
    await field.getByRole('button', { name: 'Add image' }).click()
    await picker.getByRole('tab', { name: 'Library' }).click()
    await picker.getByRole('button', { name: `Delete ${filename}` }).click()
    await picker.getByRole('button', { name: 'Delete image' }).click()
    await waitFor(() => !fs.existsSync(path.join(uploadsDir, filename)), 'deleted image still on disk')
    await picker.getByRole('button', { name: `Delete ${filename}` }).waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'detached' })
    expect(errors, server?.logs()).toEqual([])
    await page.close()
  }, 90_000)

  it('sets fit and position from the bar over a hovered image', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await openClean(page, origin)
    const image = page.locator('[data-section-id="hero"] img').first()
    // Earlier tests save the hero as `centered`, which puts the image below the fold.
    await image.scrollIntoViewIfNeeded()
    const box = await image.boundingBox()
    if (!box) throw new Error('hero image has no box')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    const bar = page.getByRole('toolbar', { name: 'Image layout' })
    await bar.waitFor()

    await bar.getByRole('button', { name: 'Contain' }).click()
    await waitForDraft(page, '"fit":"contain"')
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-section-id="hero"] img')
      return img !== null && getComputedStyle(img).objectFit === 'contain'
    })

    // Nine separate 9px cells: none may cover a neighbour, or the corners cannot be clicked.
    const cells = bar.getByRole('group', { name: 'Image position' }).locator('button')
    const boxes = await cells.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON() as DOMRect))
    expect(boxes).toHaveLength(9)
    for (const [index, cell] of boxes.entries()) {
      expect(cell.width).toBeLessThanOrEqual(12)
      for (const other of boxes.slice(index + 1)) {
        const overlap = cell.left < other.right && other.left < cell.right && cell.top < other.bottom && other.top < cell.bottom
        expect(overlap).toBe(false)
      }
    }
    await shot(page, 'image_bar.png')
    await bar.getByRole('button', { name: 'Top left', exact: true }).click()
    await waitForDraft(page, '"position":"top left"')
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-section-id="hero"] img')
      return img !== null && getComputedStyle(img).objectPosition === '0% 0%'
    })
    expect(errors, server?.logs()).toEqual([])
    await page.close()
  }, 60_000)

  it('treats the whole image frame as the slot, even with no image in it', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await openClean(page, origin)
    // The text-and-image section ships with a placeholder: striped frame, small alt label in a corner.
    const frame = page.locator('[data-section-id="workflow"] [data-field$=".image.alt"]').first()
    await frame.scrollIntoViewIfNeeded()
    expect(await frame.evaluate((node) => node.tagName)).toBe('DIV')
    const box = await frame.boundingBox()
    if (!box) throw new Error('image frame has no box')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3)
    await page.locator('#bearminion-editor-host .bm-outline-field').waitFor()
    await shot(page, 'image_slot_hover.png')
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3)
    const picker = page.getByRole('dialog', { name: 'Choose image' })
    await picker.waitFor()
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'detached' })
    expect(errors, server?.logs()).toEqual([])
    await page.close()
  }, 60_000)

  it('lists unsaved changes and saves page and site together from the review dialog', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    const heading = `Saved together ${Date.now()}`
    const siteUrl = `https://saved-${Date.now()}.example.com`
    const title = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    await title.click()
    await title.fill(heading)
    await openInspector(page)
    await openScreen(page, 'Site')
    await settingsPanel(page, 'Site').getByLabel('URL').fill(siteUrl)
    await page.getByRole('button', { name: 'Unsaved' }).click()
    const dialog = page.getByRole('dialog', { name: 'Unsaved changes' })
    await dialog.waitFor()
    await dialog.getByText(heading).waitFor()
    await dialog.getByText(siteUrl).waitFor()
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await page.waitForLoadState('networkidle')
    const indexPath = path.join(contentDir, 'pages', 'index.json')
    const sitePath = path.join(contentDir, 'site.json')
    await waitFor(() => fs.readFileSync(indexPath, 'utf8').includes(heading), 'page heading was not saved')
    await waitFor(() => fs.readFileSync(sitePath, 'utf8').includes(siteUrl), 'site url was not saved')
    expect(page.url()).toMatch(/127\.0\.0\.1:4477\/?$/)
    await page.close()
  }, 90_000)

  it('discards unsaved changes from the list of changes', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    const title = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    const original = (await title.textContent()) ?? ''
    await title.click()
    await title.fill(`Throwaway ${Date.now()}`)
    await page.getByRole('button', { name: /^Unsaved/ }).click()
    await page.getByRole('dialog', { name: 'Unsaved changes' }).getByRole('button', { name: 'Discard', exact: true }).click()
    await page.getByRole('alertdialog', { name: 'Discard changes' }).getByRole('button', { name: 'Discard' }).click()
    await page.waitForLoadState('networkidle')
    await page
      .locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
      .filter({ hasText: original.trim().slice(0, 12) })
      .waitFor()
    await page.close()
  }, 90_000)

  it('undoes and redoes a text edit from the top bar', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    const title = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    const original = ((await title.textContent()) ?? '').trim()
    const edited = `Undo me ${Date.now()}`
    await title.click()
    await title.fill(edited)
    // The step is recorded once typing pauses, so the button enables a moment after the edit.
    await page.getByRole('button', { name: 'Undo', exact: true }).click({ timeout: 5000 })
    await page
      .locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
      .filter({ hasText: original.slice(0, 10) })
      .waitFor()
    await page.getByRole('button', { name: 'Redo', exact: true }).click({ timeout: 5000 })
    await page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]').filter({ hasText: edited }).waitFor()
    await page.close()
  }, 90_000)

  it('does not reload when save fails validation', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    await openInspector(page)
    await openScreen(page, 'Site')
    await settingsPanel(page, 'Site').getByLabel('URL').fill('not a url')
    await page.getByRole('button', { name: 'Unsaved' }).click()
    await page.getByRole('dialog', { name: 'Unsaved changes' }).getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('url: Invalid URL').waitFor()
    expect(page.url()).toMatch(/127\.0\.0\.1:4477\/?$/)
    expect(fs.readFileSync(path.join(contentDir, 'site.json'), 'utf8')).not.toContain('not a url')
    await page.close()
  }, 90_000)

  it('removes a button and an emptied text from the page and from the file', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const indexPath = path.join(contentDir, 'pages', 'index.json')
    const original = fs.readFileSync(indexPath, 'utf8')
    try {
      await openClean(page, origin)
      const hero = page.locator('[data-section-id="hero"]')
      await hero.locator('[data-field="sections.0.props.primary.label"]').waitFor()
      await hero.click({ position: { x: 24, y: 80 } })
      await openInspector(page)
      await page.getByRole('tab', { name: 'Section' }).click()
      await page.getByRole('button', { name: 'Remove primary' }).click()
      await page.getByRole('textbox', { name: /^Eyebrow/ }).fill('')
      await hero.locator('[data-field="sections.0.props.primary.label"]').waitFor({ state: 'detached' })
      await hero.locator('[data-field="sections.0.props.eyebrow"]').waitFor({ state: 'detached' })
      await page.getByRole('button', { name: 'Add primary' }).waitFor()
      // A save reloads the page. Wait for that reload, or the next clicks land on the page it replaces.
      const reloaded = page.waitForEvent('load')
      await page.keyboard.press('Control+s')
      await waitFor(() => {
        const hero0 = (JSON.parse(fs.readFileSync(indexPath, 'utf8')) as { sections: { props: Record<string, unknown> }[] }).sections[0]
        return hero0?.props.primary === undefined
      }, 'removed button still in index.json')
      const saved = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as { sections: { props: Record<string, unknown> }[] }
      expect(saved.sections[0]?.props.eyebrow).toBeUndefined()
      expect(saved.sections[0]?.props.secondary).toBeDefined()
      await reloaded
      await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
      // The inspector can come back on the Section tab; select the hero and open it either way.
      await hero.click({ position: { x: 24, y: 80 } })
      const sectionTab = page.getByRole('tab', { name: 'Section' })
      if (!(await sectionTab.isVisible())) await openInspector(page)
      await sectionTab.click()
      await page.getByRole('button', { name: 'Add primary' }).click()
      await hero.locator('[data-field="sections.0.props.primary.label"]').waitFor()
    } finally {
      fs.writeFileSync(indexPath, original)
      await page.close()
    }
  }, 90_000)

  it('opens the section picker on the canvas, whole, wherever it is asked for', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await openClean(page, origin)
    const picker = page.getByRole('listbox', { name: 'Add section' })
    const onCanvas = async () => {
      await picker.waitFor()
      const canvas = await page.evaluate(() => {
        const { left, top, bottom } = document.body.getBoundingClientRect()
        return { left, top, bottom, right: left + document.body.clientWidth }
      })
      const box = () =>
        picker.evaluate((node) => node.getBoundingClientRect().toJSON() as Record<'left' | 'top' | 'right' | 'bottom', number>)
      // It is measured once it is there, and then moved.
      await expect.poll(async () => (await box()).bottom).toBeLessThanOrEqual(canvas.bottom)
      const { left, top, right } = await box()
      expect(left).toBeGreaterThanOrEqual(canvas.left)
      expect(top).toBeGreaterThanOrEqual(canvas.top)
      expect(right).toBeLessThanOrEqual(canvas.right)
      // A click checks that nothing lies over the button.
      await picker.getByRole('button', { name: 'Close' }).click({ timeout: 5_000 })
      await picker.waitFor({ state: 'detached' })
    }
    const fromInspector = async () => {
      await page.getByRole('tab', { name: 'Page', exact: true }).click()
      await page.getByRole('tabpanel').getByRole('button', { name: 'Add section' }).click()
      await onCanvas()
    }
    await fromInspector()
    // Under the bar of a section low on the screen.
    await page.locator('[data-section-id="hero"]').click({ position: { x: 24, y: 80 } })
    await page.locator('[data-section-id="features"]').scrollIntoViewIfNeeded()
    await page.locator('[data-section-id="features"]').click({ position: { x: 5, y: 5 } })
    await page.getByRole('toolbar', { name: 'Section' }).first().getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Add below' }).click()
    await onCanvas()
    // A window it does not fit in: the cards scroll.
    await page.setViewportSize({ width: 1100, height: 480 })
    await fromInspector()
    await page.close()
  }, 60_000)

  it('discards a dirty draft when opening another page', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    const heading = `Discard me ${Date.now()}`
    const title = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    await title.click()
    await title.fill(heading)
    await openScreen(page, 'Pages')
    await page.getByRole('main', { name: 'Pages' }).getByRole('button', { name: 'About', exact: true }).click()
    const dialog = page.getByRole('alertdialog', { name: 'Unsaved changes' })
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'Discard', exact: true }).click()
    await page.waitForURL(/\/about\/?$/)
    expect(fs.readFileSync(path.join(contentDir, 'pages', 'index.json'), 'utf8')).not.toContain(heading)
    await page.close()
  }, 90_000)

  it('cancels navigation away from a dirty draft', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    const heading = `Keep me ${Date.now()}`
    const title = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    await title.click()
    await title.fill(heading)
    await openScreen(page, 'Pages')
    await page.getByRole('main', { name: 'Pages' }).getByRole('button', { name: 'About', exact: true }).click()
    const dialog = page.getByRole('alertdialog', { name: 'Unsaved changes' })
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await dialog.waitFor({ state: 'hidden' })
    expect(page.url()).toMatch(/127\.0\.0\.1:4477\/?$/)
    expect(await title.innerText()).toContain(heading)
    expect(fs.readFileSync(path.join(contentDir, 'pages', 'index.json'), 'utf8')).not.toContain(heading)
    await page.close()
  }, 90_000)

  it('restores a local draft in a new browser context', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await context.newPage()
    await openClean(page, origin)
    const heading = `Restored ${Date.now()}`
    const title = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    await title.click()
    await title.fill(heading)
    await waitForDraft(page, heading)
    const state = await context.storageState()
    await page.close()
    const next = await browser.newContext({ storageState: state, viewport: { width: 1280, height: 900 } })
    const restored = await next.newPage()
    await restored.goto(`${origin}/`, { waitUntil: 'load' })
    const banner = restored.getByRole('status', { name: 'Unsaved draft' })
    await banner.getByText(/Unsaved changes from /).waitFor()
    await banner.getByRole('button', { name: 'Restore' }).click()
    await restored.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]', { hasText: heading }).waitFor()
    expect(fs.readFileSync(path.join(contentDir, 'pages', 'index.json'), 'utf8')).not.toContain(heading)
    await context.close()
    await next.close()
  }, 90_000)

  it('discards a stored draft without writing it', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    const heading = `Discard draft ${Date.now()}`
    const title = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    await title.click()
    await title.fill(heading)
    await waitForDraft(page, heading)
    await page.reload({ waitUntil: 'load' })
    const banner = page.getByRole('status', { name: 'Unsaved draft' })
    await banner.getByRole('button', { name: 'Discard' }).click()
    await banner.waitFor({ state: 'hidden' })
    await page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]', { hasText: heading }).waitFor({
      state: 'hidden',
    })
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).some(
          (key) => key.includes(':page:') && !key.endsWith(':saved') && localStorage.getItem(key)?.includes('Discard draft'),
        ),
      ),
    ).toBe(false)
    expect(fs.readFileSync(path.join(contentDir, 'pages', 'index.json'), 'utf8')).not.toContain(heading)
    await page.close()
  }, 90_000)

  it('warns when the file changed since the draft and still restores it', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await context.newPage()
    await openClean(page, origin)
    const heading = `Conflict ${Date.now()}`
    const title = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    await title.click()
    await title.fill(heading)
    await waitForDraft(page, heading)
    const indexPath = path.join(contentDir, 'pages', 'index.json')
    const disk = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as {
      sections: { props: { heading?: string; marks?: unknown } }[]
    }
    // Another writer changes the heading. Its marks style ranges of the old heading and would fall outside the new
    // one, which the schema rejects, so they go with it; otherwise the dev server refuses the file.
    const diskHeading = `On disk ${Date.now()}`
    disk.sections[0]!.props.heading = diskHeading
    delete disk.sections[0]!.props.marks
    fs.writeFileSync(indexPath, `${JSON.stringify(disk, null, 2)}\n`)
    const state = await context.storageState()
    await page.close()
    // The dev server reloads open pages once it has synced the changed file. Wait until it serves the new heading,
    // so that reload cannot land after Restore and replace the restored draft.
    await waitForServed('/', diskHeading)
    const next = await browser.newContext({ storageState: state, viewport: { width: 1280, height: 900 } })
    const restored = await next.newPage()
    await restored.goto(`${origin}/`, { waitUntil: 'load' })
    const banner = restored.getByRole('status', { name: 'Unsaved draft' })
    await banner.getByText('The file on disk has changed since this draft.').waitFor()
    await banner.getByRole('button', { name: 'Restore' }).click()
    await restored.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]', { hasText: heading }).waitFor()
    await context.close()
    await next.close()
  }, 90_000)

  it('clears the stored draft after a successful save', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    const heading = `Saved draft ${Date.now()}`
    const title = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    await title.click()
    await title.fill(heading)
    await waitForDraft(page, heading)
    await page.keyboard.press('Control+s')
    await waitFor(() => fs.readFileSync(path.join(contentDir, 'pages', 'index.json'), 'utf8').includes(heading), 'saved heading missing')
    await page.waitForFunction(
      (value) =>
        !Object.keys(localStorage).some(
          (key) => key.includes(':page:') && !key.endsWith(':saved') && (localStorage.getItem(key)?.includes(value) ?? false),
        ),
      heading,
    )
    await page.close()
  }, 90_000)

  it('warns when another tab saves the page', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await context.newPage()
    const other = await context.newPage()
    await openClean(page, origin)
    await openClean(other, origin)
    const heading = `Other tab ${Date.now()}`
    const title = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    await title.click()
    await title.fill(heading)
    await page.keyboard.press('Control+s')
    await waitFor(() => fs.readFileSync(path.join(contentDir, 'pages', 'index.json'), 'utf8').includes(heading), 'other tab save missing')
    await other.getByRole('region', { name: 'Notifications' }).getByText('Another tab saved this page.').waitFor()
    await context.close()
  }, 90_000)

  it('creates, edits, and renders a rich text list, and strips pasted headings and images', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    const sub = page.locator('[data-section-id="hero"] [data-field="sections.0.props.sub"]')
    await sub.click()
    // Start from an empty field: the click lands mid-sentence, and the list would wrap the placeholder copy around it.
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('Backspace')
    await page.getByRole('button', { name: 'Bulleted list' }).click()
    await page.keyboard.type('Alpha')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Beta')
    await expectList(sub, 'Alpha', 'Beta')
    // A save reloads the page. Wait for that reload, or the paste below lands on the page it replaces.
    const reloaded = page.waitForEvent('load')
    await page.keyboard.press('Control+s')
    const indexPath = path.join(contentDir, 'pages', 'index.json')
    await waitFor(() => fs.readFileSync(indexPath, 'utf8').includes('- Alpha'), 'bullet list was not saved')
    await reloaded
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
    await page.locator('[data-section-id="hero"] ul li', { hasText: 'Alpha' }).waitFor()
    await page.locator('[data-section-id="hero"] ul li', { hasText: 'Beta' }).waitFor()

    await sub.click()
    await page.keyboard.press('Control+a')
    await page.evaluate(() => {
      const field = document.querySelector('[data-section-id="hero"] [data-field="sections.0.props.sub"]')
      if (!(field instanceof HTMLElement)) throw new Error('rich field missing')
      field.focus()
      const data = new DataTransfer()
      data.setData('text/html', '<h2>Nope</h2><p>Keep me</p><img src="/x.png" alt="pic"><ul><li>Listed</li></ul>')
      data.setData('text/plain', '# Nope\nKeep me\n![pic](/x.png)\n- Listed')
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'clipboardData', { value: data })
      field.dispatchEvent(event)
    })
    expect(await sub.locator('h1, h2, h3, img').count()).toBe(0)
    expect(await sub.innerText()).toContain('Keep me')
    expect(await sub.innerText()).toContain('Listed')
    expect(await sub.innerText()).not.toContain('Nope')
    expect(await sub.innerText()).not.toContain('pic')
    await page.close()
  }, 90_000)

  it('uses an icon toolbar with the section name and confirms duplicate and delete', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    await page.locator('[data-section-id="hero"]').click({ position: { x: 24, y: 80 } })
    const toolbar = page.getByRole('toolbar', { name: 'Section' })
    await toolbar.waitFor()
    expect(await toolbar.getByRole('button').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))).toEqual([
      'Move up',
      'Move down',
      'Add',
      'Duplicate',
      'Settings',
      'Delete',
    ])
    expect(await toolbar.locator('svg').count()).toBe(6)
    for (const label of ['Move up', 'Move down', 'Add', 'Duplicate', 'Settings', 'Delete']) {
      expect(await toolbar.getByRole('button', { name: label, exact: true }).getAttribute('title')).toBe(label)
    }
    const name = toolbar.locator('.bm-toolbar-name')
    expect(await name.innerText()).toMatch(/^Hero · #/)
    expect(await name.getAttribute('title')).toBe(await name.innerText())
    expect(await toolbar.getByRole('button', { name: 'Move up', exact: true }).isDisabled()).toBe(true)
    await page.locator('[data-section-id="cta"]').click({ position: { x: 24, y: 40 } })
    await toolbar.getByRole('button', { name: 'Move down', exact: true }).waitFor()
    expect(await toolbar.getByRole('button', { name: 'Move down', exact: true }).isDisabled()).toBe(true)

    await page.locator('[data-section-id="hero"]').click({ position: { x: 24, y: 80 } })
    await toolbar.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Add above' }).click()
    await page.getByRole('listbox', { name: 'Add section' }).getByRole('button', { name: 'Logo strip' }).click()
    await page.locator('[data-section-id="logoStrip"]').waitFor()

    await page.locator('[data-section-id="hero"]').click({ position: { x: 24, y: 80 } })
    await toolbar.getByRole('button', { name: 'Duplicate', exact: true }).click()
    const duplicate = page.getByRole('alertdialog', { name: 'Duplicate section' })
    await duplicate.waitFor()
    await page.waitForFunction(() => {
      const active = document.getElementById('bearminion-editor-host')?.shadowRoot?.activeElement
      return active instanceof HTMLButtonElement && active.textContent?.trim() === 'Duplicate'
    })
    await page.keyboard.press('Escape')
    await duplicate.waitFor({ state: 'hidden' })
    expect(await page.locator('[data-section-id="hero-2"]').count()).toBe(0)

    await toolbar.getByRole('button', { name: 'Duplicate', exact: true }).click()
    await duplicate.getByRole('button', { name: 'Duplicate' }).click()
    await page.locator('[data-section-id="hero-2"]').waitFor()

    await page.locator('[data-section-id="hero-2"]').click({ position: { x: 24, y: 140 } })
    await toolbar.getByRole('button', { name: 'Delete', exact: true }).click()
    const remove = page.getByRole('alertdialog', { name: 'Delete section' })
    await remove.getByRole('button', { name: 'Cancel' }).click()
    expect(await page.locator('[data-section-id="hero-2"]').count()).toBe(1)
    await toolbar.getByRole('button', { name: 'Delete', exact: true }).click()
    await remove.getByRole('button', { name: 'Delete' }).click()
    await page.locator('[data-section-id="hero-2"]').waitFor({ state: 'detached' })

    await page.locator('[data-section-id="hero"]').click({ position: { x: 24, y: 80 } })
    await toolbar.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('tab', { name: 'Section', selected: true }).waitFor()
    await page.locator('[data-editor-field="section:hero"]').waitFor()
    await shot(page, 'section_toolbar.png')
    await page.close()
  }, 90_000)

  it('keeps the section toolbar inset from its section corner and scrolls it away with the section', async () => {
    const inset = 8
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    const hero = page.locator('[data-section-id="hero"]')
    await hero.click({ position: { x: 24, y: 160 } })
    const toolbar = page.getByRole('toolbar', { name: 'Section' })
    await toolbar.waitFor()

    const read = () =>
      page.evaluate(() => {
        const bar = document.getElementById('bearminion-editor-host')?.shadowRoot?.querySelector('[role="toolbar"][aria-label="Section"]')
        const section = document.querySelector('[data-section-id="hero"]')
        if (!(bar instanceof HTMLElement) || !(section instanceof HTMLElement)) return null
        const barBox = bar.getBoundingClientRect()
        const sectionBox = section.getBoundingClientRect()
        return { top: barBox.top, left: barBox.left, right: barBox.right, sectionTop: sectionBox.top, sectionLeft: sectionBox.left }
      })

    // The bar sits `inset` px inside the section's top-left corner.
    const glued = await read()
    if (!glued) throw new Error('toolbar metrics missing')
    expect(Math.abs(glued.top - (glued.sectionTop + inset))).toBeLessThan(2)
    expect(Math.abs(glued.left - (glued.sectionLeft + inset))).toBeLessThan(2)

    // It is not pinned under the header: once the section's top edge is gone, so is the bar.
    await page.evaluate(() => {
      const section = document.querySelector('[data-section-id="hero"]')
      if (!(section instanceof HTMLElement)) return
      // In the editor shell the page scrolls inside <body>.
      const scroller = document.documentElement.hasAttribute('data-bearminion-shell') ? document.body : document.documentElement
      scroller.scrollTop += section.getBoundingClientRect().bottom + 8
    })
    await toolbar.waitFor({ state: 'hidden' })

    await page.evaluate(() => {
      document.body.scrollTop = 0
      document.documentElement.scrollTop = 0
    })
    await toolbar.waitFor()
    const restored = await read()
    if (!restored) throw new Error('restored toolbar metrics missing')
    expect(Math.abs(restored.top - (restored.sectionTop + inset))).toBeLessThan(2)

    // Hovering another section moves the bar to it.
    await page.evaluate(() => {
      const section = document.querySelector('[data-section-id="features"]')
      if (section instanceof HTMLElement) section.scrollIntoView({ block: 'start', behavior: 'instant' })
    })
    const features = await page.evaluate(() => {
      const section = document.querySelector('[data-section-id="features"]')
      if (!(section instanceof HTMLElement)) return null
      const box = section.getBoundingClientRect()
      return { x: Math.max(24, box.left + 40), y: Math.max(box.top, 0) + 120 }
    })
    if (!features) throw new Error('features box missing')
    await page.mouse.move(features.x, features.y)
    await page.waitForFunction(() => {
      const name = document.getElementById('bearminion-editor-host')?.shadowRoot?.querySelector('.bm-toolbar-name')
      return name?.textContent?.includes('Features') ?? false
    })

    // The inspector pulls the bar's right edge in with the canvas.
    await page.evaluate(() => {
      document.body.scrollTop = 0
    })
    await openInspector(page)
    await page.getByRole('separator', { name: 'Resize inspector' }).waitFor()
    await hero.hover({ position: { x: 24, y: 160 } })
    await toolbar.waitFor()
    const withSidebar = await read()
    if (!withSidebar) throw new Error('sidebar toolbar metrics missing')
    const width = Number(await page.getByRole('separator', { name: 'Resize inspector' }).getAttribute('aria-valuenow'))
    expect(withSidebar.right).toBeLessThanOrEqual(1280 - width + 1)
    expect(Math.abs(withSidebar.left - (withSidebar.sectionLeft + inset))).toBeLessThan(2)
    await page.getByRole('separator', { name: 'Resize inspector' }).focus()
    await page.keyboard.press('ArrowLeft')
    await page.waitForFunction(
      (next) =>
        document.getElementById('bearminion-editor-host')?.shadowRoot?.querySelector('[role=separator]')?.getAttribute('aria-valuenow') ===
        String(next),
      width + 16,
    )
    await hero.hover({ position: { x: 24, y: 160 } })
    await page.waitForFunction(
      (edge) => {
        const bar = document.getElementById('bearminion-editor-host')?.shadowRoot?.querySelector('[role="toolbar"][aria-label="Section"]')
        return bar instanceof HTMLElement && bar.getBoundingClientRect().right <= edge
      },
      1280 - (width + 16) + 1,
    )
    await page.close()
  }, 90_000)

  it('formats a heading word and edits a button link', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    await page.goto(`${origin}/about`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
    const title = page.locator('[data-section-id="intro"] [data-field$=".heading"]')
    await title.locator('.bm-em', { hasText: 'work' }).waitFor()
    await page.evaluate(() => {
      const field = document.querySelector('[data-section-id="intro"] [data-field$=".heading"]')
      if (!(field instanceof HTMLElement)) return
      const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT)
      let node = walker.nextNode()
      while (node) {
        const text = node.textContent ?? ''
        const at = text.indexOf('work')
        if (at >= 0) {
          const range = document.createRange()
          range.setStart(node, at)
          range.setEnd(node, at + 'work'.length)
          const selection = document.getSelection()
          selection?.removeAllRanges()
          selection?.addRange(range)
          document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
          return
        }
        node = walker.nextNode()
      }
    })
    const format = page.getByRole('toolbar', { name: 'Heading format' })
    await format.waitFor()
    await shot(page, 'heading_format_bar.png')
    await format.getByRole('button', { name: 'Mono', exact: true }).click()
    await title.locator('.font-mono', { hasText: 'work' }).waitFor()

    await page.goto(`${origin}/`, { waitUntil: 'networkidle' })

    await page.locator('[data-section-id="hero"] [data-field="sections.0.props.primary.label"]').click()
    const dialog = page.getByRole('dialog', { name: 'Edit link' })
    await dialog.waitFor()
    await shot(page, 'link_popover.png')
    await dialog.getByLabel('Open in new window').check()
    await openAdvanced(dialog)
    await dialog.getByLabel('ID').fill('get-starter')
    expect(await dialog.getByLabel('Analytics').count()).toBe(0)
    await dialog.getByRole('button', { name: 'Apply' }).click()
    const cta = page.locator('[data-section-id="hero"] [data-field="sections.0.props.primary.label"]')
    await page.waitForFunction(() => {
      const node = document.querySelector('[data-section-id="hero"] [data-field$=".primary.label"]')
      return node instanceof HTMLElement && node.id === 'get-starter' && node.getAttribute('target') === '_blank'
    })
    expect(await cta.getAttribute('target')).toBe('_blank')
    expect(await cta.getAttribute('rel')).toContain('noopener')
    expect(await cta.getAttribute('id')).toBe('get-starter')

    await page.locator('[data-section-id="hero"] [data-field="sections.0.props.primary.label"]').click()
    await openAdvanced(dialog)
    await dialog.getByLabel('ID').fill('features')
    await dialog.getByRole('button', { name: 'Apply' }).click()
    await page.keyboard.press('Control+s')
    await page.getByText('Link id "features" collides with section anchor "features"').waitFor()
    await page.close()
  }, 90_000)

  it('removes an optional button from its edit popover', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    const label = page.locator('[data-section-id="hero"] [data-field="sections.0.props.primary.label"]')
    await label.click()
    const dialog = page.getByRole('dialog', { name: 'Edit link' })
    await dialog.waitFor()
    await dialog.getByRole('button', { name: 'Remove', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await label.waitFor({ state: 'detached' })
    await page.close()
  }, 60_000)

  it('previews the Design tab palette live on the page', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    await openInspector(page)
    await openScreen(page, 'Design')
    const hex = page.getByLabel('Brand hex')
    await hex.fill('#1d4ed8')
    await page.waitForFunction(() => document.getElementById('bm-theme')?.textContent?.includes('--t-base-accent'))
    const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--t-base-accent').trim())
    expect(accent).toMatch(/^oklch\(0\.4\d+ /)
    await page.getByRole('button', { name: 'Reset brand color' }).click()
    await page.waitForFunction(() => document.getElementById('bm-theme')?.textContent === '')
    await page.close()
  }, 60_000)

  it('opens the footer settings from the footer bar', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    await page.locator('[data-organism="footer"]').scrollIntoViewIfNeeded()
    await page.getByRole('toolbar', { name: 'Footer' }).getByRole('button', { name: 'Footer settings' }).click()
    await settingsPanel(page, 'Footer').waitFor()
    await page.close()
  }, 60_000)

  it('switches the Powered by BearMinion footer link off and on', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    const link = page.locator('[data-organism="footer"] a[data-powered-by]')
    await link.scrollIntoViewIfNeeded()
    expect(await link.getAttribute('href')).toBe('https://bearminion.com')
    await page.getByRole('toolbar', { name: 'Footer' }).getByRole('button', { name: 'Footer settings' }).click()
    const toggle = page.getByRole('switch', { name: 'Powered by BearMinion' })
    expect(await toggle.isChecked()).toBe(true)
    await toggle.uncheck()
    await link.waitFor({ state: 'detached' })
    await toggle.check()
    await link.waitFor()
    await page.close()
  }, 60_000)

  it('offers a name or logo image for the brand, with a height slider', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    await openInspector(page)
    await openScreen(page, 'Navigation')
    await page.getByRole('radio', { name: 'Logo image' }).click()
    await page.locator('[data-editor-field="brandLogo"]').waitFor()
    const slider = page.getByRole('slider', { name: 'Logo height' })
    await slider.fill('40')
    expect(await page.getByText('40 px').count()).toBeGreaterThan(0)
    await page.getByRole('radio', { name: 'Name' }).click()
    await page.locator('[data-editor-field="brandLogo"]').waitFor({ state: 'detached' })
    await page.close()
  }, 60_000)

  it('hides all editor chrome in preview and returns with Exit preview or Esc', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    await openInspector(page)
    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    const exit = page.getByRole('button', { name: 'Exit preview' })
    await exit.waitFor()
    expect(await page.getByRole('toolbar').count()).toBe(0)
    expect(await page.getByRole('complementary', { name: 'Inspector' }).count()).toBe(0)
    expect(await editorNav(page).count()).toBe(0)
    // The slimmer bar: the page starts right under it, and Exit preview fills its corner.
    const [bar, button, top] = await Promise.all([
      page.locator('.bm-topbar').boundingBox(),
      exit.boundingBox(),
      page.evaluate(() => Math.round(document.body.getBoundingClientRect().top)),
    ])
    expect(top).toBe(bar?.height)
    expect((button?.x ?? 0) + (button?.width ?? 0)).toBe(1280)
    // The same widths as in the editor, and the one picked stays on the way out and back in.
    await page.getByRole('radio', { name: /^Mobile/ }).click()
    const frame = page.getByRole('region', { name: 'Mobile preview' })
    expect((await frame.locator('iframe').boundingBox())?.width).toBe(390)
    await exit.click()
    await editorNav(page).waitFor()
    expect(await frame.count()).toBe(1)
    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    await exit.waitFor()
    expect(await frame.count()).toBe(1)
    await page.getByRole('radio', { name: 'Desktop' }).click()
    expect(await frame.count()).toBe(0)
    await exit.click()
    await page.getByRole('tab', { name: 'Page', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    await exit.waitFor()
    await page.keyboard.press('Escape')
    await exit.waitFor({ state: 'detached' })
    await page.close()
  }, 60_000)

  it('remembers the inspector width, between 280 and 560px', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    await openInspector(page)
    const handle = page.getByRole('separator', { name: 'Resize inspector' })
    await handle.focus()
    await handle.dblclick()
    expect(await handle.getAttribute('aria-valuenow')).toBe('352')
    await page.keyboard.press('ArrowLeft')
    expect(await handle.getAttribute('aria-valuenow')).toBe('368')
    await page.keyboard.press('End')
    expect(await handle.getAttribute('aria-valuenow')).toBe('560')
    await page.keyboard.press('Home')
    expect(await handle.getAttribute('aria-valuenow')).toBe('280')
    await handle.dblclick()
    await page.keyboard.press('ArrowLeft')
    await page.waitForFunction(
      () =>
        document.getElementById('bearminion-editor-host')?.shadowRoot?.querySelector('[role=separator]')?.getAttribute('aria-valuenow') ===
        '368',
    )
    await shot(page, 'inspector_resized.png')
    await page.reload({ waitUntil: 'networkidle' })
    // The inspector was open before the reload, so it comes back open, at the same width.
    await page.getByRole('separator', { name: 'Resize inspector' }).waitFor()
    expect(await page.getByRole('separator', { name: 'Resize inspector' }).getAttribute('aria-valuenow')).toBe('368')
    await page.close()
  }, 90_000)

  it('comes back to the same view and inspector after a reload', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    await openInspector(page)
    expect(await page.getByRole('tab', { name: 'Page', exact: true }).getAttribute('aria-selected')).toBe('true')
    await openScreen(page, 'Site')
    await page.reload({ waitUntil: 'networkidle' })
    await settingsPanel(page, 'Site').waitFor()
    await settingsPanel(page, 'Site').getByRole('button', { name: 'Close Site settings' }).click()
    await page.getByRole('button', { name: 'Hide inspector' }).click()
    await page.reload({ waitUntil: 'networkidle' })
    await editorNav(page).waitFor()
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
    expect(await page.getByRole('separator', { name: 'Resize inspector' }).count()).toBe(0)
    expect(await settingsPanel(page, 'Site').count()).toBe(0)
    await openInspector(page)
    expect(await page.getByRole('tab', { name: 'Page', exact: true }).getAttribute('aria-selected')).toBe('true')
    await page.close()
  }, 90_000)

  it('collapses the navigation to a rail and keeps it that way', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    // The starter declares no taxonomies: the navigation has no group for them.
    expect(await editorNav(page).getByRole('group', { name: 'Taxonomies' }).count()).toBe(0)
    expect(await editorNav(page).getByRole('group', { name: 'Content' }).count()).toBe(1)
    const collapse = page.getByRole('button', { name: 'Collapse sidebar' })
    await collapse.click()
    await page.getByRole('button', { name: 'Expand sidebar' }).waitFor()
    // The page moves with the navigation: its left edge follows the rail.
    await page.waitForFunction(() => Math.round(document.body.getBoundingClientRect().left) === 56)
    await page.reload({ waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Expand sidebar' }).waitFor()
    // In a short window the rail scrolls under a bar drawn over it: the items keep the rail's full width.
    expect(await page.locator('.bm-thin-scroll-thumb').count()).toBe(0)
    await page.setViewportSize({ width: 1280, height: 480 })
    const thumb = page.locator('.bm-thin-scroll-thumb')
    await thumb.waitFor()
    const widths = () => page.locator('.bm-thin-scroll-view').evaluate((node) => [node.clientWidth, node.getBoundingClientRect().width])
    const [inner, outer] = await widths()
    expect(inner).toBe(outer)
    const box = await thumb.boundingBox()
    if (!box) throw new Error('no scrollbar')
    await page.mouse.move(box.x + 5, box.y + 10)
    await page.mouse.down()
    await page.mouse.move(box.x + 5, box.y + 400, { steps: 5 })
    await page.mouse.up()
    expect(
      await page.locator('.bm-thin-scroll-view').evaluate((node) => Math.round(node.scrollHeight - node.clientHeight - node.scrollTop)),
    ).toBe(0)
    await page.setViewportSize({ width: 1280, height: 900 })
    await thumb.waitFor({ state: 'detached' })
    await page.keyboard.press('Control+Backslash')
    await page.getByRole('button', { name: 'Collapse sidebar' }).waitFor()
    await page.waitForFunction(() => Math.round(document.body.getBoundingClientRect().left) === 248)
    await page.close()
  }, 60_000)

  it('shows the page in the top bar, and only what a screen that covers it needs', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await openClean(page, origin)
    const bar = page.locator('.bm-topbar')
    const steps = bar.getByRole('button', { name: /^Undo history/ })
    expect(await bar.locator('.bm-topbar-title').textContent()).toBe('Home')
    expect(await steps.textContent()).toBe('0/0')
    expect(await steps.isDisabled()).toBe(true)
    expect(await bar.getByRole('button', { name: 'Saved', exact: true }).isDisabled()).toBe(true)

    const title = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
    const original = (await title.textContent()) ?? ''
    await title.click()
    await title.fill('Steps and all')
    await expect.poll(() => steps.textContent()).toBe('1/1')
    await steps.click()
    const list = page.getByRole('dialog', { name: 'Undo history' })
    await list.getByRole('button', { name: 'Go back to step 0' }).click()
    // The page is redrawn a moment after the step.
    await expect.poll(() => title.textContent()).toBe(original)
    await expect.poll(() => steps.textContent()).toBe('0/1')
    // It opens under the arrows, not at the right edge like the list of changes.
    const [from, under] = await Promise.all([list.boundingBox(), bar.locator('[data-undo]').boundingBox()])
    expect(Math.abs((from?.x ?? 0) - (under?.x ?? 0))).toBeLessThan(2)
    await page.keyboard.press('Escape')

    // Nothing to save and no page in view: an empty bar, with no way back spelled out.
    await openScreen(page, 'Media')
    await page.getByRole('main', { name: 'Media' }).waitFor()
    expect(await bar.locator('.bm-topbar-title, [data-undo], .bm-viewport, .bm-preview-btn, .bm-save').count()).toBe(0)
    // Navigation edits what the page shows, so the page keeps its bar.
    await openScreen(page, 'Navigation')
    await settingsPanel(page, 'Navigation').waitFor()
    expect(await bar.locator('.bm-topbar-title').textContent()).toBe('Home')
    await bar.getByRole('button', { name: 'Redo', exact: true }).click()
    await expect.poll(() => title.textContent()).toBe('Steps and all')

    // The heading, and what styled a word of the old one. Unsaved edits keep Save in reach on every screen, and the
    // open page comes back from its listing with them.
    await openScreen(page, 'Media')
    await bar.locator('.bm-save:enabled').waitFor()
    expect(await bar.getByRole('button', { name: /^Unsaved · \d+ changes$/ }).isVisible()).toBe(true)
    await openScreen(page, 'Pages')
    await page.getByRole('main', { name: 'Pages' }).getByRole('button', { name: 'Home', exact: true }).click()
    await expect.poll(() => title.textContent()).toBe('Steps and all')
    await page.close()
  }, 90_000)

  it('asks before Media deletes an image, and keeps it on Cancel', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const file = path.join(uploadsDir, 'unused-pixel-1a2b3c4d.png')
    fs.writeFileSync(file, png)
    try {
      await openClean(page, origin)
      await openScreen(page, 'Media')
      const media = page.getByRole('main', { name: 'Media' })
      const remove = media.getByRole('button', { name: 'Delete unused-pixel-1a2b3c4d.png' })
      await remove.click()
      const dialog = page.getByRole('alertdialog', { name: 'Delete image' })
      expect(await dialog.innerText()).toContain('unused-pixel-1a2b3c4d.png')
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      expect(fs.existsSync(file)).toBe(true)
      await remove.click()
      await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
      await remove.waitFor({ state: 'detached' })
      expect(fs.existsSync(file)).toBe(false)
    } finally {
      fs.rmSync(file, { force: true })
      await page.close()
    }
  }, 60_000)

  it('opens Media, History and Site status with no page errors', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await openClean(page, origin)
    await openScreen(page, 'Media')
    await page.getByRole('main', { name: 'Media' }).waitFor()
    await openScreen(page, 'History')
    await page.getByRole('main', { name: 'History' }).waitFor()
    await openScreen(page, 'Site status')
    await page.getByRole('region', { name: 'Status' }).waitFor()
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('offers a newer stylesheet in Site status without calling the site out of date', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await page.route('**/status', async (route) => {
      const response = await route.fetch()
      const status = (await response.json()) as { siteFiles: Record<string, unknown> }
      status.siteFiles = { total: 59, changed: [], styles: { path: 'src/styles/global.css', state: 'update' } }
      await route.fulfill({ response, json: status })
    })
    await openClean(page, origin)
    await openScreen(page, 'Site status')
    const files = page.locator('[data-site-files]')
    await files.getByText('59 · all up to date').waitFor()
    await files.getByText('npx bearminion@latest add site-files --styles', { exact: true }).waitFor()
    expect(await files.getByRole('listitem').textContent()).toBe('src/styles/global.cssOlder, kept')
    await files.scrollIntoViewIfNeeded()
    await shot(page, 'site_status_styles.png')
    await page.close()
  }, 60_000)

  it('lists the pages with their status, and opens one from the table', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    await openScreen(page, 'Pages')
    const listing = page.getByRole('main', { name: 'Pages' })
    const table = listing.getByRole('table', { name: 'Pages' })
    await table.waitFor()
    await shot(page, 'pages_listing.png')
    await listing.getByRole('searchbox', { name: 'Search pages' }).fill('abo')
    expect(await table.locator('tbody tr').count()).toBe(1)
    await listing.getByRole('button', { name: 'About', exact: true }).click()
    await page.waitForURL(/\/about\/?$/)
    await page.getByRole('tab', { name: 'Page', exact: true }).waitFor()
    expect(await page.getByRole('main', { name: 'Pages' }).count()).toBe(0)
    await page.close()
  }, 60_000)

  it('keeps unsaved edits when another page is duplicated and deleted from the list', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const copy = path.join(contentDir, 'pages', 'about-copy.json')
    try {
      await openClean(page, origin)
      const kept = `Not saved ${Date.now()}`
      const title = page.locator('[data-section-id="hero"] [data-field="sections.0.props.heading"]')
      await title.click()
      await title.fill(kept)
      await openScreen(page, 'Pages')
      const listing = page.getByRole('main', { name: 'Pages' })
      const row = (name: string) => listing.getByRole('row').filter({ has: page.getByRole('button', { name, exact: true }) })
      // Each file written makes the dev server reload the page. Vite's own reload went past the editor and lost the draft a
      // second after the delete; the editor's reload asked about the unsaved edit after every action. Neither may come:
      // a prompt is counted (and closed, so the test goes on).
      let prompts = 0
      const staying = page.getByRole('alertdialog', { name: 'Unsaved changes' }).getByRole('button', { name: 'Cancel' })
      await page.addLocatorHandler(staying, async () => {
        prompts += 1
        await staying.click()
      })

      await row('About').hover()
      await row('About').getByRole('button', { name: 'Duplicate', exact: true }).click()
      await row('About (copy)').waitFor()
      expect(fs.existsSync(copy)).toBe(true)
      await row('About (copy)').hover()
      await row('About (copy)').getByRole('button', { name: 'Delete', exact: true }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click()
      await row('About (copy)').waitFor({ state: 'detached' })
      expect(fs.existsSync(copy)).toBe(false)

      // The reloads of the delete come after its answer: give them time to arrive.
      await page.waitForTimeout(1500)
      await page.keyboard.press('Escape')
      expect(await title.innerText()).toContain(kept)
      await page.getByRole('button', { name: /^Unsaved/ }).waitFor()
      expect(prompts).toBe(0)
    } finally {
      await page.close()
      fs.rmSync(copy, { force: true })
    }
  }, 90_000)

  it('deletes the page being edited and goes to the home page, without asking about its unsaved edits', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const about = path.join(contentDir, 'pages', 'about.json')
    await page.goto(`${origin}/about`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
    const heading = page.locator('[data-section-id] [data-field$=".heading"]').first()
    await heading.click()
    await heading.fill(`Not saved ${Date.now()}`)
    await openScreen(page, 'Pages')
    const listing = page.getByRole('main', { name: 'Pages' })
    const row = listing.getByRole('row').filter({ has: page.getByRole('button', { name: 'About', exact: true }) })
    await row.hover()
    await row.getByRole('button', { name: 'Delete', exact: true }).click()
    const dialog = page.getByRole('alertdialog')
    expect(await dialog.innerText()).toContain('It is open in the editor, which goes to another page, and its unsaved changes are lost.')
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.waitForURL(`${origin}/`)
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
    expect(fs.existsSync(about)).toBe(false)
    expect(await page.getByRole('alertdialog', { name: 'Unsaved changes' }).count()).toBe(0)
    // The list stays open, without the deleted page.
    await page.getByRole('main', { name: 'Pages' }).waitFor()
    expect(await page.getByRole('main', { name: 'Pages' }).getByRole('button', { name: 'About', exact: true }).count()).toBe(0)
    expect(await page.getByRole('button', { name: /^Unsaved/ }).count()).toBe(0)
  }, 90_000)

  it('paints stats labels with the section tone', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await page.goto(`${origin}/variants`, { waitUntil: 'load' })
    const row = page.locator('#stats-row')
    const split = page.locator('#stats-split')
    await row.waitFor()
    await split.scrollIntoViewIfNeeded()
    const tone = async (root: ReturnType<Page['locator']>, selector: string) =>
      root
        .locator(selector)
        .first()
        .evaluate((node) => getComputedStyle(node).color)
    const baseLabel = await tone(row, 'dt')
    const inverseLabel = await tone(split, 'dt')
    const inverseValue = await tone(split, 'dd')
    expect(inverseLabel).not.toBe(baseLabel)
    expect(inverseValue).not.toBe(baseLabel)
    const light = (color: string) => {
      const oklch = /oklch\(\s*([\d.]+)/.exec(color)
      if (oklch?.[1]) return Number(oklch[1]) >= 0.7
      const match = color.match(/[\d.]+/g)?.map(Number) ?? []
      return (match[0] ?? 0) > 160 && (match[1] ?? 0) > 160 && (match[2] ?? 0) > 160
    }
    expect(light(inverseLabel)).toBe(true)
    expect(light(inverseValue)).toBe(true)
    await page.close()
  }, 90_000)

  it('adds a media section as an empty frame and plays the file linked in its settings', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await openClean(page, origin)
    const toolbar = page.getByRole('toolbar', { name: 'Section' })
    await page.locator('[data-section-id="hero"]').click({ position: { x: 24, y: 80 } })
    await toolbar.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Add below' }).click()
    await page.getByRole('listbox', { name: 'Add section' }).getByRole('button', { name: 'Media', exact: true }).click()
    const section = page.locator('[data-section-id="media"]')
    const empty = section.getByText('Add a video link in the section settings')
    await empty.waitFor()
    expect(await section.locator('video').count()).toBe(0)

    // The frame's middle: the section's top edge can sit under the sticky header, depending on what is above it.
    await empty.click()
    // A click selects the section; the sidebar may already be open on it, otherwise Settings opens it.
    const form = page.locator('[data-editor-field="section:media"]')
    if (!(await form.isVisible())) await toolbar.getByRole('button', { name: 'Settings', exact: true }).click()
    await form.waitFor()
    // The label carries the optional field's help button, so its name is "Video About Video", not "Video".
    await page.getByRole('textbox', { name: /^Video\b/ }).fill('/videos/demo.webm')
    // A linked file waits behind a play button, like a YouTube link: nothing loads until the visitor presses it.
    const player = section.locator('[data-media-player][data-kind="file"]')
    await player.waitFor()
    expect(await player.getAttribute('data-src')).toBe('/videos/demo.webm')
    expect(await section.locator('video').count()).toBe(0)

    // A looping video is muted and bound by the page script, which takes its controls away while it plays. The file
    // here does not exist, so play() fails once it is on screen and the controls come back; that is not checked.
    await choose(page, 'Video playback', 'Loop')
    await section.locator('video[data-video-loop]').waitFor({ state: 'attached' })
    await page.waitForFunction(() => {
      const node = document.querySelector('[data-section-id="media"] video')
      return node instanceof HTMLVideoElement && node.muted && node.loop && node.dataset.bound === 'true'
    })

    // Back to controls: the file plays from the button. While editing, a click selects what is under it; in preview
    // the button works as on the live site.
    await choose(page, 'Video playback', 'Controls')
    await player.waitFor()
    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    await page.getByRole('button', { name: 'Exit preview' }).waitFor()
    await player.getByRole('button', { name: 'Play video: Product walkthrough' }).click()
    const video = section.locator('video')
    await video.waitFor({ state: 'attached' })
    expect(await video.getAttribute('src')).toBe('/videos/demo.webm')
    expect(await video.getAttribute('aria-label')).toBe('Product walkthrough')
    expect(await video.evaluate((node) => (node as HTMLVideoElement).controls)).toBe(true)
    expect(errors, server?.logs()).toEqual([])
    await page.close()
  }, 60_000)

  it('shows the hero command in the chosen style, hides the primary button, and copies the command', async () => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      permissions: ['clipboard-read', 'clipboard-write'],
    })
    const page = await context.newPage()
    await openClean(page, origin)
    const hero = page.locator('[data-section-id="hero"]')
    expect(await hero.locator('[data-command-line]').count()).toBe(0)
    await hero.click({ position: { x: 24, y: 80 } })
    await page.getByRole('toolbar', { name: 'Section' }).getByRole('button', { name: 'Settings', exact: true }).click()
    await page.locator('[data-editor-field="section:hero"]').waitFor()
    // While the style is Off the command is not used, so its field is hidden.
    expect(await page.getByRole('textbox', { name: /^Command/ }).count()).toBe(0)

    await choose(page, 'Install command', 'Action')
    await page.getByRole('textbox', { name: /^Command/ }).fill('npm create bearminion@latest')
    const line = hero.locator('[data-command-line]')
    await line.waitFor()
    expect(await line.locator('[data-command]').innerText()).toBe('npm create bearminion@latest')
    // `action` takes the secondary button's place in the row.
    await hero.locator('[data-field="sections.0.props.secondary.label"]').waitFor({ state: 'detached' })
    expect(await hero.locator('[data-field="sections.0.props.primary.label"]').count()).toBe(1)
    expect(await page.getByRole('button', { name: /^Edit link: Primary/ }).count()).toBe(1)
    await page.getByRole('switch', { name: 'Primary button' }).uncheck()
    await hero.locator('[data-field="sections.0.props.primary.label"]').waitFor({ state: 'detached' })
    expect(await page.getByRole('button', { name: /^Edit link: Primary/ }).count()).toBe(0)

    await choose(page, 'Install command', 'Terminal')
    await hero.getByText('Terminal', { exact: true }).waitFor()
    await hero.locator('[data-field="sections.0.props.secondary.label"]').waitFor()

    // While editing, a click on the page selects what is under it; in preview the button works as on the live site.
    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    await page.getByRole('button', { name: 'Exit preview' }).waitFor()
    await line.getByRole('button', { name: 'Copy command' }).click()
    await line.getByText('Copied', { exact: true }).waitFor()
    expect(await line.locator('[role="status"]').innerText()).toBe('Command copied')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('npm create bearminion@latest')
    await context.close()
  }, 60_000)

  it('adds a Media section and plays a YouTube link only after the visitor presses play', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    const thirdParty: string[] = []
    // Nothing is fetched from YouTube in the test: requests are recorded and refused.
    await page.route(/youtube|ytimg/, (route) => {
      thirdParty.push(route.request().url())
      return route.abort()
    })
    await openClean(page, origin)
    const toolbar = page.getByRole('toolbar', { name: 'Section' })
    await page.locator('[data-section-id="hero"]').click({ position: { x: 24, y: 80 } })
    await toolbar.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Add below' }).click()
    await page.getByRole('listbox', { name: 'Add section' }).getByRole('button', { name: 'Media', exact: true }).click()
    const section = page.locator('[data-section-id="media"]')
    const empty = section.getByText('Add a video link in the section settings')
    await empty.waitFor()

    await empty.click()
    const form = page.locator('[data-editor-field="section:media"]')
    if (!(await form.isVisible())) await toolbar.getByRole('button', { name: 'Settings', exact: true }).click()
    await form.waitFor()
    await page.getByRole('textbox', { name: /^Video/ }).fill('https://youtu.be/abcdefghijk')
    const play = section.getByRole('button', { name: 'Play video: Product walkthrough' })
    await play.waitFor()
    expect(await section.locator('iframe').count()).toBe(0)
    expect(await section.locator('img').getAttribute('src')).toBe('https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg')

    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    await page.getByRole('button', { name: 'Exit preview' }).waitFor()
    expect(thirdParty.some((url) => url.includes('youtube-nocookie'))).toBe(false)
    await play.click()
    const iframe = section.locator('iframe')
    await iframe.waitFor({ state: 'attached' })
    expect(await iframe.getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/abcdefghijk?autoplay=1&rel=0')
    expect(await iframe.getAttribute('title')).toBe('Product walkthrough')
    expect(errors, server?.logs()).toEqual([])
    await page.close()
  }, 60_000)

  it('shows only the Media fields the chosen type uses', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin)
    const toolbar = page.getByRole('toolbar', { name: 'Section' })
    await page.locator('[data-section-id="hero"]').click({ position: { x: 24, y: 80 } })
    await toolbar.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Add below' }).click()
    await page.getByRole('listbox', { name: 'Add section' }).getByRole('button', { name: 'Media', exact: true }).click()
    const section = page.locator('[data-section-id="media"]')
    await section.getByText('Add a video link in the section settings').click()
    const form = page.locator('[data-editor-field="section:media"]')
    if (!(await form.isVisible())) await toolbar.getByRole('button', { name: 'Settings', exact: true }).click()
    await form.waitFor()
    const videoField = page.getByRole('textbox', { name: /^Video/ })
    await videoField.waitFor()
    const poster = form.locator('.bm-label-text', { hasText: /^Poster$/ })
    expect(await poster.count()).toBe(1)

    await choose(page, 'Type', 'Image')
    await videoField.waitFor({ state: 'detached' })
    expect(await poster.count()).toBe(0)
    await form.locator('.bm-label-text', { hasText: /^Image$/ }).waitFor()
    await shot(page, 'media_fields_image.png')

    await page.getByRole('switch', { name: 'Show heading' }).uncheck()
    await page.getByRole('textbox', { name: /^Eyebrow/ }).waitFor({ state: 'detached' })
    await choose(page, 'Type', 'Video')
    await videoField.waitFor()
    await page.close()
  }, 60_000)

  it('adds a Steps section and renders code typed in backticks as a chip', async () => {
    // Tall enough that the new section's text, and the format bar under it, are on screen.
    const page = await browser.newPage({ viewport: { width: 1280, height: 1400 } })
    await openClean(page, origin)
    const toolbar = page.getByRole('toolbar', { name: 'Section' })
    await page.locator('[data-section-id="hero"]').click({ position: { x: 24, y: 80 } })
    await toolbar.getByRole('button', { name: 'Add', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Add below' }).click()
    await page.getByRole('listbox', { name: 'Add section' }).getByRole('button', { name: 'Steps', exact: true }).click()
    const section = page.locator('[data-section-id="steps"]')
    await section.locator('ol > li').nth(2).waitFor()
    expect(await section.locator('ol > li').count()).toBe(3)

    const text = section.locator('[data-field="sections.1.props.steps.0.description"]')
    await text.click()
    // Select "reader does" at the end of "Name the first thing the reader does." and mark it as code. End does not
    // move the caret in Chrome on macOS; Cmd+Right is the end of the line there.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End')
    await page.keyboard.press('ArrowLeft')
    for (let step = 0; step < 11; step += 1) await page.keyboard.press('Shift+ArrowLeft')
    await page.getByRole('button', { name: 'Code', exact: true }).click()
    await text.locator('code', { hasText: 'reader does' }).waitFor()
    await page.waitForFunction(() =>
      Object.keys(localStorage).some(
        (key) => key.includes(':page:') && (localStorage.getItem(key)?.includes('the `reader does`.') ?? false),
      ),
    )

    // Step icons are picked from a grid, and the page redraws the icon.
    await toolbar.getByRole('button', { name: 'Settings', exact: true }).click()
    const form = page.locator('[data-editor-field="section:steps"]')
    await form.waitFor()
    await form.locator('details.bm-array-item summary').first().click()
    const picker = form.getByRole('radiogroup', { name: 'Icon' }).first()
    expect(await picker.getByRole('radio', { checked: true }).getAttribute('aria-label')).toBe('Cursor')
    const terminal = await picker.getByRole('radio', { name: 'Terminal' }).locator('path').getAttribute('d')
    await picker.getByRole('radio', { name: 'Terminal' }).click()
    await section.locator(`ol > li:first-child path[d="${terminal}"]`).waitFor()
    await shot(page, 'steps_icon_picker.png')
    await page.close()
  }, 60_000)

  it('renames a page and saves its edits in one request', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await page.goto(`${origin}/preview`, { waitUntil: 'networkidle' })
    await openInspector(page)
    await page.getByRole('tab', { name: 'Page', exact: true }).click()
    const saves: string[] = []
    page.on('request', (request) => {
      if (request.method() !== 'GET' && request.url().includes('/__bearminion/api/')) saves.push(new URL(request.url()).pathname)
    })
    await page.getByLabel('Title', { exact: true }).fill('Preview renamed')
    await page.getByLabel('Slug', { exact: true }).fill('preview-renamed')
    await page.keyboard.press('Control+s')
    const pagesDir = path.join(contentDir, 'pages')
    await waitFor(() => fs.existsSync(path.join(pagesDir, 'preview-renamed.json')), 'renamed page file missing')
    // The new file is written before the old one is removed.
    await waitFor(() => !fs.existsSync(path.join(pagesDir, 'preview.json')), 'old page file still there after the rename')
    expect(JSON.parse(fs.readFileSync(path.join(pagesDir, 'preview-renamed.json'), 'utf8')).title).toBe('Preview renamed')
    expect(saves.filter((pathname) => !pathname.endsWith('/preview') && !pathname.endsWith('/preview/site'))).toEqual([
      '/__bearminion/api/save',
    ])
    await page.close()

    // Put the page back for the tests that follow.
    const stored = JSON.parse(fs.readFileSync(path.join(pagesDir, 'preview-renamed.json'), 'utf8')) as Record<string, unknown>
    const restored = await fetch(`${origin}/__bearminion/api/save`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ page: { from: 'preview-renamed', document: { ...stored, slug: 'preview', title: 'Preview' } } }),
    })
    expect(restored.status).toBe(200)
  }, 60_000)

  it('edits SEO and JSON-LD in a dialog and saves analytics from the Site screen', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${origin}/about`, { waitUntil: 'networkidle' })
    // The test before wrote content files; a reload they set off can still be on its way and would close the dialog.
    await untilQuiet(page)
    await openInspector(page)
    await page.getByRole('tab', { name: 'Page', exact: true }).click()
    const open = page.getByRole('button', { name: 'Edit SEO' })
    const dialog = page.getByRole('dialog', { name: 'Edit SEO' })
    // A field reached the moment the dialog is there keeps the focus: the dialog's own first focus comes before that.
    const kept = await open.evaluate(async (button) => {
      const root = button.getRootNode() as ShadowRoot
      const field = new Promise<HTMLTextAreaElement>((resolve) => {
        const observer = new MutationObserver(() => {
          const found = root.querySelector<HTMLTextAreaElement>('[data-seo="search"] textarea')
          if (!found) return
          observer.disconnect()
          resolve(found)
        })
        observer.observe(root, { childList: true, subtree: true })
      })
      ;(button as HTMLButtonElement).click()
      const description = await field
      description.focus()
      await new Promise((resolve) => setTimeout(resolve, 300))
      return root.activeElement === description
    })
    expect(kept).toBe(true)
    await dialog.locator('label', { hasText: 'Description' }).locator('textarea').fill('A custom description.')
    // The counter is rendered from the dialog's state, so it shows the edit has reached it before Apply copies the state.
    await dialog.getByText('21 / 160', { exact: true }).waitFor()

    // Invalid JSON blocks Apply and says why.
    const json = dialog.locator('textarea.bm-seo-json')
    await json.fill('{"@type": "Article",}')
    await dialog.getByRole('alert').waitFor()
    expect(await dialog.getByRole('button', { name: 'Apply', exact: true }).isDisabled()).toBe(true)

    // A pasted script tag is unwrapped and stored as parsed JSON.
    await json.fill('<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"About us"}</script>')
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.getByText('JSON-LD · 1', { exact: true }).waitFor()

    // Cancel drops what the dialog changed.
    await page.getByRole('button', { name: 'Edit SEO' }).click()
    await dialog.locator('label', { hasText: 'Description' }).locator('textarea').fill('Never applied.')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })

    await openScreen(page, 'Site')
    const snippet = '<script async src="https://stats.example/a.js"></script>'
    await page.locator('label', { hasText: /^Head/ }).locator('textarea').fill(snippet)
    await page.keyboard.press('Control+s')

    const aboutPath = path.join(contentDir, 'pages', 'about.json')
    const sitePath = path.join(contentDir, 'site.json')
    await waitFor(() => fs.readFileSync(aboutPath, 'utf8').includes('"jsonLd"'), 'jsonLd missing from about.json')
    await waitFor(() => fs.readFileSync(sitePath, 'utf8').includes('stats.example'), 'analytics missing from site.json')
    const saved = JSON.parse(fs.readFileSync(aboutPath, 'utf8')) as { seo: { description: string; jsonLd: unknown } }
    expect(saved.seo.description, `saved seo: ${JSON.stringify(saved.seo)}`).toBe('A custom description.')
    expect(saved.seo.jsonLd).toEqual([{ '@context': 'https://schema.org', '@type': 'Article', headline: 'About us' }])
    expect(JSON.parse(fs.readFileSync(sitePath, 'utf8')).analytics).toEqual({ head: snippet })
    expect(errors, server?.logs()).toEqual([])
    await page.close()
  }, 60_000)

  it('generates sitewide JSON-LD on the SEO screen, saves it to site.json and emits it on the page', async () => {
    // Seed About's own JSON-LD here, so this test does not depend on the SEO test having run first.
    const aboutFile = path.join(contentDir, 'pages', 'about.json')
    const about = JSON.parse(fs.readFileSync(aboutFile, 'utf8')) as { seo?: Record<string, unknown> }
    about.seo = {
      ...about.seo,
      jsonLd: [{ '@context': 'https://schema.org', '@type': 'Article', headline: 'About us' }],
    }
    fs.writeFileSync(aboutFile, `${JSON.stringify(about, null, 2)}\n`)
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${origin}/about`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
    await openScreen(page, 'SEO')
    const screen = page.getByRole('main', { name: 'SEO' })
    const sitePath = path.join(contentDir, 'site.json')
    // Earlier tests save their own address into the shared content, so the ids follow whatever it is now.
    const siteUrl = (JSON.parse(fs.readFileSync(sitePath, 'utf8')) as { url: string }).url.replace(/\/+$/, '')
    await screen.getByText('0 / 10', { exact: false }).waitFor()

    // A block of the person's own: added as a card, then filled in.
    await screen.getByRole('button', { name: 'Add JSON-LD block' }).click()
    // Its label follows the @type typed into it, so find the box by what it is.
    const card = screen.locator('textarea.bm-jsonld-text').first()
    const event = { '@context': 'https://schema.org', '@type': 'Event', name: 'Launch' }

    // Broken JSON is flagged on its card and blocks Generate and Format.
    await card.fill('{"@type": "Event",}')
    await screen.getByRole('alert').first().waitFor()
    expect(await screen.getByRole('button', { name: 'Generate Organization and WebSite' }).isDisabled()).toBe(true)
    expect(await screen.getByRole('button', { name: 'Format', exact: true }).isDisabled()).toBe(true)
    await card.fill(JSON.stringify(event))
    await screen.getByText('valid', { exact: true }).waitFor()

    // Generate keeps the person's block and adds the two site blocks. The placeholder address is called out.
    await screen.getByText(`The site address is still ${siteUrl}.`, { exact: false }).waitFor()
    await screen.getByRole('button', { name: 'Generate Organization and WebSite' }).click()
    await screen.getByText('3 / 10', { exact: false }).waitFor()
    await screen.getByText(`${siteUrl}/#organization`, { exact: true }).waitFor()
    await screen.getByText(`${siteUrl}/#website`, { exact: true }).waitFor()
    // Running it again replaces the generated blocks instead of repeating them.
    await screen.getByRole('button', { name: 'Generate Organization and WebSite' }).click()
    await screen.getByText('3 / 10', { exact: false }).waitFor()
    await page.keyboard.press('Control+s')

    await waitFor(() => fs.readFileSync(sitePath, 'utf8').includes('"jsonLd"'), 'jsonLd missing from site.json')
    const saved = JSON.parse(fs.readFileSync(sitePath, 'utf8')) as { seo: { jsonLd: Record<string, unknown>[] } }
    expect(saved.seo.jsonLd.map((block) => block['@type'])).toEqual(['Event', 'Organization', 'WebSite'])
    expect(saved.seo.jsonLd[1]?.['@id']).toBe(`${siteUrl}/#organization`)

    // The dev server picks the saved files up a moment later, so poll instead of fetching once.
    const emitted = async (route: string) => {
      const html = await (await fetch(`${origin}${route}`)).text()
      return [...html.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)].map(
        (match) => JSON.parse(match[1] ?? '{}') as Record<string, unknown>,
      )
    }
    const types = async (route: string) => (await emitted(route)).map((block) => block['@type'])

    // A page without markup of its own gets the site blocks, and its generated WebPage points at them.
    await expect.poll(() => types('/'), { timeout: 20_000, interval: 250 }).toEqual(['Event', 'Organization', 'WebSite', 'WebPage'])
    expect((await emitted('/'))[3]).toMatchObject({
      isPartOf: { '@id': `${siteUrl}/#website` },
      publisher: { '@id': `${siteUrl}/#organization` },
    })
    // About has its own JSON-LD, seeded above. It replaces the generated WebPage and never the site's blocks.
    await expect.poll(() => types('/about'), { timeout: 20_000, interval: 250 }).toEqual(['Event', 'Organization', 'WebSite', 'Article'])
    expect(errors, server?.logs()).toEqual([])
    await page.close()
  }, 60_000)

  it('switches the cookie banner from the Site screen and edits its text in a dialog', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${origin}/about`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
    await openInspector(page)
    await openScreen(page, 'Site')
    const sitePath = path.join(contentDir, 'site.json')
    const saved = () => JSON.parse(fs.readFileSync(sitePath, 'utf8')) as { consent?: Record<string, unknown> }

    const row = page.locator('label.bm-switch-row', { hasText: 'Ask before analytics runs' })
    const toggle = row.getByRole('switch')
    expect(await toggle.isChecked()).toBe(true)
    await toggle.uncheck()
    await page.getByText(/^Off\. Your snippets run for every visitor/).waitFor()

    // The text lives in a dialog. A policy link that could run script is refused.
    await page.getByRole('button', { name: 'Edit banner' }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit cookie banner' })
    await dialog
      .locator('label', { hasText: /^Title/ })
      .locator('input')
      .fill('Ciasteczka')
    const policy = dialog.locator('label', { hasText: 'Policy page' }).locator('input')
    await policy.fill('javascript:alert(1)')
    await dialog.getByRole('alert').waitFor()
    expect(await dialog.getByRole('button', { name: 'Apply', exact: true }).isDisabled()).toBe(true)
    await policy.fill('/polityka')
    await dialog.getByRole('radio', { name: 'Corner icon' }).click()
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })

    // Cancel drops what the dialog changed.
    await page.getByRole('button', { name: 'Edit banner' }).click()
    await dialog
      .locator('label', { hasText: /^Title/ })
      .locator('input')
      .fill('Never applied')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })

    const reloaded = page.waitForEvent('load')
    await page.keyboard.press('Control+s')
    await waitFor(() => saved().consent?.title === 'Ciasteczka', 'consent missing from site.json')
    // Only what differs from the default is stored, and an off switch is stored as `false`.
    expect(saved().consent).toEqual({ enabled: false, policyHref: '/polityka', reopen: 'icon', title: 'Ciasteczka' })

    // Switching back on drops `enabled`; the texts stay. The save reloads the page back onto the Site screen.
    await reloaded
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
    await settingsPanel(page, 'Site').waitFor()
    await row.getByRole('switch').check()
    const reloadedAgain = page.waitForEvent('load')
    await page.keyboard.press('Control+s')
    await waitFor(() => saved().consent?.enabled === undefined, 'enabled still in site.json')
    expect(saved().consent).toEqual({ policyHref: '/polityka', reopen: 'icon', title: 'Ciasteczka' })

    // Advanced Consent Mode: stored as `mode: "advanced"`, its own default message, and the dialog keeps it.
    await reloadedAgain
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
    await settingsPanel(page, 'Site').waitFor()
    const advanced = page.locator('label.bm-switch-row', { hasText: 'Count visits without cookies' }).getByRole('switch')
    expect(await advanced.isChecked()).toBe(false)
    await advanced.check()
    await page.getByRole('button', { name: 'Edit banner' }).click()
    const message = dialog.locator('label', { hasText: /^Message/ }).locator('textarea')
    expect(await message.inputValue()).toBe(consentCopy({ mode: 'advanced' }).body)
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    await page.keyboard.press('Control+s')
    await waitFor(() => saved().consent?.mode === 'advanced', 'mode missing from site.json')
    expect(saved().consent).toEqual({ mode: 'advanced', policyHref: '/polityka', reopen: 'icon', title: 'Ciasteczka' })
    expect(errors, server?.logs()).toEqual([])
    await page.close()
  }, 90_000)

  it('locks page scroll behind a dialog without shifting the layout, and restores it', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await page.goto(`${origin}/about`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
    await openInspector(page)
    await page.getByRole('tab', { name: 'Page', exact: true }).click()
    // In the editor shell the page scrolls inside <body>, so that is what the lock stops.
    const lockState = () => page.evaluate(() => ({ overflow: document.body.style.overflow, gutter: document.body.style.scrollbarGutter }))
    expect(await lockState()).toEqual({ overflow: '', gutter: '' })
    await page.getByRole('button', { name: 'Edit SEO' }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit SEO' })
    expect((await lockState()).overflow).toBe('hidden')
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await dialog.waitFor({ state: 'detached' })
    expect(await lockState()).toEqual({ overflow: '', gutter: '' })
    await page.close()
  }, 60_000)
})

/**
 * Waits until the page has gone a while without reloading, then until the editor is ready. A content file written by
 * an earlier test makes the dev server reload every open page once its content store has re-read the files, which
 * can come seconds later on a busy machine.
 */
async function untilQuiet(page: Page, quietMs = 2500, maxMs = 20_000): Promise<void> {
  let last = Date.now()
  const onNavigated = (frame: { parentFrame: () => unknown }) => {
    if (frame.parentFrame() === null) last = Date.now()
  }
  page.on('framenavigated', onNavigated)
  const started = Date.now()
  try {
    while (Date.now() - last < quietMs && Date.now() - started < maxMs) await page.waitForTimeout(250)
  } finally {
    page.off('framenavigated', onNavigated)
  }
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-bearminion-ready'))
}

/** The editor's navigation: it is there once the overlay has mounted. */
function editorNav(page: Page) {
  return page.getByRole('navigation', { name: 'Editor' })
}

/** Back on the page with the inspector open. It starts open in a wide window, and stays as it was across a reload. */
async function openInspector(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: /^(Show|Hide) inspector$/ })
  // Only the page has the button. A settings sidebar has a close button, a full-screen view goes with Escape.
  if (!(await toggle.isVisible())) {
    const close = page.getByRole('button', { name: /^Close .+ settings$/ })
    if (await close.isVisible()) await close.click()
    else await page.keyboard.press('Escape')
    await toggle.waitFor()
  }
  const show = page.getByRole('button', { name: 'Show inspector' })
  if (await show.isVisible()) await show.click()
  await page.getByRole('tab', { name: 'Page', exact: true }).waitFor()
}

/** Navigation, Footer, Site and Design open in the right-hand sidebar beside the page, not as a full-screen view. */
function settingsPanel(page: Page, name: 'Navigation' | 'Footer' | 'Site' | 'Design') {
  return page.getByRole('complementary', { name, exact: true })
}

/**
 * Opens a view from the navigation: Pages, Media and SEO cover the page; Navigation, Footer, Site and Design open in
 * the sidebar beside it.
 */
async function openScreen(page: Page, name: string): Promise<void> {
  await editorNav(page).getByRole('button', { name, exact: true }).click()
}

/** The Advanced row opens by itself when the link has an ID or a non-default style; open it only if it is still shut. */
/** Picks one option of a segmented control or icon picker in the sidebar. */
async function choose(page: Page, group: string, option: string): Promise<void> {
  await page.getByRole('radiogroup', { name: group, exact: true }).getByRole('radio', { name: option, exact: true }).click()
}

async function openAdvanced(dialog: ReturnType<Page['locator']>): Promise<void> {
  const toggle = dialog.getByRole('button', { name: 'Advanced' })
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
}

async function waitForDraft(page: Page, heading: string): Promise<void> {
  await page.waitForFunction(
    (value) =>
      Object.keys(localStorage).some(
        (key) =>
          key.startsWith('bearminion:draft:') &&
          key.includes(':page:') &&
          !key.endsWith(':saved') &&
          (localStorage.getItem(key)?.includes(value) ?? false),
      ),
    heading,
  )
}

async function expectList(field: ReturnType<Page['locator']>, first: string, second: string): Promise<void> {
  await field.locator('li', { hasText: first }).waitFor()
  await field.locator('li', { hasText: second }).waitFor()
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.BEARMINION_E2E_SHOTS
  if (!dir) return
  fs.mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, name) })
}

/** Polls the dev server until `pathname` serves HTML that contains `text`. */
async function waitForServed(pathname: string, text: string): Promise<void> {
  const started = Date.now()
  while (Date.now() - started < 20_000) {
    const html = await fetch(`${origin}${pathname}`)
      .then((response) => response.text())
      .catch(() => '')
    if (html.includes(text)) return
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`the dev server never served "${text}" at ${pathname}`)
}

/** What a path is served with, without its code: the dev server gives scripts and styles new addresses as it goes. JSON-LD stays. */
async function html(pathname: string): Promise<string> {
  const text = await (await fetch(`${origin}${pathname}`)).text()
  return text.replace(/<script(?![^>]*ld\+json)[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<link[^>]*>/g, '')
}

/** Makes `target` hold what `source` does, writing only what differs. True when anything did. */
function restoreContent(source: string, target: string): boolean {
  const files = (dir: string) =>
    fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((file) => fs.statSync(path.join(dir, file)).isFile())
  let changed = false
  const wanted = new Set(files(source))
  for (const file of files(target)) {
    if (wanted.has(file)) continue
    fs.rmSync(path.join(target, file))
    changed = true
  }
  for (const file of wanted) {
    const to = path.join(target, file)
    const content = fs.readFileSync(path.join(source, file))
    if (fs.existsSync(to) && fs.readFileSync(to).equals(content)) continue
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.writeFileSync(to, content)
    changed = true
  }
  return changed
}
