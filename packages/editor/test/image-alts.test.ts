import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { handleEditorRequest } from '../src/api.js'
import type { UploadedImage } from '../src/api-types.js'
import { multi, resolveTypes } from '../src/content-types.js'
import { imageSchema } from '../src/fields.js'
import { altBeside, altForPick, demandsAlt, followAlt, replaceAlts } from '../src/image-alts.js'
import { defineLocales, resolveLocales } from '../src/locales.js'
import { createMigrator } from '../src/migrate.js'
import { API_PREFIX, type EditorContext } from '../src/options.js'
import { shouldReload } from '../src/reload.js'
import { createFileStore } from '../src/store.js'
import { resolveTaxonomies } from '../src/taxonomies.js'
import { defaultTheme } from '../src/theme.js'
import { sectionRegistry, siteDefinition } from './starter.js'

/*
 * The image library's alt texts: what choosing a picture writes, `PUT /images/:filename`, and what Replace everywhere
 * does with them. The hosted side (one commit, or one pull request) is in hosted-editor.test.ts.
 */

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

const BEAR = 'src/assets/uploads/bear-1a2b3c4d.png'
const FOX = 'src/assets/uploads/fox-1a2b3c4d.png'

describe('the alt text of a picture just chosen', () => {
  const images = [{ path: BEAR, alt: 'A bear' }, { path: FOX, alt: 'A fox' }, { path: 'plain.png' }]
  it.each([
    ['an empty slot', { src: '', alt: '' }, FOX, 'A fox'],
    ['a placeholder, whatever its words', { src: 'placeholder', alt: 'Your product here' }, FOX, 'A fox'],
    ['a picture nobody described', { src: BEAR, alt: '' }, FOX, 'A fox'],
    ['the filler of older versions', { src: BEAR, alt: 'Image' }, FOX, 'A fox'],
    ['the library’s text of the picture before', { src: BEAR, alt: 'A bear' }, FOX, 'A fox'],
    ['that text, and nothing known of the new one', { src: BEAR, alt: 'A bear' }, 'plain.png', ''],
    ['words of its own', { src: BEAR, alt: 'Our mascot waving' }, FOX, 'Our mascot waving'],
    ['nothing known at all', { src: '', alt: '' }, 'plain.png', ''],
  ])('%s', (_name, current, to, alt) => {
    expect(altForPick(current, to, images)).toBe(alt)
  })
})

describe('alt texts in a document', () => {
  const page = {
    favicon: { src: BEAR, alt: '' },
    seo: { ogImage: BEAR },
    sections: [
      { props: { image: { src: BEAR, alt: '' }, items: [{ image: { src: BEAR, alt: 'Ours' } }, { image: { src: FOX, alt: '' } }] } },
    ],
  }

  it('fills the uses of one image that have none, and leaves the rest', () => {
    const next = structuredClone(page)
    ;(next.sections[0] as (typeof page.sections)[0]).props.image.alt = 'A bear'
    expect(followAlt(page, BEAR, undefined, 'A bear')).toEqual(next)
    expect(followAlt(next, BEAR, 'A bear', 'A brown bear').sections[0]?.props.image.alt).toBe('A brown bear')
    expect(followAlt(next, BEAR, undefined, 'A brown bear')).toBe(next)
  })

  it('changes with the picture: the new one’s text, or none where a save can do without', () => {
    const shown = (alt: string) => ({ src: BEAR, alt })
    const post = {
      fields: { cover: shown('A bear'), portrait: shown('A bear') },
      sections: [
        { type: 'hero', props: { image: shown('A bear') } },
        { type: 'gallery', props: { images: [shown('A bear'), shown('Ours'), shown('Image'), { src: FOX, alt: 'A bear' }] } },
      ],
    }
    const demands = { sections: { gallery: ['images[]'] }, fields: ['portrait'] }
    const alts = (after: string | undefined) => {
      const next = replaceAlts(post, BEAR, { before: 'A bear', after }, demands)
      return [
        next.fields.cover.alt,
        next.fields.portrait.alt,
        next.sections[0]?.props.image?.alt,
        ...(next.sections[1]?.props.images ?? []).map((image) => image.alt),
      ]
    }
    expect(alts('A fox')).toEqual(['A fox', 'A fox', 'A fox', 'A fox', 'Ours', 'A fox', 'A bear'])
    // The filler of older versions says nothing wrong, and a gallery cannot be saved without some text.
    expect(alts(undefined)).toEqual(['', 'A bear', '', 'A bear', 'Ours', 'Image', 'A bear'])
    expect(demandsAlt(post, 'sections.1.props.images.0', demands)).toBe(true)
    expect(demandsAlt(post, 'sections.0.props.image', demands)).toBe(false)
    expect(demandsAlt({ brandLogo: shown('') }, 'brandLogo', demands)).toBe(false)
  })

  it('knows which places have one', () => {
    expect(altBeside(page, 'sections.0.props.items.0.image.src')).toBe('Ours')
    expect(altBeside(page, 'seo.ogImage')).toBeUndefined()
    expect(altBeside(page, 'favicon.src')).toBeUndefined()
  })
})

