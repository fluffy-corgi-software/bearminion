import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { handleEditorRequest } from '../src/api.js'
import { collection, resolveCollections } from '../src/collections.js'
import { multi, resolveTypes, resolveTypesIn, single } from '../src/content-types.js'
import { imageSchema } from '../src/fields.js'
import { GitError } from '../src/git-types.js'
import { AUTH_PREFIX, createHostedEditor } from '../src/hosted.js'
import { defineLocales, resolveLocales } from '../src/locales.js'
import { createMigrator } from '../src/migrate.js'
import { API_PREFIX, type EditorContext } from '../src/options.js'
import { PreviewUnavailableError } from '../src/preview.js'
import { stableStringify } from '../src/stable-json.js'
import { createFileStore } from '../src/store.js'
import { StoreError } from '../src/store-error.js'
import { defineTaxonomies, resolveTaxonomies, taxonomy } from '../src/taxonomies.js'
import { defaultTheme } from '../src/theme.js'
import { VERSION } from '../src/version.js'
import { VersionError, type VersionsPort } from '../src/versions-types.js'
import { FakeGithub } from './fake-github.js'
import { sectionRegistry, siteDefinition } from './starter.js'

/*
 * The editor API as its callers see it: one long script of requests, every route and method and the refusals around
 * them, run on a local project and through `createHostedEditor()` in direct and pull-request mode. The snapshot holds
 * each answer's status, headers and body, then what the script left behind: the files, the branches, the commit
 * messages and the pull requests. Moving code around must not change a byte of it; a change here is a change of the API.
 * A change that is meant to (a new answer, a starter section's schema) is recorded with `vitest -u`, and read in the diff.
 */

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(8)])
const ORIGIN = 'https://admin.example.com'
const NOW = new Date('2026-12-24T09:00:00.000Z')

const model = {
  sections: sectionRegistry,
  types: {
    blog: multi({
      path: '/blog/{slug}',
      fields: z.object({ date: z.iso.date(), excerpt: z.string().max(200).optional(), cover: imageSchema.optional() }),
      sections: ['hero', 'text', 'cta'],
      template: ['text'],
      sort: { by: 'date', order: 'desc' },
      listing: { perPage: 2 },
      taxonomies: { categories: { required: true, archive: 'category' }, tags: { multiple: true, archive: 'tag' } },
      locales: { de: { path: '/beitraege/{slug}', archives: { categories: 'kategorie' } } },
    }),
    notes: multi({ rename: false, delete: false }),
    about: single({ path: '/about-us' }),
  },
  taxonomies: defineTaxonomies({ categories: taxonomy({ label: 'Categories', hierarchical: true }), tags: taxonomy({ label: 'Tags' }) }),
  locales: defineLocales({ default: 'en', list: ['en', 'de'] }),
}
const collections = {
  journal: collection({
    path: 'src/content/journal/{slug}.md',
    label: 'Journal',
    schema: z.object({ title: z.string().min(1).max(40), draft: z.boolean().default(false) }),
  }),
}

const seo = (title: string, extra: Record<string, unknown> = {}) => ({ title, description: '', noindex: false, nofollow: false, ...extra })
const hero = (id = 'hero', props: Record<string, unknown> = {}) => ({
  id,
  type: 'hero',
  variant: 'centered',
  tone: 'base',
  props: { heading: 'Hello', ...props },
})
const page = (slug: string, title: string, extra: Record<string, unknown> = {}) => ({
  slug,
  title,
  seo: seo(title),
  sections: [hero()],
  ...extra,
})
const site = {
  name: 'Demo',
  url: 'https://demo.example',
  lang: 'en',
  seo: { titleTemplate: '%s · Demo' },
  header: { links: [{ label: 'Home', href: '/' }] },
  footer: { columns: [], text: 'Footer' },
}
const PHOTO = 'src/assets/uploads/photo-1a2b3c4d.png'
const SPARE = 'src/assets/uploads/spare-1a2b3c4d.png'

const FILES: Record<string, string | Buffer> = {
  'content/site.json': stableStringify(site),
  'content/pages/index.json': stableStringify(page('index', 'Home', { sections: [hero('hero', { image: { src: PHOTO, alt: 'Photo' } })] })),
  'content/pages/404.json': stableStringify(page('404', 'Not found')),
  'content/pages/contact.json': stableStringify(page('contact', 'Contact', { translation: 'contact' })),
  'content/pages/team.json': stableStringify(page('team', 'Team')),
  'content/de/pages/index.json': stableStringify(page('index', 'Start')),
  'content/de/pages/kontakt.json': stableStringify(page('kontakt', 'Kontakt', { translation: 'contact' })),
  'content/de/pages/mannschaft.json': stableStringify(page('mannschaft', 'Mannschaft')),
  'content/blog/opening.json': stableStringify(
    page('opening', 'Opening', { fields: { date: '2026-12-01' }, terms: { categories: ['culture'], tags: ['premiere'] } }),
  ),
  'content/notes/first.json': stableStringify(page('first', 'First note')),
  'content/taxonomies/categories/culture.json': stableStringify({ slug: 'culture', title: 'Culture' }),
  'content/taxonomies/categories/theatre.json': stableStringify({ slug: 'theatre', title: 'Theatre', parent: 'culture' }),
  'content/taxonomies/tags/premiere.json': stableStringify({ slug: 'premiere', title: 'Premiere' }),
  'content/de/taxonomies/tags/premiere-de.json': stableStringify({ slug: 'premiere-de', title: 'Premiere (de)' }),
  'content/redirects.json': stableStringify({ redirects: [{ from: '/old', to: '/contact' }] }),
  'src/content/journal/day-one.md': '---\ntitle: Day one\n---\n\nHello *there*.\n',
  [PHOTO]: PNG,
  [SPARE]: PNG,
}

type Body = Record<string, unknown> | unknown[] | FormData | string | undefined
type Send = (method: string, route: string, body?: Body, headers?: Record<string, string>) => Promise<Response>
interface World {
  send: Send
  /** Puts a file where the next request reads it, as an edit outside the editor would. `null` deletes it. */
  put: (file: string, text: string | null) => void
  /** Everything the requests left behind. */
  left: () => unknown
}

const file = (bytes: Buffer, name: string, type: string, field = 'file') => {
  const form = new FormData()
  form.append(field, new File([new Uint8Array(bytes)], name, { type }))
  return form
}

const directories: string[] = []
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
})
afterAll(() => {
  for (const directory of directories) fs.rmSync(directory, { recursive: true, force: true })
})

