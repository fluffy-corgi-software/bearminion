import fs from 'node:fs'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import type { Browser, Page } from 'playwright'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { launchBrowser, openClean, startDevServer, type DevServer } from './dev-server'
import { copyStarter, type StarterCopy } from './site-copy'

/*
 * The Media screen: the grid and list views, one image's window with its alt text, deleting several images at once, and
 * Replace everywhere. Where an image
 * can be used, and what is refused, is covered by packages/editor/test/replace-image.test.ts.
 */

const port = 4498
const origin = `http://127.0.0.1:${port}`
let site: StarterCopy
let server: DevServer | undefined
let browser: Browser

/** A 1 × 1 PNG of one grey, so two files are two images. */
function pixel(grey: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    let crc = 0xffffffff
    for (const byte of body) {
      crc ^= byte
      for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE((crc ^ 0xffffffff) >>> 0)
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0])
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from([0, grey]))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const upload = (name: string) => path.join(site.root, 'src/assets/uploads', name)
const srcOf = (name: string) => `src/assets/uploads/${name}`
const IMAGES = ['photo-old-1a2b3c4d.png', 'photo-new-1a2b3c4d.png', 'spare-one-1a2b3c4d.png', 'spare-two-1a2b3c4d.png'] as const
const [OLD, NEW, SPARE_ONE, SPARE_TWO] = IMAGES
let home: Record<string, unknown>

/** The home page as the starter has it, with its hero showing `name`. */
const homeWith = (name: string) => {
  const next = structuredClone(home) as { sections: { type: string; variant: string; props: Record<string, unknown> }[] }
  const hero = next.sections.find((section) => section.type === 'hero')
  if (!hero) throw new Error('The starter’s home page has no hero.')
  hero.variant = 'split'
  hero.props.image = { src: srcOf(name), alt: 'A picture' }
  return next
}

function restoreImages() {
  for (const [index, name] of IMAGES.entries()) if (!fs.existsSync(upload(name))) fs.writeFileSync(upload(name), pixel(40 + index * 50))
}

