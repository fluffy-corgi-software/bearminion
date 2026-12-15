import { describe, expect, it } from 'vitest'
import { githubStore } from '../src/github-store.js'
import { FakeGithub, type FakeGithubOptions } from './fake-github.js'

/** Stores as the hosted editor makes them: one for each request, all reaching GitHub the same way. */
function setup(files: FakeGithubOptions['files'], options: { mode?: 'direct' | 'pr' } = {}) {
  const github = new FakeGithub({ files })
  const request = (token = 'ann') => githubStore({ repo: 'acme/site', token, fetch: github.fetch, perRequest: true, ...options })
  /** The routes `run` asked for, without the repository's prefix. */
  async function asked(run: () => Promise<unknown>): Promise<string[]> {
    const from = github.requests.length
    await run()
    return github.requests.slice(from).map(({ method, route }) => `${method} ${route.replace('/repos/acme/site', '')}`)
  }
  return { github, request, asked }
}

const pages = Object.fromEntries(['a', 'b', 'c', 'd'].map((slug) => [`content/pages/${slug}.json`, `{"slug":"${slug}"}`]))

describe('a store made for one request', () => {
  it('looks the branch up once, and a second request asks only where the branch is', async () => {
    const { request, asked, github } = setup({ ...pages, 'content/site.json': '{}' })
    const readAll = async () => {
      const store = request()
      const names = (await store.list('pages')) ?? []
      for (const name of names) expect(await store.read(`pages/${name}`)).toContain(name.replace('.json', ''))
      for (const name of names) await store.read(`pages/${name}`)
      expect(await store.read('pages/nope.json')).toBeUndefined()
      expect(await store.list('nope')).toBeUndefined()
      expect(await store.exists('site.json')).toBe(true)
    }
    const first = await asked(readAll)
    expect(first.filter((route) => route.includes('/git/ref/'))).toHaveLength(1)
    expect(first.filter((route) => route.includes('/git/trees/'))).toEqual([`GET /git/trees/${github.head}?recursive=1`])
    expect(first.some((route) => route.includes('/contents/'))).toBe(false)
    expect(await asked(readAll)).toEqual(['GET /git/ref/heads/main'])
  })

  it('sees its own commit at once, and what someone else pushed in the next request', async () => {
    const { request, github } = setup(pages)
    const store = request()
    expect(await store.read('pages/a.json')).toBe('{"slug":"a"}')
    await store.apply([
      { type: 'write', key: 'pages/a.json', text: '{"slug":"a2"}' },
      { type: 'remove', key: 'pages/b.json' },
    ])
    expect(await store.read('pages/a.json')).toBe('{"slug":"a2"}')
    expect(await store.list('pages')).toEqual(['a.json', 'c.json', 'd.json'])

    github.push({ 'content/pages/a.json': '{"slug":"a3"}' })
    expect(await request().read('pages/a.json')).toBe('{"slug":"a3"}')
  })

  it('trusts its own commit while GitHub still names the one before', async () => {
    const { request, github } = setup(pages)
    const before = github.head
    await request().apply([{ type: 'write', key: 'pages/a.json', text: '{"slug":"a2"}' }])
    const after = github.head
    github.head = before
    expect(await request().read('pages/a.json')).toBe('{"slug":"a2"}')
    github.head = after
    github.push({ 'content/pages/a.json': '{"slug":"a3"}' })
    expect(await request().read('pages/a.json')).toBe('{"slug":"a3"}')
  })

  it('asks GitHub with the token of each person, and answers nobody from memory who is refused', async () => {
    const { request, github } = setup(pages)
    await request('ann').read('pages/a.json')
    github.mode = 'unauthorized'
    await expect(request('eve').read('pages/a.json')).rejects.toThrow(/refused the token/)
  })

  it('reads file by file in a repository whose list GitHub cuts short', async () => {
    const { request, github } = setup(pages)
    github.truncated = true
    const store = request()
    expect(await store.list('pages')).toEqual(['a.json', 'b.json', 'c.json', 'd.json'])
    expect(await store.read('pages/d.json')).toBe('{"slug":"d"}')
    expect(await store.read('pages/nope.json')).toBeUndefined()
  })

  it('reads the branch of an entry in pull request mode, with one lookup of it', async () => {
    const { request, asked, github } = setup(pages, { mode: 'pr' })
    await request()
      .scoped?.('page:a')
      .apply([{ type: 'write', key: 'pages/a.json', text: '{"slug":"draft"}' }])
    expect(github.text('content/pages/a.json')).toBe('{"slug":"a"}')
    const store = request()
    const routes = await asked(async () => {
      for (let turn = 0; turn < 3; turn += 1) expect(await store.scoped?.('page:a').read('pages/a.json')).toBe('{"slug":"draft"}')
      expect(await store.read('pages/a.json')).toBe('{"slug":"a"}')
    })
    expect(routes.filter((route) => route.includes('/pulls'))).toHaveLength(1)
  })

  it('tries again after a failed read', async () => {
    const { request, github } = setup(pages)
    const store = request()
    github.mode = 'offline'
    await expect(store.read('pages/a.json')).rejects.toThrow(/Could not reach GitHub/)
    github.mode = 'ok'
    expect(await store.read('pages/a.json')).toBe('{"slug":"a"}')
  })
})
