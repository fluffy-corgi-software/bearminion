import fs from 'node:fs'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import type { Browser, Locator, Page } from 'playwright'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { launchBrowser, openClean, startDevServer, type DevServer } from './dev-server'
import { copyStarter, type StarterCopy } from './site-copy'

/*
 * The Media screen: the grid and list views, the search, one image's window with its alt text, deleting several images at
 * once, and Replace everywhere with the image picker. Where an image can be used, and what is refused, is covered by
 * packages/editor/test/replace-image.test.ts; what a search finds by packages/editor/test/media-ui.test.ts.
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
/** The first has a name as long as a screenshot's, which no title has room for. */
const IMAGES = [
  'photo-old-screenshot-2026-11-10-at-20-29-30-1a2b3c4d.png',
  'photo-new-1a2b3c4d.png',
  'spare-one-1a2b3c4d.png',
  'spare-two-1a2b3c4d.png',
] as const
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

/** What the browser asks ("Reload site?"), and how often the dev server has told the page to reload. Call before opening it. */
function watchReloads(page: Page) {
  const asked: string[] = []
  let count = 0
  page.on('dialog', (dialog) => {
    asked.push(dialog.type())
    void dialog.dismiss().catch(() => {})
  })
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      if (String(payload).includes('"full-reload"')) count += 1
    }),
  )
  return { asked, reloads: () => count }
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

  it('shows a large library in parts: pages in the list, Load more in the grid and the picker', async () => {
    const extra = Array.from({ length: 50 }, (_, index) => `m-${String(index).padStart(2, '0')}-1a2b3c4d.png`)
    for (const [index, name] of extra.entries()) fs.writeFileSync(upload(name), pixel(index))
    const total = fs.readdirSync(path.dirname(upload(OLD))).filter((name) => name.endsWith('.png')).length
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    try {
      await openClean(page, origin, '/')
      await page.getByRole('navigation', { name: 'Editor' }).getByRole('button', { name: 'Media', exact: true }).click()
      const media = page.getByRole('main', { name: 'Media' })
      const cards = media.locator('[data-image]')
      const more = media.getByRole('button', { name: /^Load more/ })
      await more.waitFor()
      expect(await cards.count()).toBe(40)
      expect(await more.innerText()).toBe(`Load more (${total - 40} left)`)
      // Select all never ticks what is not on screen, since the next step may be Delete.
      await media.getByRole('checkbox', { name: 'Select the 40 shown' }).click()
      expect(await media.getByRole('region', { name: 'Selection' }).innerText()).toContain('40 selected')
      await media.getByRole('button', { name: 'Clear' }).click()
      await more.click()
      await expect.poll(() => cards.count()).toBe(total)
      expect(await more.count()).toBe(0)

      await media.getByRole('radio', { name: 'List' }).click()
      const range = media.getByText(/^\d+–\d+ of \d+ images$/)
      expect(await range.innerText()).toBe(`1–10 of ${total} images`)
      expect(await cards.count()).toBe(10)
      await media.getByRole('button', { name: 'Next page' }).click()
      expect(await range.innerText()).toBe(`11–20 of ${total} images`)
      // The window goes on into the next page, and closes on the image it showed.
      await cards
        .last()
        .getByRole('button', { name: /^Details of/ })
        .click()
      await page.getByRole('button', { name: 'Next image' }).click()
      await page.keyboard.press('Escape')
      expect(await range.innerText()).toBe(`21–30 of ${total} images`)
      // An upload is shown where its name puts it.
      await media.locator('input[type="file"]').setInputFiles({ name: 'zebra.png', mimeType: 'image/png', buffer: pixel(200) })
      await media.locator('[data-image^="zebra-"]').waitFor({ timeout: 20_000 })
      fs.rmSync(upload((await media.locator('[data-image^="zebra-"]').getAttribute('data-image')) as string))
      await media.getByRole('radio', { name: 'Grid' }).click()

      await media.getByRole('button', { name: `Replace ${OLD} everywhere` }).click()
      const picker = page.getByRole('dialog', { name: `Replace ${OLD}` })
      await picker.getByRole('tab', { name: /Library/ }).click()
      expect(await picker.getByRole('listitem').count()).toBe(24)
      const rest = picker.getByRole('button', { name: /^Load more/ })
      while ((await rest.count()) > 0) await rest.click()
      // Every other image, the one uploaded above included. The dialog still hears the keyboard without its button.
      expect(await picker.getByRole('listitem').count()).toBe(total)
      await page.keyboard.press('Escape')
      await picker.waitFor({ state: 'detached' })
    } finally {
      for (const name of extra) fs.rmSync(upload(name), { force: true })
      await page.close()
    }
  }, 90_000)

  it('searches the library: the window, the selection and a delete stay with what was found', async () => {
    site.writeJson('content/media.json', { images: { [srcOf(SPARE_TWO)]: { alt: 'Łódź at night' } } })
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin, '/')
    const media = await openMedia(page)
    const field = media.getByRole('searchbox', { name: 'Search images' })
    const names = () => media.locator('[data-image]').evaluateAll((cards) => cards.map((card) => card.getAttribute('data-image')))
    const bar = media.getByRole('region', { name: 'Selection' })

    await field.fill('night lodz')
    await expect.poll(names).toEqual([SPARE_TWO])
    // Another alt text, which the search does not find, leaves the window it was written in open.
    await media.getByRole('button', { name: `Details of ${SPARE_TWO}` }).click()
    const two = page.getByRole('dialog', { name: SPARE_TWO })
    await two.getByRole('textbox', { name: 'Alt text' }).fill('A river')
    await page.keyboard.press('Enter')
    await expect.poll(() => JSON.stringify(site.readJson('content/media.json'))).toContain('A river')
    await expect.poll(() => two.getByRole('button', { name: 'Save alt text' }).isDisabled()).toBe(true)
    expect(await two.innerText()).toContain('1 of 1')
    await page.keyboard.press('Escape')
    await media.getByText('Nothing matches “night lodz”.').waitFor()

    // Another search leaves nothing ticked that it does not show.
    await field.fill('river')
    await media.getByRole('checkbox', { name: `Select ${SPARE_TWO}` }).check()
    expect(await bar.innerText()).toContain('1 selected')
    await field.fill('spare')
    await expect.poll(names).toEqual([SPARE_ONE, SPARE_TWO])
    expect(await bar.count()).toBe(0)
    if (process.env.BEARMINION_E2E_SHOTS) await page.screenshot({ path: path.join(process.env.BEARMINION_E2E_SHOTS, 'media-search.png') })

    // The arrows go around the two that were found.
    await media.getByRole('button', { name: `Details of ${SPARE_ONE}` }).click()
    const one = page.getByRole('dialog', { name: SPARE_ONE })
    expect(await one.innerText()).toContain('1 of 2')
    await page.keyboard.press('ArrowRight')
    await two.waitFor()
    await page.keyboard.press('ArrowRight')
    await one.waitFor()
    await page.keyboard.press('Escape')

    // The list has the same images, and a reload, as after a save, keeps the search.
    await media.getByRole('radio', { name: 'List' }).click()
    expect(await media.getByText('1–2 of 2 images').count()).toBe(1)
    await page.reload()
    await expect.poll(names).toEqual([SPARE_ONE, SPARE_TWO])
    expect(await field.inputValue()).toBe('spare')
    await media.getByRole('radio', { name: 'Grid' }).click()

    await media.getByRole('checkbox', { name: 'Select the 2 shown' }).click()
    await bar.getByRole('button', { name: 'Delete selected' }).click()
    await page.getByRole('alertdialog', { name: 'Delete 2 images' }).getByRole('button', { name: 'Delete', exact: true }).click()
    await media.getByText('Nothing matches “spare”.').waitFor()
    expect(IMAGES.map((name) => fs.existsSync(upload(name)))).toEqual([true, true, false, false])

    // What was uploaded is shown, whatever the search was looking for.
    await media.locator('input[type="file"]').setInputFiles({ name: 'zebra.png', mimeType: 'image/png', buffer: pixel(210) })
    const zebra = media.locator('[data-image^="zebra-"]')
    await zebra.waitFor({ timeout: 20_000 })
    expect(await field.inputValue()).toBe('')
    expect(await names()).toContain(OLD)
    fs.rmSync(upload((await zebra.getAttribute('data-image')) as string))

    // The next visit starts with the whole library.
    await field.fill('photo')
    await page.getByRole('navigation', { name: 'Editor' }).getByRole('button', { name: 'History', exact: true }).click()
    await openMedia(page)
    expect(await field.inputValue()).toBe('')
    fs.rmSync(path.join(site.root, 'content/media.json'), { force: true })
    await page.close()
  }, 90_000)

  it('searches the picker: Escape clears the search first, and closes the window after that', async () => {
    const extra = Array.from({ length: 30 }, (_, index) => `p-${String(index).padStart(2, '0')}-1a2b3c4d.png`)
    for (const [index, name] of extra.entries()) fs.writeFileSync(upload(name), pixel(index))
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    try {
      await openClean(page, origin, '/')
      const media = await openMedia(page)
      await media.getByRole('button', { name: `Replace ${OLD} everywhere` }).click()
      const picker = page.getByRole('dialog', { name: `Replace ${OLD}` })
      await picker.getByRole('tab', { name: /Library/ }).click()
      const field = picker.getByRole('searchbox', { name: 'Search images' })
      const items = picker.getByRole('listitem')
      const more = picker.getByRole('button', { name: /^Load more/ })
      while ((await more.count()) > 0) await more.click()
      expect(await items.count()).toBeGreaterThan(24)

      // Each search starts with its first images.
      await field.fill('p 1a2b3c4d')
      await expect.poll(() => items.count()).toBe(24)
      expect(await more.count()).toBe(1)
      await field.fill('p-1')
      await expect.poll(() => items.count()).toBe(10)
      expect(await more.count()).toBe(0)
      if (process.env.BEARMINION_E2E_SHOTS)
        await page.screenshot({ path: path.join(process.env.BEARMINION_E2E_SHOTS, 'picker-search.png') })
      await field.fill('sunset')
      await picker.getByText('Nothing matches “sunset”.').waitFor()

      // From a result too, which is gone once the search is cleared or is one of many.
      await field.fill(extra[29] as string)
      await picker.locator(`button[title="${srcOf(extra[29] as string)}"]`).focus()
      await page.keyboard.press('Escape')
      await expect.poll(() => items.count()).toBe(24)
      expect(await field.inputValue()).toBe('')
      await page.keyboard.press('Escape')
      await picker.waitFor({ state: 'detached' })
      expect(await media.isVisible()).toBe(true)
    } finally {
      for (const name of extra) fs.rmSync(upload(name), { force: true })
      await page.close()
    }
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

  it('keeps unsaved edits of the open page through a replace, and the browser asks nothing', async () => {
    site.writeJson('content/pages/index.json', homeWith(OLD))
    // The hero's alt text is the library's. Nobody has described the new image, so the text goes with the old one.
    site.writeJson('content/media.json', { images: { [srcOf(OLD)]: { alt: 'A picture' } } })
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const { asked, reloads } = watchReloads(page)
    await openClean(page, origin, '/')
    await expect.poll(() => page.locator('[data-section-id="hero"] img').getAttribute('src'), { timeout: 20_000 }).toContain('photo-old')
    await page.getByRole('tab', { name: 'Page', exact: true }).click()
    await page.getByRole('textbox', { name: 'Title', exact: true }).first().fill('Unsaved title')
    const media = await openMedia(page)
    const replace = media.getByRole('button', { name: `Replace ${OLD} everywhere` })
    await replace.click()
    const picker = page.getByRole('dialog', { name: `Replace ${OLD}` })
    // The long name leaves the close button in the dialog. A click alone would scroll it into view.
    const close = picker.getByRole('button', { name: 'Close' })
    const [frame, button] = [await picker.boundingBox(), await close.boundingBox()]
    if (!frame || !button) throw new Error('The picker has no close button on screen.')
    expect(button.x + button.width).toBeLessThanOrEqual(frame.x + frame.width)
    await close.click()
    await picker.waitFor({ state: 'detached' })
    await replace.click()
    await picker.getByRole('tab', { name: /Library/ }).click()
    await picker.locator(`button[title="${srcOf(NEW)}"]`).click()
    const question = page.getByRole('alertdialog', { name: 'Replace everywhere' })
    expect(await question.innerText()).toContain("so one place loses the old image's.")
    const before = reloads()
    await question.getByRole('button', { name: 'Replace', exact: true }).click()
    await expect.poll(() => media.locator(`[data-image="${OLD}"]`).textContent()).toContain('Not used')
    await expect.poll(reloads, { timeout: 20_000 }).toBeGreaterThan(before)
    // Longer than Vite waits before it reloads.
    await page.waitForTimeout(500)
    expect(asked).toEqual([])
    await page.keyboard.press('Control+s')
    await expect.poll(() => site.readJson('content/pages/index.json').title, { timeout: 20_000 }).toBe('Unsaved title')
    // The save took the new image along, not the one the draft had when it was opened.
    expect(JSON.stringify(site.readJson('content/pages/index.json'))).toContain(srcOf(NEW))
    expect(JSON.stringify(site.readJson('content/pages/index.json'))).not.toContain(srcOf(OLD))
    const { sections } = site.readJson('content/pages/index.json') as { sections: { type: string; props: { image?: { alt: string } } }[] }
    expect(sections.find((section) => section.type === 'hero')?.props.image?.alt).toBe('')
    fs.rmSync(path.join(site.root, 'content/media.json'), { force: true })
    await page.close()
  }, 90_000)

  it('asks in its own dialog when a file changes outside the editor while edits are unsaved', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const { asked } = watchReloads(page)
    await openClean(page, origin, '/')
    await page.getByRole('tab', { name: 'Page', exact: true }).click()
    const title = page.getByRole('textbox', { name: 'Title', exact: true }).first()
    await title.fill('Still unsaved')
    const about = site.readJson('content/pages/about.json')
    site.writeJson('content/pages/about.json', { ...about, title: 'Changed in another program' })
    const dialog = page.getByRole('alertdialog', { name: 'Unsaved changes' })
    await dialog.waitFor({ timeout: 20_000 })
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(await title.inputValue()).toBe('Still unsaved')
    expect(asked).toEqual([])
    site.writeJson('content/pages/about.json', about)
    await page.close({ runBeforeUnload: false })
  }, 60_000)

  it('opens an image large, with what is known of it, and goes through the library with the arrows', async () => {
    site.writeJson('content/pages/index.json', homeWith(OLD))
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    await openClean(page, origin, '/')
    const media = await openMedia(page)
    const opener = media.getByRole('button', { name: `Details of ${OLD}` })
    // The card answers the pointer as one piece, down to its last line, and nothing in it gets a box of its own.
    const card = media.locator(`[data-image="${OLD}"]`)
    const background = (locator: Locator) => locator.evaluate((node) => getComputedStyle(node).backgroundColor)
    const resting = await background(card)
    await card.getByText('Used on Home page › Hero').hover()
    expect(await background(card)).not.toBe(resting)
    expect(await background(opener)).toBe('rgba(0, 0, 0, 0)')
    await card.getByText('Used on Home page › Hero').click()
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
    await page.evaluate(() => document.documentElement.setAttribute('data-before-library', ''))
    await spare.getByRole('button', { name: 'Save alt text' }).click()
    await expect.poll(() => fs.existsSync(path.join(site.root, 'content/media.json'))).toBe(true)
    expect(site.readJson('content/media.json')).toEqual({ images: { [srcOf(NEW)]: { alt: 'A new picture' } } })
    await expect.poll(() => spare.getByRole('button', { name: 'Save alt text' }).isDisabled()).toBe(true)
    await spare.getByRole('button', { name: 'Next image' }).click()

    const window = page.getByRole('dialog', { name: OLD })
    expect(await window.innerText()).toContain('No alt text')
    await window.getByRole('textbox', { name: 'Alt text' }).fill('An old picture')
    // No page shows the library's file, so writing it for the first time reloaded nothing.
    expect(await page.locator('html[data-before-library]').count()).toBe(1)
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

  it('keeps the keyboard in the window of an image when Save alt text is clicked: Escape closes the window only', async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route(`**/images/${SPARE_ONE}*`, async (route) => {
      if (route.request().method() === 'PUT') await held
      await route.continue()
    })
    await openClean(page, origin, '/')
    const media = await openMedia(page)
    await media.getByRole('button', { name: `Details of ${SPARE_ONE}` }).click()
    const window = page.getByRole('dialog', { name: SPARE_ONE })
    await window.getByRole('textbox', { name: 'Alt text' }).fill('A spare picture')
    await window.getByRole('button', { name: 'Save alt text' }).click()
    // While it is being written, the window stays, and so does the screen behind it.
    await window.getByRole('button', { name: 'Saving…' }).waitFor()
    await page.keyboard.press('Escape')
    expect([await window.isVisible(), await media.isVisible()]).toEqual([true, true])
    release()
    // Nothing is left to save, so the button that was clicked is disabled.
    await expect.poll(() => window.getByRole('button', { name: 'Save alt text' }).isDisabled()).toBe(true)
    await page.keyboard.press('Escape')
    await window.waitFor({ state: 'detached' })
    expect(await media.isVisible()).toBe(true)
    fs.rmSync(path.join(site.root, 'content/media.json'), { force: true })
    await page.close()
  }, 60_000)
})
