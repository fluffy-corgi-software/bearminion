import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { handleEditorRequest } from '../src/api.js'
import type { UndoFile, UndoPlan } from '../src/api-types.js'
import { collection, resolveCollections } from '../src/collections.js'
import { multi, resolveTypes, resolveTypesIn, single } from '../src/content-types.js'
import { fileVersions } from '../src/git.js'
import { AUTH_PREFIX, createHostedEditor } from '../src/hosted.js'
import { defineLocales, resolveLocales } from '../src/locales.js'
import { createMigrator } from '../src/migrate.js'
import { API_PREFIX } from '../src/model.js'
import type { EditorContext } from '../src/options.js'
import { stableStringify } from '../src/stable-json.js'
import { createFileStore } from '../src/store.js'
import { defineTaxonomies, resolveTaxonomies, taxonomy } from '../src/taxonomies.js'
import { defaultTheme } from '../src/theme.js'
import { initialPicks } from '../src/ui/history/undo-picks.js'
import { FakeGithub } from './fake-github.js'
import { sectionRegistry, siteDefinition } from './starter.js'

/* What a commit changed, taken back through the editor API: on a git repository, and on GitHub in both modes. */

const model = {
  sections: sectionRegistry,
  types: {
    blog: multi({ path: '/blog/{slug}', listing: {}, taxonomies: { categories: { archive: 'category' }, tags: { multiple: true } } }),
    company: single({ path: '/company' }),
  },
  taxonomies: defineTaxonomies({ categories: taxonomy({ hierarchical: true }), tags: taxonomy() }),
  locales: defineLocales({ default: 'en', list: ['en', 'de'] }),
}
const collections = {
  journal: collection({ path: 'src/content/journal/{slug}.md', schema: z.object({ title: z.string().max(20) }), delete: true }),
}

type Doc = Record<string, unknown>
const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })
const hero = (props: Doc = {}) => ({ id: 'hero', type: 'hero', variant: 'centered', tone: 'base', props: { heading: 'Hello', ...props } })
const page = (slug: string, extra: Doc = {}) => ({ slug, title: slug, seo: seo(slug), sections: [hero()], ...extra })
const stored = (value: object) => stableStringify({ ...value, schemaVersion: 1 })
const rows = (...list: [string, string][]) => stableStringify({ redirects: list.map(([from, to]) => ({ from, to })) })
const PHOTO = 'src/assets/uploads/photo-1a2b3c4d.png'
const site = {
  name: 'Demo',
  url: 'https://demo.example',
  lang: 'en',
  seo: { titleTemplate: '%s · Demo' },
  header: { links: [{ label: 'Home', href: '/' }] },
  footer: { columns: [], text: 'Footer' },
}
const FILES: Record<string, string> = {
  'content/site.json': stored(site),
  'content/pages/index.json': stored(page('index')),
  'content/pages/404.json': stored(page('404')),
  'content/pages/about.json': stored(page('about')),
  'content/pages/contact.json': stored(page('contact')),
  'content/blog/opening.json': stored(page('opening', { terms: { tags: ['premiere'] } })),
  'content/taxonomies/tags/premiere.json': stored({ slug: 'premiere', title: 'Premiere' }),
}

type Answer = { status: number; body: Doc }
type Files = Record<string, string | null>

/** Asks for the plan, and undoes the picked changes, by default those the editor would tick. */
function client(api: (method: string, route: string, body?: unknown) => Promise<Answer>) {
  const plan = async (sha: string, query = '') => {
    const answer = await api('GET', `/versions/${sha}/undo${query}`)
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    return answer.body as unknown as UndoPlan
  }
  const all = (files: UndoFile[]) => files.flatMap((file) => file.changes)
  const states = (from: UndoPlan) => Object.fromEntries(all(from.files).map((change) => [change.id, change.state]))
  const undo = async (sha: string, ids?: string[] | ((from: UndoPlan) => string[]), query = '') => {
    const from = await plan(sha, query)
    const changes = typeof ids === 'function' ? ids(from) : (ids ?? [...initialPicks(from.files)])
    return api('POST', `/versions/${sha}/undo${query}`, { changes, fingerprint: from.fingerprint })
  }
  return { plan, states, undo }
}

