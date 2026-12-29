import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { starter } from './dev-server'
import { productionEnv } from './site-copy'

/*
 * A site made from the 1.30.1 starter, brought up to this branch with the commands `status` prints and nothing copied by
 * hand: it then builds the pages the current starter builds from the same content. One starter file is edited first, and
 * must come through untouched. The stylesheet is an older one still, as updates leave it alone until `--styles` asks for
 * the release's. Needs the git tags of both releases.
 */

const repo = path.resolve(import.meta.dirname, '../..')
const TAG = 'bearminion@1.30.1'
const tagged = spawnSync('git', ['rev-parse', '--verify', '--quiet', TAG], { cwd: repo }).status === 0
// CI fetches the tags (ci.yml, `fetch-depth: 0`): there a missing tag is an error, not a quiet skip.
if (process.env.CI && !tagged) throw new Error(`${TAG} is not in this checkout: fetch the tags to run the upgrade test.`)
const cli = path.join(repo, 'packages/editor/dist/cli.js')
/** A file 1.31 left as it was, so an edit to it is the site's alone. */
const EDITED = 'src/components/organisms/Pagination.astro'
const LOOK = 'src/styles/global.css'
/** The last release whose stylesheet differs from the one 1.30.1 had. */
const OLDER_LOOK = 'bearminion@1.6.0'
let work = ''
let site = ''
let fresh = ''

const bearminion = (...args: string[]) => execFileSync(process.execPath, [cli, ...args, '--cwd', site], { encoding: 'utf8' })

/** The pages of a production build, asset hashes made plain. */
function build(root: string): Map<string, string> {
  fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true })
  execFileSync(process.execPath, [path.join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'], {
    cwd: root,
    stdio: 'pipe',
    env: productionEnv(),
  })
  const dist = path.join(root, 'dist')
  const pages = new Map<string, string>()
  for (const name of fs.readdirSync(dist, { recursive: true }).map(String))
    if (/\.(html|xml|txt)$/.test(name))
      pages.set(name, fs.readFileSync(path.join(dist, name), 'utf8').replace(/(_astro\/[\w-]+)\.[\w-]{8}\./g, '$1.'))
  return pages
}

beforeAll(() => {
  if (!tagged) return
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-site-files-'))
  site = path.join(work, 'site')
  fresh = path.join(work, 'fresh')
  fs.mkdirSync(site)
  const tar = execFileSync('git', ['archive', '--format=tar', TAG, 'templates/default'], { cwd: repo, maxBuffer: 512 * 1024 * 1024 })
  execFileSync('tar', ['-x', '-C', site, '--strip-components=2'], { input: tar })
  fs.cpSync(starter, fresh, { recursive: true, filter: (source) => !/[/\\](node_modules|dist|\.astro|\.editor)$/.test(source) })
  // The same words on both, so a page can differ only by the files that draw it.
  for (const name of ['content', 'src/assets/uploads']) {
    fs.rmSync(path.join(fresh, name), { recursive: true, force: true })
    fs.cpSync(path.join(site, name), path.join(fresh, name), { recursive: true })
  }
  for (const root of [site, fresh]) fs.symlinkSync(path.join(starter, 'node_modules'), path.join(root, 'node_modules'), 'dir')
  // The lock a site made with that release's CLI has.
  const history = JSON.parse(fs.readFileSync(path.join(repo, 'packages/editor/registry-history.json'), 'utf8')) as Record<
    string,
    Record<string, string>
  >
  const files = Object.fromEntries(Object.entries(history['1.30.1'] ?? {}).map(([file, hash]) => [file, { version: '1.30.1', hash }]))
  fs.writeFileSync(path.join(site, 'bearminion.lock.json'), JSON.stringify({ schemaVersion: 1, template: 'default', files }))
  fs.appendFileSync(path.join(site, EDITED), '<!-- mine -->\n')
  fs.writeFileSync(path.join(site, LOOK), execFileSync('git', ['show', `${OLDER_LOOK}:templates/default/${LOOK}`], { cwd: repo }))
}, 120_000)

afterAll(() => {
  if (work) fs.rmSync(work, { recursive: true, force: true })
})

describe.skipIf(!tagged)('upgrading a 1.30.1 site with status and add site-files', () => {
  it('names the starter files that changed, and brings them over without touching an edited one', () => {
    const before = bearminion('status')
    expect(before).toContain('src/components/organisms/EntryHeader.astro: outdated')
    expect(before).toContain('src/components/organisms/Footer.astro: outdated')
    expect(before).toContain(`${EDITED}: edited`)
    // What `status` prints, run as printed.
    const commands = [...before.matchAll(/npx bearminion (add .+)$/gm)].map((match) => (match[1] ?? '').split(' '))
    expect(commands.map((command) => command.join(' '))).toEqual(expect.arrayContaining(['add site-files', 'add site-files --styles']))
    const older = fs.readFileSync(path.join(site, LOOK), 'utf8')
    for (const command of commands) {
      bearminion(...command, '--yes')
      if (!command.includes('--styles')) expect(fs.readFileSync(path.join(site, LOOK), 'utf8'), command.join(' ')).toBe(older)
    }
    const after = bearminion('status')
    expect(after).toContain('Nothing to update.')
    expect(after).not.toMatch(/: (outdated|missing|conflict|differs)/)
    expect(fs.readFileSync(path.join(site, EDITED), 'utf8')).toMatch(/<!-- mine -->\n$/)
  })

  it('then builds the pages a new starter builds', () => {
    const [upgraded, current] = [build(site), build(fresh)]
    expect([...upgraded.keys()].sort()).toEqual([...current.keys()].sort())
    for (const [name, text] of current) expect(upgraded.get(name), name).toBe(text)
  }, 300_000)
})
