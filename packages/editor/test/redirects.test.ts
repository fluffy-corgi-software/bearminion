import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { handleEditorRequest } from '../src/api.js'
import { multi, resolveTypes } from '../src/content-types.js'
import { loadContent } from '../src/load.js'
import { defineLocales, resolveLocales } from '../src/locales.js'
import { createMigrator } from '../src/migrate.js'
import { API_PREFIX, type EditorContext } from '../src/options.js'
import { VERCEL_SOURCE } from '../src/add/redirects.js'
import { run } from '../src/command.js'
import { createRedirectsMiddleware, planRedirects, redirectDelivery, redirectsHost, writeRedirectsFile } from '../src/redirects-build.js'
import {
  addRedirect,
  cleanAddress,
  flattenRedirects,
  redirectIssues,
  redirectsSchema,
  siteRedirects,
  stampRedirects,
  withoutTarget,
  type Redirect,
} from '../src/redirects.js'
import { stableStringify } from '../src/stable-json.js'
import { createFileStore } from '../src/store.js'
import { resolveTaxonomies } from '../src/taxonomies.js'
import { defaultTheme } from '../src/theme.js'
import { sectionRegistry, siteDefinition } from './starter.js'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true })
})

const rows = (...list: [from: string, to: string][]) => list.map(([from, to]) => ({ from, to }))
const live = (...paths: string[]) => new Set(['/', ...paths])
const parse = (from: string, to: string) => redirectsSchema.safeParse({ redirects: [{ from, to }] })

describe('a row', () => {
  it('drops a trailing slash and keeps a query and an anchor', () => {
    expect(parse('/old/', '/new/?a=1#team').data?.redirects).toEqual(rows(['/old', '/new?a=1#team']))
    expect(parse('/old.html', 'https://example.com/x/').data?.redirects).toEqual(rows(['/old.html', 'https://example.com/x/']))
  })

  it.each(['old', '/', '//evil.com', '/a//b', '/a/../b', '/a b', '/a?b=1', '/blog/*', '/:slug', '/a;b', 'https://example.com/a'])(
    'refuses the old address %s',
    (from) => {
      expect(parse(from, '/new').success).toBe(false)
    },
  )

  // Each would change what a line of an nginx file or `_redirects` means, or leave http.
  it.each([
    'new',
    '//evil.com',
    'javascript:alert(1)',
    '/a b',
    '/a\nb',
    '/a"; return 200',
    '/$host',
    '/a{b}',
    'https://',
    'https://x.com/\\a',
    '/a\u0000b',
    'https://x.com/a\u001b',
    'https://x.com/a\u007f',
  ])('refuses the new address %s', (to) => {
    expect(parse('/old', to).success).toBe(false)
  })

  it.each([
    ['/pocałunek-łez', '/pocalunek-lez'],
    ['/Kraków/Łódź/?q=łza#Zespół', '/krakow/lodz?q=łza#zespol'],
    ['/stra%C3%9Fe#caf%C3%A9', '/strasse#cafe'],
    ['/smørrebrød', '/smorrebrod'],
    // ASCII stays as typed, and so do a file's name and letters with no plain form.
    ['/Team?x=1#A:b', '/Team?x=1#A:b'],
    ['/a%zz', '/a%zz'],
    ['/pliki/łódź.pdf', '/pliki/łódź.pdf'],
    ['/страница', '/страница'],
    // Elsewhere `Lodz` is another page.
    ['https://pl.wikipedia.org/wiki/Łódź', 'https://pl.wikipedia.org/wiki/Łódź'],
  ])('keeps the new address %s as %s', (to, kept) => {
    expect(parse('/old', to).data?.redirects).toEqual(rows(['/old', kept]))
  })

  it('is the only one for its old address, with or without a slash', () => {
    const parsed = redirectsSchema.safeParse({ redirects: rows(['/a', '/x'], ['/a/', '/y']) })
    expect(parsed.error?.issues[0]?.path).toEqual(['redirects', 1, 'from'])
  })

  it('loses the site domain of a pasted link, and only that one', () => {
    expect(cleanAddress(' https://site.com/old?a=1 ', 'https://site.com')).toBe('/old?a=1')
    expect(cleanAddress('https://other.com/old', 'https://site.com')).toBe('https://other.com/old')
    expect(cleanAddress('/old', '')).toBe('/old')
  })
})