/** A commit history a local project could have, without a git repository. */
const versions: VersionsPort = {
  list: async ({ cursor, limit, also }) => {
    if (cursor === 'bad') throw new VersionError('invalid', 'Not a cursor.')
    return { commits: [], branch: `main ${limit} ${also?.join()}`, restoreCommits: true }
  },
  get: async (sha) =>
    sha === 'abcdef1'
      ? {
          commit: { sha, short: sha, message: 'One', author: 'Ann', at: NOW.toISOString() },
          files: [{ path: 'content/site.json', status: 'modified' }],
        }
      : undefined,
  read: async (_sha, name) =>
    name === PHOTO ? new Uint8Array(PNG) : name === 'content/site.json' ? new TextEncoder().encode('{}') : undefined,
  restore: async (sha, { paths }) => {
    if (sha !== 'abcdef1') throw new VersionError('dirty', 'Uncommitted changes.')
    return { written: [...(paths ?? ['all'])], removed: [] }
  },
}

const previewPage = async (value: unknown, motion: boolean) => {
  const { slug } = value as { slug: string }
  if (slug === 'broken') throw new Error('It broke.')
  if (slug === 'unwired') throw new PreviewUnavailableError('No renderer.')
  return `<main data-motion="${motion}">${slug}</main>`
}
const previewSite = async (value: unknown, pathname: string, alternates?: unknown) => {
  if (pathname === '/broken') throw new Error('It broke.')
  if (pathname === '/unwired') throw new PreviewUnavailableError('No renderer.')
  return { header: `${(value as { name: string }).name} ${pathname} ${JSON.stringify(alternates)}`, footer: 'footer' }
}

function local(): World & { context: EditorContext } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-contract-'))
  directories.push(root)
  const put = (name: string, text: string | Buffer | null) => {
    const target = path.join(root, name)
    if (text === null) return fs.rmSync(target, { force: true })
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, text)
  }
  for (const [name, text] of Object.entries(FILES)) put(name, text)
  const contentDir = path.join(root, 'content')
  const uploadsDir = path.join(root, 'src/assets/uploads')
  const videosDir = path.join(root, 'public/videos')
  const pageRules = { rename: true, delete: true }
  const context: EditorContext = {
    root,
    contentDir,
    uploadsDir,
    videosDir,
    maxVideoBytes: 1000,
    maxImageBytes: 2000,
    imageConvert: null,
    pageRules,
    sections: sectionRegistry,
    site: siteDefinition,
    types: resolveTypes(model, pageRules),
    typesIn: (locale) => resolveTypesIn(model, locale, pageRules),
    taxonomies: resolveTaxonomies(model),
    locales: resolveLocales(model),
    collections: resolveCollections(collections),
    store: createFileStore({ root, contentDir, uploadsDir, videosDir }),
    migrator: createMigrator(),
    theme: defaultTheme,
    git: true,
    formsDir: path.join(root, 'src/forms'),
    formFile: (name) => (name === 'contact' ? path.join(root, 'src/forms/contact.ts') : null),
    redirectDelivery: () => ({ kind: 'pages' }) as never,
    versions,
    commits: {
      info: async () => ({ enabled: true, repo: true, files: [] }),
      commit: async (message, paths) => {
        if (message === 'empty') throw new GitError('empty', 'Nothing to commit.')
        if (message === 'invalid') throw new GitError('invalid', 'Not a message.')
        if (message === 'failed') throw new GitError('failed', 'Git failed.')
        return { commit: 'abcdef1', files: paths?.length ?? 0 }
      },
    },
  }
  return {
    context,
    put,
    send: async (method, route, body, headers) => {
      const response = await handleEditorRequest(request('http://127.0.0.1:4321', method, route, body, headers), context, {
        remoteAddress: '127.0.0.1',
        renderPreview: previewPage,
        renderSitePreview: previewSite,
      })
      if (!response) throw new Error(`No answer for ${route}`)
      return response
    },
    left: () =>
      fs
        .readdirSync(root, { recursive: true })
        .map(String)
        .filter((name) => fs.statSync(path.join(root, name)).isFile())
        .sort()
        .map((name) => [name, digest(fs.readFileSync(path.join(root, name)))]),
  }
}

function request(origin: string, method: string, route: string, body: Body, headers: Record<string, string> = {}): Request {
  const json = body !== undefined && !(body instanceof FormData) && typeof body !== 'string'
  return new Request(`${origin}${API_PREFIX}${route}`, {
    method,
    headers: {
      host: new URL(origin).host,
      ...(json || typeof body === 'string' ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: json ? JSON.stringify(body) : (body as FormData | string) }),
  })
}

/** The hosted editor on the fake GitHub, with Ann signed in. */
async function hosted(mode: 'direct' | 'pr'): Promise<World> {
  const github = new FakeGithub({
    files: Object.fromEntries(Object.entries(FILES).map(([name, text]) => [name, typeof text === 'string' ? text : new Uint8Array(text)])),
  })
  const fetchFake: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (url.pathname === '/login/oauth/access_token') return Response.json({ access_token: 'tok-ann', expires_in: 3600 })
    if (url.pathname === '/user') return Response.json({ login: 'ann', id: 1 })
    if (url.pathname === '/repos/acme/site') return Response.json({ default_branch: 'main', permissions: { push: true, pull: true } })
    return github.fetch(input, init)
  }
  const editor = createHostedEditor({
    ...model,
    site: siteDefinition,
    collections,
    maxImageBytes: 2000,
    repo: 'acme/site',
    auth: { clientId: 'client-1', clientSecret: 'secret-1', secret: 'a-secret-with-at-least-thirty-two-characters', origin: ORIGIN },
    store: { mode },
    fetch: fetchFake,
    now: () => NOW.getTime(),
  })
  const get = async (pathname: string, cookie = '') => {
    const response = await editor.handle(
      new Request(`${ORIGIN}${pathname}`, { redirect: 'manual', headers: { host: 'admin.example.com', cookie } }),
    )
    if (!response) throw new Error(`No answer for ${pathname}`)
    return response
  }
  const cookies = (response: Response) => response.headers.getSetCookie().map((line) => line.split(';')[0] ?? '')
  const login = await get(`${AUTH_PREFIX}/login`)
  const state = new URL(login.headers.get('location') ?? '').searchParams.get('state')
  const callback = await get(`${AUTH_PREFIX}/callback?code=code&state=${state}`, cookies(login).join('; '))
  const session = cookies(callback).find((cookie) => cookie.startsWith('__Host-bm-session='))
  if (!session) throw new Error('Sign-in failed.')
  return {
    put: (name, text) => (text === null ? github.remove([name]) : github.push({ [name]: text })),
    send: async (method, route, body, headers) => {
      const response = await editor.handle(
        request(ORIGIN, method, route, body, { cookie: session, 'sec-fetch-site': 'same-origin', origin: ORIGIN, ...headers }),
        { preview: { page: previewPage as never, site: previewSite as never } as never },
      )
      if (!response) throw new Error(`No answer for ${route}`)
      return response
    },
    left: () => ({
      commits: github.commits.map((commit) => [commit.message, ...github.changed(commit.sha)]),
      branches: [...github.branches.keys()]
        .sort()
        .map((name) => [name, ...[...github.filesAt(github.headOf(name))].map(([file, bytes]) => `${file} ${digest(bytes)}`).sort()]),
      pulls: github.pulls.map(({ head, title, body, labels }) => ({ head, title, body, labels })),
    }),
  }
}

