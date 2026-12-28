import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { handleEditorRequest } from '../src/api.js'
import { replaceAsset, replaceAssetInJson } from '../src/asset-paths.js'
import { multi, resolveTypes, single } from '../src/content-types.js'
import { imageSchema } from '../src/fields.js'
import { defineLocales, resolveLocales } from '../src/locales.js'
import { createMigrator } from '../src/migrate.js'
import { API_PREFIX, type EditorContext } from '../src/options.js'
import { createFileStore } from '../src/store.js'
import { defineTaxonomies, resolveTaxonomies, taxonomy } from '../src/taxonomies.js'
import { defaultTheme } from '../src/theme.js'
import { sectionRegistry, siteDefinition } from './starter.js'

/*
 * `POST /images/replace`: every place an image can be used points at another one afterwards, in one write that changes
 * those paths and nothing else. The hosted side (one commit, or one pull request) is in hosted-editor.test.ts.
 */

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

const OLD = 'src/assets/uploads/old-1a2b3c4d.png'
const NEW = 'src/assets/uploads/new-1a2b3c4d.png'
const OTHER = 'src/assets/uploads/other-1a2b3c4d.png'

const model = {
  types: {
    blog: multi({ fields: z.object({ cover: imageSchema.optional() }), listing: {}, taxonomies: { tags: { archive: 'tag' } } }),
    about: single({ path: '/about-us' }),
  },
  taxonomies: defineTaxonomies({ tags: taxonomy() }),
  locales: defineLocales({ default: 'en', list: ['en', 'de'] }),
  sections: sectionRegistry,
}

const seo = (ogImage?: string) => ({ title: 'T', description: '', noindex: false, nofollow: false, ...(ogImage ? { ogImage } : {}) })
const withHero = (title: string, src: string) => ({
  title,
  seo: seo(),
  sections: [{ id: 'hero', type: 'hero', variant: 'split', props: { heading: 'Hello', image: { src, alt: 'Old picture' } } }],
})

/** Every kind of file that can point at an image, in the layout a person's own formatter might leave it in. */
const FILES: Record<string, unknown> = {
  'site.json': { name: 'Demo', url: 'https://a.example', favicon: { src: OLD, alt: '' }, brandLogo: { src: OTHER, alt: 'Logo' } },
  'site.de.json': { seo: { ogImage: OLD } },
  'pages/index.json': { slug: 'index', ...withHero('Home', OLD) },
  'pages/plain.json': { slug: 'plain', ...withHero('Plain', OTHER) },
  'de/pages/index.json': { slug: 'index', ...withHero('Start', OLD) },
  'blog/_listing.json': withHero('Blog', OLD),
  'blog/post.json': { slug: 'post', title: 'Post', seo: seo(OLD), sections: [], fields: { cover: { src: OLD, alt: 'Cover' } } },
  'de/blog/beitrag.json': { slug: 'beitrag', title: 'Beitrag', seo: seo(), sections: [], fields: { cover: { src: OLD, alt: 'Cover' } } },
  'singles/about.json': { slug: 'about-us', ...withHero('About', OLD) },
  'taxonomies/tags/_archive.json': withHero('{term}', OLD),
  'taxonomies/tags/news.json': { slug: 'news', title: 'News', seo: { ogImage: OLD } },
  'de/taxonomies/tags/neues.json': { slug: 'neues', title: 'Neues', seo: { ogImage: OLD } },
}
const UNTOUCHED = ['pages/plain.json']

function seed(): EditorContext {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-replace-'))
  directories.push(root)
  const contentDir = path.join(root, 'content')
  const uploadsDir = path.join(root, 'src/assets/uploads')
  fs.mkdirSync(uploadsDir, { recursive: true })
  for (const src of [OLD, NEW, OTHER]) fs.writeFileSync(path.join(root, src), 'png')
  for (const [key, value] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(contentDir, key)), { recursive: true })
    // Four spaces, keys as written and no schemaVersion: not the layout the editor saves in.
    fs.writeFileSync(path.join(contentDir, key), JSON.stringify(value, null, 4))
  }
  const pageRules = { rename: true, delete: true }
  return {
    root,
    contentDir,
    uploadsDir,
    videosDir: path.join(root, 'public/videos'),
    maxVideoBytes: 1,
    maxImageBytes: 5 * 1_048_576,
    imageConvert: null,
    pageRules,
    sections: sectionRegistry,
    site: siteDefinition,
    types: resolveTypes(model, pageRules),
    taxonomies: resolveTaxonomies(model),
    locales: resolveLocales(model),
    store: createFileStore({ root, contentDir, uploadsDir }),
    migrator: createMigrator(),
    theme: defaultTheme,
    git: false,
  }
}