beforeAll(async () => {
  site = copyStarter({ label: 'media-ui' })
  home = site.readJson('content/pages/index.json')
  restoreImages()
  site.writeJson('content/pages/index.json', homeWith(OLD))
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

beforeEach(restoreImages)

async function openMedia(page: Page) {
  await page.getByRole('navigation', { name: 'Editor' }).getByRole('button', { name: 'Media', exact: true }).click()
  const media = page.getByRole('main', { name: 'Media' })
  await media.locator(`[data-image="${OLD}"]`).waitFor()
  return media
}

describe('the Media screen', () => {
  it('shows a grid or a list, and opens in the one last chosen', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin, '/')
    const media = await openMedia(page)
    expect(await media.getByRole('table').count()).toBe(0)
    await media.getByRole('radio', { name: 'List' }).click()
    const row = media.getByRole('table', { name: 'Images' }).locator(`[data-image="${OLD}"]`)
    expect(await row.innerText()).toMatch(/Home page › Hero[\s\S]*\d+ B/)
    await page.reload()
    await page.getByRole('table', { name: 'Images' }).waitFor()
    await page.getByRole('radio', { name: 'Grid' }).click()
    await page.getByRole('table', { name: 'Images' }).waitFor({ state: 'detached' })
    await page.close()
  }, 60_000)

  it('deletes the selected images nothing uses, after one question, and names the one that stays', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin, '/')
    const media = await openMedia(page)
    for (const name of [OLD, SPARE_ONE, SPARE_TWO]) await media.getByRole('checkbox', { name: `Select ${name}` }).check()
    const bar = media.getByRole('region', { name: 'Selection' })
    expect(await bar.innerText()).toContain('3 selected')
    await bar.getByRole('button', { name: 'Delete selected' }).click()
    const dialog = page.getByRole('alertdialog', { name: 'Delete 2 images' })
    // Escape answers the question with no, and leaves the screen and the selection as they are.
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    expect(await bar.innerText()).toContain('3 selected')
    await bar.getByRole('button', { name: 'Delete selected' }).click()
    expect(await dialog.innerText()).toContain(`1 is used and stays: ${OLD}.`)
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await media.locator(`[data-image="${SPARE_TWO}"]`).waitFor({ state: 'detached' })
    expect([OLD, SPARE_ONE, SPARE_TWO].map((name) => fs.existsSync(upload(name)))).toEqual([true, false, false])
    expect(await bar.count()).toBe(0)
    await page.close()
  }, 60_000)

  it('replaces an image everywhere: the page shows the new one, and the old one is not used', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin, '/')
    const hero = page.locator('[data-section-id="hero"] img')
    const before = await hero.getAttribute('src')
    expect(before).toContain('photo-old')
    const media = await openMedia(page)
    await media.locator(`[data-image="${OLD}"]`).hover()
    await media.getByRole('button', { name: `Replace ${OLD} everywhere` }).click()
    const picker = page.getByRole('dialog', { name: `Replace ${OLD}` })
    await picker.getByRole('tab', { name: /Library/ }).click()
    expect(await picker.locator(`button[title="${srcOf(OLD)}"]`).count()).toBe(0)
    await picker.locator(`button[title="${srcOf(NEW)}"]`).click()
    const dialog = page.getByRole('alertdialog', { name: 'Replace everywhere' })
    expect(await dialog.innerText()).toContain('Home page › Hero')
    await dialog.getByRole('button', { name: 'Replace', exact: true }).click()
    await expect.poll(() => page.locator(`[data-image="${OLD}"]`).textContent(), { timeout: 20_000 }).toContain('Not used')
    expect(await page.locator(`[data-image="${NEW}"]`).textContent()).toContain('Home page › Hero')
    await expect.poll(() => hero.getAttribute('src'), { timeout: 20_000 }).toContain('photo-new')
    expect(site.readJson('content/pages/index.json')).toEqual(homeWith(NEW))
    // Nothing is deleted by it.
    expect(fs.existsSync(upload(OLD))).toBe(true)
    await page.close()
  }, 90_000)

  it('keeps unsaved edits of the open page through a replace', async () => {
    site.writeJson('content/pages/index.json', homeWith(OLD))
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin, '/')
    await expect.poll(() => page.locator('[data-section-id="hero"] img').getAttribute('src'), { timeout: 20_000 }).toContain('photo-old')
    await page.getByRole('tab', { name: 'Page', exact: true }).click()
    await page.getByRole('textbox', { name: 'Title', exact: true }).first().fill('Unsaved title')
    const media = await openMedia(page)
    await media.getByRole('button', { name: `Replace ${OLD} everywhere` }).click()
    const picker = page.getByRole('dialog', { name: `Replace ${OLD}` })
    await picker.getByRole('tab', { name: /Library/ }).click()
    await picker.locator(`button[title="${srcOf(NEW)}"]`).click()
    await page.getByRole('alertdialog', { name: 'Replace everywhere' }).getByRole('button', { name: 'Replace', exact: true }).click()
    await expect.poll(() => media.locator(`[data-image="${OLD}"]`).textContent()).toContain('Not used')
    await page.keyboard.press('Control+s')
    await expect.poll(() => site.readJson('content/pages/index.json').title, { timeout: 20_000 }).toBe('Unsaved title')
    // The save took the new image along, not the one the draft had when it was opened.
    expect(JSON.stringify(site.readJson('content/pages/index.json'))).toContain(srcOf(NEW))
    expect(JSON.stringify(site.readJson('content/pages/index.json'))).not.toContain(srcOf(OLD))
    await page.close()
  }, 90_000)

  it('opens an image large, with what is known of it, and goes through the library with the arrows', async () => {
    site.writeJson('content/pages/index.json', homeWith(OLD))
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin, '/')
    const media = await openMedia(page)
    const opener = media.getByRole('button', { name: `Details of ${OLD}` })
    await opener.click()
    const window = page.getByRole('dialog', { name: OLD })
    await expect.poll(() => window.innerText()).toContain('1 × 1 px')
    const text = await window.innerText()
    expect(text).toContain('PNG')
    expect(text).toContain(srcOf(OLD))
    expect(text).toMatch(/Used in 1 place\s+Home page › Hero\s+“A picture”/)
    expect(await window.getByRole('button', { name: 'Delete image' }).count()).toBe(0)
    await page.keyboard.press('ArrowRight')
    const next = page.getByRole('dialog', { name: SPARE_ONE })
    expect(await next.innerText()).toContain('Not used')
    // The question is over the window, and its no goes back to it.
    await next.getByRole('button', { name: 'Delete image' }).click()
    const question = page.getByRole('alertdialog', { name: 'Delete image' })
    await question.getByRole('button', { name: 'Cancel' }).click()
    await page.keyboard.press('ArrowLeft')
    await window.waitFor()
    // Escape closes the window, not the screen.
    await page.keyboard.press('Escape')
    await window.waitFor({ state: 'detached' })
    expect(await opener.isVisible()).toBe(true)
    await opener.click()
    await window.getByRole('button', { name: 'Home page › Hero' }).click()
    await media.waitFor({ state: 'detached' })
    await page.close()
  }, 60_000)

  it('saves an alt text, writes it where the image has none, and brings it along when the image is picked', async () => {
    const bare = homeWith(OLD)
    const heroOf = (document: unknown) =>
      (document as typeof bare).sections.find((section) => section.type === 'hero')?.props.image as { src: string; alt: string }
    heroOf(bare).alt = ''
    site.writeJson('content/pages/index.json', bare)
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin, '/')
    const media = await openMedia(page)
    await media.getByRole('button', { name: `Details of ${NEW}` }).click()
    const spare = page.getByRole('dialog', { name: NEW })
    await spare.getByRole('textbox', { name: 'Alt text' }).fill('A new picture')
    // Typed and not saved: leaving asks first.
    await spare.getByRole('button', { name: 'Next image' }).click()
    await page.getByRole('alertdialog', { name: 'Unsaved alt text' }).getByRole('button', { name: 'Cancel' }).click()
    await spare.getByRole('button', { name: 'Save alt text' }).click()
    await expect.poll(() => fs.existsSync(path.join(site.root, 'content/media.json'))).toBe(true)
    expect(site.readJson('content/media.json')).toEqual({ images: { [srcOf(NEW)]: { alt: 'A new picture' } } })
    await expect.poll(() => spare.getByRole('button', { name: 'Save alt text' }).isDisabled()).toBe(true)
    await spare.getByRole('button', { name: 'Next image' }).click()

    const window = page.getByRole('dialog', { name: OLD })
    expect(await window.innerText()).toContain('No alt text')
    await window.getByRole('textbox', { name: 'Alt text' }).fill('An old picture')
    expect(await window.getByRole('checkbox', { name: /Also use it in the 1 place/ }).isChecked()).toBe(true)
    await page.evaluate(() => document.documentElement.setAttribute('data-before-reload', ''))
    await page.keyboard.press('Enter')
    await expect.poll(() => heroOf(site.readJson('content/pages/index.json')).alt, { timeout: 20_000 }).toBe('An old picture')
    // The page changed, so the editor reloads. The window is there again.
    await page.locator('html:not([data-before-reload])').waitFor({ state: 'attached', timeout: 20_000 })
    await expect.poll(() => window.innerText().catch(() => ''), { timeout: 20_000 }).toContain('“An old picture”')
    await expect.poll(() => page.locator('[data-section-id="hero"] img').getAttribute('alt'), { timeout: 20_000 }).toBe('An old picture')
    await page.keyboard.press('Escape')
    await window.waitFor({ state: 'detached' })

    // Picking the other image on the page: the library's text comes with it.
    await page.keyboard.press('Escape')
    await page.getByRole('main', { name: 'Media' }).waitFor({ state: 'detached' })
    await page.locator('[data-section-id="hero"] [data-field$="image.alt"]').first().click()
    const picker = page.getByRole('dialog', { name: 'Choose image' })
    await picker.getByRole('tab', { name: /Library/ }).click()
    await picker.locator(`button[title="${srcOf(NEW)}"]`).click()
    await expect.poll(() => page.locator('[data-section-id="hero"] img').getAttribute('alt'), { timeout: 20_000 }).toBe('A new picture')
    await page.close()
  }, 120_000)
})