const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex').slice(0, 12)
/** Upload names end in random hex, and files on disk carry the real time. */
const settle = (text: string) =>
  text
    .replace(/-(?!1a2b3c4d)[0-9a-f]{8}\.(png|mp4)/g, '-<random>.$1')
    .replace(/"(updatedAt)":"(?!2026-12-24T09:00)[^"]+"/g, '"$1":"<time>"')
    .replaceAll(`"version":"${VERSION}"`, '"version":"<version>"')
    .replace(/"projectId":"[^"]+"/g, '"projectId":"<id>"')

/** Answers past this length are kept as a hash and their shape: the schema of every section, say. */
const LONG = 3000

/** The routes, one line each, for the methods they do not take. */
const PATHS = [
  '/schema',
  '/site',
  '/redirects',
  '/save',
  '/pages',
  '/pages/contact',
  '/pages/contact/rename',
  '/collections',
  '/collections/journal/entries',
  '/collections/journal/entries/day-one',
  '/collections/journal/entries/day-one/rename',
  '/types',
  '/types/home/document',
  '/types/about/document',
  '/types/blog/listing',
  '/types/blog/entries',
  '/types/blog/entries/opening',
  '/types/blog/entries/opening/rename',
  '/translations',
  '/translations/link',
  '/translations/unlink',
  '/taxonomies',
  '/taxonomies/tags/terms',
  '/taxonomies/tags/terms/premiere',
  '/taxonomies/tags/terms/premiere/rename',
  '/taxonomies/tags/archive',
  '/document',
  '/forms',
  '/git',
  '/git/commit',
  '/images',
  '/images/replace',
  '/images/photo.png',
  '/videos',
  '/videos/clip.mp4',
  '/preview',
  '/preview/site',
  '/versions',
  '/versions/abcdef1',
  '/versions/abcdef1/file',
  '/versions/abcdef1/restore',
  '/versions/abcdef1/undo',
  '/status',
]
/** Addresses close to a route that are none. */
const UNKNOWN = [
  '',
  '/nope',
  '/schema/x',
  '/site/x',
  '/pages/contact/x',
  '/pages/contact/rename/x',
  '/collections/nope',
  '/collections/journal',
  '/collections/journal/x',
  '/collections/journal/entries/day-one/x',
  '/types/nope',
  '/types/home',
  '/types/home/entries',
  '/types/blog',
  '/types/blog/x',
  '/types/notes/listing',
  '/types/blog/entries/opening/x',
  '/types/blog/entries/opening/rename/x',
  '/translations/x',
  '/translations/link/x',
  '/taxonomies/nope',
  '/taxonomies/tags',
  '/taxonomies/tags/x',
  '/taxonomies/tags/terms/premiere/x',
  '/document/x',
  '/forms/x',
  '/git/x',
  '/images/a/b',
  '/videos/a/b',
  '/preview/x',
  '/versions/abcdef1/x',
  '/status/x',
  '/pages/Bad%20Slug',
  '/pages/Bad%20Slug/rename',
  '/pages/%E0%A4%A',
  '/types/blog/entries/..',
  '/types/blog/entries/Bad_Slug',
  '/taxonomies/tags/terms/Bad_Slug',
  '/collections/journal/entries/Bad_Slug',
  '/images/..%2Fsite.json',
  '/images/%E0%A4%A',
  '/videos/%E0%A4%A',
]
const WRITES = PATHS.filter(
  (route) =>
    ![
      '/schema',
      '/collections',
      '/types',
      '/taxonomies',
      '/document',
      '/forms',
      '/git',
      '/videos/clip.mp4',
      '/images/photo.png',
      '/versions',
      '/versions/abcdef1',
      '/versions/abcdef1/file',
      '/status',
    ].includes(route),
)

