import { describe, expect, it } from 'vitest'
import { githubStore, type GithubStoreOptions } from '../src/github-store.js'
import { FakeGithub } from './fake-github.js'

function setup(files: Record<string, string | Uint8Array> = {}, options: Partial<GithubStoreOptions> = {}) {
  const github = new FakeGithub({ files })
  const store = githubStore({ repo: 'acme/site', token: 'token', fetch: github.fetch, ...options })
  const versions = store.versions
  if (!versions) throw new Error('githubStore has no versions')
  return { github, store, versions }
}

const text = (bytes: Uint8Array | undefined) => (bytes === undefined ? undefined : new TextDecoder().decode(bytes))

describe('githubStore versions', () => {
  it('lists commits of the content and uploads only, newest first, in pages', async () => {
    const { github, versions } = setup({ 'content/pages/index.json': '{"t":1}', 'src/pages/x.astro': 'a' })
    github.push({ 'src/pages/x.astro': 'b' }, 'code only')
    github.push({ 'content/pages/index.json': '{"t":2}' }, 'content 2')
    github.push({ 'src/assets/uploads/a.png': 'png' }, 'upload')
    github.push({ 'content/site.json': '{}', 'src/pages/x.astro': 'c' }, 'mixed')

    const first = await versions.list({ limit: 2 })
    expect(first.branch).toBe('main')
    expect(first.commits.map((item) => item.message)).toEqual(['mixed', 'upload'])
    expect(first.cursor).toBeDefined()
    const second = await versions.list({ limit: 2, cursor: first.cursor })
    expect(second.commits.map((item) => item.message)).toEqual(['content 2', 'Initial commit'])
    expect(second.cursor).toBeUndefined()

    const mixed = await versions.get(first.commits[0]!.sha)
    expect(mixed?.files).toEqual([{ path: 'content/site.json', status: 'added', key: 'site.json' }])
    expect(await versions.get('ffffff0')).toBeUndefined()
  })

  it('works inside rootDir', async () => {
    const { github, versions } = setup({}, { rootDir: 'site' })
    github.push({ 'site/content/pages/a.json': '{}', 'other/content/pages/b.json': '{}' }, 'two sites')
    const page = await versions.list({ limit: 5 })
    expect(page.commits.map((item) => item.message)).toEqual(['two sites'])
    expect((await versions.get(page.commits[0]!.sha))?.files).toEqual([
      { path: 'content/pages/a.json', status: 'added', key: 'pages/a.json' },
    ])
    expect(text(await versions.read(page.commits[0]!.sha, 'content/pages/a.json'))).toBe('{}')
  })

  it('in pull request mode, lists unmerged saves first, with their branch', async () => {
    const { github, store, versions } = setup({ 'content/pages/about.json': '{"t":"one"}' }, { mode: 'pr' })
    github.push({ 'content/pages/about.json': '{"t":"two"}' }, 'published two')
    await store.scoped!('page:about').apply([{ type: 'write', key: 'pages/about.json', text: '{"t":"draft"}' }])

    const page = await versions.list({ limit: 10 })
    expect(page.commits[0]).toMatchObject({ message: 'Update content/pages/about.json', branch: 'bearminion/page-about' })
    expect(page.commits.slice(1).map((item) => item.branch)).toEqual([undefined, undefined])
  })
})
