import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { starter } from './dev-server'
import { productionEnv } from './site-copy'

/*
 * `npm update bearminion` on a site made from the previous release, and nothing else: the most common upgrade. The site
 * is that release's starter with a blog, categories with archives and a second language, set up with that release's
 * own CLI. It is built once with that release's package from npm and once with this branch's, and both builds must
 * publish the same pages with the same words and the same links. A link may change only in its trailing slash, as 1.29
 * draws every address in the site's form. The previous release is the newest `bearminion@x.y.z` tag at or below the
 * package's version, so the test moves on by itself after each release. Needs the tags and npm.
 */

const repo = path.resolve(import.meta.dirname, '../..')
const version = (JSON.parse(fs.readFileSync(path.join(repo, 'packages/editor/package.json'), 'utf8')) as { version: string }).version

/** `1.28.0` as numbers, for comparing. */
const parts = (value: string) => value.split('.').map(Number)
function compare(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
}

/** The newest released version at or below this package's: the one a site upgrades from. */
function previousRelease(): string | null {
  const tags = spawnSync('git', ['tag', '--list', 'bearminion@*'], { cwd: repo, encoding: 'utf8' })
  const versions = (tags.stdout ?? '')
    .split('\n')
    .map((tag) => tag.trim().slice('bearminion@'.length))
    .filter((value) => /^\d+\.\d+\.\d+$/.test(value) && compare(value, version) <= 0)
  return versions.sort(compare).at(-1) ?? null
}

const previous = previousRelease()
// CI fetches the tags (ci.yml, `fetch-depth: 0`): there a missing tag is an error, not a quiet skip.
if (process.env.CI && !previous) throw new Error('No bearminion@x.y.z tag in this checkout: fetch the tags to run the upgrade test.')

let work = ''
let root = ''
/** The previous release's package, unpacked from npm. */
let released = ''

/** Points the site's `bearminion` at a package folder: the released one, or this branch's. */
function usePackage(dir: string) {
  const link = path.join(root, 'node_modules', 'bearminion')
  fs.rmSync(link, { recursive: true, force: true })
  fs.symlinkSync(dir, link, 'dir')
}

/** The site's built files, the hashes in asset names made plain, by path. */
function build(): Map<string, string> {
  fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true })
  execFileSync(process.execPath, [path.join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'], {
    cwd: root,
    stdio: 'pipe',
    env: productionEnv(),
  })
  const unhash = (text: string) => text.replace(/(_astro\/[\w-]+)\.[\w-]{8}\.(css|js)/g, '$1.$2')
  const found = new Map<string, string>()
  const dist = path.join(root, 'dist')
  for (const name of fs.readdirSync(dist, { recursive: true }).map(String)) {
    const full = path.join(dist, name)
    if (fs.statSync(full).isFile()) found.set(unhash(name), /\.(html|xml)$/.test(name) ? fs.readFileSync(full, 'utf8') : '')
  }
  return found
}

/** An address with its trailing slash dropped (not the root's), so `/blog/` and `/blog` compare equal. */
const unslash = (url: string) => url.replace(/^([^?#]*?[^/?#])\/(?=$|[?#])/, '$1')

/** What a reader gets from a page: its words, and where its links and `hreflang` alternates go. */
function reading(html: string) {
  const words = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const links = [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((match) => unslash(match[1] ?? ''))
  const alternates = [...html.matchAll(/<link[^>]*hreflang="([^"]+)"[^>]*href="([^"]+)"/g)].map(
    (match) => `${match[1]} ${unslash(match[2] ?? '')}`,
  )
  const canonical = unslash(/<link[^>]*rel="canonical"[^>]*href="([^"]+)"/.exec(html)?.[1] ?? '')
  return { words, links, alternates, canonical }
}

/** The addresses a sitemap lists. */
const sitemap = (xml: string) => [...xml.matchAll(/(?:<loc>([^<]+)<\/loc>|href="([^"]+)")/g)].map((m) => unslash(m[1] ?? m[2] ?? '')).sort()

const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })
const write = (file: string, data: unknown) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), `${JSON.stringify(data, null, 2)}\n`)
}

