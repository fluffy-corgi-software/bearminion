import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { run } from '../../packages/editor/src/command'
import { createPageSchema } from '../../packages/editor/src/page'
import { sectionDefinitions } from '../../templates/default/src/components/sections/definitions'
import { contentModel } from '../../templates/default/src/lib/content-model'

/* `AGENTS.md` of a new site tells an assistant what to run and what to write. What it says has to be so. */

const template = path.resolve(import.meta.dirname, '../../templates/default')
const agents = fs.readFileSync(path.join(template, 'AGENTS.md'), 'utf8')

async function help(): Promise<string> {
  const lines: string[] = []
  expect(await run(['--help'], { log: (line) => lines.push(line) })).toBe(0)
  return lines.join('\n')
}

describe('the AGENTS.md of a new site', () => {
  /** Every command in it, as it is written: `add blog`, `add form resend --host <host> --dry-run`. */
  const commands = [...agents.matchAll(/`npx bearminion ([^`]+)`/g)].map((match) => match[1] as string)
  /** `add blog` is a command, and `add` alone is none. */
  const nameOf = (command: string) =>
    command
      .split(' ')
      .slice(0, /^(?:add|check) /.test(command) ? 2 : 1)
      .join(' ')

  it('names only commands and options that --help has', async () => {
    const text = await help()
    const usage = [...text.matchAll(/^ {2}npx bearminion (.+)$/gm)].map((match) => nameOf((match[1] as string).replace('...', '')))
    for (const command of commands.filter((command) => command !== '--help')) expect(usage, command).toContain(nameOf(command))
    const options = [...agents.matchAll(/`(?:npx bearminion |--)[^`]+`/g)].flatMap((match) => match[0].match(/--[a-z-]+/g) ?? [])
    expect(options).toContain('--overwrite')
    for (const option of new Set(options)) expect(text.includes(option), option).toBe(true)
  })

  it('names the commands that add to a site and update it', () => {
    const wanted = ['<section>', 'type', 'blog', 'taxonomy', 'locale', 'redirects', 'hosted', 'form', 'site-files']
    expect(commands.map(nameOf)).toEqual(expect.arrayContaining([...wanted.map((name) => `add ${name}`), 'status', 'sync', 'check form']))
  })

  it('shows a page that the site accepts, in the version it writes, with the mark on a whole word', () => {
    const { schemaVersion, ...page } = JSON.parse(/```json\n([\s\S]+?)\n```/.exec(agents)?.[1] ?? '') as Record<string, unknown>
    expect(schemaVersion).toBe(contentModel.schemaVersion)
    const [hero] = createPageSchema(sectionDefinitions).parse(page).sections
    const { heading, marks } = hero?.type === 'hero' ? hero.props : {}
    expect(marks?.map(({ start, end }) => heading?.slice(start, end))).toEqual(['bicycles'])
  })

  it('names files that a new site has', () => {
    const files = [...agents.matchAll(/`((?:src|content)\/[^`<]*)`/g)].map((match) => match[1] as string)
    expect(files).toContain('src/lib/content-model.ts')
    for (const file of files) expect(fs.existsSync(path.join(template, file)), file).toBe(true)
    for (const file of ['definitions.gen.ts', 'components.gen.ts']) {
      expect(agents).toContain(`\`${file}\``)
      expect(fs.existsSync(path.join(template, 'src/components/sections', file))).toBe(true)
    }
  })
})