describe('undoing a commit of a local project', () => {
  let root = ''
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const put = (files: Files) => {
    for (const [name, text] of Object.entries(files)) {
      const target = path.join(root, name)
      if (text === null) fs.rmSync(target)
      else {
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, text)
      }
    }
  }
  const commit = (files: Files, message = 'Edit') => {
    put(files)
    git('add', '-A')
    git('commit', '-q', '-m', message)
    return git('rev-parse', 'HEAD')
  }
  const text = (name: string) => (fs.existsSync(path.join(root, name)) ? fs.readFileSync(path.join(root, name), 'utf8') : undefined)
  const json = (name: string) => JSON.parse(text(name) ?? 'null') as Doc

  function world(options: Partial<EditorContext> = {}) {
    const [contentDir, uploadsDir] = [path.join(root, 'content'), path.join(root, 'src/assets/uploads')]
    const pageRules = options.pageRules ?? { rename: true, delete: true }
    const context: EditorContext = {
      root,
      contentDir,
      uploadsDir,
      videosDir: path.join(root, 'public/videos'),
      maxVideoBytes: 1,
      maxImageBytes: 1,
      imageConvert: null,
      pageRules,
      sections: sectionRegistry,
      site: siteDefinition,
      types: resolveTypes(model, pageRules),
      typesIn: (locale) => resolveTypesIn(model, locale, pageRules),
      taxonomies: resolveTaxonomies(model),
      locales: resolveLocales(model),
      collections: resolveCollections(collections),
      store: createFileStore({ root, contentDir, uploadsDir }),
      migrator: createMigrator(),
      theme: defaultTheme,
      git: true,
      ...options,
    }
    context.versions = fileVersions(context)
    const api = async (method: string, route: string, body?: unknown): Promise<Answer> => {
      const response = await handleEditorRequest(
        new Request(`http://127.0.0.1:4321${API_PREFIX}${route}`, {
          method,
          headers: { host: '127.0.0.1:4321', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
        context,
        { remoteAddress: '127.0.0.1' },
      )
      if (!response) throw new Error('not an API route')
      return { status: response.status, body: (await response.json()) as Doc }
    }
    return { context, api, ...client(api) }
  }

  /** Runs `act`, which has to be refused, and checks that neither a file nor the history changed. */
  async function refused(act: () => Promise<Answer>): Promise<Answer> {
    const [head, status] = [git('rev-parse', 'HEAD'), git('status', '--porcelain')]
    const answer = await act()
    expect(answer.status, JSON.stringify(answer.body)).toBeGreaterThanOrEqual(400)
    expect([git('rev-parse', 'HEAD'), git('status', '--porcelain')]).toEqual([head, status])
    return answer
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-undo-'))
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 'test@example.com')
    git('config', 'user.name', 'Test')
    // No housekeeping after each commit: these repositories live for one test.
    git('config', 'gc.auto', '0')
    git('config', 'maintenance.auto', 'false')
    commit(FILES, 'Start')
  })
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  const ABOUT = 'content/pages/about.json'
  const REDIRECTS = 'content/redirects.json'
  const heading = (value: string, extra: Doc = {}) => stored(page('about', { sections: [hero({ heading: value })], ...extra }))

  it('takes the newest commit back as one new commit', async () => {
    const { undo, api } = world()
    const sha = commit({ [ABOUT]: heading('New') })
    expect((await api('GET', '/versions')).body.undo).toBe(true)
    const answer = await undo(sha)
    expect(answer).toMatchObject({ status: 201, body: { changes: 1, written: [ABOUT], removed: [] } })
    expect(git('log', '-1', '--format=%s')).toBe(`Undo 1 change from ${git('rev-parse', '--short', sha)}`)
    expect(answer.body.commit).toBe(git('rev-parse', '--short', 'HEAD'))
    expect(text(ABOUT)).toBe(FILES[ABOUT])
    // The undo is a commit like any other, so it can be undone.
    expect((await undo(git('rev-parse', 'HEAD'))).status).toBe(201)
    expect(text(ABOUT)).toBe(heading('New'))
  })

  it('goes back to the value before an older commit, and keeps later edits of the page', async () => {
    const { undo, plan, states } = world()
    const sha = commit({ [ABOUT]: heading('New', { title: 'New title' }) })
    commit({ [ABOUT]: heading('New', { title: 'Newer title', seo: seo('Later') }) })
    const from = await plan(sha)
    expect(from.files[0]).toMatchObject({ path: ABOUT, key: 'pages/about.json', title: 'Newer title' })
    expect(states(from)).toEqual({ [`${ABOUT}#field/title`]: 'changed', [`${ABOUT}#sections/hero/props.heading`]: 'ready' })
    expect((await undo(sha)).status).toBe(201)
    expect(text(ABOUT)).toBe(heading('Hello', { title: 'Newer title', seo: seo('Later') }))
    // A newer value goes too, when it is picked.
    expect((await undo(sha, [`${ABOUT}#field/title`])).status).toBe(201)
    expect(json(ABOUT)).toMatchObject({ title: 'about', seo: seo('Later') })
  })

  it('undoes one of two files', async () => {
    const { undo } = world()
    const contact = 'content/pages/contact.json'
    const sha = commit({ [ABOUT]: heading('New'), [contact]: stored(page('contact', { title: 'New' })) })
    expect((await undo(sha, [`${contact}#field/title`])).body).toMatchObject({ changes: 1, written: [contact] })
    expect(text(contact)).toBe(FILES[contact])
    expect(text(ABOUT)).toBe(heading('New'))
  })

  it('brings a deleted page back, and takes its redirect away with it', async () => {
    const { undo, plan } = world()
    const sha = commit({ [ABOUT]: null, [REDIRECTS]: rows(['/about', '/contact'], ['/old', '/contact']) })
    const from = await plan(sha)
    const deleted = from.files.find((file) => file.path === ABOUT)?.changes[0]
    expect(deleted).toMatchObject({ kind: 'page', label: 'Deleted', state: 'ready', after: 'about', with: [`${REDIRECTS}#/about`] })
    expect((await undo(sha, [deleted!.id, ...deleted!.with!])).body).toMatchObject({ changes: 2, written: [ABOUT, REDIRECTS] })
    expect(text(ABOUT)).toBe(FILES[ABOUT])
    expect(json(REDIRECTS)).toEqual({ redirects: [{ from: '/old', to: '/contact' }] })
  })

  it('does not put a deleted page over one made again since', async () => {
    const { undo, plan } = world()
    const sha = commit({ [ABOUT]: null })
    commit({ [ABOUT]: heading('Made again') })
    expect((await plan(sha)).files[0]?.changes[0]).toMatchObject({
      state: 'blocked',
      reason: 'A newer page has this address. Rename or delete it first.',
    })
    expect((await refused(() => undo(sha, [`${ABOUT}#page`]))).body.error).toBe('versions_blocked')
    expect(text(ABOUT)).toBe(heading('Made again'))
  })

  it('deletes a page the commit made only when that is picked, with the redirects that lead to it', async () => {
    const { undo, plan } = world()
    const news = 'content/pages/news.json'
    const sha = commit({ [news]: stored(page('news')) })
    commit({ [REDIRECTS]: rows(['/old', '/news'], ['/older', '/contact']) })
    expect((await plan(sha)).files[0]?.changes).toMatchObject([{ kind: 'page', state: 'ready', deletes: true }])
    expect((await undo(sha, [`${news}#page`])).body).toMatchObject({ removed: [news], written: [REDIRECTS] })
    expect(text(news)).toBeUndefined()
    expect(json(REDIRECTS)).toEqual({ redirects: [{ from: '/older', to: '/contact' }] })
  })

  it('moves a page back to its address as one page, with later edits, and rows that led to it follow', async () => {
    const { undo, plan, states } = world()
    const team = 'content/pages/team.json'
    const sha = commit({
      [ABOUT]: null,
      [team]: stored(page('team', { title: 'about', seo: seo('about') })),
      [REDIRECTS]: rows(['/about', '/team']),
    })
    commit({ [team]: stored(page('team', { title: 'Later', seo: seo('about') })) })
    commit({ [REDIRECTS]: rows(['/about', '/team'], ['/crew', '/team']) })
    const from = await plan(sha)
    expect(from.files.map((file) => [file.path, file.from])).toEqual([
      [team, ABOUT],
      [REDIRECTS, undefined],
    ])
    expect(from.files[0]?.changes).toMatchObject([
      { kind: 'address', now: '/team', after: '/about', state: 'ready', with: [`${REDIRECTS}#/about`] },
    ])
    expect((await undo(sha)).status).toBe(201)
    expect(text(team)).toBeUndefined()
    expect(json(ABOUT)).toMatchObject({ slug: 'about', title: 'Later' })
    expect(json(REDIRECTS).redirects).toMatchObject([{ from: '/crew', to: '/about' }])
    expect(states(await plan(sha))).toEqual({ [`${team}#address`]: 'undone', [`${REDIRECTS}#/about`]: 'undone' })
  })

  it('brings back an image the commit deleted, and one a page needs again', async () => {
    const { undo, plan } = world()
    const image = { src: PHOTO, alt: 'Photo' }
    const added = commit({ [PHOTO]: 'png', [ABOUT]: stored(page('about', { sections: [hero({ image })] })) })
    const swapped = commit({ [ABOUT]: FILES[ABOUT] as string })
    const deleted = commit({ [PHOTO]: null })
    expect((await undo(swapped)).body).toMatchObject({ changes: 1, written: [PHOTO, ABOUT] })
    expect(text(PHOTO)).toBe('png')
    commit({ [ABOUT]: FILES[ABOUT] as string, [PHOTO]: null })
    expect((await plan(deleted)).files).toMatchObject([{ path: PHOTO, asset: true, changes: [{ label: 'Deleted', state: 'ready' }] }])
    expect((await undo(deleted)).body).toMatchObject({ written: [PHOTO] })
    // One it added stays: Media deletes it.
    expect((await plan(added)).files.find((file) => file.path === PHOTO)?.changes[0]).toMatchObject({
      state: 'blocked',
      reason: 'It stays in the library. Delete it in Media.',
    })
  })

  it('takes a tag back with the entry that brought it, and not from under one', async () => {
    const { undo } = world()
    const [opening, tag] = ['content/blog/opening.json', 'content/taxonomies/tags/fresh.json']
    const sha = commit({
      [opening]: stored(page('opening', { terms: { tags: ['premiere', 'fresh'] } })),
      [tag]: stored({ slug: 'fresh', title: 'Fresh' }),
    })
    expect((await refused(() => undo(sha, [`${tag}#page`]))).body).toMatchObject({ error: 'term_in_use', count: 1 })
    expect((await undo(sha, [`${opening}#field/terms.tags`, `${tag}#page`])).status).toBe(201)
    expect([text(opening), text(tag)]).toEqual([FILES[opening], undefined])
    // The other way round: an entry does not get back a term that is gone.
    const without = commit({ [opening]: stored(page('opening')) })
    commit({ 'content/taxonomies/tags/premiere.json': null })
    const answer = await refused(() => undo(without))
    expect(answer.body.issues).toEqual([{ path: 'terms.tags', message: '"premiere" is not a term of Tags.', document: opening }])
  })

  it('undoes settings, another language’s and the library’s alt texts, whatever language is open', async () => {
    const { undo, plan, api } = world()
    const sha = commit({
      'content/site.json': stored({ ...site, name: 'Renamed' }),
      'content/site.de.json': stableStringify({ name: 'Demo (de)' }),
      'content/media.json': stableStringify({ images: { [PHOTO]: { alt: 'Photo' } } }),
      'content/de/pages/ueber.json': stored(page('ueber')),
    })
    const labels = (await plan(sha)).files.map((file) => [file.key, file.changes[0]?.label])
    expect(labels).toEqual([
      ['de/pages/ueber.json', 'Added'],
      ['media.json', 'photo-1a2b3c4d.png'],
      ['site.de.json', 'Brand · name'],
      ['site.json', 'Brand · name'],
    ])
    expect((await api('GET', `/versions/${sha}/undo?locale=de`)).body).toEqual(await plan(sha))
    expect((await undo(sha)).body).toMatchObject({ changes: 3, removed: ['content/media.json', 'content/site.de.json'] })
    expect(text('content/site.json')).toBe(FILES['content/site.json'])
    expect(text('content/de/pages/ueber.json')).toBeDefined()
  })

  it('takes a Markdown file whole, while nobody changed it', async () => {
    const { undo, plan } = world()
    const post = 'src/content/journal/one.md'
    const source = (title: string) => `\uFEFF---\r\ntitle: ${title}\r\n---\r\n\r\nText\r\n`
    const made = commit({ [post]: source('One') })
    const sha = commit({ [post]: source('Two') })
    expect((await plan(sha)).files).toEqual([
      { path: post, changes: [{ id: `${post}#file`, kind: 'file', label: 'Changed', state: 'ready' }] },
    ])
    expect((await undo(sha)).status).toBe(201)
    expect(text(post)).toBe(source('One'))
    expect((await undo(made, [`${post}#file`])).body).toMatchObject({ removed: [post] })
    const again = commit({ [post]: source('Three') })
    commit({ [post]: source('Four') })
    expect((await plan(again)).files[0]?.changes[0]).toMatchObject({ state: 'blocked', reason: 'This file was changed since.' })
  })

  it('reads documents of an older content version as the current one, once', async () => {
    const migrator = createMigrator({
      schemaVersion: 2,
      migrations: { 1: (document, kind) => (kind === 'page' ? { ...document, title: `${document.title}+` } : document) },
    })
    const { undo, plan } = world({ migrator })
    const v2 = (title: string) => stableStringify({ ...page('about', { title }), schemaVersion: 2 })
    const sha = commit({ [ABOUT]: v2('New') })
    expect((await plan(sha)).files[0]?.changes).toMatchObject([{ now: 'New', after: 'about+' }])
    expect((await undo(sha)).status).toBe(201)
    expect(text(ABOUT)).toBe(v2('about+'))
  })

  it('compares a merge with the branch it went into', async () => {
    const { undo, api } = world()
    git('switch', '-q', '-c', 'side')
    commit({ [ABOUT]: heading('Side') })
    git('switch', '-q', 'main')
    commit({ 'content/pages/contact.json': stored(page('contact', { title: 'Main' })) })
    git('merge', '-q', '--no-ff', '-m', 'Merge side', 'side')
    const sha = git('rev-parse', 'HEAD')
    expect(((await api('GET', `/versions/${sha}`)).body.files as { path: string }[]).map((file) => file.path)).toEqual([ABOUT])
    expect((await undo(sha)).status).toBe(201)
    expect(text(ABOUT)).toBe(FILES[ABOUT])
    expect(json('content/pages/contact.json').title).toBe('Main')
  })

  it('only writes the files with `git` off', async () => {
    const { undo } = world({ git: false })
    const sha = commit({ [ABOUT]: heading('New') })
    commit({ [ABOUT]: heading('New', { title: 'Later' }) })
    put({ [ABOUT]: heading('New', { title: 'Not committed' }) })
    const head = git('rev-parse', 'HEAD')
    const answer = await undo(sha)
    expect(answer.body).toEqual({ changes: 1, written: [ABOUT], removed: [] })
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(text(ABOUT)).toBe(heading('Hello', { title: 'Not committed' }))
  })

  describe('writes nothing', () => {
    it('when a file changed after the list was read', async () => {
      const { plan, api } = world()
      const sha = commit({ [ABOUT]: heading('New') })
      const from = await plan(sha)
      commit({ [ABOUT]: heading('New', { title: 'Meanwhile' }) })
      const ids = from.files[0]!.changes.map((change) => change.id)
      const answer = await refused(() => api('POST', `/versions/${sha}/undo`, { changes: ids, fingerprint: from.fingerprint }))
      expect(answer).toMatchObject({ status: 409, body: { error: 'versions_moved' } })
    })

    it('over changes that are not committed, and says so in the list', async () => {
      const { undo, plan } = world()
      const sha = commit({ [ABOUT]: heading('New') })
      put({ [ABOUT]: heading('New', { title: 'Saved' }) })
      expect((await plan(sha)).files[0]?.changes[0]).toMatchObject({
        state: 'blocked',
        reason: 'It has changes that are not committed. Commit them first.',
      })
      expect((await refused(() => undo(sha, [`${ABOUT}#sections/hero/props.heading`]))).status).toBe(409)
    })

    it('over uncommitted redirects, when a row there would follow the page', async () => {
      const { undo } = world()
      const sha = commit({ [ABOUT]: null, 'content/pages/team.json': stored(page('team', { title: 'about', seo: seo('about') })) })
      put({ [REDIRECTS]: rows(['/crew', '/team']) })
      expect(await refused(() => undo(sha))).toMatchObject({
        status: 409,
        body: { error: 'versions_dirty', message: expect.stringContaining(`the changes to ${REDIRECTS} first`) },
      })
    })

    it('that the locks of the site refuse', async () => {
      const { undo, plan } = world({ pageRules: { rename: false, delete: false } })
      const [news, team] = ['content/pages/news.json', 'content/pages/team.json']
      const made = commit({ [news]: stored(page('news')) })
      const moved = commit({ [ABOUT]: null, [team]: stored(page('team', { title: 'about', seo: seo('about') })) })
      expect((await plan(made)).files[0]?.changes[0]).toMatchObject({ state: 'blocked', reason: expect.stringContaining('Deleting pages') })
      expect((await plan(moved)).files[0]?.changes[0]).toMatchObject({
        state: 'blocked',
        reason: expect.stringContaining('Renaming pages'),
      })
      await refused(() => undo(made, [`${news}#page`]))
      await refused(() => undo(moved, [`${team}#address`]))
    })

    it('for the first commit of the site: its home page and settings stay', async () => {
      const { plan } = world()
      const start = git('rev-list', '--max-parents=0', 'HEAD')
      const changes = Object.fromEntries((await plan(start)).files.map((file) => [file.path, file.changes[0]]))
      expect(changes['content/pages/index.json']).toMatchObject({ state: 'blocked', reason: 'Every site has its Home page.' })
      expect(changes['content/pages/404.json']).toMatchObject({ state: 'blocked' })
      expect(changes['content/site.json']).toMatchObject({ state: 'blocked', reason: 'The site cannot be without its settings.' })
      expect(changes[ABOUT]).toMatchObject({ state: 'ready', deletes: true })
    })

    it('to an address something else has by now', async () => {
      const { undo, plan } = world()
      const team = 'content/pages/team.json'
      const sha = commit({ [ABOUT]: null, [team]: stored(page('team', { title: 'about', seo: seo('about') })) })
      commit({ [ABOUT]: heading('Another page') })
      expect((await plan(sha)).files[0]?.changes[0]).toMatchObject({
        state: 'blocked',
        reason: 'A page with slug "about" already exists.',
      })
      await refused(() => undo(sha, [`${team}#address`]))

      // A term by its key, the same way.
      const [tag, renamed] = ['content/taxonomies/tags/fresh.json', 'content/taxonomies/tags/new.json']
      const term = (slug: string) => stored({ slug, title: 'Fresh', description: 'Just in', seo: seo('Fresh') })
      commit({ [tag]: term('fresh') })
      const rekeyed = commit({ [tag]: null, [renamed]: term('new') })
      expect((await plan(rekeyed)).files[0]?.changes).toMatchObject([{ kind: 'address', now: 'new', after: 'fresh', state: 'ready' }])
      commit({ [tag]: term('fresh') })
      expect((await plan(rekeyed)).files[0]?.changes[0]).toMatchObject({
        state: 'blocked',
        reason: 'A newer term has this key. Rename or delete it first.',
      })
    })

    it('that a save would refuse, and names the file', async () => {
      const { undo } = world()
      const image = { src: PHOTO, alt: 'Photo' }
      const pages = ['content/pages/gone.json', 'content/pages/linked.json']
      commit({ [ABOUT]: stored(page('about', { sections: [hero({ image })] })) })
      const sha = commit({ [ABOUT]: FILES[ABOUT] as string })
      expect((await refused(() => undo(sha))).body.issues).toMatchObject([{ path: 'sections.0.props.image.src', document: ABOUT }])

      commit({ [pages[0]!]: stored(page('gone', { translation: 'pair' })) })
      const deleted = commit({ [pages[0]!]: null })
      commit({ [pages[1]!]: stored(page('linked', { translation: 'pair' })) })
      expect((await refused(() => undo(deleted))).body.issues).toEqual([
        { path: 'translation', message: '"linked" already uses the translation key "pair".', document: pages[0] },
      ])

      commit({ [REDIRECTS]: rows(['/a', '/linked']) })
      const row = commit({ [REDIRECTS]: rows() })
      commit({ [pages[1]!]: null })
      expect((await refused(() => undo(row))).body.issues).toEqual([
        { path: 'redirects.0.to', message: 'There is no published page at /linked.', document: REDIRECTS },
      ])
    })

    it('for a change that is not in the commit, is undone already, or no change at all', async () => {
      const { undo, api } = world()
      const sha = commit({ [ABOUT]: heading('New') })
      expect((await refused(() => undo(sha, ['nope']))).body.error).toBe('unknown_change')
      expect((await refused(() => undo(sha, []))).body.error).toBe('validation')
      commit({ [ABOUT]: FILES[ABOUT] as string })
      expect((await refused(() => undo(sha, [`${ABOUT}#sections/hero/props.heading`]))).body.error).toBe('versions_empty')
      expect((await api('GET', '/versions/deadbeef/undo')).status).toBe(404)
      expect((await api('POST', '/versions/deadbeef/undo', { changes: ['a'], fingerprint: 'a' })).status).toBe(404)
      expect((await api('PATCH', `/versions/${sha}/undo`)).status).toBe(405)
    })

    it('where the store cannot: there is no undo then', async () => {
      const { context, api } = world()
      const { undo: _undo, ...port } = fileVersions(context)
      context.versions = port
      const sha = commit({ [ABOUT]: heading('New') })
      expect((await api('GET', '/versions')).body.undo).toBeUndefined()
      expect(await api('GET', `/versions/${sha}/undo`)).toMatchObject({ status: 404, body: { error: 'no_undo' } })
    })
  })
})

