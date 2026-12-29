import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { starter } from './dev-server'
import { productionEnv } from './site-copy'

/*
 * A site made from the 1.31.0 starter, with a page that holds every section in every layout and every value of every
 * option, as that release saved them. After `add` brings all the sections to this release, the page still builds and
 * draws them all: a section that drops an option must keep reading files that have it. Needs the git tag of that release.
 */

const repo = path.resolve(import.meta.dirname, '../..')
const TAG = 'bearminion@1.31.0'
const tagged = spawnSync('git', ['rev-parse', '--verify', '--quiet', TAG], { cwd: repo }).status === 0
// CI fetches the tags (ci.yml, `fetch-depth: 0`): there a missing tag is an error, not a quiet skip.
if (process.env.CI && !tagged) throw new Error(`${TAG} is not in this checkout: fetch the tags to run the upgrade test.`)
const cli = path.join(repo, 'packages/editor/dist/cli.js')
let root = ''

const build = () =>
  execFileSync(process.execPath, [path.join(root, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build'], {
    cwd: root,
    stdio: 'pipe',
    env: productionEnv(),
  })

interface Definition {
  variants: string[]
  defaults: Record<string, unknown>
  options: Array<{ name: string; type: string; choices?: string[] }>
}

interface OldRelease {
  /** The content format its editor saved pages in. */
  schemaVersion: number
  definitions: Record<string, Definition>
}

/** The old release's own definitions, read by building a page that prints them. */
function oldRelease(): OldRelease {
  const page = path.join(root, 'src/pages/definitions.json.ts')
  fs.writeFileSync(
    page,
    `import { sectionDefinitions } from '../components/sections/definitions'
import { contentModel } from '../lib/content-model'
const pick = ({ variants, defaults, options }) => ({ variants, defaults, options })
const definitions = Object.fromEntries(Object.entries(sectionDefinitions).map(([type, d]) => [type, pick(d)]))
export const GET = () => new Response(JSON.stringify({ schemaVersion: contentModel.schemaVersion, definitions }))
`,
  )
  build()
  fs.rmSync(page)
  return JSON.parse(fs.readFileSync(path.join(root, 'dist/definitions.json'), 'utf8')) as OldRelease
}

/** The sections the page draws, by id. One with nothing to show, such as a Media with no video, draws nothing. */
const drawn = () =>
  [...fs.readFileSync(path.join(root, 'dist/every/index.html'), 'utf8').matchAll(/data-section-id="(s\d+)"/g)].map((match) => match[1])

const SECTION_LEVEL = ['variant', 'tone', 'motion']

function everySection(definitions: Record<string, Definition>) {
  const sections: Array<Record<string, unknown>> = []
  const add = (type: string, variant: string | undefined, props: Record<string, unknown>) =>
    sections.push({ id: `s${sections.length}`, type, variant, tone: 'base', props })
  for (const [type, { variants, defaults, options }] of Object.entries(definitions)) {
    for (const variant of variants) add(type, variant, defaults)
    for (const option of options.filter(({ name }) => !SECTION_LEVEL.includes(name))) {
      const values = option.type === 'boolean' ? [true, false] : (option.choices ?? [])
      for (const value of values) add(type, variants[0], { ...defaults, [option.name]: value })
    }
  }
  return sections
}

beforeAll(() => {
  if (!tagged) return
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-sections-upgrade-'))
  const tar = execFileSync('git', ['archive', '--format=tar', TAG, 'templates/default'], { cwd: repo, maxBuffer: 512 * 1024 * 1024 })
  execFileSync('tar', ['-x', '-C', root, '--strip-components=2'], { input: tar })
  // The site runs the bearminion of this branch, as after `npm update bearminion`.
  fs.symlinkSync(path.join(starter, 'node_modules'), path.join(root, 'node_modules'), 'dir')
})

afterAll(() => {
  if (root) fs.rmSync(root, { recursive: true, force: true })
})

describe.skipIf(!tagged)('upgrading the sections of a 1.31.0 site', () => {
  it('still builds every layout and option value that release saved', () => {
    const { schemaVersion, definitions } = oldRelease()
    expect(schemaVersion).toBeGreaterThan(1)
    const sections = everySection(definitions)
    const page = { schemaVersion, slug: 'every', title: 'Every', seo: { title: 'Every', description: 'Every section' }, sections }
    fs.writeFileSync(path.join(root, 'content/pages/every.json'), JSON.stringify(page))
    build()
    const before = drawn()
    expect(before.length).toBeGreaterThan(50)

    const dirs = fs
      .readdirSync(path.join(root, 'src/components/sections'), { withFileTypes: true })
      .flatMap((entry) => (entry.isDirectory() ? [entry.name] : []))
    // Whether a section changed since then depends on the release, so what the command writes is not checked.
    execFileSync(process.execPath, [cli, 'add', ...dirs, '--yes', '--cwd', root], { stdio: 'pipe' })
    build()
    expect(drawn()).toEqual(before)
  }, 300_000)
})