const seo = { title: 'T', description: '', noindex: false, nofollow: false }
const withHero = (slug: string, src: string, alt: string) => ({
  slug,
  title: slug,
  seo,
  sections: [{ id: 'hero', type: 'hero', variant: 'split', props: { heading: 'Hello', image: { src, alt } } }],
})

function seed(locales = true): EditorContext {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-alts-'))
  directories.push(root)
  const contentDir = path.join(root, 'content')
  const uploadsDir = path.join(root, 'src/assets/uploads')
  fs.mkdirSync(uploadsDir, { recursive: true })
  for (const src of [BEAR, FOX]) fs.writeFileSync(path.join(root, src), 'png')
  const files: Record<string, unknown> = {
    'site.json': { name: 'Demo', url: 'https://a.example', favicon: { src: BEAR, alt: '' }, brandLogo: { src: BEAR, alt: '' } },
    'pages/index.json': withHero('index', BEAR, ''),
    'pages/about.json': withHero('about', BEAR, 'Our mascot waving'),
    'pages/team.json': withHero('team', BEAR, 'Image'),
    'blog/post.json': {
      slug: 'post',
      title: 'Post',
      seo: { ...seo, ogImage: BEAR },
      sections: [],
      fields: { cover: { src: BEAR, alt: '' } },
    },
    ...(locales ? { 'de/pages/index.json': withHero('index', BEAR, '') } : {}),
  }
  for (const [key, value] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(contentDir, key)), { recursive: true })
    fs.writeFileSync(path.join(contentDir, key), `${JSON.stringify(value, null, 2)}\n`)
  }
  const pageRules = { rename: true, delete: true }
  const model = {
    types: { blog: multi({ fields: z.object({ cover: imageSchema.optional() }), listing: {} }) },
    ...(locales ? { locales: defineLocales({ default: 'en', list: ['en', 'de'] }) } : {}),
    sections: sectionRegistry,
  }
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
const file = (context: EditorContext, key: string) => path.join(context.contentDir, key)
const read = (context: EditorContext, key: string) => JSON.parse(fs.readFileSync(file(context, key), 'utf8')) as Record<string, unknown>
const heroAlt = (context: EditorContext, key: string) =>
  (read(context, key).sections as { props: { image: { alt: string } } }[])[0]?.props.image.alt
const image = async (context: EditorContext, src: string, query = '?usage=1') =>
  ((await call(context, 'GET', `/images${query}`)).body.images as UploadedImage[]).find((item) => item.path === src)
const put = (context: EditorContext, body: unknown, query = '') => call(context, 'PUT', `/images/${path.basename(BEAR)}${query}`, body)

