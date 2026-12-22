import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { starter } from './dev-server'
import { productionEnv, withoutFooterBadge } from './site-copy'

/*
 * A site made from the 1.27.1 starter, upgraded: it builds the same pages before and after `add taxonomy --files-only`,
 * and after `add blog` and `add taxonomy categories --to blog --archive category`, with a term and a post filed under
 * it, it builds the term's archive. The CLI edits the site's own files, so this also proves they still compile.
 * Needs the git tag of that release.
 */

const repo = path.resolve(import.meta.dirname, '../..')
const TAG = 'bearminion@1.27.1'
const tagged = spawnSync('git', ['rev-parse', '--verify', '--quiet', TAG], { cwd: repo }).status === 0
// CI fetches the tags (ci.yml, `fetch-depth: 0`): there a missing tag is an error, not a quiet skip.
if (process.env.CI && !tagged) throw new Error(`${TAG} is not in this checkout: fetch the tags to run the upgrade test.`)
const cli = path.join(repo, 'packages/editor/dist/cli.js')
let root = ''

function build(): string {
  fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true })
  execFileSync(process.execPath, [path.join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'], {
    cwd: root,
    stdio: 'pipe',
    env: productionEnv(),
  })
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-dist-'))
  fs.cpSync(path.join(root, 'dist'), copy, { recursive: true })
  return copy
}

/** Every file of a built site, by path. */
function files(dir: string, prefix = ''): Map<string, string> {
  const result = new Map<string, string>()
  for (const name of fs.readdirSync(path.join(dir, prefix))) {
    const relative = path.join(prefix, name)
    if (fs.statSync(path.join(dir, relative)).isDirectory()) for (const [file, text] of files(dir, relative)) result.set(file, text)
    else result.set(relative, fs.readFileSync(path.join(dir, relative), 'utf8'))
  }
  return result
}

const bearminion = (...args: string[]) => execFileSync(process.execPath, [cli, ...args, '--cwd', root], { encoding: 'utf8' })
const writeJson = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), `${JSON.stringify(value, null, 2)}\n`)
}

beforeAll(() => {
  if (!tagged) return
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-taxonomies-upgrade-'))
  const tar = execFileSync('git', ['archive', '--format=tar', TAG, 'templates/default'], { cwd: repo, maxBuffer: 512 * 1024 * 1024 })
  execFileSync('tar', ['-x', '-C', root, '--strip-components=2'], { input: tar })
  // The site runs the bearminion of this branch, as after `npm update bearminion`.
  fs.symlinkSync(path.join(starter, 'node_modules'), path.join(root, 'node_modules'), 'dir')
})

afterAll(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true })
})

describe.skipIf(!tagged)('upgrading a 1.27.1 site to taxonomies', () => {
  it('builds the same pages before and after the files are updated', () => {
    // The new entry and archive components bring their own utility classes, so the stylesheet (and its hashed name)
    // grows; every page is otherwise the same.
    const hashed = (text: string) => text.replace(/(_astro\/[A-Za-z0-9_-]+)\.[A-Za-z0-9_-]{8}\.css/g, '$1.css')
    const before = files(build())
    const added = bearminion('add', 'taxonomy', '--files-only', '--yes')
    expect(added).toContain('Adding taxonomies')
    const after = files(build())
    expect([...after.keys()].map(hashed).sort()).toEqual([...before.keys()].map(hashed).sort())
    // The changes the updated files make on purpose: the footer badge shows in every layout (undone before comparing),
    // and the not-found page's canonical URL loses the slash, since the page is `404.html` and `/404/` is not an address
    // on the site.
    const fixed = (file: string, text: string) => (file === '404.html' ? text.replaceAll('example.com/404/"', 'example.com/404"') : text)
    for (const [file, text] of before)
      if (file.endsWith('.html')) expect(withoutFooterBadge(hashed(after.get(file) ?? '')), file).toBe(hashed(fixed(file, text)))
  }, 300_000)

  it('declares a taxonomy with archives, and builds a term’s archive', () => {
    bearminion('add', 'blog', '--yes')
    const added = bearminion(
      'add',
      'taxonomy',
      'categories',
      '--label',
      'Categories',
      '--hierarchical',
      '--to',
      'blog',
      '--archive',
      'category',
      '--yes',
    )
    expect(added).toContain('Adding the categories taxonomy')
    expect(bearminion('status')).toContain('Taxonomies: categories (blog)')
    writeJson('content/taxonomies/categories/culture.json', { slug: 'culture', title: 'Culture', schemaVersion: 3 })
    writeJson('content/taxonomies/categories/theatre.json', { slug: 'theatre', title: 'Theatre', parent: 'culture', schemaVersion: 3 })
    writeJson('content/blog/opening.json', {
      slug: 'opening',
      title: 'Opening night',
      seo: { title: 'Opening night', description: '', noindex: false, nofollow: false },
      sections: [],
      fields: { date: '2026-12-01', draft: false },
      terms: { categories: ['theatre'] },
      schemaVersion: 3,
    })
    const dist = build()
    const culture = fs.readFileSync(path.join(dist, 'blog/category/culture/index.html'), 'utf8')
    expect(culture).toContain('href="/blog/opening/"')
    expect(fs.readFileSync(path.join(dist, 'blog/category/culture/theatre/index.html'), 'utf8')).toContain('Opening night')
  }, 300_000)
})
