import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { handleEditorRequest } from '../src/api.js'
import { multi, resolveTypes } from '../src/content-types.js'
import { defineLocales, resolveLocales } from '../src/locales.js'
import { createMigrator } from '../src/migrate.js'
import { API_PREFIX, type EditorContext } from '../src/options.js'
import { stableStringify } from '../src/stable-json.js'
import { createFileStore } from '../src/store.js'
import { defineTaxonomies, resolveTaxonomies, taxonomy } from '../src/taxonomies.js'
import { defaultTheme } from '../src/theme.js'
import { sectionRegistry, siteDefinition } from './starter.js'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })
const page = (slug: string, title: string, extra: Record<string, unknown> = {}) => ({
  slug,
  title,
  seo: seo(title),
  sections: [],
  ...extra,
})
const post = (slug: string, extra: Record<string, unknown> = {}) => page(slug, slug, { fields: { date: '2026-12-01' }, ...extra })

const taxonomies = defineTaxonomies({
  categories: taxonomy({ label: 'Categories', hierarchical: true }),
  tags: taxonomy({ label: 'Tags' }),
})
const types = {
  pages: multi({ taxonomies: { tags: { multiple: true } } }),
  blog: multi({
    label: 'Blog',
    fields: z.object({ date: z.iso.date() }),
    listing: {},
    taxonomies: { categories: { required: true, archive: 'category' }, tags: { multiple: true } },
  }),
}
const locales = defineLocales({ default: 'en', list: ['en', 'de'] })

function write(context: EditorContext, key: string, value: unknown) {
  const file = path.join(context.contentDir, key)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, stableStringify(value))
}
const read = (context: EditorContext, key: string): unknown => {
  const file = path.join(context.contentDir, key)
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined
}

function seed(): EditorContext {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-taxonomies-api-'))
  directories.push(root)
  const contentDir = path.join(root, 'content')
  const uploadsDir = path.join(root, 'src', 'assets', 'uploads')
  const videosDir = path.join(root, 'public', 'videos')
  const pageRules = { rename: true, delete: true }
  const model = { types, taxonomies, locales, sections: sectionRegistry }
  const context: EditorContext = {
    root,
    contentDir,
    uploadsDir,
    videosDir,
    maxVideoBytes: 50 * 1_048_576,
    maxImageBytes: 5 * 1_048_576,
    imageConvert: null,
    pageRules,
    sections: sectionRegistry,
    site: siteDefinition,
    types: resolveTypes(model, pageRules),
    taxonomies: resolveTaxonomies(model),
    locales: resolveLocales(model),
    store: createFileStore({ root, contentDir, uploadsDir, videosDir }),
    migrator: createMigrator(),
    theme: defaultTheme,
    git: false,
  }
  write(context, 'site.json', {
    footer: { columns: [], text: 'Footer' },
    header: { links: [] },
    lang: 'en',
    name: 'Demo',
    seo: {},
    url: 'https://bearminion.example',
  })
  write(context, 'pages/index.json', page('index', 'Home'))
  write(context, 'pages/404.json', page('404', 'Not found'))
  write(context, 'pages/about.json', page('about', 'About', { terms: { tags: ['premiere'] } }))
  write(context, 'taxonomies/categories/culture.json', { slug: 'culture', title: 'Culture' })
  write(context, 'taxonomies/categories/theatre.json', { slug: 'theatre', title: 'Theatre', parent: 'culture' })
  write(context, 'taxonomies/categories/music.json', { slug: 'music', title: 'Music' })
  write(context, 'taxonomies/tags/premiere.json', { slug: 'premiere', title: 'Premiere' })
  write(context, 'taxonomies/tags/family.json', { slug: 'family', title: 'Family' })
  write(context, 'blog/opening.json', post('opening', { terms: { categories: ['theatre'], tags: ['premiere', 'family'] } }))
  write(context, 'de/pages/index.json', page('index', 'Start'))
  write(context, 'de/taxonomies/categories/theater.json', { slug: 'theater', title: 'Theater', translation: 'theatre' })
  return context
}