describe('the list against the published pages', () => {
  it('names a live old address, a missing page and a circle', () => {
    const list = rows(['/about', '/'], ['/a', '/gone'], ['/b', '/c'], ['/c', '/b'], ['/d', '/menu.pdf'], ['/e', 'https://example.com'])
    expect(redirectIssues(list, live('/about')).map((issue) => issue.path)).toEqual([
      'redirects.0.from',
      'redirects.1.to',
      'redirects.2.to',
      'redirects.3.to',
    ])
  })

  it('shortens a chain, and one temporary step makes it temporary', () => {
    const list = [{ from: '/a', to: '/b' }, { from: '/b', to: '/c', status: 302 as const }, ...rows(['/c', '/new#x'])]
    expect(flattenRedirects(list, live('/new'))).toEqual([
      { from: '/a', to: '/new#x', status: 302 },
      { from: '/b', to: '/new#x', status: 302 },
      { from: '/c', to: '/new#x' },
    ])
  })

  it('follows a page that moves and one that moves back', () => {
    const moved = addRedirect(rows(['/a', '/b']), '/b', '/c')
    expect(moved).toEqual(rows(['/a', '/c'], ['/b', '/c']))
    expect(addRedirect(moved, '/c', '/b')).toEqual(rows(['/a', '/b'], ['/c', '/b']))
  })

  it('loses the rows that led to a page that is gone', () => {
    expect(withoutTarget(rows(['/a', '/gone#x'], ['/b', '/new'], ['/c', 'https://x.com/gone']), '/gone')).toEqual(
      rows(['/b', '/new'], ['/c', 'https://x.com/gone']),
    )
  })
})

const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })
const page = (slug: string, extra: Record<string, unknown> = {}) => ({ slug, title: slug, seo: seo(slug), sections: [], ...extra })
const post = (slug: string, extra: Record<string, unknown> = {}) => page(slug, { fields: { date: '2026-12-01' }, ...extra })
const model = {
  sections: sectionRegistry,
  site: siteDefinition,
  types: { blog: multi({ fields: z.object({ date: z.iso.date() }), listing: {} }) },
  locales: defineLocales({ default: 'en', list: ['en', 'de'] }),
}

function seed(redirects?: unknown): EditorContext {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-redirects-'))
  directories.push(root)
  const contentDir = path.join(root, 'content')
  const uploadsDir = path.join(root, 'src/assets/uploads')
  const videosDir = path.join(root, 'public/videos')
  const pageRules = { rename: true, delete: true }
  const context: EditorContext = {
    root,
    contentDir,
    uploadsDir,
    videosDir,
    maxVideoBytes: 1,
    maxImageBytes: 1,
    imageConvert: null,
    pageRules,
    sections: sectionRegistry,
    site: siteDefinition,
    types: resolveTypes(model, pageRules),
    taxonomies: resolveTaxonomies(model),
    locales: resolveLocales(model),
    store: createFileStore({ root, contentDir, uploadsDir, videosDir }),
    migrator: createMigrator({ schemaVersion: 2, migrations: { 1: (document) => document } }),
    theme: defaultTheme,
    git: false,
  }
  const files: Record<string, unknown> = {
    'site.json': { footer: { columns: [] }, header: { links: [] }, lang: 'en', name: 'Demo', seo: {}, url: 'https://bearminion.example' },
    'pages/index.json': page('index'),
    'pages/404.json': page('404'),
    'pages/about.json': page('about'),
    'pages/team.json': page('team'),
    'pages/hidden.json': page('hidden', { status: 'draft' }),
    'blog/first.json': post('first'),
    'de/pages/index.json': page('index'),
    'de/pages/kontakt.json': page('kontakt'),
    'de/pages/team.json': page('team'),
    ...(redirects === undefined ? {} : { 'redirects.json': { redirects } }),
  }
  for (const [key, value] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(contentDir, key)), { recursive: true })
    fs.writeFileSync(path.join(contentDir, key), stableStringify(value))
  }
  return context
}

const has = (context: EditorContext, key: string) => fs.existsSync(path.join(context.contentDir, key))
const raw = (context: EditorContext) =>
  has(context, 'redirects.json') ? JSON.parse(fs.readFileSync(path.join(context.contentDir, 'redirects.json'), 'utf8')) : undefined
