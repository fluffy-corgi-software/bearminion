import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { declareLocale, localeProblem, planLocale } from '../src/add/locale.js'
import { run } from '../src/command.js'
import { readRegistry, writeRegistry } from '../src/registry/build.js'
import { LOCALES_GROUP } from '../src/registry/groups.js'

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
afterEach(() => {
  for (const dir of temporary.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const SECTIONS = 'src/components/sections'
const MODEL = `import { defineTheme } from 'bearminion'
import { siteDefinition } from '../components/organisms/site-definition'
import { sectionDefinitions } from '../components/sections/definitions'

export const contentModel = {
  sections: sectionDefinitions,
  site: siteDefinition,
  theme: defineTheme({}),
  schemaVersion: 3,
}
`

/** A registry whose template has every file of the locales group, at version 1.27.0. */
function registryDir(): string {
  const template = folder('template')
  write(template, 'package.json', JSON.stringify({ dependencies: { astro: '^7.0.0' } }))
  for (const name of ['definitions.ts', 'definitions.gen.ts', 'components.gen.ts']) write(template, `${SECTIONS}/${name}`, '// file\n')
  write(
    template,
    `${SECTIONS}/media/definition.ts`,
    [
      'export const media = defineSection({',
      "  type: 'media',",
      "  label: 'Media',",
      "  description: 'The Media section.',",
      '})',
      '',
    ].join('\n'),
  )
  write(template, `${SECTIONS}/media/wireframe.ts`, 'export const wireframe = []\n')
  write(template, `${SECTIONS}/media/Media.astro`, '---\n---\n<p>media</p>\n')
  for (const file of LOCALES_GROUP.files)
    write(template, file, file.endsWith('.json') ? '{ "skipToContent": "Skip to content" }\n' : `// ${file} 1.27\n`)
  // The footer imports an atom that is not in the group, as the real one imports PoweredBy (added in 1.19).
  write(template, 'src/components/organisms/Footer.astro', "---\nimport PoweredBy from '../atoms/PoweredBy.astro'\n---\n<PoweredBy />\n")
  write(template, 'src/components/atoms/PoweredBy.astro', '<a>Powered by BearMinion</a>\n')
  const registry = readRegistry({ templateDir: template, version: '1.27.0', history: {}, groups: { locales: LOCALES_GROUP } })
  const dir = folder('registry')
  writeRegistry(registry, template, dir)
  return dir
}

/** A site with the starter's content model, its home and 404 pages, and none of the locales files yet. */
function site(model = MODEL, lang?: string): string {
  const dir = folder('site')
  write(dir, 'package.json', '{ "name": "site" }\n')
  write(dir, 'astro.config.ts', 'sitemap({ filter: createSitemapFilter(routes) })\nsiteRoutes()\n')
  write(dir, 'src/lib/content-model.ts', model)
  write(dir, 'content/site.json', JSON.stringify({ name: 'Site', ...(lang ? { lang } : {}) }))
  write(dir, 'content/pages/index.json', JSON.stringify({ slug: 'index', title: 'Home', seo: {}, sections: [] }))
  write(dir, 'content/pages/404.json', JSON.stringify({ slug: '404', title: 'Not found', seo: {}, sections: [] }))
  return dir
}

async function exec(argv: string[], registry: string) {
  const out: string[] = []
  const code = await run(argv, { log: (line) => out.push(line), registryDir: registry })
  return { code, text: out.join('\n') }
}

describe('bearminion add locale', () => {
  it('brings what the new files import along: created when missing, refused when the site changed its copy', async () => {
    const registry = registryDir()
    const root = site()
    const { code, text } = await exec(['add', 'locale', 'de', '--yes', '--cwd', root], registry)
    expect(code, text).toBe(0)
    expect(read(root, 'src/components/atoms/PoweredBy.astro')).toContain('Powered by')
    const edited = site()
    write(edited, 'src/components/atoms/PoweredBy.astro', '<a>mine</a>\n')
    const refused = await exec(['add', 'locale', 'de', '--yes', '--cwd', edited], registry)
    expect(refused.code).not.toBe(0)
    expect(refused.text).toContain('src/components/atoms/PoweredBy.astro')
    expect(read(edited, 'src/components/atoms/PoweredBy.astro')).toBe('<a>mine</a>\n')
    expect(fs.existsSync(path.join(edited, 'src/lib/i18n.ts'))).toBe(false)
  })

  it('writes the starter files, declares the language, copies the home and 404 pages, and the theme texts', async () => {
    const registry = registryDir()
    const root = site()
    const { code, text } = await exec(['add', 'locale', 'de', '--yes', '--cwd', root], registry)
    expect(code, text).toBe(0)
    expect(text).toContain('Adding Deutsch (de, German)')
    for (const file of LOCALES_GROUP.files) expect(fs.existsSync(path.join(root, file)), file).toBe(true)
    expect(read(root, 'src/lib/content-model.ts')).toContain("locales: defineLocales({ default: 'en', list: ['en', 'de'] }),")
    expect(read(root, 'src/lib/content-model.ts')).toContain("import { defineLocales, defineTheme } from 'bearminion'")
    expect(JSON.parse(read(root, 'content/de/pages/index.json'))).toMatchObject({ slug: 'index', status: 'draft' })
    expect(JSON.parse(read(root, 'content/de/pages/404.json')).status).toBeUndefined()
    expect(read(root, 'src/i18n/de.json')).toBe(read(root, 'src/i18n/en.json'))
    expect(text).toContain('createSitemapAlternates')
    expect(text).toContain('pick DE in the language picker')
  })

  it('adds a second language to the list and keeps the files of the first', async () => {
    const registry = registryDir()
    const root = site()
    await exec(['add', 'locale', 'de', '--yes', '--cwd', root], registry)
    write(root, 'content/de/pages/index.json', '{ "slug": "index", "title": "Start" }\n')
    const { code } = await exec(['add', 'locale', 'fr', '--yes', '--cwd', root], registry)
    expect(code).toBe(0)
    expect(read(root, 'src/lib/content-model.ts')).toContain("list: ['en', 'de', 'fr']")
    expect(read(root, 'content/de/pages/index.json')).toContain('Start')
    expect(fs.existsSync(path.join(root, 'content/fr/pages/index.json'))).toBe(true)
  })

  it("takes the site's own language as the default", async () => {
    const root = site(MODEL, 'pl')
    const { code } = await exec(['add', 'locale', 'en', '--yes', '--cwd', root], registryDir())
    expect(code).toBe(0)
    expect(read(root, 'src/lib/content-model.ts')).toContain("defineLocales({ default: 'pl', list: ['pl', 'en'] })")
  })

  it('refuses a code Node does not know as a language, unless --force', async () => {
    const registry = registryDir()
    const root = site()
    const refused = await exec(['add', 'locale', 'xx', '--yes', '--cwd', root], registry)
    expect(refused.code).toBe(2)
    expect(refused.text).toContain('Node does not know "xx" as a language')
    expect(fs.existsSync(path.join(root, 'content/xx'))).toBe(false)
    expect((await exec(['add', 'locale', 'pl-pll', '--yes', '--cwd', root], registry)).code).toBe(2)
    const forced = await exec(['add', 'locale', 'xx', '--force', '--yes', '--cwd', root], registry)
    expect(forced.code, forced.text).toBe(0)
    expect(forced.text).toContain('Adding the xx language')
  })

  it('refuses what would clash, before writing anything', async () => {
    const registry = registryDir()
    const root = site()
    write(root, 'content/pages/de.json', '{}')
    const clash = await exec(['add', 'locale', 'de', '--yes', '--cwd', root], registry)
    expect(clash.code).toBe(2)
    expect(clash.text).toContain('The page /de is where the de language would start')
    expect((await exec(['add', 'locale', 'en', '--yes', '--cwd', root], registry)).text).toContain("already the site's language")
    expect((await exec(['add', 'locale', 'DE', '--yes', '--cwd', root], registry)).code).toBe(2)
    expect((await exec(['add', 'locale', '--yes', '--cwd', root], registry)).code).toBe(2)
    expect(fs.existsSync(path.join(root, 'src/lib/i18n.ts'))).toBe(false)
  })

  it('writes nothing with --dry-run, and only the files with --files-only', async () => {
    const registry = registryDir()
    const root = site()
    expect((await exec(['add', 'locale', 'de', '--dry-run', '--cwd', root], registry)).text).toContain('Dry run: nothing was written.')
    expect(fs.existsSync(path.join(root, 'content/de'))).toBe(false)
    const files = await exec(['add', 'locale', '--files-only', '--yes', '--cwd', root], registry)
    expect(files.code, files.text).toBe(0)
    expect(fs.existsSync(path.join(root, 'src/lib/i18n.ts'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'content/de'))).toBe(false)
    expect(read(root, 'src/lib/content-model.ts')).toBe(MODEL)
    expect(files.text).toContain('npx bearminion add locale de')
  })

  it('prints the lines to add to a content model of another shape', async () => {
    const root = site('export const model = { sections }\n')
    const { code, text } = await exec(['add', 'locale', 'de', '--yes', '--cwd', root], registryDir())
    expect(code).toBe(0)
    expect(text).toContain("locales: defineLocales({ default: 'en', list: ['en', 'de'] }),")
    expect(read(root, 'src/lib/content-model.ts')).toBe('export const model = { sections }\n')
  })

  it('lists the languages in status, and keeps add type off a language code', async () => {
    const registry = registryDir()
    const root = site()
    await exec(['add', 'locale', 'de', '--yes', '--cwd', root], registry)
    expect((await exec(['status', '--cwd', root], registry)).text).toContain('Languages: en, de')
    const type = await exec(['add', 'type', 'de', '--yes', '--cwd', root], registry)
    expect(type.code).toBe(2)
    expect(type.text).toContain("one of the site's languages")
  })
})

describe('declareLocale and localeProblem', () => {
  it('leaves a model that already has the language as it is', () => {
    expect(declareLocale("locales: defineLocales({ default: 'en', list: ['en', 'de'] }),", 'en', 'de')).toEqual({ action: 'present' })
  })

  it('stops when site.json cannot be read, instead of taking the site for English', () => {
    const root = folder('broken')
    write(root, 'content/site.json', '{ "lang": "pl", ')
    expect(localeProblem(root, 'de')).toContain('content/site.json could not be read')
    expect(planLocale(root, 'de')).toContain('content/site.json could not be read')
    fs.rmSync(path.join(root, 'content/site.json'))
    expect(localeProblem(root, 'de')).toBeUndefined()
  })

  it('keeps a content folder of a type off the language', () => {
    const root = site()
    expect(localeProblem(root, 'nl')).toBeUndefined()
    write(root, 'content/nl/hello.json', '{}')
    expect(localeProblem(root, 'nl')).toContain('holds the entries of a content type')
    expect(localeProblem(root, 'news')).toContain('not a language code')
  })
})