async function call(context: EditorContext, method: string, route: string, body?: unknown) {
  const response = await handleEditorRequest(
    new Request(`http://localhost:4321${API_PREFIX}${route}`, {
      method,
      headers: { host: 'localhost:4321', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    context,
    { remoteAddress: '127.0.0.1' },
  )
  if (!response) throw new Error(`no response for ${route}`)
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

const messages = (body: Record<string, unknown>): string[] =>
  ((body.issues ?? []) as { path: string; message: string }[]).map((issue) => `${issue.path}: ${issue.message}`)

describe('GET /taxonomies', () => {
  it('lists each taxonomy with the types that bind it', async () => {
    const { status, body } = await call(seed(), 'GET', '/taxonomies')
    expect(status).toBe(200)
    expect(body.taxonomies).toEqual([
      {
        id: 'categories',
        label: 'Categories',
        hierarchical: true,
        types: [{ type: 'blog', label: 'Blog', required: true, multiple: false, archive: 'category', noindex: false }],
      },
      {
        id: 'tags',
        label: 'Tags',
        hierarchical: false,
        types: [
          { type: 'pages', label: 'Pages', required: false, multiple: true, archive: null, noindex: false },
          { type: 'blog', label: 'Blog', required: false, multiple: true, archive: null, noindex: false },
        ],
      },
    ])
  })

  it('tells the editor which taxonomies each type binds', async () => {
    const { body } = await call(seed(), 'GET', '/types')
    const blog = (body.types as { id: string; taxonomies?: unknown }[]).find((type) => type.id === 'blog')
    expect(blog?.taxonomies).toEqual([
      { taxonomy: 'categories', required: true, multiple: false, archive: 'category', noindex: false },
      { taxonomy: 'tags', required: false, multiple: true, archive: null, noindex: false },
    ])
  })

  it('answers 404 for an unknown taxonomy', async () => {
    expect((await call(seed(), 'GET', '/taxonomies/topics/terms')).status).toBe(404)
  })
})

describe('terms', () => {
  it('lists the terms with how many entries use each', async () => {
    const { body } = await call(seed(), 'GET', '/taxonomies/tags/terms')
    expect(body.terms).toEqual([
      { slug: 'family', title: 'Family', used: 1, translations: { de: null } },
      { slug: 'premiere', title: 'Premiere', used: 2, translations: { de: null } },
    ])
    expect(body.pendingNotCounted).toBeUndefined()
  })

  it('reads one term with the entries that use it', async () => {
    const { body } = await call(seed(), 'GET', '/taxonomies/tags/terms/premiere')
    expect(body).toEqual({
      term: { slug: 'premiere', title: 'Premiere' },
      used: 2,
      usedBy: [
        { type: 'pages', slug: 'about', title: 'About' },
        { type: 'blog', slug: 'opening', title: 'opening' },
      ],
    })
  })

  it('creates a term, with a parent in a hierarchical taxonomy', async () => {
    const context = seed()
    const created = await call(context, 'POST', '/taxonomies/categories/terms', { slug: 'opera', title: 'Opera', parent: 'music' })
    expect(created.status).toBe(201)
    expect(read(context, 'taxonomies/categories/opera.json')).toEqual({ slug: 'opera', title: 'Opera', parent: 'music', schemaVersion: 1 })
  })

  it('refuses a term that exists, a bad slug, a parent on tags, a missing parent and a parent loop', async () => {
    const context = seed()
    expect((await call(context, 'POST', '/taxonomies/tags/terms', { slug: 'family', title: 'Again' })).status).toBe(409)
    expect((await call(context, 'POST', '/taxonomies/tags/terms', { slug: 'Not ok', title: 'X' })).status).toBe(400)
    expect((await call(context, 'POST', '/taxonomies/tags/terms', { slug: 'x', title: 'X', parent: 'family' })).status).toBe(400)
    const missing = await call(context, 'POST', '/taxonomies/categories/terms', { slug: 'x', title: 'X', parent: 'gone' })
    expect(missing.status).toBe(400)
    expect(messages(missing.body)).toEqual(['parent: "x" has the parent "gone", which is not a term of categories.'])
    const loop = await call(context, 'PUT', '/taxonomies/categories/terms/culture', {
      slug: 'culture',
      title: 'Culture',
      parent: 'theatre',
    })
    expect(loop.status).toBe(400)
    expect(messages(loop.body)[0]).toMatch(/^parent: the parents of "culture" loop/)
  })

  it('renames a title without touching any entry, and refuses a slug change in PUT', async () => {
    const context = seed()
    const before = read(context, 'blog/opening.json')
    const saved = await call(context, 'PUT', '/taxonomies/categories/terms/theatre', {
      slug: 'theatre',
      title: 'Theatre and stage',
      parent: 'culture',
    })
    expect(saved.status).toBe(200)
    expect(read(context, 'taxonomies/categories/theatre.json')).toMatchObject({ title: 'Theatre and stage' })
    expect(read(context, 'blog/opening.json')).toEqual(before)
    expect((await call(context, 'PUT', '/taxonomies/categories/terms/theatre', { slug: 'stage', title: 'Stage' })).body.error).toBe(
      'slug_mismatch',
    )
  })

  it('keeps one term per translation key', async () => {
    const context = seed()
    await call(context, 'PUT', '/taxonomies/tags/terms/family', { slug: 'family', title: 'Family', translation: 'family' })
    const clash = await call(context, 'PUT', '/taxonomies/tags/terms/premiere', {
      slug: 'premiere',
      title: 'Premiere',
      translation: 'family',
    })
    expect(clash.status).toBe(400)
    expect(messages(clash.body)).toEqual(['translation: "family" already uses the translation key "family".'])
  })

  it('refuses to delete or re-key a term that entries use, naming them', async () => {
    const context = seed()
    const deleted = await call(context, 'DELETE', '/taxonomies/tags/terms/premiere')
    expect(deleted.status).toBe(409)
    expect(deleted.body).toMatchObject({
      error: 'term_in_use',
      count: 2,
      usedBy: [
        { type: 'pages', slug: 'about', title: 'About' },
        { type: 'blog', slug: 'opening', title: 'opening' },
      ],
    })
    expect(deleted.body.message).toBe('"premiere" cannot be deleted: 2 entries use it. Remove the term from them first.')
    const renamed = await call(context, 'POST', '/taxonomies/tags/terms/premiere/rename', { slug: 'opening-night' })
    expect(renamed.status).toBe(409)
    expect(renamed.body.error).toBe('term_in_use')
    expect(read(context, 'taxonomies/tags/premiere.json')).toBeDefined()
  })

  it('refuses to delete or re-key a parent while terms sit under it', async () => {
    const context = seed()
    const deleted = await call(context, 'DELETE', '/taxonomies/categories/terms/culture')
    expect(deleted.body).toMatchObject({ error: 'term_has_children', children: ['theatre'] })
    expect((await call(context, 'POST', '/taxonomies/categories/terms/culture/rename', { slug: 'arts' })).body.error).toBe(
      'term_has_children',
    )
  })

  it('refuses to move a term under another parent while entries use it or a term below it', async () => {
    const context = seed()
    // opening is filed under theatre, below culture: moving either would change its archive addresses.
    for (const [slug, parent] of [
      ['theatre', 'music'],
      ['culture', 'music'],
    ] as const) {
      const current = read(context, `taxonomies/categories/${slug}.json`) as Record<string, unknown>
      const moved = await call(context, 'PUT', `/taxonomies/categories/terms/${slug}`, { ...current, parent })
      expect(moved.status).toBe(409)
      expect(moved.body).toMatchObject({ error: 'term_in_use', operation: 'move', count: 1, usedBy: [{ type: 'blog', slug: 'opening' }] })
    }
    const theatre = read(context, 'taxonomies/categories/theatre.json') as Record<string, unknown>
    expect(theatre.parent).toBe('culture')
    // A title change keeps the parent, so it is no move.
    expect((await call(context, 'PUT', '/taxonomies/categories/terms/theatre', { ...theatre, title: 'Stage' })).status).toBe(200)
    // music is used by nobody: it moves.
    const music = read(context, 'taxonomies/categories/music.json') as Record<string, unknown>
    expect((await call(context, 'PUT', '/taxonomies/categories/terms/music', { ...music, parent: 'culture' })).status).toBe(200)
  })

  it('refuses a parent that would put a term more than three levels deep', async () => {
    const context = seed()
    write(context, 'taxonomies/categories/opera.json', { slug: 'opera', title: 'Opera', parent: 'theatre' })
    const created = await call(context, 'POST', '/taxonomies/categories/terms', { slug: 'baroque', title: 'Baroque', parent: 'opera' })
    expect(created.status).toBe(400)
    expect(messages(created.body).join('\n')).toMatch(/parent: "baroque" is 4 levels deep/)
  })

  it('refuses to re-key a category to "page", the stem of page numbers, and the list still opens', async () => {
    const context = seed()
    const renamed = await call(context, 'POST', '/taxonomies/categories/terms/music/rename', { slug: 'page' })
    expect(renamed.status).toBe(400)
    expect(messages(renamed.body).join('\n')).toMatch(/slug: "page" cannot be the key/)
    expect(read(context, 'taxonomies/categories/page.json')).toBeUndefined()
    expect(read(context, 'taxonomies/categories/music.json')).toEqual({ slug: 'music', title: 'Music' })
    expect((await call(context, 'GET', '/taxonomies/categories/terms')).status).toBe(200)
  })

  it('deletes and re-keys a term nobody uses', async () => {
    const context = seed()
    const renamed = await call(context, 'POST', '/taxonomies/categories/terms/music/rename', { slug: 'sound' })
    expect(renamed.status).toBe(200)
    expect(read(context, 'taxonomies/categories/music.json')).toBeUndefined()
    expect(read(context, 'taxonomies/categories/sound.json')).toEqual({ slug: 'sound', title: 'Music', schemaVersion: 1 })
    expect((await call(context, 'DELETE', '/taxonomies/categories/terms/sound')).body).toEqual({ deleted: true, slug: 'sound' })
    expect(read(context, 'taxonomies/categories/sound.json')).toBeUndefined()
  })

  it('counts an unbound taxonomy’s terms where entries still name them', async () => {
    const context = seed()
    write(context, 'blog/old.json', post('old', { status: 'draft', terms: { tags: ['family'] } }))
    const contextWithout = {
      ...context,
      types: resolveTypes({ types: { blog: multi({ fields: z.object({ date: z.iso.date() }), listing: {} }) } }),
    }
    expect((await call(contextWithout, 'DELETE', '/taxonomies/tags/terms/family')).body.count).toBe(2)
  })

  it('keeps each language’s terms apart', async () => {
    const context = seed()
    const de = await call(context, 'GET', '/taxonomies/categories/terms?locale=de')
    // Its key "theatre" is held by no English term: it has no translation.
    expect(de.body.terms).toEqual([{ slug: 'theater', title: 'Theater', translation: 'theatre', used: 0, translations: { en: null } }])
    const created = await call(context, 'POST', '/taxonomies/tags/terms?locale=de', { slug: 'premiere', title: 'Premiere' })
    expect(created.status).toBe(201)
    expect(read(context, 'de/taxonomies/tags/premiere.json')).toMatchObject({ title: 'Premiere' })
    expect((await call(context, 'DELETE', '/taxonomies/categories/terms/theater?locale=de')).status).toBe(200)
  })
})

describe('an entry’s terms', () => {
  const save = (context: EditorContext, slug: string, document: unknown) =>
    call(context, 'POST', '/save', { page: { type: 'blog', from: slug, document } })

  it('creates a new tag in the same save as the entry that names it', async () => {
    const context = seed()
    const document = post('opening', { terms: { categories: ['theatre'], tags: ['premiere', 'open-air'] } })
    const saved = await call(context, 'POST', '/save', {
      page: {
        type: 'blog',
        from: 'opening',
        document,
        newTerms: [
          { taxonomy: 'tags', slug: 'open-air', title: 'Open air' },
          // Not named by the document: not created.
          { taxonomy: 'tags', slug: 'unused', title: 'Unused' },
        ],
      },
    })
    expect(saved.status).toBe(200)
    expect(read(context, 'taxonomies/tags/open-air.json')).toEqual({ slug: 'open-air', title: 'Open air', schemaVersion: 1 })
    expect(read(context, 'taxonomies/tags/unused.json')).toBeUndefined()
    expect(read(context, 'blog/opening.json')).toMatchObject({ terms: { tags: ['premiere', 'open-air'] } })
  })

  it('leaves a term that exists as it is, and adds no categories from an entry', async () => {
    const context = seed()
    const kept = await call(context, 'POST', '/save', {
      page: {
        type: 'blog',
        from: 'opening',
        document: post('opening', { terms: { categories: ['theatre'], tags: ['family'] } }),
        newTerms: [{ taxonomy: 'tags', slug: 'family', title: 'Other' }],
      },
    })
    expect(kept.status).toBe(200)
    expect(read(context, 'taxonomies/tags/family.json')).toMatchObject({ title: 'Family' })
    const refused = await call(context, 'POST', '/save', {
      page: {
        type: 'blog',
        from: 'opening',
        document: post('opening', { terms: { categories: ['dance'] } }),
        newTerms: [{ taxonomy: 'categories', slug: 'dance', title: 'Dance' }],
      },
    })
    expect(refused.status).toBe(400)
    expect(messages(refused.body).join('\n')).toMatch(/added under Taxonomies/)
    expect(read(context, 'taxonomies/categories/dance.json')).toBeUndefined()
  })

  it('saves terms of the taxonomies its type binds', async () => {
    const context = seed()
    const saved = await call(context, 'PUT', '/types/blog/entries/opening', post('opening', { terms: { categories: ['music'], tags: [] } }))
    expect(saved.status).toBe(200)
    expect(read(context, 'blog/opening.json')).toMatchObject({ terms: { categories: ['music'], tags: [] } })
  })

  it('refuses a term that does not exist, an unbound taxonomy and two terms where one is allowed', async () => {
    const context = seed()
    const issues = async (terms: Record<string, string[]>) => {
      const { status, body } = await call(context, 'PUT', '/types/blog/entries/opening', post('opening', { terms }))
      expect(status).toBe(400)
      return (body.issues as { path: string; message: string }[]).map((issue) => `${issue.path}: ${issue.message}`)
    }
    expect(await issues({ categories: ['theatre'], tags: ['gone'] })).toEqual(['terms.tags: "gone" is not a term of Tags.'])
    expect(await issues({ categories: ['theatre', 'music'] })).toEqual(['terms.categories: Blog takes one term of Categories.'])
    expect(await issues({ categories: ['theatre'], topics: ['x'] })).toEqual(['terms.topics: "topics" is not a taxonomy of this site.'])
  })

  it('needs a required term to publish, not to keep a draft', async () => {
    const context = seed()
    const published = await save(context, 'opening', post('opening'))
    expect(published.status).toBe(400)
    expect(JSON.stringify(published.body)).toContain('Choose a term of Categories before publishing.')
    expect((await save(context, 'opening', post('opening', { status: 'draft' }))).status).toBe(200)
    const created = await call(context, 'POST', '/types/blog/entries', {
      slug: 'new',
      title: 'New',
      status: 'draft',
      fields: { date: '2026-12-05' },
    })
    expect(created.status).toBe(201)
  })

  it('keeps terms the stored entry already had, so an entry written before a config change still saves', async () => {
    const context = seed()
    write(context, 'blog/old.json', post('old', { terms: { categories: ['music', 'culture'], topics: ['x'] } }))
    expect(
      (await save(context, 'old', post('old', { title: 'Old, edited', terms: { categories: ['music', 'culture'], topics: ['x'] } })))
        .status,
    ).toBe(200)
  })

  it('keeps an archive segment from being an entry’s slug, and says why', async () => {
    const context = seed()
    const created = await call(context, 'POST', '/types/blog/entries', { slug: 'category', title: 'Category' })
    expect(created.status).toBe(409)
    expect(created.body.message).toBe('"category" cannot be used here: "/blog/category" is where the archive pages of Categories start.')
  })

  it('refuses terms on the home page, a single', async () => {
    const context = seed()
    const saved = await call(context, 'POST', '/save', {
      page: { type: 'home', document: page('index', 'Home', { terms: { tags: ['family'] } }) },
    })
    expect(saved.status).toBe(400)
  })

  it('leaves a translation without terms: term slugs belong to a language', async () => {
    const context = seed()
    const made = await call(context, 'POST', '/translations', { type: 'blog', slug: 'opening', locale: 'de', newSlug: 'eroeffnung' })
    expect(made.status).toBe(201)
    expect(read(context, 'de/blog/eroeffnung.json')).not.toHaveProperty('terms')
  })
})

describe('the archive template of a taxonomy', () => {
  const at = (context: EditorContext, pathname: string) => call(context, 'GET', `/document?path=${encodeURIComponent(pathname)}`)

  it('opens on a term’s archive address, as a default until it is saved', async () => {
    const context = seed()
    const opened = await at(context, '/blog/category/culture/theatre')
    expect(opened.status).toBe(200)
    expect(opened.body).toMatchObject({
      type: 'blog',
      kind: 'archive',
      taxonomy: 'categories',
      slug: 'theatre',
      page: 1,
      document: { title: 'Categories archive', sections: [] },
    })
  })

  it('saves through /save beside the terms, and is never read as a term', async () => {
    const context = seed()
    const document = { title: 'Categories archive', description: 'Every category.', seo: seo('Categories archive'), sections: [] }
    const saved = await call(context, 'POST', '/save', { page: { archive: 'categories', document } })
    expect(saved.status).toBe(200)
    expect(read(context, 'taxonomies/categories/_archive.json')).toMatchObject({
      title: 'Categories archive',
      description: 'Every category.',
    })
    const terms = await call(context, 'GET', '/taxonomies/categories/terms')
    expect((terms.body.terms as { slug: string }[]).map((term) => term.slug)).toEqual(['culture', 'music', 'theatre'])
    expect((await call(context, 'GET', '/taxonomies/categories/archive')).body).toMatchObject({ description: 'Every category.' })
    expect((await call(context, 'POST', '/save', { page: { archive: 'nope', document } })).status).toBe(404)
  })

  it('takes no terms, like any one-of-a-kind document', async () => {
    const context = seed()
    const document = { title: 'Tags archive', seo: seo('Tags archive'), sections: [], terms: { tags: ['premiere'] } }
    const saved = await call(context, 'PUT', '/taxonomies/tags/archive', document)
    expect(saved.status).toBe(400)
  })
})

describe('the translations of a term', () => {
  it('lists the term in every language, with the unlinked terms of each other language', async () => {
    const context = seed()
    write(context, 'de/taxonomies/categories/musik.json', { slug: 'musik', title: 'Musik' })
    const { status, body } = await call(context, 'GET', '/translations?taxonomy=categories&slug=music')
    expect(status).toBe(200)
    expect(body).toEqual({
      taxonomy: 'categories',
      key: null,
      locales: [
        { locale: 'en', current: true, linked: true, slug: 'music', title: 'Music', path: '/blog/category/music', draft: false },
        { locale: 'de', current: false, linked: false, slug: null, title: null, path: null, draft: false },
      ],
      // "theater" holds the key "theatre", but no English term does: it has no translation, so it is offered too.
      candidates: {
        de: [
          { slug: 'musik', title: 'Musik' },
          { slug: 'theater', title: 'Theater' },
        ],
      },
    })
  })

  it('links two terms with a key both get, and unlinks one without touching the other', async () => {
    const context = seed()
    write(context, 'de/taxonomies/categories/musik.json', { slug: 'musik', title: 'Musik' })
    const linked = await call(context, 'POST', '/translations/link', {
      taxonomy: 'categories',
      slug: 'music',
      locale: 'de',
      other: 'musik',
    })
    expect(linked).toEqual({ status: 200, body: { key: 'music', linked: ['music', 'musik'] } })
    expect(read(context, 'taxonomies/categories/music.json')).toMatchObject({ translation: 'music' })
    expect(read(context, 'de/taxonomies/categories/musik.json')).toMatchObject({ translation: 'music' })
    const rows = await call(context, 'GET', '/translations?locale=de&taxonomy=categories&slug=musik')
    expect(
      (rows.body.locales as { locale: string; slug: string | null; path: string | null }[]).map((row) => [row.locale, row.slug, row.path]),
    ).toEqual([
      ['en', 'music', '/blog/category/music'],
      ['de', 'musik', '/de/blog/category/musik'],
    ])
    expect((await call(context, 'POST', '/translations/unlink?locale=de', { taxonomy: 'categories', slug: 'musik' })).status).toBe(200)
    expect(read(context, 'de/taxonomies/categories/musik.json')).not.toHaveProperty('translation')
    expect(read(context, 'taxonomies/categories/music.json')).toMatchObject({ translation: 'music' })
  })

  it('lists each term with its translation in every other language, for the terms list', async () => {
    const context = seed()
    write(context, 'de/taxonomies/categories/musik.json', { slug: 'musik', title: 'Musik' })
    await call(context, 'POST', '/translations/link', { taxonomy: 'categories', slug: 'music', locale: 'de', other: 'musik' })
    const translationsOf = async (query: string) => {
      const { body } = await call(context, 'GET', `/taxonomies/categories/terms${query}`)
      return Object.fromEntries((body.terms as { slug: string; translations?: unknown }[]).map((term) => [term.slug, term.translations]))
    }
    const english = await translationsOf('')
    expect(english.music).toEqual({ de: 'Musik' })
    // No German term holds the key of the English "theatre" (the German "theater" holds "theatre", English none).
    expect(english.culture).toEqual({ de: null })
    expect((await translationsOf('?locale=de')).musik).toEqual({ en: 'Music' })
    // A site in one language lists no translations.
    const single = { ...context, locales: undefined }
    const { body } = await call(single, 'GET', '/taxonomies/categories/terms')
    expect((body.terms as object[])[0]).not.toHaveProperty('translations')
  })

  it('unlinks a translation from its row, and offers a term left with a key of its own for linking again', async () => {
    const context = seed()
    write(context, 'de/taxonomies/categories/musik.json', { slug: 'musik', title: 'Musik' })
    await call(context, 'POST', '/translations/link', { taxonomy: 'categories', slug: 'music', locale: 'de', other: 'musik' })
    // From the English term's card: the German row unlinks the German term.
    const unlinked = await call(context, 'POST', '/translations/unlink', { taxonomy: 'categories', slug: 'musik', locale: 'de' })
    expect(unlinked).toEqual({ status: 200, body: { unlinked: 'musik' } })
    expect(read(context, 'de/taxonomies/categories/musik.json')).not.toHaveProperty('translation')
    expect(read(context, 'taxonomies/categories/music.json')).toMatchObject({ translation: 'music' })
    // English "music" keeps a key no other term holds: the German card offers it again.
    const rows = await call(context, 'GET', '/translations?locale=de&taxonomy=categories&slug=musik')
    expect((rows.body.candidates as Record<string, { slug: string }[]>).en?.map((term) => term.slug)).toContain('music')
    expect((await call(context, 'POST', '/translations/unlink', { taxonomy: 'categories', slug: 'musik', locale: 'fr' })).status).toBe(400)
  })

  it('adds a translation at the top level of the other language, with a key that no term there holds yet', async () => {
    const context = seed()
    // The German "theater" already holds the key "theatre", so the English term gets the next free one.
    const created = await call(context, 'POST', '/translations', {
      taxonomy: 'categories',
      slug: 'theatre',
      locale: 'de',
      newSlug: 'buehne',
      title: 'Bühne',
    })
    expect(created).toEqual({
      status: 201,
      body: { locale: 'de', slug: 'buehne', key: 'theatre-2', path: '/de/blog/category/buehne' },
    })
    expect(read(context, 'de/taxonomies/categories/buehne.json')).toMatchObject({
      slug: 'buehne',
      title: 'Bühne',
      translation: 'theatre-2',
    })
    expect(read(context, 'de/taxonomies/categories/buehne.json')).not.toHaveProperty('parent')
    expect(read(context, 'taxonomies/categories/theatre.json')).toMatchObject({ parent: 'culture', translation: 'theatre-2' })
    const again = await call(context, 'POST', '/translations', { taxonomy: 'categories', slug: 'theatre', locale: 'de', newSlug: 'noch' })
    expect(again.status).toBe(409)
  })

  it('refuses a link that would give a key two terms in one language, and a term that does not exist', async () => {
    const context = seed()
    write(context, 'de/taxonomies/categories/musik.json', { slug: 'musik', title: 'Musik' })
    // "theater" holds the key "theatre"; linking English "music" to it would leave the key on both of them.
    write(context, 'taxonomies/categories/culture.json', { slug: 'culture', title: 'Culture', translation: 'theatre' })
    const clash = await call(context, 'POST', '/translations/link', {
      taxonomy: 'categories',
      slug: 'music',
      locale: 'de',
      other: 'theater',
    })
    expect(clash.status).toBe(409)
    expect((await call(context, 'GET', '/translations?taxonomy=categories&slug=nope')).status).toBe(404)
    expect((await call(context, 'GET', '/translations?taxonomy=topics&slug=music')).status).toBe(404)
    expect((await call(context, 'GET', '/translations?taxonomy=categories&type=blog&slug=music')).status).toBe(400)
  })

  it('has no archive address for a taxonomy no type gives archives', async () => {
    const { body } = await call(seed(), 'GET', '/translations?taxonomy=tags&slug=premiere')
    expect((body.locales as { path: string | null }[]).map((row) => row.path)).toEqual([null, null])
  })
})

describe('media used by taxonomies and other languages', () => {
  it('counts an image in an archive template or a term, and a video on a page in another language', async () => {
    const context = seed()
    fs.mkdirSync(context.uploadsDir, { recursive: true })
    for (const name of ['archive.png', 'term.png']) fs.writeFileSync(path.join(context.uploadsDir, name), 'png')
    write(context, 'taxonomies/categories/_archive.json', {
      title: 'A',
      seo: { ...seo('A'), ogImage: 'src/assets/uploads/archive.png' },
      sections: [],
    })
    write(context, 'taxonomies/tags/family.json', {
      slug: 'family',
      title: 'Family',
      seo: { ...seo('F'), ogImage: 'src/assets/uploads/term.png' },
    })
    fs.mkdirSync(context.videosDir, { recursive: true })
    fs.writeFileSync(path.join(context.videosDir, 'clip.mp4'), 'mp4')
    write(
      context,
      'de/pages/index.json',
      page('index', 'Start', { sections: [{ id: 'm', type: 'media', props: { video: '/videos/clip.mp4' } }] }),
    )

    const archive = await call(context, 'DELETE', '/images/archive.png')
    expect([archive.status, (archive.body as { usages: string[] }).usages]).toEqual([
      409,
      ['Categories archive page › social preview image'],
    ])
    const term = await call(context, 'DELETE', '/images/term.png')
    expect([term.status, (term.body as { usages: string[] }).usages]).toEqual([409, ['Tags › Family page › social preview image']])
    const video = await call(context, 'DELETE', '/videos/clip.mp4')
    expect([video.status, (video.body as { usages: string[] }).usages]).toEqual([409, ['Start › Media (de)']])
    expect(fs.readdirSync(context.uploadsDir).sort()).toEqual(['archive.png', 'term.png'])
    expect(fs.readdirSync(context.videosDir)).toEqual(['clip.mp4'])
  })
})