async function call(context: EditorContext, method: string, route: string, body?: unknown) {
  const headers = new Headers({ host: '127.0.0.1:4321', ...(body === undefined ? {} : { 'content-type': 'application/json' }) })
  const request = new Request(`http://127.0.0.1:4321${API_PREFIX}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const response = await handleEditorRequest(request, context, { remoteAddress: '127.0.0.1' })
  return { status: response?.status, body: (await response?.json()) as Record<string, unknown> }
}
const read = (context: EditorContext, key: string) => fs.readFileSync(path.join(context.contentDir, key), 'utf8')
const usagesOf = async (context: EditorContext, src: string) => {
  const { images } = (await call(context, 'GET', '/images?usage=1')).body as { images: { path: string; usages: string[] }[] }
  return images.find((image) => image.path === src)?.usages
}

describe('POST /images/replace', () => {
  it('replaces the image in every place that counts as a use, and changes nothing else in those files', async () => {
    const context = seed()
    const before = await usagesOf(context, OLD)
    const replaced = await call(context, 'POST', '/images/replace', { from: OLD, to: NEW })
    expect(replaced.status).toBe(200)
    expect(replaced.body.files).toEqual(
      Object.keys(FILES)
        .filter((key) => !UNTOUCHED.includes(key))
        .sort(),
    )
    expect(replaced.body.usages).toEqual(before)
    for (const [key, value] of Object.entries(FILES))
      expect(read(context, key), key).toBe(JSON.stringify(value, null, 4).replaceAll(OLD, NEW))
    expect(await usagesOf(context, OLD)).toEqual([])
    expect(await usagesOf(context, NEW)).toEqual(before)
    // Replace deletes nothing. The old file is free to go now.
    expect(fs.existsSync(path.join(context.root, OLD))).toBe(true)
    expect((await call(context, 'DELETE', `/images/${path.basename(OLD)}`)).status).toBe(200)
  })

  it('does the same asked from another language', async () => {
    const context = seed()
    expect((await call(context, 'POST', '/images/replace?locale=de', { from: OLD, to: NEW })).status).toBe(200)
    expect(read(context, 'pages/index.json')).toContain(NEW)
    expect(read(context, 'de/pages/index.json')).toContain(NEW)
    expect(await usagesOf(context, OLD)).toEqual([])
  })

  it('writes in one store operation', async () => {
    const context = seed()
    const { store } = context
    const applied: string[][] = []
    context.store = {
      ...store,
      apply: async (operations) => {
        applied.push(operations.map((operation) => operation.key))
        await store.apply(operations)
      },
    }
    await call(context, 'POST', '/images/replace', { from: OLD, to: NEW })
    expect(applied).toHaveLength(1)
    expect(applied[0]).toHaveLength(Object.keys(FILES).length - UNTOUCHED.length)
  })

  it.each([
    ['the same image', { from: OLD, to: OLD }, 400, 'same_image'],
    ['an image that is not there', { from: OLD, to: 'src/assets/uploads/gone.png' }, 404, 'not_found'],
    ['an image nothing uses', { from: NEW, to: OTHER }, 409, 'not_used'],
    ['a path outside the assets', { from: OLD, to: '../secret.png' }, 400, 'validation'],
    ['a missing image', { from: OLD }, 400, 'validation'],
  ])('refuses %s and writes nothing', async (_name, body, status, error) => {
    const context = seed()
    const answer = await call(context, 'POST', '/images/replace', body)
    expect(answer.status).toBe(status)
    expect(answer.body.error).toBe(error)
    expect(read(context, 'pages/index.json')).toBe(JSON.stringify(FILES['pages/index.json'], null, 4))
  })

  it('refuses while a file cannot be read, and names it, as deleting does', async () => {
    const context = seed()
    fs.writeFileSync(path.join(context.contentDir, 'de/blog/beitrag.json'), '{ broken')
    const answer = await call(context, 'POST', '/images/replace', { from: OLD, to: NEW })
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ error: 'usage_unknown', unreadable: ['de/blog/beitrag.json'] })
    expect(read(context, 'pages/index.json')).toContain(OLD)
  })
})

describe('replacing a path in a document', () => {
  it('swaps whole values only, also when the file escapes its slashes', () => {
    const text = `{"a":"${OLD}","b":"See ${OLD}","c":["${OTHER}"]}`
    expect(replaceAssetInJson(text, OLD, NEW)).toBe(`{"a":"${NEW}","b":"See ${OLD}","c":["${OTHER}"]}`)
    expect(JSON.parse(replaceAssetInJson(`{"a":"${OLD.replaceAll('/', '\\/')}"}`, OLD, NEW))).toEqual({ a: NEW })
  })

  it('gives back the same object when there is nothing to swap', () => {
    const page = { sections: [{ props: { image: { src: OTHER } } }] }
    expect(replaceAsset(page, OLD, NEW)).toBe(page)
    expect(replaceAsset(page, OTHER, NEW)).toEqual({ sections: [{ props: { image: { src: NEW } } }] })
  })
})
