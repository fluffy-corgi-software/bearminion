import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { starter } from './dev-server'
import { productionEnv, withoutFooterBadge } from './site-copy'

/*
 * A site made from the 1.26.0 starter, upgraded: it builds the same pages before and after `add locale --files-only`
 * (its stylesheet gains the language switcher's rules, and keeps every rule its pages use),
 * and after `add locale de` and a published German home page it builds /de too. Needs the git tag of that release.
 */

const repo = path.resolve(import.meta.dirname, '../..')
const TAG = 'bearminion@1.26.0'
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

function files(dir: string): Record<string, string> {
  const found: Record<string, string> = {}
  const walk = (at: string) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name)
      if (entry.isDirectory()) walk(full)
      else found[path.relative(dir, full)] = fs.readFileSync(full, 'base64')
    }
  }
  walk(dir)
  return found
}

/**
 * The build with hashed asset names made plain (`Base.CLnW4ZDA.css` is `Base.css`), in the file names and in the pages
 * that link them: a stylesheet that gains rules gets a new name, and every page with it.
 */
function plain(dir: string): Record<string, string> {
  const unhash = (text: string) => text.replace(/(_astro\/[\w-]+)\.[\w-]{8}\.(css|js)/g, '$1.$2')
  return Object.fromEntries(
    Object.entries(files(dir)).map(([name, base64]) => {
      const text = Buffer.from(base64, 'base64').toString('utf8')
      return [unhash(name), /\.(html|css|js|xml|txt)$/.test(name) ? unhash(text) : base64]
    }),
  )
}

/** The rules of a minified stylesheet, one per closing brace. */
const rules = (css: string) => new Set(css.split('}').map((rule) => rule.trim()))

/**
 * Each declaration of a stylesheet under its selector, `.ring-line{box-shadow:…`: Tailwind may write one selector's
 * declarations as one rule or split over two, depending on the other utilities in use, so rules are compared by these.
 */
const declarations = (css: string): Set<string> =>
  new Set(
    [...rules(css)].flatMap((rule) => {
      const at = rule.indexOf('{')
      if (at === -1) return []
      const selector = rule.slice(0, at)
      return rule
        .slice(at + 1)
        .split(';')
        .filter((declaration) => declaration !== '')
        .map((declaration) => `${selector}{${declaration}`)
    }),
  )

/** Every class the built pages use. */
function usedClasses(build: Record<string, string>): Set<string> {
  const used = new Set<string>()
  for (const [name, text] of Object.entries(build)) {
    if (!name.endsWith('.html')) continue
    for (const match of text.matchAll(/\bclass="([^"]*)"/g)) for (const token of match[1]?.split(/\s+/) ?? []) used.add(token)
  }
  return used
}

/** The classes a rule's selector names, unescaped: `.hover\\:text-accent:hover` names `hover:text-accent`. */
function selectorClasses(rule: string): string[] {
  const selector = rule.split('{')[0] ?? ''
  return [...selector.matchAll(/\.((?:\\.|[\w-])+)/g)].map((match) => (match[1] ?? '').replace(/\\(.)/g, '$1'))
}

/**
 * Whether a rule of the old stylesheet may be gone after the upgrade: it styles nothing the site's pages use. The
 * listing's and page numbers' looks changed in 1.28, and a 1.26.0 site has no listing, so their old rules styled
 * nothing. Tailwind's own registrations (`@layer properties`, `@property`) follow the utilities in use.
 */
function unused(rule: string, used: ReadonlySet<string>): boolean {
  if (rule.startsWith('@layer properties') || rule.startsWith('@property')) return true
  const classes = selectorClasses(rule)
  return classes.length > 0 && classes.every((name) => !used.has(name))
}

const bearminion = (...args: string[]) => execFileSync(process.execPath, [cli, ...args, '--cwd', root], { encoding: 'utf8' })

beforeAll(() => {
  if (!tagged) return
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-upgrade-'))
  const tar = execFileSync('git', ['archive', '--format=tar', TAG, 'templates/default'], { cwd: repo, maxBuffer: 512 * 1024 * 1024 })
  execFileSync('tar', ['-x', '-C', root, '--strip-components=2'], { input: tar })
  // The site runs the bearminion of this branch, as after `npm update bearminion`.
  fs.symlinkSync(path.join(starter, 'node_modules'), path.join(root, 'node_modules'), 'dir')
})

afterAll(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true })
})

describe.skipIf(!tagged)('upgrading a 1.26.0 site to locales', () => {
  it('builds the same pages before and after the files are updated', () => {
    const before = build()
    const added = bearminion('add', 'locale', '--files-only', '--yes')
    expect(added).toContain('Wrote')
    const after = build()
    const [old, updated] = [plain(before), plain(after)]
    expect(Object.keys(updated).sort()).toEqual(Object.keys(old).sort())
    const used = usedClasses(old)
    for (const [name, content] of Object.entries(old)) {
      if (!name.endsWith('.css')) {
        // The changes the updated files make on purpose: the footer badge shows in every layout (undone before comparing),
        // and the not-found page's canonical URL loses the slash, since the page is `404.html` and `/404/` is not an
        // address on the site.
        expect(withoutFooterBadge(updated[name] ?? ''), name).toBe(
          name === '404.html' ? content.replaceAll('example.com/404/"', 'example.com/404"') : content,
        )
        continue
      }
      // The language switcher's utilities are new rules; every rule that styles the site's pages is still there, unchanged.
      const kept = declarations(updated[name] ?? '')
      expect(
        [...declarations(content)].filter((declaration) => !kept.has(declaration) && !unused(declaration, used)),
        name,
      ).toEqual([])
    }
  }, 240_000)

  it('builds the new language once its home page is published', () => {
    expect(bearminion('add', 'locale', 'de', '--yes')).toContain('Adding Deutsch (de, German)')
    const draft = build()
    // The home page starts as a draft, so nothing of the language is published yet.
    expect(fs.existsSync(path.join(draft, 'de'))).toBe(false)
    const home = path.join(root, 'content/de/pages/index.json')
    const { status: _status, ...published } = JSON.parse(fs.readFileSync(home, 'utf8')) as Record<string, unknown>
    fs.writeFileSync(home, `${JSON.stringify(published, null, 2)}\n`)
    const live = build()
    expect(fs.readFileSync(path.join(live, 'de/index.html'), 'utf8')).toContain('<html lang="de"')
    expect(fs.readFileSync(path.join(live, 'index.html'), 'utf8')).toContain('hreflang="de"')
    expect(fs.readFileSync(path.join(live, 'index.html'), 'utf8')).not.toContain('data-language-switcher')
  }, 240_000)
})
