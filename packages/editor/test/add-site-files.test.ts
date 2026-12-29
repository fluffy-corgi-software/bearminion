import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readLock } from '../src/add/lock.js'
import { LOOK_FILE } from '../src/add/plan.js'
import { run } from '../src/command.js'
import { readRegistry, writeRegistry } from '../src/registry/build.js'
import { hashContent } from '../src/registry/hash.js'
import { siteGroup } from '../src/registry/site-group.js'

/*
 * `bearminion add site-files` and what `status` says about the same files, on a small template: a layout that imports
 * the header and footer, a route nothing imports, and the site's own content model.
 */

const temporary: string[] = []
const folder = (label: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `bearminion-${label}-`))
  temporary.push(dir)
  return dir
}
const write = (root: string, file: string, content: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), content)
}
const read = (root: string, file: string) => fs.readFileSync(path.join(root, file), 'utf8')
const exists = (root: string, file: string) => fs.existsSync(path.join(root, file))
afterEach(() => {
  for (const dir of temporary.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const BASE = 'src/layouts/Base.astro'
const HEADER = 'src/components/organisms/Header.astro'
const FOOTER = 'src/components/organisms/Footer.astro'
const SWITCHER = 'src/components/organisms/LanguageSwitcher.astro'
const ROBOTS = 'src/pages/robots.txt.ts'
const MODEL = 'src/lib/content-model.ts'

const OLD: Record<string, string> = {
  [BASE]:
    "---\nimport Header from '../components/organisms/Header.astro'\nimport Footer from '../components/organisms/Footer.astro'\n---\n",
  [HEADER]: '<header>old</header>\n',
  [FOOTER]: '<footer>old</footer>\n',
  [ROBOTS]: 'export const GET = 1\n',
  [MODEL]: 'export const model = 1\n',
}
const NEW: Record<string, string> = {
  ...OLD,
  [HEADER]: "---\nimport LanguageSwitcher from './LanguageSwitcher.astro'\nimport { clsx } from 'clsx'\n---\n<header>new</header>\n",
  [FOOTER]: '<footer>new</footer>\n',
  [SWITCHER]: '<nav></nav>\n',
  [MODEL]: 'export const model = 2\n',
}

/** A built registry of `files` as release 1.32.0, with `history` as the hashes of 1.31.0. */
function registryOf(files: Record<string, string>, history: Record<string, string> = {}): string {
  const template = folder('template')
  write(template, 'package.json', JSON.stringify({ dependencies: { astro: '^7.0.0', clsx: '^2.0.0' } }))
  write(template, 'src/components/sections/hero/definition.ts', "export const hero = {\n  label: 'Hero',\n  description: 'The top.',\n}\n")
  write(template, 'src/components/sections/hero/Hero.astro', '<h1></h1>\n')
  for (const [file, text] of Object.entries(files)) write(template, file, text)
  const hashes = Object.fromEntries(Object.entries(history).map(([file, text]) => [file, hashContent(file, text)]))
  const registry = readRegistry({
    templateDir: template,
    version: '1.32.0',
    history: { '1.31.0': hashes },
    groups: { site: siteGroup(template) },
  })
  const dir = folder('registry')
  writeRegistry(registry, template, dir)
  return dir
}

function siteOf(files: Record<string, string>): string {
  const root = folder('site')
  write(root, 'package.json', JSON.stringify({ dependencies: { astro: '^7.0.0' } }))
  for (const [file, text] of Object.entries(files)) write(root, file, text)
  return root
}

async function exec(root: string, registryDir: string, ...argv: string[]) {
  const out: string[] = []
  const code = await run([...argv, '--cwd', root], { log: (line) => out.push(line), registryDir })
  return { code, text: out.join('\n') }
}

describe('bearminion add site-files', () => {
  it('brings an untouched site up to the release, new files it needs included, and never its own files', async () => {
    const registry = registryOf(NEW, OLD)
    const site = siteOf(OLD)
    const status = await exec(site, registry, 'status')
    expect(status.text).toContain(`${FOOTER}: outdated`)
    expect(status.text).toContain(`${SWITCHER}: missing`)
    expect(status.text).toContain('Bring the site files up to date: npx bearminion add site-files')

    const added = await exec(site, registry, 'add', 'site-files', '--yes')
    expect(added.code).toBe(0)
    for (const file of [BASE, HEADER, FOOTER, SWITCHER]) expect(read(site, file), file).toBe(NEW[file])
    expect(read(site, MODEL)).toBe(OLD[MODEL])
    expect(added.text).toContain('npm install clsx')
    expect(Object.keys(readLock(site, 'default').files).sort()).toEqual([BASE, FOOTER, HEADER, SWITCHER, ROBOTS].sort())

    const after = await exec(site, registry, 'status')
    expect(after.text).toContain('Nothing to update.')
    expect((await exec(site, registry, 'add', 'site-files', '--yes')).text).toContain('Nothing to write.')
  })

  it('does not bring back a file the site removed, and does not nag about it', async () => {
    const registry = registryOf(NEW, OLD)
    const { [ROBOTS]: _removed, ...rest } = OLD
    const site = siteOf(rest)
    expect((await exec(site, registry, 'status')).text).not.toContain(ROBOTS)
    await exec(site, registry, 'add', 'site-files', '--yes')
    expect(exists(site, ROBOTS)).toBe(false)
  })

  it('leaves a file you changed alone when the release has nothing newer for it', async () => {
    const first = registryOf(OLD)
    const site = siteOf(OLD)
    await exec(site, first, 'add', 'site-files', '--yes')
    // The first run found every file current and wrote no lock, as `add <section>` does; a new site ships with one.
    write(
      site,
      'bearminion.lock.json',
      JSON.stringify({
        schemaVersion: 1,
        template: 'default',
        files: Object.fromEntries(Object.entries(OLD).map(([file, text]) => [file, { version: '1.31.0', hash: hashContent(file, text) }])),
      }),
    )
    write(site, BASE, `${OLD[BASE]}<!-- mine -->\n`)
    const registry = registryOf(NEW, OLD)
    const { code, text } = await exec(site, registry, 'add', 'site-files', '--yes')
    expect(code).toBe(0)
    expect(text).toMatch(new RegExp(`keep\\s+${BASE.replaceAll('.', '\\.')}`))
    expect(read(site, BASE)).toContain('<!-- mine -->')
    expect(read(site, FOOTER)).toBe(NEW[FOOTER])
    // Not even --overwrite: there is nothing newer to take.
    await exec(site, registry, 'add', 'site-files', '--yes', '--overwrite')
    expect(read(site, BASE)).toContain('<!-- mine -->')
  })

  it('stops on a file you and the release both changed, before writing anything', async () => {
    const registry = registryOf(NEW, OLD)
    const site = siteOf({ ...OLD, [HEADER]: '<header>mine</header>\n' })
    const stopped = await exec(site, registry, 'add', 'site-files', '--yes', '--diff')
    expect(stopped.code).toBe(1)
    expect(stopped.text).toContain(HEADER)
    expect(stopped.text).toContain('-<header>mine</header>')
    expect(stopped.text).toContain('Nothing was written.')
    expect(read(site, FOOTER)).toBe(OLD[FOOTER])
    expect(exists(site, 'bearminion.lock.json')).toBe(false)
    expect((await exec(site, registry, 'status')).text).toContain('npx bearminion add site-files --skip-changed')
  })

  it('updates the rest with --skip-changed, and goes on reporting the skipped file', async () => {
    const registry = registryOf(NEW, OLD)
    const site = siteOf({ ...OLD, [HEADER]: '<header>mine</header>\n' })
    const { code, text } = await exec(site, registry, 'add', 'site-files', '--yes', '--skip-changed')
    expect(code).toBe(0)
    expect(text).toContain(`Still to merge by hand: ${HEADER}`)
    expect(read(site, HEADER)).toBe('<header>mine</header>\n')
    expect(read(site, FOOTER)).toBe(NEW[FOOTER])
    expect(readLock(site, 'default').files[HEADER]).toBeUndefined()
    const status = await exec(site, registry, 'status')
    expect(status.text).toContain(`${HEADER}: differs`)
    expect(status.text).toContain('--diff --dry-run')
  })

  it('replaces it with --overwrite, and refuses both options together', async () => {
    const registry = registryOf(NEW, OLD)
    const site = siteOf({ ...OLD, [HEADER]: '<header>mine</header>\n' })
    expect((await exec(site, registry, 'add', 'site-files', '--yes', '--overwrite', '--skip-changed')).code).toBe(2)
    expect((await exec(site, registry, 'add', 'site-files', '--yes', '--overwrite')).code).toBe(0)
    expect(read(site, HEADER)).toBe(NEW[HEADER])
  })

  it('writes nothing with --dry-run, does not write unasked, and reports JSON', async () => {
    const registry = registryOf(NEW, OLD)
    const site = siteOf(OLD)
    const dry = JSON.parse((await exec(site, registry, 'add', 'site-files', '--dry-run', '--json')).text)
    expect(dry).toMatchObject({ ok: true, version: '1.32.0', dryRun: true, written: [], npm: { clsx: '^2.0.0' } })
    expect(dry.files).toContainEqual({ path: FOOTER, state: 'outdated', action: 'update' })
    expect((await exec(site, registry, 'add', 'site-files')).code).toBe(1)
    expect((await exec(site, registry, 'add', 'site-files', 'footer', '--yes')).code).toBe(2)
    expect(read(site, FOOTER)).toBe(OLD[FOOTER])
  })
})

describe('a section on an earlier release', () => {
  const DEFINITION = 'src/components/sections/hero/definition.ts'
  const HERO = 'src/components/sections/hero/Hero.astro'
  const TITLE = 'src/components/atoms/Title.astro'
  const hero = (tag: string) => `---\nimport Title from '../../atoms/Title.astro'\n---\n<${tag}><Title /></${tag}>\n`
  const before: Record<string, string> = { ...OLD, [TITLE]: '<b>old</b>\n', [HERO]: hero('div') }
  const after: Record<string, string> = { ...NEW, [TITLE]: '<b>new</b>\n', [HERO]: hero('section') }
  /** A site with the Hero section, whose definition is this release's. */
  const siteWith = (registry: string, files: Record<string, string>) =>
    siteOf({ ...files, [DEFINITION]: read(registry, `files/${DEFINITION}`) })

  it('is named when shared files change under it, with the command that updates it', async () => {
    const registry = registryOf(after, before)
    const site = siteWith(registry, before)
    const { code, text } = await exec(site, registry, 'add', 'site-files', '--yes')
    expect(code, text).toBe(0)
    expect(text).toContain('Sections from an earlier release: hero.')
    expect(text).toMatch(/npx bearminion add hero$/m)
    expect(read(site, TITLE)).toBe(after[TITLE])
    expect(read(site, HERO)).toBe(before[HERO])
    // Nothing is replaced under it the second time, so there is nothing to say.
    expect((await exec(site, registry, 'add', 'site-files', '--yes')).text).not.toContain('Sections from an earlier release')
  })

  it('is not named when it is this release’s, or when nothing it uses changes', async () => {
    const registry = registryOf(after, before)
    for (const file of [HERO, TITLE]) {
      const site = siteWith(registry, { ...before, [file]: after[file] ?? '' })
      const report = JSON.parse((await exec(site, registry, 'add', 'site-files', '--dry-run', '--json')).text)
      expect(report.files).toContainEqual({ path: FOOTER, state: 'outdated', action: 'update' })
      expect(report.olderSections).toEqual([])
    }
  })

  it('is named when --styles takes the stylesheet that draws it', async () => {
    const registry = registryOf({ ...after, [LOOK_FILE]: 'a {}\n' }, { ...before, [LOOK_FILE]: 'b {}\n' })
    const site = siteWith(registry, { ...before, [TITLE]: after[TITLE] ?? '', [LOOK_FILE]: 'b {}\n' })
    expect((await exec(site, registry, 'add', 'site-files', '--dry-run')).text).not.toContain('Sections from an earlier release')
    const styled = await exec(site, registry, 'add', 'site-files', '--styles', '--dry-run')
    expect(styled.text).toContain('Sections from an earlier release: hero.')
  })
})

describe('the stylesheet, which sets the look of the site', () => {
  const [earlier, mine, release] = [':root { --radius: 1rem }\n', ':root { --radius: 2px }\n', ':root { --radius: 0 }\n']
  const registryWithLook = () => registryOf({ ...NEW, [LOOK_FILE]: release }, { ...OLD, [LOOK_FILE]: earlier })
  /** The commands `status` prints, as a person would paste them. */
  const commands = (text: string) => [...text.matchAll(/npx bearminion (add .+)$/gm)].map((match) => match[1] ?? '')

  it('stays when nobody touched it, and --styles takes this release’s', async () => {
    const registry = registryWithLook()
    const site = siteOf({ ...OLD, [LOOK_FILE]: earlier })
    expect(JSON.parse((await exec(site, registry, 'status', '--json')).text).siteFiles).toEqual({
      update: true,
      blocked: [],
      styles: 'outdated',
    })
    const { code, text } = await exec(site, registry, 'add', 'site-files', '--yes')
    expect(code, text).toBe(0)
    expect(text).toContain(`keep      ${LOOK_FILE}`)
    expect(text).toContain("sets your site's look")
    expect(read(site, LOOK_FILE)).toBe(earlier)
    expect(read(site, FOOTER)).toBe(NEW[FOOTER])
    // The lock must not say the site has this release's stylesheet.
    expect(readLock(site, 'default').files).not.toHaveProperty([LOOK_FILE])

    // `status` offers the one command that changes something, and not the one that does not.
    const status = await exec(site, registry, 'status')
    expect(status.text).toContain(`${LOOK_FILE}: outdated`)
    expect(commands(status.text)).toEqual(['add site-files --styles'])
    expect((await exec(site, registry, 'add', 'site-files', '--yes')).text).toContain('Nothing to write.')

    expect((await exec(site, registry, 'add', 'site-files', '--styles', '--yes')).code).toBe(0)
    expect(read(site, LOOK_FILE)).toBe(release)
    expect(readLock(site, 'default').files).toHaveProperty([LOOK_FILE])
    expect((await exec(site, registry, 'status')).text).toContain('Nothing to update.')
  })

  it('stays when you changed it, without stopping the others, and --styles stops on it', async () => {
    const registry = registryWithLook()
    const site = siteOf({ ...OLD, [LOOK_FILE]: mine })
    const status = await exec(site, registry, 'status')
    expect(status.text).toContain(`${LOOK_FILE}: differs`)
    expect(commands(status.text)).toEqual(['add site-files', 'add site-files --diff --dry-run'])

    const stopped = await exec(site, registry, 'add', 'site-files', '--styles', '--yes')
    expect(stopped.code).toBe(1)
    expect(stopped.text).toContain(`conflict  ${LOOK_FILE}`)
    expect(read(site, FOOTER)).toBe(OLD[FOOTER])

    expect((await exec(site, registry, 'add', 'site-files', '--yes')).code).toBe(0)
    expect(read(site, FOOTER)).toBe(NEW[FOOTER])
    expect(read(site, LOOK_FILE)).toBe(mine)
    const compared = await exec(site, registry, 'add', 'site-files', '--diff', '--dry-run')
    expect(compared.text).toContain('-:root { --radius: 2px }')
    expect(compared.text).toContain('+:root { --radius: 0 }')

    expect((await exec(site, registry, 'add', 'site-files', '--overwrite', '--yes')).code).toBe(0)
    expect(read(site, LOOK_FILE)).toBe(release)
  })

  it('says nothing about edits of yours when the release has nothing newer', async () => {
    const registry = registryOf({ ...NEW, [LOOK_FILE]: release }, OLD)
    const site = siteOf({ ...NEW, [LOOK_FILE]: mine })
    write(
      site,
      'bearminion.lock.json',
      JSON.stringify({
        schemaVersion: 1,
        template: 'default',
        files: { [LOOK_FILE]: { version: '1.31.0', hash: hashContent(LOOK_FILE, release) } },
      }),
    )
    const added = await exec(site, registry, 'add', 'site-files', '--styles', '--yes')
    expect(added.text).toContain('Nothing to write.')
    expect(added.text).not.toContain("sets your site's look")
    expect(read(site, LOOK_FILE)).toBe(mine)
    const status = await exec(site, registry, 'status')
    expect(commands(status.text)).toEqual([])
    expect(status.text).toContain('Nothing to update.')
  })

  it('is offered by a command that runs, also when another file of yours stops the plain one', async () => {
    const registry = registryWithLook()
    const site = siteOf({ ...OLD, [LOOK_FILE]: earlier, [HEADER]: '<header>mine</header>\n' })
    const printed = commands((await exec(site, registry, 'status')).text)
    expect(printed).toEqual(['add site-files --skip-changed', 'add site-files --diff --dry-run', 'add site-files --styles --skip-changed'])
    for (const command of printed) expect((await exec(site, registry, ...command.split(' '), '--yes')).code, command).not.toBe(2)
    expect(read(site, LOOK_FILE)).toBe(release)
    expect(read(site, HEADER)).toBe('<header>mine</header>\n')
  })
})

describe('status', () => {
  it('gives the groups in JSON with the states sections have', async () => {
    const registry = registryOf(NEW, OLD)
    const site = siteOf({ ...OLD, [HEADER]: '<header>mine</header>\n' })
    const status = JSON.parse((await exec(site, registry, 'status', '--json')).text)
    expect(status.groups).toEqual([{ name: 'site', label: 'Site files', counts: { current: 2, outdated: 1, differs: 1, missing: 1 } }])
    expect(status.siteFiles).toEqual({ update: true, blocked: [HEADER] })
    expect(status.files.find((file: { path: string }) => file.path === FOOTER)).toEqual({
      path: FOOTER,
      state: 'outdated',
      sections: [],
      groups: ['site'],
    })
  })
})