describe('PUT /images/:filename', () => {
  it('keeps an alt text per language, and the list has them', async () => {
    const context = seed()
    const saved = await put(context, { alt: { en: '  A \n bear ', de: 'Ein Bär' } })
    expect(saved).toMatchObject({ status: 200, body: { applied: [], files: ['media.json', 'media.de.json'] } })
    expect(read(context, 'media.json')).toEqual({ images: { [BEAR]: { alt: 'A bear' } } })
    expect(await image(context, BEAR)).toMatchObject({ alt: 'A bear', alts: { en: 'A bear', de: 'Ein Bär' } })
    // Without the usage too: the image picker searches the same texts as Media.
    expect(await image(context, BEAR, '?locale=de')).toMatchObject({ alt: 'Ein Bär', alts: { en: 'A bear', de: 'Ein Bär' } })
    expect(await image(context, FOX)).not.toHaveProperty('alt')
    // The pages are as they were.
    expect(heroAlt(context, 'pages/index.json')).toBe('')
    // Saying the same again writes nothing; a text alone is for the language of the request.
    expect((await put(context, { alt: 'Ein Bär' }, '?locale=de')).body.files).toEqual([])
    // The last text gone, the file goes too.
    expect((await put(context, { alt: '' }, '?locale=de')).body.files).toEqual(['media.de.json'])
    expect(fs.existsSync(file(context, 'media.de.json'))).toBe(false)
  })

  it('works the same on a site in one language', async () => {
    const context = seed(false)
    await put(context, { alt: 'A bear', apply: true })
    const listed = await image(context, BEAR)
    expect(listed?.alt).toBe('A bear')
    expect(listed).not.toHaveProperty('alts')
    expect(listed?.uses?.[0]).toEqual({ where: 'Site settings › favicon' })
    expect(heroAlt(context, 'pages/index.json')).toBe('A bear')
  })

  it('with apply, writes it where nobody described the picture, in one write', async () => {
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
    const saved = await put(context, { alt: { en: 'A bear' }, apply: true })
    expect([...(saved.body.applied as string[])].sort()).toEqual([
      'Post page › fields.cover.src',
      'Site settings › brand logo',
      'index page › Hero',
      'team page › Hero',
    ])
    expect(applied).toEqual([['media.json', 'blog/post.json', 'pages/index.json', 'pages/team.json', 'site.json']])
    expect(heroAlt(context, 'pages/about.json')).toBe('Our mascot waving')
    expect(read(context, 'site.json')).toMatchObject({ favicon: { alt: '' }, brandLogo: { alt: 'A bear' } })
    // No German text was given, so the German page still waits for one.
    expect(heroAlt(context, 'de/pages/index.json')).toBe('')

    // A better text later reaches the copies nobody touched since.
    await put(context, { alt: { en: 'A brown bear', de: 'Ein Bär' }, apply: true })
    expect(heroAlt(context, 'pages/team.json')).toBe('A brown bear')
    expect(heroAlt(context, 'pages/about.json')).toBe('Our mascot waving')
    expect(heroAlt(context, 'de/pages/index.json')).toBe('Ein Bär')
    // Taking it away takes nothing from the pages.
    expect((await put(context, { alt: { en: '' }, apply: true })).body.applied).toEqual([])
    expect(heroAlt(context, 'pages/team.json')).toBe('A brown bear')
  })

  it('says of every use where it is and what alt text it has', async () => {
    const uses = (await image(seed(), BEAR))?.uses
    expect(uses).toEqual(
      expect.arrayContaining([
        { where: 'Site settings › favicon', locale: 'en' },
        { where: 'Site settings › brand logo', locale: 'en', alt: '' },
        { where: 'index page › Hero', path: '/', locale: 'en', alt: '' },
        { where: 'about page › Hero', path: '/about', locale: 'en', alt: 'Our mascot waving' },
        { where: 'Post page › social preview image', path: '/blog/post', locale: 'en' },
        { where: 'index page › Hero (de)', path: '/de', locale: 'de', alt: '' },
      ]),
    )
  })

  it.each([
    ['an image that is not there', '/images/nope.png', { alt: 'x' }, 404, 'not_found'],
    ['a language the site has not', `/images/${path.basename(BEAR)}`, { alt: { fr: 'Un ours' } }, 400, 'validation'],
    ['a text too long', `/images/${path.basename(BEAR)}`, { alt: 'x'.repeat(1001) }, 400, 'validation'],
    ['no text', `/images/${path.basename(BEAR)}`, {}, 400, 'validation'],
  ])('refuses %s', async (_name, route, body, status, error) => {
    const context = seed()
    expect(await call(context, 'PUT', route, body)).toMatchObject({ status, body: { error } })
    expect(fs.existsSync(file(context, 'media.json'))).toBe(false)
  })

  it('does not write over a library file it cannot read, which does not stop the list', async () => {
    const context = seed()
    fs.writeFileSync(file(context, 'media.json'), '{ broken')
    expect(await put(context, { alt: 'A bear' })).toMatchObject({ status: 422, body: { error: 'invalid_json' } })
    expect((await image(context, BEAR))?.uses).toHaveLength(8)
  })

  it('applies nothing while a page cannot be read, and saves nothing either', async () => {
    const context = seed()
    fs.writeFileSync(file(context, 'pages/team.json'), '{ broken')
    expect(await put(context, { alt: 'A bear', apply: true })).toMatchObject({ status: 409, body: { unreadable: ['pages/team.json'] } })
    expect(fs.existsSync(file(context, 'media.json'))).toBe(false)
  })

  it('keeps what it does not know, and drops images that are gone', async () => {
    const context = seed()
    fs.writeFileSync(
      file(context, 'media.json'),
      JSON.stringify({ later: 1, images: { [FOX]: { alt: 'A fox', focus: 'left' }, 'src/assets/uploads/gone.png': { alt: 'Gone' } } }),
    )
    await put(context, { alt: 'A bear' })
    expect(read(context, 'media.json')).toEqual({ later: 1, images: { [BEAR]: { alt: 'A bear' }, [FOX]: { alt: 'A fox', focus: 'left' } } })
  })
})

