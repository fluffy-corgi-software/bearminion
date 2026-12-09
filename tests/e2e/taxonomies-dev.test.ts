import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startDevServer, type DevServer } from './dev-server'
import { copyStarter, productionEnv, type StarterCopy } from './site-copy'

/*
 * Taxonomies end to end, without a browser: `astro dev` on a copy of the starter that declares a blog filed under
 * categories and tags, the editor API on the real dev server, and a production build that reads the terms collections
 * and warns about a term it cannot honour without failing.
 */

const port = 4485
const origin = `http://127.0.0.1:${port}`
let site: StarterCopy
let server: DevServer | undefined

const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })
const api = async (method: string, route: string, body?: unknown) => {
  const response = await fetch(`${origin}/__bearminion/api${route}`, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

beforeAll(async () => {
  site = copyStarter({
    label: 'taxonomies-dev',
    imports: "import { defineTaxonomies, defineTypes, multi, taxonomy } from 'bearminion'\nimport { z } from 'zod'",
    model: [
      '  types: defineTypes({',
      '    blog: multi({',
      '      fields: z.object({ date: z.iso.date() }),',
      '      listing: {},',
      "      taxonomies: { categories: { required: true, archive: 'category' }, tags: { multiple: true, archive: 'tag', noindex: true } },",
      '    }),',
      '  }),',
      '  taxonomies: defineTaxonomies({ categories: taxonomy({ hierarchical: true }), tags: taxonomy() }),',
    ].join('\n'),
  })
  site.writeJson('content/taxonomies/categories/culture.json', {
    slug: 'culture',
    title: 'Culture',
    description: 'Plays, concerts and exhibitions.',
    schemaVersion: 3,
  })
  site.writeJson('content/blog/opening.json', {
    slug: 'opening',
    title: 'Opening',
    seo: seo('Opening'),
    sections: [],
    fields: { date: '2026-12-01' },
    terms: { categories: ['culture'] },
    schemaVersion: 3,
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

describe('taxonomies in the dev server and the build', () => {
  it('answers the taxonomies, their bindings and their terms', async () => {
    const { body } = await api('GET', '/taxonomies')
    expect((body.taxonomies as { id: string }[]).map((item) => item.id)).toEqual(['categories', 'tags'])
    expect((await api('GET', '/taxonomies/categories/terms')).body.terms).toEqual([
      { slug: 'culture', title: 'Culture', description: 'Plays, concerts and exhibitions.', used: 1 },
    ])
  })

  it('adds terms and files an entry under them as the editor does', async () => {
    expect((await api('POST', '/taxonomies/categories/terms', { slug: 'theatre', title: 'Theatre', parent: 'culture' })).status).toBe(201)
    expect((await api('POST', '/taxonomies/tags/terms', { slug: 'premiere', title: 'Premiere' })).status).toBe(201)
    const document = site.readJson('content/blog/opening.json')
    const saved = await api('POST', '/save', {
      page: { type: 'blog', from: 'opening', document: { ...document, terms: { categories: ['theatre'], tags: ['premiere'] } } },
    })
    expect(saved.status).toBe(200)
    expect(site.readJson('content/blog/opening.json').terms).toEqual({ categories: ['theatre'], tags: ['premiere'] })
    const refused = await api('DELETE', '/taxonomies/tags/terms/premiere')
    expect(refused.body).toMatchObject({ error: 'term_in_use', count: 1 })
  })

  it('draws an archive page on the dev server', async () => {
    const response = await fetch(`${origin}/blog/category/culture`)
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('Culture')
    expect(html).toContain('Plays, concerts and exhibitions.')
    expect(html).toContain('href="/blog/opening/"')
    expect((await fetch(`${origin}/blog/category/nothing-here`)).status).toBe(404)
  })

  it('shows a term with no entries yet on the dev server, and draws its archive template under the list', async () => {
    expect((await api('POST', '/taxonomies/categories/terms', { slug: 'dance', title: 'Dance' })).status).toBe(201)
    const template = {
      title: 'Categories archive',
      seo: seo('Categories archive'),
      sections: [
        {
          id: 'more',
          type: 'text',
          variant: 'left',
          props: { eyebrow: 'More', heading: 'Keep reading', body: 'Archive footer', narrow: true },
        },
      ],
    }
    expect((await api('POST', '/save', { page: { archive: 'categories', document: template } })).status).toBe(200)
    // The dev server picks up the new term and template once Astro has reloaded its collections.
    await expect.poll(async () => (await fetch(`${origin}/blog/category/dance`)).status, { timeout: 15_000 }).toBe(200)
    await expect
      .poll(async () => (await (await fetch(`${origin}/blog/category/dance`)).text()).includes('Keep reading'), { timeout: 15_000 })
      .toBe(true)
    const html = await (await fetch(`${origin}/blog/category/dance`)).text()
    expect(html).toContain('Dance')
    // The title and list come first, the template's sections after them.
    expect(html.indexOf('data-entry-list')).toBeLessThan(html.indexOf('Keep reading'))
  })

  it('builds with the terms, and warns about a term it cannot honour', () => {
    server?.stop()
    server = undefined
    site.writeJson('content/blog/odd.json', {
      slug: 'odd',
      title: 'Odd',
      seo: seo('Odd'),
      sections: [],
      fields: { date: '2026-12-02' },
      terms: { categories: ['culture'], tags: ['gone'] },
      schemaVersion: 3,
    })
    const output = execFileSync(process.execPath, [path.join(site.root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'], {
      cwd: site.root,
      stdio: 'pipe',
      env: productionEnv(),
    }).toString()
    expect(fs.existsSync(path.join(site.root, 'dist/blog/opening/index.html'))).toBe(true)
    expect(output).toContain('blog/odd: "gone" is not a term of "tags".')
    // `opening` was filed under theatre (below culture) and premiere by the editor test above; `odd` under culture.
    const read = (file: string) => fs.readFileSync(path.join(site.root, 'dist', file), 'utf8')
    const culture = read('blog/category/culture/index.html')
    expect(culture).toContain('href="/blog/opening/"')
    expect(culture).toContain('href="/blog/odd/"')
    expect(culture).not.toMatch(/<meta name="robots" content="[^"]*noindex/)
    expect(read('blog/category/culture/theatre/index.html')).toContain('href="/blog/opening/"')
    expect(read('blog/tag/premiere/index.html')).toMatch(/<meta name="robots" content="[^"]*noindex/)
    // Dance has no entries: it is shown in the editor, never built.
    expect(fs.existsSync(path.join(site.root, 'dist/blog/category/dance/index.html'))).toBe(false)
    const sitemap = read('sitemap-0.xml')
    expect(sitemap).toContain('/blog/category/culture')
    expect(sitemap).not.toContain('/blog/tag/premiere')
  }, 180_000)
})
