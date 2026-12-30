import type { Browser, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchBrowser, startStorybook, type DevServer } from './dev-server'

/*
 * `npm run storybook` on the starter. Storybook loads the site's Astro config, so whatever the integration adds to a
 * page in `astro dev` would reach the stories too, while the scripts of the page layout never run there.
 */

const port = 4495
let storybook: DevServer | undefined
let browser: Browser | undefined
let page: Page
/** What the page and the frame of the story asked the editor's API for. */
const editorCalls: string[] = []

/** Opens a story in Storybook's own window and returns the frame that shows it. */
async function openStory(id: string) {
  await page.goto(`http://127.0.0.1:${port}/?path=/story/${id}`)
  const frame = page.frameLocator('#storybook-preview-iframe')
  await frame.locator('#storybook-root > *').first().waitFor({ timeout: 45_000 })
  return frame
}

beforeAll(async () => {
  storybook = await startStorybook(port)
  browser = await launchBrowser()
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.on('request', (request) => {
    if (request.url().includes('/__bearminion/')) editorCalls.push(request.url())
  })
}, 90_000)

afterAll(async () => {
  await browser?.close()
  storybook?.stop()
})

describe('storybook dev', () => {
  it('shows a section with motion on, and no editor over it', async () => {
    const frame = await openStory('sections-hero--controls')
    const section = frame.locator('[data-section-type="hero"]')
    expect(await section.getAttribute('data-motion')).toBe('true')
    expect(await section.locator('[data-reveal]').evaluate((node) => getComputedStyle(node).opacity)).toBe('1')
    await page.waitForLoadState('networkidle')
    expect(await frame.getByRole('navigation', { name: 'Editor' }).count()).toBe(0)
    expect(editorCalls).toEqual([])
  })

  it('draws a section with the variant and tone picked in Controls, and the story’s own after a reset', async () => {
    const frame = await openStory('sections-hero--controls')
    const section = frame.locator('[data-section-type="hero"]')
    const drawn = async () => [await section.getAttribute('data-variant'), await section.getAttribute('data-tone')]
    expect(await drawn()).toEqual(['split', 'base'])
    await page.getByLabel('section.variant').selectOption('centered')
    await page.getByLabel('section.tone').selectOption('inverse')
    await expect.poll(drawn).toEqual(['centered', 'inverse'])
    await page.getByRole('button', { name: 'Reset controls' }).click()
    await expect.poll(drawn).toEqual(['split', 'base'])
  })

  it('draws the header with the tone picked in Controls', async () => {
    const frame = await openStory('organisms-header--home')
    const tone = () => frame.locator('header').first().getAttribute('data-tone')
    expect(await tone()).toBe('subtle')
    await page.getByLabel('site.header.tone').selectOption('inverse')
    await expect.poll(tone).toBe('inverse')
  })
})