describe('Replace everywhere, with alt texts in the library', () => {
  it('gives places without a text of their own the new image’s, in their language', async () => {
    const context = seed()
    fs.writeFileSync(file(context, 'media.json'), JSON.stringify({ images: { [FOX]: { alt: 'A fox' } } }))
    fs.writeFileSync(file(context, 'media.de.json'), JSON.stringify({ images: { [FOX]: { alt: 'Ein Fuchs' } } }))
    expect((await call(context, 'POST', '/images/replace', { from: BEAR, to: FOX })).status).toBe(200)
    expect(['pages/index.json', 'pages/team.json', 'pages/about.json', 'de/pages/index.json'].map((key) => heroAlt(context, key))).toEqual([
      'A fox',
      'A fox',
      'Our mascot waving',
      'Ein Fuchs',
    ])
    expect(JSON.stringify(read(context, 'pages/index.json'))).not.toContain(BEAR)
  })

  it('takes the old image’s text away where nobody has described the new one, and names the places that must keep it', async () => {
    const context = seed()
    fs.writeFileSync(file(context, 'media.json'), JSON.stringify({ images: { [BEAR]: { alt: 'A bear' } } }))
    fs.writeFileSync(
      file(context, 'media.de.json'),
      JSON.stringify({ images: { [BEAR]: { alt: 'Ein Bär' }, [FOX]: { alt: 'Ein Fuchs' } } }),
    )
    const gallery = sectionRegistry.gallery
    const write = (key: string, value: unknown) => fs.writeFileSync(file(context, key), `${JSON.stringify(value, null, 2)}\n`)
    write('pages/index.json', withHero('index', BEAR, 'A bear'))
    write('de/pages/index.json', withHero('index', BEAR, 'Ein Bär'))
    write('pages/team.json', {
      ...withHero('team', BEAR, 'A bear'),
      sections: [
        { id: 'gallery', type: 'gallery', props: { ...gallery.defaults, images: [BEAR, FOX].map((src) => ({ src, alt: 'A bear' })) } },
      ],
    })
    const replaced = await call(context, 'POST', '/images/replace', { from: BEAR, to: FOX })
    expect(replaced.status).toBe(200)
    expect(['pages/index.json', 'pages/about.json', 'de/pages/index.json'].map((key) => heroAlt(context, key))).toEqual([
      '',
      'Our mascot waving',
      'Ein Fuchs',
    ])
    const { images } = (read(context, 'pages/team.json') as { sections: { props: { images: { src: string; alt: string }[] } }[] })
      .sections[0]!.props
    expect(images).toEqual([
      { src: FOX, alt: 'A bear' },
      { src: FOX, alt: 'A bear' },
    ])
    expect(replaced.body.staleAlts).toEqual(['team page › Gallery'])
  })

  it('keeps it in a field its content type refuses without one', async () => {
    const context = seed(false)
    const covered = { cover: imageSchema.extend({ alt: z.string().min(1) }).optional() }
    context.types = resolveTypes({ types: { blog: multi({ fields: z.object(covered), listing: {} }) } }, context.pageRules)
    fs.writeFileSync(file(context, 'media.json'), JSON.stringify({ images: { [BEAR]: { alt: 'A bear' } } }))
    const post = read(context, 'blog/post.json')
    fs.writeFileSync(file(context, 'blog/post.json'), JSON.stringify({ ...post, fields: { cover: { src: BEAR, alt: 'A bear' } } }))
    const { body } = await call(context, 'POST', '/images/replace', { from: BEAR, to: FOX })
    expect(read(context, 'blog/post.json').fields).toEqual({ cover: { src: FOX, alt: 'A bear' } })
    expect(body.staleAlts).toEqual([expect.stringMatching(/^Post/)])
  })
})

it('does not reload the page for a file no page shows', () => {
  const root = path.resolve('/site/content')
  expect(
    ['media.json', 'media.pt-br.json', 'site.json', 'pages/media.json'].map((key) => shouldReload([root], path.join(root, key))),
  ).toEqual([false, false, true, true])
})