beforeAll(() => {
  if (!previous) return
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-release-upgrade-'))
  root = path.join(work, 'site')
  fs.mkdirSync(root)
  const tar = execFileSync('git', ['archive', '--format=tar', `bearminion@${previous}`, 'templates/default'], {
    cwd: repo,
    maxBuffer: 512 * 1024 * 1024,
  })
  execFileSync('tar', ['-x', '-C', root, '--strip-components=2'], { input: tar })

  // The starter's dependencies, but `bearminion` swapped between the release from npm and this branch. The release
  // is unpacked into a `node_modules` of its own beside the site, holding the dependencies this branch's package has.
  const link = (from: string, into: string) => {
    fs.mkdirSync(into, { recursive: true })
    for (const name of fs.readdirSync(from)) {
      if (name === 'bearminion' || name.startsWith('.') || fs.existsSync(path.join(into, name))) continue
      fs.symlinkSync(fs.realpathSync(path.join(from, name)), path.join(into, name), 'dir')
    }
  }
  link(path.join(starter, 'node_modules'), path.join(root, 'node_modules'))
  link(path.join(repo, 'packages/editor/node_modules'), path.join(work, 'node_modules'))
  link(path.join(starter, 'node_modules'), path.join(work, 'node_modules'))
  execFileSync('npm', ['pack', `bearminion@${previous}`, '--pack-destination', work, '--silent'], { cwd: work, stdio: 'pipe' })
  released = path.join(work, 'node_modules', 'bearminion')
  fs.mkdirSync(released)
  execFileSync('tar', ['-x', '-C', released, '--strip-components=1', '-f', path.join(work, `bearminion-${previous}.tgz`)])
  usePackage(released)

  // Set up with the release's own CLI, as a site of that release was.
  const cli = (...args: string[]) =>
    execFileSync(process.execPath, [path.join(released, 'dist', 'cli.js'), ...args, '--cwd', root, '--yes'], { stdio: 'pipe' })
  cli('add', 'blog')
  cli('add', 'taxonomy', 'categories', '--hierarchical', '--to', 'blog', '--archive', 'category')
  cli('add', 'locale', 'de')
  const blog = path.join(root, 'src/lib/types/blog.ts')
  fs.writeFileSync(blog, fs.readFileSync(blog, 'utf8').replace(/perPage: \d+/, 'perPage: 2'))

  write('content/taxonomies/categories/culture.json', { slug: 'culture', title: 'Culture', translation: 'culture' })
  write('content/taxonomies/categories/theatre.json', { slug: 'theatre', title: 'Theatre', parent: 'culture' })
  write('content/de/taxonomies/categories/kultur.json', { slug: 'kultur', title: 'Kultur', translation: 'culture' })
  const post = (slug: string, title: string, date: string, terms: string[], body: string) => ({
    slug,
    title,
    seo: seo(title),
    sections: [{ id: 'text', type: 'text', variant: 'left', tone: 'base', props: { body } }],
    fields: { date },
    terms: { categories: terms },
  })
  write(
    'content/blog/opening.json',
    post('opening', 'Opening', '2026-12-01', ['theatre'], 'See [the season](/blog) and [about us](/about).'),
  )
  write('content/blog/second.json', { ...post('second', 'Second', '2026-12-02', ['culture'], 'More.'), translation: 'second' })
  write('content/blog/third.json', post('third', 'Third', '2026-12-03', ['culture'], 'Last.'))
  write('content/de/blog/zweite.json', { ...post('zweite', 'Zweite', '2026-12-02', ['kultur'], 'Mehr.'), translation: 'second' })
  const home = JSON.parse(fs.readFileSync(path.join(root, 'content/de/pages/index.json'), 'utf8')) as Record<string, unknown>
  write('content/de/pages/index.json', { ...home, status: 'published' })
}, 240_000)

afterAll(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true })
})

describe.skipIf(!previous)(`npm update bearminion on a site made from ${previous ?? 'the previous release'}`, () => {
  it('publishes the same pages, words and links with this branch’s package', () => {
    const before = build()
    usePackage(path.join(repo, 'packages/editor'))
    const after = build()

    const pages = (built: Map<string, string>) => [...built.keys()].filter((name) => name.endsWith('.html')).sort()
    // The fixture reaches what the upgrade touches: entries, page 2 of the listing, a term's archive, a second language.
    expect(pages(before)).toEqual(
      expect.arrayContaining([
        'blog/opening/index.html',
        'blog/page/2/index.html',
        'blog/category/culture/index.html',
        'de/blog/category/kultur/index.html',
      ]),
    )
    expect(pages(after)).toEqual(pages(before))
    for (const name of pages(before)) {
      expect(reading(after.get(name) ?? ''), name).toEqual(reading(before.get(name) ?? ''))
    }
    for (const name of [...before.keys()].filter((file) => file.endsWith('.xml'))) {
      expect(sitemap(after.get(name) ?? ''), name).toEqual(sitemap(before.get(name) ?? ''))
    }
  }, 240_000)
})
