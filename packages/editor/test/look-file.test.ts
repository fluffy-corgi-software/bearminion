import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LOOK_FILE } from '../src/add/plan.js'
import { run } from '../src/command.js'
import { readRegistry, writeRegistry } from '../src/registry/build.js'
import { hashContent } from '../src/registry/hash.js'
import { groupsOf } from '../src/registry/site-group.js'

/*
 * One rule for every `add` command: the site's src/styles/global.css stays as it is, edited or not, until the person asks
 * for this release's with --styles or --overwrite. Run on a copy of the real starter with the real registry.
 */

const template = path.resolve(import.meta.dirname, '../../../templates/default')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bearminion-look-'))
const registryDir = path.join(work, 'registry')
const EARLIER = '/* An earlier release drew the site like this. */\n'
const MINE = '/* The site’s own palette. */\n'

/** Every way to call `add` that writes files, in an order one site can go through. */
const COMMANDS = [
  'add hero faq gallery cta',
  'add form resend --host vercel',
  'add type --files-only',
  'add type news --field date:date',
  'add blog',
  'add taxonomy --files-only',
  'add taxonomy tags --to blog',
  'add locale --files-only',
  'add locale de',
  'add hosted',
  'add redirects',
  'add site-files',
  'add site-files --skip-changed',
]

async function exec(...argv: string[]) {
  const out: string[] = []
  const code = await run(argv, { log: (line) => out.push(line), registryDir })
  return { code, text: out.join('\n') }
}

beforeAll(() => {
  const history = { '0.0.1': { [LOOK_FILE]: hashContent(LOOK_FILE, EARLIER) } }
  writeRegistry(readRegistry({ templateDir: template, version: '9.9.9', history, groups: groupsOf(template) }), template, registryDir)
})
afterAll(() => fs.rmSync(work, { recursive: true, force: true }))

describe('the stylesheet of a site', () => {
  it.each([
    ['an earlier release’s', EARLIER],
    ['the owner’s', MINE],
  ])('is left alone by every command when it is %s', async (label, look) => {
    const site = path.join(work, label)
    for (const name of ['src', 'content', 'package.json', 'astro.config.ts'])
      fs.cpSync(path.join(template, name), path.join(site, name), { recursive: true })
    fs.writeFileSync(path.join(site, LOOK_FILE), look)
    // A site made before form handlers, the hosted editor, locales and content types: they have files to write.
    for (const name of ['src/i18n', 'src/lib/i18n.ts', 'src/lib/editing.ts', 'src/components/organisms/EntryList.astro'])
      fs.rmSync(path.join(site, name), { recursive: true })

    for (const command of COMMANDS) {
      const { code, text } = await exec(...command.split(' '), '--yes', '--cwd', site)
      expect(code, `${command}\n${text}`).toBe(0)
      expect(fs.readFileSync(path.join(site, LOOK_FILE), 'utf8'), command).toBe(look)
    }
    // Nor does `status` call a feature out of date for it.
    const status = JSON.parse((await exec('status', '--json', '--cwd', site)).text) as { groups: { name: string; counts: object }[] }
    const behind = status.groups.filter((group) => Object.keys(group.counts).join() !== 'current').map((group) => group.name)
    expect(behind).toEqual(['site'])

    expect((await exec('add', 'site-files', '--overwrite', '--yes', '--cwd', site)).code).toBe(0)
    expect(fs.readFileSync(path.join(site, LOOK_FILE), 'utf8')).toBe(fs.readFileSync(path.join(template, LOOK_FILE), 'utf8'))
  })

  it('is checked against every command that adds something', async () => {
    const { text } = await exec('--help')
    const documented = [...text.matchAll(/^ {2}npx bearminion add ([a-z-]+)/gm)].map((match) => match[1])
    expect(documented).toContain('site-files')
    for (const name of documented.filter((name) => name !== '--list'))
      expect(
        COMMANDS.some((command) => command.startsWith(`add ${name}`)),
        name,
      ).toBe(true)
  })
})