describe('undoing a commit in the hosted editor', () => {
  const ORIGIN = 'https://admin.example.com'

  async function world(mode: 'direct' | 'pr') {
    const github = new FakeGithub({ files: FILES })
    const editor = createHostedEditor({
      ...model,
      site: siteDefinition,
      collections,
      repo: 'acme/site',
      auth: { clientId: 'client-1', clientSecret: 'secret-1', secret: 'a-secret-with-at-least-thirty-two-characters', origin: ORIGIN },
      store: { mode },
      fetch: async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
        if (url.pathname === '/login/oauth/access_token') return Response.json({ access_token: 'tok-ann', expires_in: 3600 })
        if (url.pathname === '/user') return Response.json({ login: 'ann', id: 1 })
        if (url.pathname === '/repos/acme/site') return Response.json({ default_branch: 'main', permissions: { push: true, pull: true } })
        return github.fetch(input, init)
      },
    })
    const ask = async (method: string, pathname: string, cookie = '', body?: unknown) => {
      const response = await editor.handle(
        new Request(`${ORIGIN}${pathname}`, {
          method,
          redirect: 'manual',
          headers: {
            host: 'admin.example.com',
            cookie,
            'sec-fetch-site': 'same-origin',
            origin: ORIGIN,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      )
      if (!response) throw new Error(`No answer for ${pathname}`)
      return response
    }
    const cookies = (response: Response) => response.headers.getSetCookie().map((line) => line.split(';')[0] ?? '')
    const login = await ask('GET', `${AUTH_PREFIX}/login`)
    const state = new URL(login.headers.get('location') ?? '').searchParams.get('state')
    const callback = await ask('GET', `${AUTH_PREFIX}/callback?code=code&state=${state}`, cookies(login).join('; '))
    const session = cookies(callback).find((cookie) => cookie.startsWith('__Host-bm-session=')) ?? ''
    const api = async (method: string, route: string, body?: unknown): Promise<Answer> => {
      const response = await ask(method, `${API_PREFIX}${route}`, session, body)
      return { status: response.status, body: (await response.json()) as Doc }
    }
    const push = (files: Record<string, string>) => {
      github.push(files)
      return github.head
    }
    return { github, api, push, pulls: () => github.pulls.map((pull) => pull.head), ...client(api) }
  }
  const ABOUT = 'content/pages/about.json'
  const CONTACT = 'content/pages/contact.json'
  const about = (extra: Doc) => stored(page('about', extra))

  it.each(['direct', 'pr'] as const)('is one commit that keeps later edits, in %s mode', async (mode) => {
    const { github, undo, push, api, pulls } = await world(mode)
    const sha = push({ [ABOUT]: about({ title: 'New' }) })
    push({ [ABOUT]: about({ title: 'New', seo: seo('Later') }) })
    const count = github.commitCount
    const answer = await undo(sha)
    expect(answer).toMatchObject({ status: 201, body: { changes: 1, written: [ABOUT] } })
    expect(github.commitCount).toBe(count + 1)
    expect(github.commits.at(-1)?.message).toBe(`Undo 1 change from ${sha.slice(0, 7)}`)
    expect((await api('GET', '/pages/about')).body).toMatchObject({ title: 'about', seo: seo('Later') })
    expect(pulls()).toEqual(mode === 'pr' ? ['bearminion/page-about'] : [])
    if (mode === 'pr') expect(JSON.parse(github.text(ABOUT) ?? '{}').title).toBe('New')
  })

  it.each(['direct', 'pr'] as const)('is refused when someone commits in the middle of it, in %s mode', async (mode) => {
    const { github, undo, push } = await world(mode)
    const sha = push({ [ABOUT]: about({ title: 'New' }) })
    const branch = mode === 'pr' ? 'bearminion/page-about' : 'main'
    github.beforeRefUpdate = () => github.push({ [ABOUT]: about({ title: 'Meanwhile' }) }, 'Someone else', branch)
    expect(await undo(sha)).toMatchObject({ status: 409, body: { error: 'branch_moved' } })
    expect(JSON.parse(github.text(ABOUT, branch) ?? '{}').title).toBe('Meanwhile')
  })

  it.each(['direct', 'pr'] as const)('brings a deleted page and its image back, in %s mode', async (mode) => {
    const { github, undo, push, api } = await world(mode)
    push({ [PHOTO]: 'png', [ABOUT]: about({ sections: [hero({ image: { src: PHOTO, alt: 'Photo' } })] }) })
    github.remove([ABOUT])
    const sha = github.head
    github.remove([PHOTO])
    expect((await undo(sha)).body).toMatchObject({ written: [PHOTO, ABOUT] })
    expect((await api('GET', '/pages/about')).status).toBe(200)
    const branch = mode === 'pr' ? 'bearminion/page-about' : undefined
    expect(github.text(PHOTO, branch)).toBe('png')
  })

  it.each(['direct', 'pr'] as const)('publishes a page that was set to draft only when that is picked, in %s mode', async (mode) => {
    const { github, undo, plan, push, api, pulls } = await world(mode)
    const sha = push({ [ABOUT]: about({ title: 'New', status: 'draft' }) })
    const status = `${ABOUT}#field/status`
    expect((await plan(sha)).files.flatMap((file) => file.changes).filter((change) => change.publishes)).toMatchObject([
      { id: status, label: 'Status', state: 'ready', now: 'draft', after: 'published' },
    ])
    // As the window has it at first: the title goes back, and the page stays a draft.
    expect((await undo(sha)).body).toMatchObject({ changes: 1, written: [ABOUT] })
    expect((await api('GET', '/pages/about')).body).toMatchObject({ title: 'about', status: 'draft' })
    const branch = mode === 'pr' ? 'bearminion/page-about' : 'main'
    const there = (name?: string) => JSON.parse(github.text(ABOUT, name) ?? '{}') as Doc
    expect(there(branch)).toMatchObject({ title: 'about', status: 'draft' })
    expect((await undo(sha, [status])).status).toBe(201)
    expect(there(branch)).toEqual(JSON.parse(FILES[ABOUT] ?? '{}'))
    // In a pull request nothing is published before the merge.
    expect(pulls()).toEqual(mode === 'pr' ? ['bearminion/page-about'] : [])
    if (mode === 'pr') expect(there()).toMatchObject({ title: 'New', status: 'draft' })
  })

  it('in pull request mode, goes where the page is edited and adds to what waits there', async () => {
    const { undo, push, api, pulls, github } = await world('pr')
    const sha = push({ [ABOUT]: about({ title: 'New' }) })
    await api('POST', '/save', { page: { from: 'about', document: page('about', { title: 'New', seo: seo('Pending') }) } })
    expect((await undo(sha)).status).toBe(201)
    expect((await api('GET', '/pages/about')).body).toMatchObject({ title: 'about', seo: seo('Pending') })
    expect(pulls()).toEqual(['bearminion/page-about'])
    expect(github.pulls).toHaveLength(1)
  })

  it('in pull request mode, a page that goes back to its address is read there', async () => {
    const { undo, api, pulls, github, push } = await world('pr')
    push({ 'content/pages/team.json': stored(page('team', { title: 'about', seo: seo('about') })) })
    github.remove([ABOUT])
    // Told apart only in one commit: move it in one.
    const files = { 'content/pages/crew.json': stored(page('crew', { title: 'about', seo: seo('about') })) }
    const before = github.headOf()
    const next = new Map(github.filesAt(before))
    next.delete('content/pages/team.json')
    for (const [name, text] of Object.entries(files)) next.set(name, new TextEncoder().encode(text))
    github.push(files)
    github.filesAt(github.head).delete('content/pages/team.json')
    const sha = github.head
    await api('POST', '/save', { page: { from: 'crew', document: page('crew', { title: 'Pending', seo: seo('about') }) } })
    const answer = await undo(sha)
    expect(answer.status, JSON.stringify(answer.body)).toBe(201)
    expect((await api('GET', '/pages/team')).body).toMatchObject({ slug: 'team', title: 'Pending' })
    expect(pulls()).toEqual(['bearminion/page-crew', 'bearminion/page-team'])
    expect(github.text('content/pages/crew.json', 'bearminion/page-team')).toBeUndefined()
  })

  it('in pull request mode, several pages share one, and one with its own is left out and says so', async () => {
    const { undo, plan, push, api, pulls, github } = await world('pr')
    const sha = push({ [ABOUT]: about({ title: 'New' }), [CONTACT]: stored(page('contact', { title: 'New' })) })
    await api('POST', '/save', { page: { from: 'contact', document: page('contact', { title: 'Pending' }) } })
    expect((await plan(sha)).files.map((file) => [file.path, file.changes[0]?.state, file.changes[0]?.reason])).toEqual([
      [ABOUT, 'ready', undefined],
      [CONTACT, 'blocked', 'It has an open pull request of its own. Merge or close that one first.'],
    ])
    expect((await undo(sha)).status).toBe(201)
    expect(pulls()).toEqual(['bearminion/page-contact', 'bearminion/edits'])
    expect(JSON.parse(github.text(ABOUT, 'bearminion/edits') ?? '{}').title).toBe('about')
    // What waits there is undone there, though it is about one page.
    const waiting = github.headOf('bearminion/edits')
    const query = '?branch=bearminion/edits'
    expect((await undo(waiting, undefined, query)).status).toBe(201)
    expect(JSON.parse(github.text(ABOUT, 'bearminion/edits') ?? '{}').title).toBe('New')
  })

  it('in pull request mode, a commit of another shared pull request is undone in it', async () => {
    const { undo, push, api, github } = await world('pr')
    const other = PHOTO.replace('photo', 'other')
    push({ [PHOTO]: 'png', [other]: 'png2', [ABOUT]: about({ sections: [hero({ image: { src: PHOTO, alt: 'Photo' } })] }) })
    expect((await api('POST', '/images/replace', { from: PHOTO, to: other })).status).toBe(200)
    const versions = (await api('GET', '/versions')).body as { commits: { sha: string; branch?: string }[] }
    const [first] = versions.commits
    expect(first?.branch).toBe('bearminion/media')
    expect((await undo(first!.sha, undefined, `?branch=${first!.branch}`)).status).toBe(201)
    expect(github.text(ABOUT, 'bearminion/media')).toContain(PHOTO)
    expect(github.pulls).toHaveLength(1)
  })
})