/** The file without its dates, which have tests of their own. */
const stored = (context: EditorContext) => {
  const file = raw(context) as { redirects: Redirect[] } | undefined
  return { redirects: (file?.redirects ?? []).map(({ createdAt: _createdAt, updatedAt: _updatedAt, ...row }) => row) }
}

interface Answer {
  redirects: Redirect[]
  issues: { path: string; message: string }[]
}

async function call(context: EditorContext, method: string, route: string, body?: unknown) {
  const response = await handleEditorRequest(
    new Request(`http://localhost:4321${API_PREFIX}${route}`, {
      method,
      headers: { host: 'localhost:4321', 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    context,
    { remoteAddress: '127.0.0.1' },
  )
  if (!response) throw new Error('not an API route')
  return { status: response.status, body: (await response.json()) as Answer }
}

describe('/redirects', () => {
  const T1 = '2026-12-01T10:00:00.000Z'
  const T2 = '2026-12-05T10:00:00.000Z'
  const at = (time: string) => vi.useFakeTimers({ now: new Date(time), toFake: ['Date'] })
  afterEach(() => vi.useRealTimers())

  it('answers an empty list without a file, and adds a row to one list for every language, unversioned', async () => {
    const context = seed()
    expect((await call(context, 'GET', '/redirects')).body).toEqual({ redirects: [], issues: [] })
    at(T1)
    const added = await call(context, 'POST', '/redirects?locale=de', { from: '/old/', to: '/de/kontakt/' })
    const row = { from: '/old', to: '/de/kontakt', createdAt: T1 }
    expect(added).toEqual({ status: 201, body: { redirects: [row], issues: [] } })
    expect(raw(context)).toEqual({ redirects: [row] })
    expect(has(context, 'de/redirects.json')).toBe(false)
    // To an address that is itself redirected: the chain is shortened.
    expect((await call(context, 'POST', '/redirects', { from: '/older', to: '/old' })).body.redirects[1]?.to).toBe('/de/kontakt')
  })

  it('changes a row and keeps when it was added; saving it unchanged writes nothing', async () => {
    const context = seed([{ from: '/old', to: '/about', status: 302, createdAt: T1 }, ...rows(['/x', '/team'])])
    at(T2)
    const apply = vi.spyOn(context.store, 'apply')
    expect((await call(context, 'PUT', '/redirects?from=%2Fold', { from: '/old', to: '/about/' })).status).toBe(200)
    expect(apply).not.toHaveBeenCalled()
    await call(context, 'PUT', '/redirects?from=%2Fold', { from: '/old', to: '/team' })
    expect(raw(context).redirects[0]).toEqual({ from: '/old', to: '/team', status: 302, createdAt: T1, updatedAt: T2 })
    // Another old address is the same row, changed.
    await call(context, 'PUT', '/redirects?from=%2Fold', { from: '/former', to: '/team' })
    expect(raw(context).redirects).toEqual([
      { from: '/former', to: '/team', status: 302, createdAt: T1, updatedAt: T2 },
      { from: '/x', to: '/team' },
    ])
    expect((await call(context, 'PUT', '/redirects?from=%2Fnone', { from: '/a', to: '/team' })).status).toBe(404)
  })

  it('stores the type only when it is not the default, and keeps it when none is sent', async () => {
    const context = seed()
    await call(context, 'POST', '/redirects', { from: '/old', to: '/team', status: 307 })
    await call(context, 'PUT', '/redirects?from=%2Fold', { from: '/old', to: '/about' })
    expect(stored(context).redirects).toEqual([{ from: '/old', to: '/about', status: 307 }])
    await call(context, 'PUT', '/redirects?from=%2Fold', { from: '/old', to: '/about', status: 301 })
    expect(stored(context).redirects).toEqual(rows(['/old', '/about']))
    expect((await call(context, 'POST', '/redirects', { from: '/x', to: '/team', status: 303 })).status).toBe(400)
  })

  it('dates what a delete and a rename change, and only that', async () => {
    const context = seed([
      { from: '/who', to: '/about', createdAt: T1 },
      { from: '/x', to: '/', createdAt: T1 },
    ])
    at(T2)
    await call(context, 'DELETE', '/pages/about?redirect=%2Fteam')
    expect(raw(context).redirects).toEqual([
      { from: '/who', to: '/team', createdAt: T1, updatedAt: T2 },
      { from: '/x', to: '/', createdAt: T1 },
      { from: '/about', to: '/team', createdAt: T2 },
    ])
    expect(stampRedirects([], rows(['/a', '/b']), T2)).toEqual([{ from: '/a', to: '/b', createdAt: T2 }])
  })

  it.each([
    ['from', '/about', '/'],
    ['from', '/x', '/'],
    ['from', 'nope', '/'],
    ['to', '/a', '/nope'],
    ['to', '/a', '/hidden'],
    ['to', '/a', '/a'],
  ])('refuses a row for its %s: %s to %s', async (field, from, to) => {
    const context = seed(rows(['/x', '/team'], ['/stale', '/nope']))
    const { status, body } = await call(context, 'POST', '/redirects', { from, to })
    expect(status).toBe(400)
    expect(body.issues.map((issue) => issue.path)).toEqual([field])
    expect(stored(context).redirects).toHaveLength(2)
  })

  it('removes several rows in one write, or none when one is unknown', async () => {
    const context = seed(rows(['/a', '/team'], ['/b', '/team'], ['/c', '/team']))
    expect((await call(context, 'DELETE', '/redirects?from=%2Fa&from=%2Fnone')).status).toBe(404)
    const apply = vi.spyOn(context.store, 'apply')
    expect((await call(context, 'DELETE', '/redirects?from=%2Fa&from=%2Fc')).body.redirects).toEqual(rows(['/b', '/team']))
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('still lists rows that stopped working, with why', async () => {
    const { body } = await call(seed(rows(['/about', '/team'])), 'GET', '/redirects')
    expect(body.redirects).toHaveLength(1)
    expect(body.issues[0]?.path).toBe('redirects.0.from')
  })

  it('says what is wrong with a broken file', async () => {
    expect((await call(seed([{ from: 'x', to: '/' }]), 'GET', '/redirects')).status).toBe(422)
  })
})

describe('deleting', () => {
  it('adds the redirect with the delete, in one write, and takes older rows along', async () => {
    const context = seed(rows(['/who', '/about']))
    const apply = vi.spyOn(context.store, 'apply')
    expect((await call(context, 'DELETE', `/pages/about?redirect=${encodeURIComponent('/team/')}`)).status).toBe(200)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(has(context, 'pages/about.json')).toBe(false)
    expect(stored(context)).toEqual({ redirects: rows(['/who', '/team'], ['/about', '/team']) })
  })

  it.each(['/about', '/nope', '/hidden', 'nope'])('deletes nothing when the address %s cannot be used', async (to) => {
    const context = seed()
    const { status, body } = await call(context, 'DELETE', `/pages/about?redirect=${encodeURIComponent(to)}`)
    expect(status).toBe(400)
    expect(body.issues[0]?.path).toBe('redirect')
    expect(has(context, 'pages/about.json')).toBe(true)
    expect(has(context, 'redirects.json')).toBe(false)
  })

  it.each([
    ['https://pl.wikipedia.org/wiki/Łódź', 'https://pl.wikipedia.org/wiki/Łódź'],
    ['/téam', '/team'],
  ])('takes %s as the Redirects screen does', async (to, stored) => {
    const context = seed()
    expect((await call(context, 'DELETE', `/pages/about?redirect=${encodeURIComponent(to)}`)).status).toBe(200)
    expect(loadContent(context.contentDir, model).redirects).toMatchObject(rows(['/about', stored]))
  })

  it('uses the address of the entry in its type and language', async () => {
    const context = seed()
    expect((await call(context, 'DELETE', '/types/blog/entries/first?redirect=%2Fblog')).status).toBe(200)
    expect((await call(context, 'DELETE', '/pages/kontakt?locale=de&redirect=%2Fde%2Fteam')).status).toBe(200)
    expect(stored(context).redirects).toEqual(rows(['/blog/first', '/blog'], ['/de/kontakt', '/de/team']))
  })

  it('without a redirect drops the rows that led there and creates no file', async () => {
    const context = seed(rows(['/who', '/about'], ['/x', '/team']))
    await call(context, 'DELETE', '/pages/about')
    expect(stored(context)).toEqual({ redirects: rows(['/x', '/team']) })
    const plain = seed()
    await call(plain, 'DELETE', '/pages/about')
    expect(has(plain, 'redirects.json')).toBe(false)
  })

  it('is not stopped by an unrelated row that no longer works, or by a broken file when no redirect is asked for', async () => {
    const context = seed(rows(['/x', '/nope']))
    expect((await call(context, 'DELETE', '/pages/about?redirect=%2Fteam')).status).toBe(200)
    const broken = seed([{ from: 'x' }])
    expect((await call(broken, 'DELETE', '/pages/about?redirect=%2Fteam')).status).toBe(422)
    expect((await call(broken, 'DELETE', '/pages/about')).status).toBe(200)
  })
})

describe('renaming', () => {
  const save = (context: EditorContext, from: string, slug: string, redirect?: boolean, extra = {}) =>
    call(context, 'POST', '/save', { page: { from, document: page(slug, extra), ...(redirect === undefined ? {} : { redirect }) } })

  it('redirects the old address when asked, there and back', async () => {
    const context = seed()
    expect((await save(context, 'about', 'about-us', true)).status).toBe(200)
    expect(stored(context).redirects).toEqual(rows(['/about', '/about-us']))
    expect((await call(context, 'POST', '/pages/about-us/rename', { slug: 'about', redirect: true })).status).toBe(200)
    expect(stored(context).redirects).toEqual(rows(['/about-us', '/about']))
  })

  it('keeps older rows pointing at the page when not asked, and adds none', async () => {
    const context = seed(rows(['/who', '/about']))
    await save(context, 'about', 'about-us')
    expect(stored(context).redirects).toEqual(rows(['/who', '/about-us']))
  })

  it('adds none for a draft, which had no public address', async () => {
    const context = seed()
    expect((await save(context, 'hidden', 'secret', true, { status: 'draft' })).status).toBe(200)
    expect(has(context, 'redirects.json')).toBe(false)
  })
})

describe('the build and the dev server', () => {
  const list = [
    ...rows(['/old', '/team#x'], ['/older', '/old'], ['/about', '/team'], ['/bad', '/gone']),
    { from: '/tmp', to: '/', status: 302 },
  ]

  it('gives each host the address with and without a slash, and leaves out what cannot work', () => {
    const { contentDir } = seed(list)
    expect(siteRedirects(model, loadContent(contentDir, model))).toEqual([
      { from: '/old/', sources: ['/old/', '/old'], to: '/team/#x', status: 301 },
      { from: '/older/', sources: ['/older/', '/older'], to: '/team/#x', status: 301 },
      { from: '/tmp/', sources: ['/tmp/', '/tmp'], to: '/', status: 302 },
    ])
  })

  it('hands them to Astro, under the rules of the config and never to the hosted editor', () => {
    const { contentDir } = seed(list)
    const built = planRedirects(model, contentDir, { trailingSlash: 'never', redirects: { '/older/': '/' } })
    expect(built.redirects).toEqual({ '/old': { status: 301, destination: '/team#x' }, '/tmp': { status: 302, destination: '/' } })
    expect(built.skipped).toHaveLength(2)
    expect(planRedirects(model, contentDir, { integrations: [{ name: 'bearminion:hosted-editor' }] }).redirects).toEqual({})
  })

  it('publishes a 307 as a 302 where Astro writes a page, and as it is with an adapter', () => {
    const { contentDir } = seed([
      { from: '/a', to: '/team', status: 307 },
      { from: '/b', to: '/a', status: 308 },
    ])
    const statuses = (config: object) => Object.values(planRedirects(model, contentDir, config).redirects).map((item) => item.status)
    expect(statuses({})).toEqual([302, 302])
    expect(statuses({ adapter: {} })).toEqual([307, 307])
  })

  it('changes nothing for a site without the file', () => {
    const { contentDir } = seed()
    expect(loadContent(contentDir, model)).not.toHaveProperty('redirects')
    expect(planRedirects(model, contentDir, {})).toEqual({ redirects: {}, hosted: [], skipped: [] })
  })

  it('fails the load on a malformed file', () => {
    const { contentDir } = seed([{ from: 'x', to: '/' }])
    expect(() => loadContent(contentDir, model)).toThrow(/redirects\.json/)
  })

  it('answers old addresses in dev from the file as it is now', () => {
    const { contentDir } = seed(list)
    const handle = createRedirectsMiddleware(model, contentDir)
    const visit = (url: string, method = 'GET') => {
      const headers: Record<string, string> = {}
      const response = { statusCode: 200, setHeader: (name: string, value: string) => (headers[name] = value), end: vi.fn() }
      const next = vi.fn()
      handle({ method, url }, response, next)
      return next.mock.calls.length > 0 ? 'next' : [response.statusCode, headers.location]
    }
    expect(visit('/older?a=1')).toEqual([302, '/team/#x'])
    expect(visit('/tmp/?a=1')).toEqual([302, '/?a=1'])
    expect(visit('/about')).toBe('next')
    expect(visit('/old', 'POST')).toBe('next')
    fs.rmSync(path.join(contentDir, 'redirects.json'))
    expect(visit('/old')).toBe('next')
  })
})

describe('real redirects from the host', () => {
  const folder = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-host-'))
    directories.push(dir)
    return dir
  }
  const list = [{ from: '/a', to: '/team', status: 307 }, ...rows(['/b', '/team']), { from: '/c', to: '/', status: 308 }]

  it('knows the host from its build, unless an adapter or the site says otherwise', () => {
    expect(redirectsHost({}, undefined, {})).toBeUndefined()
    expect(redirectsHost({}, undefined, { NETLIFY: 'true' })).toBe('netlify')
    expect(redirectsHost({}, undefined, { WORKERS_CI: '1' })).toBe('cloudflare')
    expect(redirectsHost({}, undefined, { CF_PAGES: '1' })).toBe('cloudflare')
    expect(redirectsHost({}, 'cloudflare', {})).toBe('cloudflare')
    expect(redirectsHost({}, 'pages', { NETLIFY: 'true' })).toBeUndefined()
    expect(redirectsHost({ adapter: {} }, undefined, { NETLIFY: 'true' })).toBeUndefined()
  })

  it('writes _redirects in the codes the host takes, and no pages beside it', () => {
    const { contentDir } = seed(list)
    const plan = planRedirects(model, contentDir, {}, 'netlify')
    expect(plan.redirects).toEqual({})
    const dir = folder()
    const url = new URL(`file://${dir}/`)
    const read = () => fs.readFileSync(path.join(dir, '_redirects'), 'utf8')
    writeRedirectsFile(url, plan.hosted, 'netlify')
    expect(read()).toBe('/a/ /team/ 302\n/a /team/ 302\n/b/ /team/ 301\n/b /team/ 301\n/c/ / 301\n/c / 301\n')
    // The site's own file: its rule for /b wins, and its catch-all stays last.
    fs.writeFileSync(path.join(dir, '_redirects'), '# mine\n/b /elsewhere 302\n/* /index.html 200\n')
    writeRedirectsFile(url, plan.hosted, 'cloudflare')
    expect(read()).toBe('/a/ /team/ 307\n/a /team/ 307\n/c/ / 308\n/c / 308\n# mine\n/b /elsewhere 302\n/* /index.html 200\n')
  })

  it('leaves what does not fit in a Cloudflare file to pages', () => {
    const { contentDir } = seed(rows(...Array.from({ length: 1005 }, (_, index): [string, string] => [`/old-${index}`, '/team'])))
    const dir = folder()
    fs.writeFileSync(path.join(dir, '_redirects'), '/mine /team 301\n')
    const plan = planRedirects(model, contentDir, { publicDir: new URL(`file://${dir}/`) }, 'cloudflare')
    expect([plan.hosted.length, Object.keys(plan.redirects).length]).toEqual([999, 6])
  })

  it('adds vercel.ts once, the file of the starter, and never beside another Vercel config', async () => {
    const root = folder()
    const add = async (...args: string[]) => {
      const lines: string[] = []
      const code = await run(['add', 'redirects', ...args, '--cwd', root], { log: (line) => lines.push(line) })
      return [code, lines.join('\n')] as const
    }
    const file = path.join(root, 'vercel.ts')
    expect((await add())[0]).toBe(1)
    fs.writeFileSync(path.join(root, 'package.json'), '{}')
    expect(redirectDelivery(root, {})).toBe('vercel')
    expect(redirectDelivery(root, { build: { redirects: false } })).toBe('own')
    expect((await add('--dry-run'))[0]).toBe(0)
    expect(fs.existsSync(file)).toBe(false)
    expect((await add())[0]).toBe(0)
    expect(fs.readFileSync(file, 'utf8')).toBe(
      fs.readFileSync(path.resolve(import.meta.dirname, '../../../templates/default/vercel.ts'), 'utf8'),
    )
    expect(fs.readFileSync(file, 'utf8')).toBe(VERCEL_SOURCE)
    expect(redirectDelivery(root, {})).toBe('ready')
    expect(await add()).toEqual([0, expect.stringContaining('Nothing to write')])
    // The file 1.30.0 wrote is replaced; one the site has edited is not.
    const earlier = fs.readFileSync(path.resolve(import.meta.dirname, 'fixtures/vercel-1.30.0.txt'), 'utf8')
    fs.writeFileSync(file, earlier)
    expect(redirectDelivery(root, {})).toBe('vercel')
    expect(await add('--dry-run')).toEqual([0, expect.stringContaining('Would update')])
    expect(fs.readFileSync(file, 'utf8')).toBe(earlier)
    expect(await add()).toEqual([0, expect.stringContaining('Updated vercel.ts')])
    expect(fs.readFileSync(file, 'utf8')).toBe(VERCEL_SOURCE)
    fs.writeFileSync(file, `${earlier}// mine\n`)
    expect(await add()).toEqual([0, expect.stringContaining('Nothing to write')])
    fs.writeFileSync(file, VERCEL_SOURCE)
    expect(await add('--host', 'netlify')).toEqual([0, expect.stringContaining('Nothing to add')])
    expect((await add('--host', 'nginx'))[0]).toBe(1)
    fs.renameSync(file, path.join(root, 'vercel.json'))
    fs.writeFileSync(path.join(root, 'vercel.json'), '{ "cleanUrls": true }')
    expect(await add()).toEqual([1, expect.stringContaining('its own vercel.json')])
    expect(fs.existsSync(file)).toBe(false)
  })

  it('gives Vercel every row but those where a page is, from Node alone', async () => {
    const context = seed([
      ...list,
      // What Vercel would read as a pattern: its code in a path, no row for a query.
      ...rows(
        ['/d', 'https://en.wikipedia.org/wiki/Help:Contents'],
        ['/e', 'https://en.wikipedia.org/wiki/Bear_(gay_culture)'],
        ['/f', '/team?t=10:30'],
        ['/g', 'https://example.com/?q=a%3Ab'],
        ['/h', 'https://example.com:8080/x?u=https://a.com#b:c'],
      ),
      ...rows(['/about', '/team'], ['/blog/first', '/team'], ['/de/kontakt', '/team'], ['/site', '/team']),
    ])
    const file = path.join(context.root, 'vercel.mjs')
    const { transformWithOxc } = await import('vite')
    fs.writeFileSync(file, (await transformWithOxc(VERCEL_SOURCE, 'vercel.ts')).code)
    const load = (env: Record<string, string> = {}) =>
      JSON.parse(
        execFileSync(
          process.execPath,
          ['--input-type=module', '-e', `console.log(JSON.stringify((await import(${JSON.stringify(`file://${file}`)})).config))`],
          { cwd: context.root, env: { PATH: process.env.PATH, ...env } },
        ).toString(),
      )
    expect(load().redirects).toEqual([
      { source: '/a{/}?', destination: '/team', statusCode: 307 },
      { source: '/b{/}?', destination: '/team', statusCode: 301 },
      { source: '/c{/}?', destination: '/', statusCode: 308 },
      { source: '/d{/}?', destination: 'https://en.wikipedia.org/wiki/Help%3AContents', statusCode: 301 },
      { source: '/e{/}?', destination: 'https://en.wikipedia.org/wiki/Bear_%28gay_culture%29', statusCode: 301 },
      { source: '/h{/}?', destination: 'https://example.com:8080/x?u=https://a.com#b:c', statusCode: 301 },
      { source: '/site{/}?', destination: '/team', statusCode: 301 },
    ])
    expect(load({ BEARMINION_REPO: 'acme/site' })).toEqual({ redirects: [] })
    fs.rmSync(path.join(context.contentDir, 'redirects.json'))
    expect(load()).toEqual({ redirects: [] })
  })
})
