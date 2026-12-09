import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startDevServer, type DevServer } from './dev-server'
import { copyStarter, productionEnv, type StarterCopy } from './site-copy'

/*
 * Content types end to end, without a browser: `astro dev` on a copy of the starter that declares a blog, the editor
 * API creating and saving entries as the editor does, the listing's pages as the dev server draws them, and a
 * production build that leaves drafts out.
 */

const port = 4481
const origin = `http://127.0.0.1:${port}`
let site: StarterCopy
let server: DevServer | undefined

const api = async (method: string, route: string, body?: unknown) =>
  fetch(`${origin}/__bearminion/api${route}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const html = async (pathname: string) => {
  const response = await fetch(`${origin}${pathname}`)
  return { status: response.status, text: await response.text() }
}
/** The dev server refreshes its collections a moment after a file changes. */
async function until(pathname: string, test: (text: string, status: number) => boolean, label: string) {
  let last = { status: 0, text: '' }
  const started = Date.now()
  while (Date.now() - started < 20_000) {
    last = await html(pathname)
    if (test(last.text, last.status)) return last.text
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  throw new Error(`${label}: ${pathname} answered ${last.status}`)
}

beforeAll(async () => {
  site = copyStarter({
    label: 'types-dev',
    imports: "import { defineTypes, multi } from 'bearminion'\nimport { z } from 'zod'",
    model:
      "  types: defineTypes({ blog: multi({ fields: z.object({ date: z.iso.date() }), sort: { by: 'date', order: 'desc' }, listing: { perPage: 1 } }) }),",
  })
  server = await startDevServer({
    port,
    root: site.root,
    contentDir: path.join(site.root, 'content'),
    uploadsDir: path.join(site.root, 'src/assets/uploads'),
  })
}, 60_000)

afterAll(() => {
  server?.stop()
  site?.remove()
})

describe('content types in the editor and the build', () => {
  it('creates entries, a draft among them, in the type folder', async () => {
    for (const [slug, date, draft] of [
      ['first', '2026-01-01', false],
      ['second', '2026-02-01', false],
      ['third', '2026-03-01', true],
    ] as const) {
      const response = await api('POST', '/types/blog/entries', {
        slug,
        title: slug,
        fields: { date },
        ...(draft ? { status: 'draft' } : {}),
      })
      expect(response.status, slug).toBe(201)
    }
    expect(site.readJson('content/blog/third.json').status).toBe('draft')
    const { entries } = (await (await api('GET', '/types/blog/entries')).json()) as { entries: { slug: string }[] }
    expect(entries.map((entry) => entry.slug)).toEqual(['third', 'second', 'first'])
  })

  it('saves a field of an entry as the editor does', async () => {
    const document = site.readJson('content/blog/first.json')
    const saved = await api('POST', '/save', {
      page: { type: 'blog', from: 'first', document: { ...document, fields: { date: '2026-04-01' } } },
    })
    expect(saved.status).toBe(200)
    expect((site.readJson('content/blog/first.json').fields as { date: string }).date).toBe('2026-04-01')
  })

  it('draws the entry and pages the listing in dev, drafts included', async () => {
    await until('/blog/first', (_, status) => status === 200, 'entry')
    const first = await until('/blog', (text) => text.includes('/blog/page/3'), 'three listing pages')
    // Newest first: the moved `first` (April) leads.
    expect(first).toContain('href="/blog/first/"')
    expect((await html('/blog/page/2')).status).toBe(200)
  })

  it('opens the listing page and an entry as their documents', async () => {
    const listing = (await (await api('GET', '/document?path=%2Fblog%2Fpage%2F2')).json()) as { kind: string; page: number }
    expect(listing).toMatchObject({ kind: 'listing', page: 2 })
    const entry = (await (await api('GET', '/document?path=%2Fblog%2Fsecond')).json()) as { kind: string; slug: string }
    expect(entry).toMatchObject({ kind: 'entry', slug: 'second' })
  })

  it('leaves the draft out of the build, its listing page too', () => {
    server?.stop()
    server = undefined
    execFileSync(process.execPath, [path.join(site.root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'], {
      cwd: site.root,
      stdio: 'pipe',
      env: productionEnv(),
    })
    const dist = path.join(site.root, 'dist')
    expect(fs.existsSync(path.join(dist, 'blog/first/index.html'))).toBe(true)
    expect(fs.existsSync(path.join(dist, 'blog/third'))).toBe(false)
    expect(fs.existsSync(path.join(dist, 'blog/page/2/index.html'))).toBe(true)
    expect(fs.existsSync(path.join(dist, 'blog/page/3'))).toBe(false)
    expect(fs.readFileSync(path.join(dist, 'sitemap-0.xml'), 'utf8')).not.toContain('/blog/third')
  }, 180_000)
})