async function script({ send, put }: World): Promise<string[]> {
  const log: string[] = []
  const step = async (method: string, route: string, body?: Body, headers?: Record<string, string>) => {
    const response = await send(method, route, body, headers)
    const raw = Buffer.from(await response.clone().arrayBuffer())
    const isText = /json|text/.test(response.headers.get('content-type') ?? '')
    const text = isText ? settle(raw.toString('utf8')) : `<${raw.length} bytes ${digest(raw)}>`
    const shown =
      text.length > LONG ? `<${text.length} characters ${digest(text)}> ${Object.keys(JSON.parse(text) as object).join(' ')}` : text
    const sent =
      body === undefined
        ? ''
        : body instanceof FormData
          ? ' <form>'
          : ` ${(typeof body === 'string' ? body : JSON.stringify(body)).slice(0, 160)}`
    const heads = [...response.headers].map(([name, value]) => `${name}: ${value}`).join(' | ')
    log.push(settle(`${method} ${route}${sent}\n  ${response.status} | ${heads}\n  ${shown}`))
    return response
  }
  const title = (text: string) => log.push(`\n## ${text}`)
  const json = async (response: Response) => (await response.json()) as Record<string, unknown>

  title('Reading')
  for (const locale of ['', '?locale=de', '?locale=en', '?locale=', '?locale=fr']) {
    for (const route of [
      '/schema',
      '/site',
      '/pages',
      '/types',
      '/taxonomies',
      '/redirects',
      '/forms',
      '/git',
      '/status',
      '/collections',
      '/images',
      '/videos',
    ]) {
      if (locale !== '' && ['/forms', '/git', '/status', '/collections', '/videos'].includes(route)) continue
      await step('GET', `${route}${locale}`)
    }
  }
  await step('GET', '/images?usage=1')
  await step('GET', '/site/')
  for (const route of [
    '/pages/contact',
    '/pages/index',
    '/pages/404',
    '/pages/nope',
    '/types/pages/entries',
    '/types/blog/entries',
    '/types/notes/entries',
    '/types/blog/entries/opening',
    '/types/blog/entries/nope',
    '/types/blog/listing',
    '/types/about/document',
    '/types/home/document',
    '/types/not-found/document',
    '/taxonomies/tags/terms',
    '/taxonomies/categories/terms',
    '/taxonomies/categories/terms/theatre',
    '/taxonomies/tags/terms/nope',
    '/taxonomies/tags/archive',
    '/collections/journal/entries',
    '/collections/journal/entries/day-one',
    '/collections/journal/entries/nope',
  ])
    await step('GET', route)
  for (const route of [
    '/pages/kontakt',
    '/pages/contact',
    '/types/blog/entries',
    '/types/blog/listing',
    '/types/about/document',
    '/taxonomies/tags/terms',
    '/taxonomies/tags/archive',
  ])
    await step('GET', `${route}?locale=de`)
  for (const at of [
    '/',
    '/contact',
    '/contact/',
    '/index',
    '/404',
    '/nope',
    '/about-us',
    '/blog',
    '/blog/page/2',
    '/blog/opening',
    '/blog/nope',
    '/blog/category/culture',
    '/blog/category/culture/theatre',
    '/blog/tag/premiere/page/2',
    'no-slash',
    '',
    '/a/b/c/d',
  ])
    await step('GET', `/document?path=${encodeURIComponent(at)}`)
  for (const at of ['/de', '/de/kontakt', '/de/beitraege', '/de/beitraege/kategorie/x', '/contact', '/de/about-us'])
    await step('GET', `/document?locale=de&path=${encodeURIComponent(at)}`)

  title('Translations')
  for (const query of [
    '',
    '?slug=contact',
    '?slug=team',
    '?slug=index',
    '?slug=404',
    '?slug=nope',
    '?slug=Bad_Slug',
    '?type=about',
    '?type=nope',
    '?type=blog&slug=opening',
    '?taxonomy=tags&slug=premiere',
    '?taxonomy=tags&slug=nope',
    '?taxonomy=tags',
    '?taxonomy=nope&slug=x',
    '?taxonomy=tags&type=blog&slug=x',
    '?slug=kontakt&locale=de',
  ])
    await step('GET', `/translations${query}`)
  for (const body of [
    { slug: 'team', locale: 'fr' },
    { slug: 'team', locale: 'en' },
    { slug: 'team' },
    { slug: 'contact', locale: 'de' },
    { slug: 'team', locale: 'de', newSlug: 'kontakt' },
    { slug: 'team', locale: 'de', newSlug: 'index' },
    { slug: 'team', locale: 'de', newSlug: 'Bad_Slug' },
    { slug: 'nope', locale: 'de' },
    { type: 'home', locale: 'de' },
    { type: 'about', locale: 'de' },
    { type: 'blog', slug: 'opening', locale: 'de', newSlug: 'eroeffnung', title: 'Eröffnung' },
    { extra: true },
  ])
    await step('POST', '/translations', body)
  await step('POST', '/translations/link', { slug: 'team', locale: 'de', other: 'mannschaft' })
  for (const body of [
    { slug: 'team', locale: 'de', other: 'kontakt' },
    { slug: 'team', locale: 'de', other: 'nope' },
    { slug: 'nope', locale: 'de', other: 'kontakt' },
    { slug: 'team', locale: 'de' },
    { slug: 'index', locale: 'de', other: 'kontakt' },
  ])
    await step('POST', '/translations/link', body)
  for (const body of [
    { slug: 'team' },
    { slug: 'team', locale: 'de' },
    { slug: 'nope' },
    { slug: 'index' },
    { slug: 'team', locale: 'fr' },
  ])
    await step('POST', '/translations/unlink', body)
  for (const [route, body] of [
    ['', { taxonomy: 'tags', slug: 'premiere', locale: 'de', newSlug: 'premiere-de' }],
    ['/link', { taxonomy: 'tags', slug: 'premiere', locale: 'de', other: 'premiere-de' }],
    ['/link', { taxonomy: 'tags', slug: 'premiere', locale: 'de', other: 'nope' }],
    ['', { taxonomy: 'tags', slug: 'premiere', locale: 'de' }],
    ['', { taxonomy: 'categories', slug: 'culture', locale: 'de', newSlug: 'kultur', title: 'Kultur' }],
    ['', { taxonomy: 'categories', slug: 'nope', locale: 'de' }],
    ['/unlink', { taxonomy: 'tags', slug: 'premiere' }],
    ['/unlink', { taxonomy: 'tags', slug: 'nope' }],
  ] as const)
    await step('POST', `/translations${route}`, body)

  title('Pages and entries')
  for (const body of [
    { slug: 'news', title: 'News' },
    { slug: 'news', title: 'News' },
    { slug: 'copy', title: 'Copy', template: 'contact', status: 'draft' },
    { slug: 'faq', title: 'FAQ', template: 'faq' },
    { slug: 'x', title: 'X', template: 'nope' },
    { slug: 'de', title: 'De' },
    { slug: 'blog', title: 'Blog' },
    { slug: '404', title: 'No' },
    { slug: 'index', title: 'Home' },
    { slug: 'Bad Slug', title: '' },
    { slug: 'y', title: 'Y', extra: 1 },
    { slug: 'y', title: 'Y', fields: { a: 1 } },
  ])
    await step('POST', '/pages', body)
  for (const body of [
    { slug: 'second', title: 'Second', fields: { date: '2026-12-02' } },
    { slug: 'second', title: 'Second', status: 'draft' },
    { slug: 'page', title: 'Page' },
    { slug: 'category', title: 'Category' },
    { slug: 'third', title: 'Third', template: 'faq' },
    { slug: 'third', title: 'Third', fields: { date: 'soon' } },
    { slug: 'third', title: 'Third', status: 'draft', fields: { cover: { src: 'src/assets/uploads/gone.png', alt: '' } } },
  ])
    await step('POST', '/types/blog/entries', body)
  await step('POST', '/types/blog/entries?locale=de', { slug: 'zweite', title: 'Zweite', status: 'draft' })
  const contact = page('contact', 'Contact us', { translation: 'contact' })
  await step('PUT', '/pages/contact', contact)
  await step('PUT', '/pages/contact', { ...contact, slug: 'other' })
  await step('PUT', '/pages/contact', { ...contact, title: '' })
  await step('PUT', '/pages/contact', { ...contact, sections: [{ id: 'gone', type: 'gone', props: {} }] })
  await step('PUT', '/pages/contact', { ...contact, sections: [hero('hero', { image: { src: 'src/assets/uploads/gone.png', alt: 'x' } })] })
  await step('PUT', '/pages/contact', { ...contact, terms: { tags: ['premiere'] } })
  await step('PUT', '/pages/nope', page('nope', 'Nope'))
  const opening = page('opening', 'Opening night', {
    fields: { date: '2026-12-01' },
    terms: { categories: ['theatre'], tags: ['premiere'] },
  })
  await step('PUT', '/types/blog/entries/opening', opening)
  await step('PUT', '/types/blog/entries/opening', { ...opening, terms: { categories: ['nope'] } })
  await step('PUT', '/types/blog/entries/opening', { ...opening, terms: {} })
  await step('PUT', '/pages/kontakt?locale=de', page('kontakt', 'Kontakt!', { translation: 'contact' }))
  for (const [route, body] of [
    ['/pages/news/rename', { slug: 'latest', redirect: true }],
    ['/pages/team/rename', { slug: 'team' }],
    ['/pages/team/rename', { slug: 'contact' }],
    ['/pages/team/rename', { slug: 'index' }],
    ['/pages/index/rename', { slug: 'x' }],
    ['/pages/404/rename', { slug: 'x' }],
    ['/pages/nope/rename', { slug: 'x' }],
    ['/pages/team/rename', { slug: 'Bad' }],
    ['/pages/team/rename', {}],
    ['/types/blog/entries/opening/rename', { slug: 'premiere-night', redirect: true }],
    ['/types/notes/entries/first/rename', { slug: 'x' }],
  ] as const)
    await step('POST', route, body)
  await step('PUT', '/types/blog/listing', { title: 'All posts', description: 'Everything', seo: seo('All posts'), sections: [hero()] })
  await step('PUT', '/types/blog/listing', { title: '', seo: seo('x'), sections: [] })
  await step('PUT', '/types/blog/listing?locale=de', { title: 'Alle', seo: seo('Alle'), sections: [] })
  await step('PUT', '/types/about/document', page('about-us', 'About us'))
  await step('PUT', '/types/about/document', page('about', 'About us'))
  await step('PUT', '/types/about/document', page('about-us', 'About us', { terms: { tags: ['premiere'] } }))
  await step(
    'PUT',
    '/types/home/document',
    page('index', 'Home again', { sections: [hero('hero', { image: { src: PHOTO, alt: 'Photo' } })] }),
  )

  await step('POST', '/pages', { slug: 'team-copy', title: 'Team (copy)', template: 'team', status: 'draft' })
  await step('POST', '/types/blog/entries', { slug: 'opening-copy', title: 'Copy', template: 'premiere-night', status: 'draft' })

  title('Save')
  await step('POST', '/save', { page: { from: 'contact', document: { ...contact, title: 'Saved' } }, site: { ...site, name: 'Saved' } })
  await step('POST', '/save', { page: { from: 'copy', redirect: true, document: page('copied', 'Copied') } })
  await step('POST', '/save', {
    page: {
      type: 'blog',
      from: 'second',
      newTerms: [{ taxonomy: 'tags', slug: 'fresh', title: 'Fresh' }],
      document: page('second', 'Second', {
        status: 'draft',
        fields: { date: '2026-12-02' },
        terms: { tags: ['fresh'], categories: ['culture'] },
      }),
    },
  })
  await step('POST', '/save', { page: { type: 'blog', listing: true, document: { title: 'Posts', seo: seo('Posts'), sections: [] } } })
  await step('POST', '/save', { page: { archive: 'tags', document: { title: '{term}', seo: seo('{term}'), sections: [] } } })
  await step('POST', '/save', { page: { type: 'about', document: page('about-us', 'About') } })
  await step('POST', '/save?locale=de', { site: { ...site, name: 'Demo de' } })
  await step('POST', '/save?locale=de', { site: { ...site, url: 'https://other.example' } })
  for (const body of [
    {},
    { extra: 1 },
    { page: { document: contact } },
    { page: { from: 'contact', document: { ...contact, title: '' } }, site: { name: '' } },
    { page: { type: 'nope', from: 'x', document: {} } },
    { page: { archive: 'nope', document: {} } },
    { page: { type: 'notes', listing: true, document: {} } },
    { page: { from: 'nope', document: page('nope', 'Nope') } },
    { page: { from: 'contact', document: page('team', 'Team') } },
    { page: { type: 'notes', from: 'first', document: page('moved', 'Moved') } },
  ])
    await step('POST', '/save', body)
  await step('PUT', '/site', { ...site, name: 'Put' })
  await step('PUT', '/site', { ...site, lang: 'pl' })
  await step('PUT', '/site', { name: '' })
  await step('PUT', '/site', { ...site, favicon: { src: 'src/assets/uploads/gone.png', alt: '' } })
  await step('PUT', '/site?locale=de', { ...site, name: 'Put de' })

  const second = (extra: Record<string, unknown>) => page('second', 'Second', { status: 'draft', fields: { date: '2026-12-02' }, ...extra })
  for (const newTerms of [
    [{ taxonomy: 'categories', slug: 'made', title: 'Made' }],
    [{ taxonomy: 'nope', slug: 'made', title: 'Made' }],
    [{ taxonomy: 'tags', slug: 'Bad Slug', title: 'Made' }],
    [{ taxonomy: 'tags', slug: 'premiere', title: 'There already' }],
    [{ taxonomy: 'tags', slug: 'made', title: 'Made' }],
  ])
    await step('POST', '/save', {
      page: {
        type: 'blog',
        from: 'second',
        newTerms,
        document: second({ terms: { tags: newTerms.map((term) => term.slug), categories: ['culture'] } }),
      },
    })
  for (const document of [
    second({ schemaVersion: 999 }),
    second({ fields: { date: '2026-12-02', cover: { src: 'src/assets/uploads/gone.png', alt: '' } } }),
    second({ sections: [{ id: 'gone', type: 'gone', props: {} }] }),
    second({ terms: { categories: ['culture', 'theatre'] } }),
  ])
    await step('POST', '/save', { page: { type: 'blog', from: 'second', document } })
  await step('POST', '/save', { page: { from: 'contact', document: { ...contact, slug: 'Bad Slug' } } })
  await step('POST', '/save', { site: { ...site, schemaVersion: 999 } })
  await step('POST', '/save', { site: { ...site, favicon: { src: 'src/assets/uploads/gone.png', alt: '' } } })
  await step('PUT', '/types/about/document', { ...page('about-us', 'About us'), schemaVersion: 999 })
  await step('PUT', '/types/about/document', page('about-us', 'About', { sections: [{ id: 'gone', type: 'gone', props: {} }] }))
  await step('PUT', '/types/about/document', page('about-us', 'About', { seo: seo('About', { ogImage: 'src/assets/uploads/gone.png' }) }))

  title('Terms')
  for (const [id, body] of [
    ['tags', { slug: 'family', title: 'Family' }],
    ['tags', { slug: 'family', title: 'Family' }],
    ['tags', { slug: 'x', title: 'X', parent: 'family' }],
    ['tags', { slug: 'Bad', title: '' }],
    ['categories', { slug: 'opera', title: 'Opera', parent: 'theatre' }],
    ['categories', { slug: 'aria', title: 'Aria', parent: 'opera' }],
    ['categories', { slug: 'x', title: 'X', parent: 'nope' }],
    ['categories', { slug: 'page', title: 'Page' }],
  ] as const)
    await step('POST', `/taxonomies/${id}/terms`, body)
  await step('PUT', '/taxonomies/tags/terms/family', { slug: 'family', title: 'Families', description: 'For all', seo: seo('Families') })
  await step('PUT', '/taxonomies/tags/terms/family', { slug: 'other', title: 'Families' })
  await step('PUT', '/taxonomies/tags/terms/nope', { slug: 'nope', title: 'Nope' })
  await step('PUT', '/taxonomies/categories/terms/culture', { slug: 'culture', title: 'Culture', parent: 'opera' })
  await step('PUT', '/taxonomies/categories/terms/theatre', { slug: 'theatre', title: 'Theatre' })
  await step('PUT', '/taxonomies/tags/archive', { title: '{term} posts', seo: seo('{term}'), sections: [hero()] })
  await step('PUT', '/taxonomies/tags/archive', { title: '', sections: 1 })
  for (const [route, body] of [
    ['family', { slug: 'families' }],
    ['families', { slug: 'families' }],
    ['families', { slug: 'premiere' }],
    ['premiere', { slug: 'debut' }],
    ['nope', { slug: 'x' }],
    ['families', { slug: 'Bad' }],
  ] as const)
    await step('POST', `/taxonomies/tags/terms/${route}/rename`, body)
  for (const route of [
    '/taxonomies/tags/terms/families',
    '/taxonomies/tags/terms/premiere',
    '/taxonomies/tags/terms/nope',
    '/taxonomies/categories/terms/culture',
    '/taxonomies/categories/terms/theatre',
  ])
    await step('DELETE', route)
  await step('POST', '/taxonomies/tags/terms?locale=de', { slug: 'neu', title: 'Neu' })

  await step('PUT', '/taxonomies/tags/terms/debut', { slug: 'debut', title: 'Debut', schemaVersion: 999 })
  await step('PUT', '/taxonomies/tags/terms/debut', { slug: 'debut', title: '' })
  await step('POST', '/taxonomies/tags/terms', { slug: 'linked', title: 'Linked', translation: 'pair' })
  await step('POST', '/taxonomies/tags/terms', { slug: 'linked-too', title: 'Linked too', translation: 'pair' })
  await step('POST', '/taxonomies/categories/terms/theatre/rename', { slug: 'stage' })
  await step('POST', '/taxonomies/tags/terms/premiere/rename', { nope: 1 })
  await step('POST', '/translations', { taxonomy: 'tags', slug: 'linked', locale: 'de', newSlug: 'verbunden' })
  await step('POST', '/translations', { taxonomy: 'tags', slug: 'linked', locale: 'de', newSlug: 'Bad Slug' })
  await step('GET', '/translations?taxonomy=tags&slug=linked')
  await step('GET', '/taxonomies/tags/terms')
  await step('POST', '/translations/link', { taxonomy: 'tags', slug: 'linked', locale: 'de', other: 'neu' })
  await step('POST', '/translations/link', { taxonomy: 'tags', slug: 'linked', locale: 'de' })
  await step('POST', '/translations/link', { taxonomy: 'tags', slug: 'nope', locale: 'de', other: 'neu' })

  title('Redirects')
  for (const body of [
    { from: '/one', to: '/contact', status: 301 },
    { from: '/one', to: '/contact' },
    { from: '/contact', to: '/' },
    { from: '/loop', to: '/loop' },
    { from: 'bad', to: '' },
    { from: '/away', to: 'https://elsewhere.example/x' },
  ])
    await step('POST', '/redirects', body)
  await step('PUT', '/redirects?from=/one', { from: '/two', to: '/contact' })
  await step('PUT', '/redirects?from=/nope', { from: '/two', to: '/contact' })
  await step('DELETE', '/redirects?from=/two&from=/away')
  await step('DELETE', '/redirects?from=/nope')
  await step('DELETE', '/redirects')

  title('Deleting')
  for (const route of [
    '/pages/latest?redirect=/contact',
    '/pages/faq',
    '/pages/copied?redirect=/copied',
    '/pages/copied?redirect=nope',
    '/pages/index',
    '/pages/404',
    '/pages/nope',
    '/types/notes/entries/first',
    '/types/blog/entries/second',
    '/types/blog/entries/zweite?locale=de',
  ])
    await step('DELETE', route)

  title('Collections')
  for (const body of [
    { slug: 'day-two', fields: { title: 'Day two' }, body: 'Text' },
    { slug: 'day-two', fields: { title: 'Day two' } },
    { slug: 'Bad' },
    { slug: 'x', fields: { title: '' } },
    { nope: 1 },
  ])
    await step('POST', '/collections/journal/entries', body)
  await step('PUT', '/collections/journal/entries/day-two', { set: { draft: true } })
  await step('PUT', '/collections/journal/entries/day-two', { set: { title: '' } })
  await step('PUT', '/collections/journal/entries/day-two', { blocks: [{}] })
  await step('POST', '/collections/journal/entries/day-two/rename', { slug: 'day-three' })
  await step('POST', '/collections/journal/entries/day-one/rename', {})
  await step('DELETE', '/collections/journal/entries/day-two')

  title('Images and videos')
  const saved = (await json(await step('POST', '/images', file(PNG, 'New Photo.png', 'image/png')))) as { filename: string; path: string }
  await step('POST', '/images', file(PNG, 'a.jpg', 'image/jpeg'))
  await step('POST', '/images', file(Buffer.from('text'), 'a.png', 'image/png'))
  await step('POST', '/images', file(PNG, 'a.png', 'image/png', 'other'))
  await step('POST', '/images', file(Buffer.concat([PNG, Buffer.alloc(3000)]), 'a.png', 'image/png'))
  await step('POST', '/images', 'x', { 'content-type': 'multipart/form-data; boundary=x' })
  await step('POST', '/images', 'x', { 'content-type': 'multipart/form-data; boundary=x', 'content-length': '9999999' })
  for (const body of [
    { from: SPARE, to: PHOTO },
    { from: PHOTO, to: PHOTO },
    { from: PHOTO, to: 'src/assets/uploads/gone.png' },
    { from: 'x', to: 'y' },
    { from: PHOTO },
    { from: PHOTO, to: SPARE },
  ])
    await step('POST', '/images/replace', body)
  await step('GET', '/images?usage=1')
  for (const name of [path.basename(SPARE), path.basename(PHOTO), 'nope.png', saved.filename]) await step('DELETE', `/images/${name}`)
  const clip = (await json(await step('POST', '/videos', file(MP4, 'Clip.mp4', 'video/mp4')))) as { filename?: string }
  await step('POST', '/videos', file(PNG, 'a.mp4', 'video/mp4'))
  await step('POST', '/videos', file(MP4, 'a.mp4', 'video/mp4', 'other'))
  await step('POST', '/videos', file(Buffer.concat([MP4, Buffer.alloc(3000)]), 'a.mp4', 'video/mp4'))
  await step('POST', '/videos', { not: 'a form' })
  await step('POST', '/videos', 'x', { 'content-type': 'multipart/form-data; boundary=x' })
  await step('POST', '/videos', 'x', { 'content-type': 'multipart/form-data; boundary=x', 'content-length': '9999999' })
  await step('GET', '/videos')
  await step('DELETE', '/videos/nope.mp4')
  await step('DELETE', `/videos/${clip.filename ?? 'none.mp4'}`)

  put(
    'content/pages/clip.json',
    stableStringify(page('clip', 'Clip', { sections: [{ id: 'media', type: 'media', props: { video: '/videos/used-1a2b3c4d.mp4' } }] })),
  )
  put('public/videos/used-1a2b3c4d.mp4', MP4.toString('latin1'))
  await step('DELETE', '/videos/used-1a2b3c4d.mp4')
  put('content/pages/clip.json', null)

  title('Preview')
  for (const body of [
    { page: page('contact', 'Contact') },
    { page: page('contact', 'Contact'), motion: false },
    { page: page('broken', 'Broken') },
    { page: page('unwired', 'Unwired') },
    { page: { slug: 'x' } },
    { page: opening, type: 'blog' },
    { page: opening, type: 'nope' },
    {},
  ])
    await step('POST', '/preview', body)
  for (const pathname of ['/', '/broken', '/unwired']) await step('POST', '/preview/site', { site, pathname })
  await step('POST', '/preview/site', { site: { name: '' }, pathname: '/' })
  await step('POST', '/preview/site', { site })

  title('Commits and versions')
  for (const body of [
    { message: 'One', paths: ['content/site.json'] },
    { message: 'empty' },
    { message: 'invalid' },
    { message: 'failed' },
    {},
  ])
    await step('POST', '/git/commit', body)
  for (const route of [
    '/versions',
    '/versions?cursor=bad',
    '/versions/abcdef1',
    '/versions/c000002',
    '/versions/fffffff',
    '/versions/nope',
    `/versions/abcdef1/file?path=${PHOTO}`,
    `/versions/c000001/file?path=${PHOTO}`,
    '/versions/abcdef1/file?path=content/site.json',
    '/versions/c000001/file?path=content/site.json',
    '/versions/abcdef1/file?path=nope',
    '/versions/abcdef1/file?path=../x',
    '/versions/abcdef1/file',
  ])
    await step('GET', route)
  for (const [sha, body] of [
    ['abcdef1', {}],
    ['abcdef1', { paths: ['content/site.json'] }],
    ['fffffff', {}],
    ['c000003', {}],
    ['c000003', { paths: ['nope'] }],
    ['abcdef1', { nope: 1 }],
  ] as const)
    await step('POST', `/versions/${sha}/restore`, body)
  for (const sha of ['abcdef1', 'c000003', 'fffffff', 'nope']) await step('GET', `/versions/${sha}/undo`)
  for (const [sha, body] of [
    ['c000003', {}],
    ['c000003', { changes: ['nope'], fingerprint: 'old' }],
    ['fffffff', { changes: ['nope'], fingerprint: 'old' }],
    ['abcdef1', { changes: ['nope'], fingerprint: 'old' }],
  ] as const)
    await step('POST', `/versions/${sha}/undo`, body)

  title('Methods, bodies and addresses')
  for (const route of PATHS) await step('PATCH', route)
  for (const route of WRITES) {
    const method = [
      '/pages/contact',
      '/types/blog/entries/opening',
      '/taxonomies/tags/terms/premiere',
      '/collections/journal/entries/day-one',
      '/site',
      '/taxonomies/tags/archive',
      '/types/about/document',
      '/types/home/document',
      '/types/blog/listing',
    ].includes(route)
      ? 'PUT'
      : 'POST'
    await step(method, route, '{ not json')
    await step(method, route, 'x', { 'content-type': 'text/plain' })
  }
  await step('PUT', '/site', JSON.stringify({ name: 'x'.repeat(1_100_000) }))
  await step('PUT', '/site', '{}', { 'content-length': '9999999' })
  for (const route of UNKNOWN) for (const method of ['GET', 'PATCH']) await step(method, route)
  await step('GET', '/site', undefined, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })

  title('Files that cannot be read')
  put('content/pages/broken.json', '{ broken')
  for (const route of [
    '/pages',
    '/pages/contact',
    '/types',
    '/redirects',
    '/images?usage=1',
    '/document?path=/contact',
    '/translations?slug=contact',
    '/taxonomies/tags/terms',
  ])
    await step('GET', route)
  const free = (await json(await step('POST', '/images', file(PNG, 'Free.png', 'image/png')))) as { filename: string; path: string }
  await step('DELETE', `/images/${free.filename}`)
  await step('POST', '/images/replace', { from: SPARE, to: free.path })
  await step('POST', '/pages', { slug: 'z', title: 'Z' })
  put('content/pages/broken.json', stableStringify(page('contact', 'Twice')))
  await step('GET', '/pages')
  put('content/pages/broken.json', stableStringify({ slug: 'broken', title: '', sections: [{ type: 'hero' }] }))
  await step('GET', '/pages')
  await step('GET', '/pages/contact')
  put('content/pages/broken.json', stableStringify({ ...page('broken', 'Newer'), schemaVersion: 999 }))
  await step('GET', '/pages')
  put('content/pages/broken.json', null)
  put('content/redirects.json', '{ broken')
  await step('GET', '/redirects')
  await step('POST', '/redirects', { from: '/a', to: '/contact' })
  put('content/site.de.json', '{ broken')
  await step('GET', '/site?locale=de')
  await step('DELETE', `/images/${path.basename(SPARE)}`)
  put('content/site.de.json', stableStringify({ url: 'https://de.example' }))
  await step('GET', '/site?locale=de')
  put('content/site.de.json', stableStringify({ name: 1 }))
  await step('GET', '/site?locale=de')
  put('content/site.de.json', stableStringify({ favicon: { src: SPARE, alt: '' } }))
  await step('GET', '/images?usage=1')
  put('content/site.de.json', null)
  await step('DELETE', '/pages/team?redirect=/contact')
  await step('POST', '/pages/team/rename', { slug: 'crew', redirect: true })
  put('content/redirects.json', stableStringify({ redirects: [{ from: 'x' }] }))
  await step('GET', '/redirects')
  put('content/blog/_listing.json', '{ broken')
  await step('GET', '/types/blog/listing')
  await step('GET', '/document?path=/blog')
  put('content/taxonomies/tags/bad.json', '{ broken')
  for (const route of ['/taxonomies/tags/terms', '/taxonomies/tags/terms/premiere', '/translations?taxonomy=tags&slug=premiere'])
    await step('GET', route)
  put('content/taxonomies/tags/bad.json', stableStringify({ slug: 'other', title: '' }))
  await step('GET', '/taxonomies/tags/terms')
  put('content/site.json', '{ broken')
  for (const route of ['/site', '/site?locale=de', '/schema']) await step('GET', route)
  put('content/site.json', stableStringify({ name: '' }))
  await step('GET', '/site')
  put('content/site.json', null)
  await step('GET', '/site')

  title('The undo of a page set to draft')
  put('content/site.json', stableStringify(site))
  put('content/pages/shown.json', stableStringify(page('shown', 'Shown')))
  put('content/pages/shown.json', stableStringify({ ...page('shown', 'Shown'), status: 'draft' }))
  const { commits } = (await json(await send('GET', '/versions'))) as { commits: { sha: string; branch?: string }[] }
  await step('GET', `/versions/${commits.find((commit) => commit.branch === undefined)?.sha ?? 'abcdef1'}/undo`)
  return log
}

/** The whole record as one readable file per mode. */
const record = (log: string[], left: unknown) => `${log.join('\n')}\n\n## Left behind\n${settle(JSON.stringify(left, null, 1))}\n`

describe('the editor API', () => {
  it('answers a local project as recorded', async () => {
    const world = local()
    await expect(record(await script(world), world.left())).toMatchFileSnapshot('./__snapshots__/api-contract.local.txt')
  }, 60_000)

  it.each(['direct', 'pr'] as const)(
    'answers a hosted editor in %s mode as recorded',
    async (mode) => {
      const world = await hosted(mode)
      await expect(record(await script(world), world.left())).toMatchFileSnapshot(`./__snapshots__/api-contract.${mode}.txt`)
    },
    120_000,
  )

  it('answers the cases a project of another shape gives as recorded', async () => {
    const { context, put } = local()
    const {
      locales: _l,
      taxonomies: _t,
      types: _y,
      collections: _c,
      versions: _v,
      commits: _g,
      typesIn: _i,
      formFile: _f,
      ...rest
    } = context
    const plain: EditorContext = {
      ...rest,
      formsDir: null,
      pageRules: { rename: false, delete: false },
      siteStatus: async () => ({ version: '0', mode: 'local', releaseKnown: false, sections: [] }),
    }
    const log: string[] = []
    const ask = async (
      world: EditorContext,
      method: string,
      route: string,
      body?: Body,
      meta: Parameters<typeof handleEditorRequest>[2] = { remoteAddress: '127.0.0.1' },
    ) => {
      const answer = await handleEditorRequest(request('http://127.0.0.1:4321', method, route, body), world, meta).then(
        async (response) => (response ? `${response.status} ${await response.text()}` : 'null'),
        (error: unknown) => `threw ${String(error)}`,
      )
      log.push(settle(`${method} ${route}\n  ${answer.length > LONG ? digest(settle(answer)) : answer}`))
    }
    for (const route of [
      '/schema',
      '/types',
      '/taxonomies',
      '/collections',
      '/versions',
      '/git',
      '/forms',
      '/status',
      '/translations?slug=contact',
      '/pages',
      '/pages?locale=de',
      '/images?usage=1',
    ])
      await ask(plain, 'GET', route)
    await ask(plain, 'POST', '/pages/contact/rename', { slug: 'x' })
    await ask(plain, 'DELETE', '/pages/contact')
    await ask(plain, 'POST', '/translations', { slug: 'contact', locale: 'de' })
    await ask(plain, 'POST', '/git/commit', { message: 'x' })
    await ask(plain, 'POST', '/preview', { page: page('contact', 'Contact') })
    await ask(plain, 'POST', '/preview/site', { site, pathname: '/' })
    await ask(plain, 'GET', '/site', undefined, { remoteAddress: '10.0.0.1' })
    await ask(plain, 'GET', '/site', undefined, {})
    await ask({ ...plain, sections: {} }, 'POST', '/pages', { slug: 'none', title: 'None' })
    const { videos: _videos, assetExists: _exists, ...bare } = context.store
    await ask({ ...plain, store: bare }, 'POST', '/videos', file(MP4, 'a.mp4', 'video/mp4'))
    await ask({ ...plain, store: bare }, 'DELETE', '/videos/a.mp4')
    await ask({ ...plain, store: bare }, 'POST', '/images/replace', { from: PHOTO, to: 'src/assets/uploads/gone.png' })
    const failing = (error: Error) => ({
      ...plain,
      store: { ...context.store, read: async () => Promise.reject(error), list: async () => Promise.reject(error) },
    })
    for (const error of [new StoreError(502, 'github_unavailable', 'GitHub is not answering.'), new Error('EIO')])
      for (const route of ['/site', '/pages', '/types', '/redirects', '/images?usage=1', '/document?path=/'])
        await ask(failing(error), 'GET', route)
    const unwritable = {
      ...plain,
      store: { ...context.store, uploads: { ...context.store.uploads, save: async () => Promise.reject(new Error('ENOSPC')) } },
    }
    await ask(unwritable, 'POST', '/images', file(PNG, 'a.png', 'image/png'))
    put('content/pages/index.json', null)
    await ask(plain, 'GET', '/document?path=/')
    await ask(plain, 'GET', '/pages/index')
    const elsewhere = await handleEditorRequest(new Request('http://127.0.0.1:4321/about'), plain, {})
    log.push(`GET outside the API: ${elsewhere}`)
    await expect(`${log.join('\n')}\n`).toMatchFileSnapshot('./__snapshots__/api-contract.other.txt')
  }, 60_000)
})
