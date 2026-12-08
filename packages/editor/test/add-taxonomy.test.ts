import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { bindInTypeFile, declaredTaxonomies, taxonomyFileSource } from '../src/add/taxonomy.js'
import { PRESETS, type TypeSpec, typeFileSource, typesIndexSource } from '../src/add/type.js'
import { run } from '../src/command.js'
import { readRegistry, writeRegistry } from '../src/registry/build.js'
import { TAXONOMIES_GROUP, TYPES_GROUP } from '../src/registry/groups.js'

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

const SECTIONS = 'src/components/sections'
const MODEL = `import { defineTheme } from 'bearminion'
import { siteDefinition } from '../components/organisms/site-definition'
import { sectionDefinitions } from '../components/sections/definitions'
import { siteTypes } from './types'

export const contentModel = {
  sections: sectionDefinitions,
  site: siteDefinition,
  types: siteTypes,
  theme: defineTheme({}),
  schemaVersion: 3,
}
`

/** A registry whose template has every file of the taxonomies group, at version 1.28.0. */
function registryDir(): string {
  const template = folder('template')
  write(template, 'package.json', JSON.stringify({ dependencies: { astro: '^7.0.0' } }))
  for (const name of ['definitions.ts', 'definitions.gen.ts', 'components.gen.ts']) write(template, `${SECTIONS}/${name}`, '// file\n')
  write(
    template,
    `${SECTIONS}/media/definition.ts`,
    "export const media = defineSection({\n  type: 'media',\n  label: 'Media',\n  description: 'Media.',\n})\n",
  )
  write(template, `${SECTIONS}/media/wireframe.ts`, 'export const wireframe = []\n')
  write(template, `${SECTIONS}/media/Media.astro`, '---\n---\n<p>media</p>\n')
  for (const file of [...TYPES_GROUP.files, ...TAXONOMIES_GROUP.files]) write(template, file, `// ${file} 1.28 route.kind === 'archive'\n`)
  const registry = readRegistry({
    templateDir: template,
    version: '1.28.0',
    history: {},
    groups: { types: TYPES_GROUP, taxonomies: TAXONOMIES_GROUP },
  })
  const dir = folder('registry')
  writeRegistry(registry, template, dir)
  return dir
}

/** A site with a blog (made by `add blog`) and a News type without a listing. */
function site(): string {
  const dir = folder('site')
  write(dir, 'package.json', '{ "name": "site" }\n')
  write(dir, 'src/lib/content-model.ts', MODEL)
  write(dir, 'src/lib/types/blog.ts', typeFileSource(PRESETS.blog as TypeSpec))
  write(
    dir,
    'src/lib/types/news.ts',
    typeFileSource({ id: 'news', kind: 'multi', path: '/news/{slug}', fields: [], listing: null } as unknown as TypeSpec),
  )
  write(
    dir,
    'src/lib/types/about.ts',
    typeFileSource({ id: 'about', kind: 'single', path: '/about', fields: [], listing: null } as unknown as TypeSpec),
  )
  write(
    dir,
    'src/lib/types/index.ts',
    typesIndexSource('blog')
      .replace('  blog,\n', '  blog,\n  news,\n')
      .replace("import { blog } from './blog'\n", "import { blog } from './blog'\nimport { news } from './news'\n"),
  )
  return dir
}

async function exec(argv: string[], registry: string) {
  const out: string[] = []
  const code = await run(argv, { log: (line) => out.push(line), registryDir: registry })
  return { code, text: out.join('\n') }
}

describe('bearminion add taxonomy', () => {
  it('writes the starter files, the taxonomy, its index, the binding and the content model', async () => {
    const root = site()
    const { code, text } = await exec(
      [
        'add',
        'taxonomy',
        'categories',
        '--label',
        'Categories',
        '--hierarchical',
        '--to',
        'blog',
        '--required',
        '--archive',
        'category',
        '--yes',
        '--cwd',
        root,
      ],
      registryDir(),
    )
    expect(code, text).toBe(0)
    expect(text).toContain('Adding the categories taxonomy')
    for (const file of TAXONOMIES_GROUP.files) expect(exists(root, file), file).toBe(true)
    expect(read(root, 'src/lib/taxonomies/categories.ts')).toBe(
      taxonomyFileSource({ id: 'categories', label: 'Categories', hierarchical: true, bindings: [] }),
    )
    expect(read(root, 'src/lib/taxonomies/categories.ts')).toContain(
      "export const categories = taxonomy({ label: 'Categories', hierarchical: true })",
    )
    expect(read(root, 'src/lib/taxonomies/index.ts')).toContain('export const siteTaxonomies = defineTaxonomies({\n  categories,\n})')
    expect(read(root, 'src/lib/types/blog.ts')).toContain("  taxonomies: { categories: { required: true, archive: 'category' } },\n})")
    const model = read(root, 'src/lib/content-model.ts')
    expect(model).toContain('  types: siteTypes,\n  taxonomies: siteTaxonomies,\n')
    expect(model).toContain("import { siteTaxonomies } from './taxonomies'")
    expect(text).toContain('/blog/category/<term>')
  })

  it('only binds on a second run, into the type’s existing taxonomies', async () => {
    const registry = registryDir()
    const root = site()
    await exec(['add', 'taxonomy', 'tags', '--to', 'blog', '--multiple', '--yes', '--cwd', root], registry)
    const before = read(root, 'src/lib/taxonomies/tags.ts')
    const again = await exec(['add', 'taxonomy', 'categories', '--hierarchical', '--to', 'blog', '--yes', '--cwd', root], registry)
    expect(again.code, again.text).toBe(0)
    expect(read(root, 'src/lib/types/blog.ts')).toContain('  taxonomies: { tags: { multiple: true }, categories: {} },')
    expect(read(root, 'src/lib/taxonomies/index.ts')).toContain('  tags,\n  categories,\n})')
    const news = await exec(['add', 'taxonomy', 'tags', '--to', 'news', '--yes', '--cwd', root], registry)
    expect(news.code, news.text).toBe(0)
    expect(read(root, 'src/lib/taxonomies/tags.ts')).toBe(before)
    expect(read(root, 'src/lib/types/news.ts')).toContain('  taxonomies: { tags: {} },')
    expect(read(root, 'src/lib/content-model.ts').match(/taxonomies: siteTaxonomies/g)).toHaveLength(1)
    expect(declaredTaxonomies(root)).toEqual([
      { id: 'categories', types: ['blog'] },
      { id: 'tags', types: ['blog', 'news'] },
    ])
  })

  it('binds the built-in pages in the types index', async () => {
    const root = site()
    const { code, text } = await exec(['add', 'taxonomy', 'tags', '--to', 'pages', '--multiple', '--yes', '--cwd', root], registryDir())
    expect(code, text).toBe(0)
    const index = read(root, 'src/lib/types/index.ts')
    expect(index).toContain('export const siteTypes = defineTypes({\n  pages: multi({ taxonomies: { tags: { multiple: true } } }),')
    expect(index).toContain("import { defineTypes, multi } from 'bearminion'")
    expect(declaredTaxonomies(root)).toEqual([{ id: 'tags', types: ['pages'] }])
  })

  it.each([
    [['topics', '--to', 'shop'], /no content type "shop"/],
    [['topics', '--to', 'about'], /"about" is a single/],
    [['topics', '--to', 'news', '--archive', 'topic'], /"news" has none/],
    [['topics', '--to', 'pages', '--archive', 'topic'], /built-in pages have no listing/],
    [['topics', '--to', 'blog', '--archive', 'page'], /page numbers live/],
    [['topics', '--to', 'blog', '--noindex'], /without --archive there are none/],
    [['Topics'], /lowercase kebab-case/],
    [['pages'], /cannot be a taxonomy id/],
  ])('refuses %j before writing anything', async (args, message) => {
    const root = site()
    const { code, text } = await exec(['add', 'taxonomy', ...args, '--yes', '--cwd', root], registryDir())
    expect(code).toBe(2)
    expect(text).toMatch(message)
    expect(exists(root, 'src/lib/taxonomies')).toBe(false)
    expect(read(root, 'src/lib/content-model.ts')).toBe(MODEL)
  })

  it('refuses an archive segment an entry already uses', async () => {
    const root = site()
    write(root, 'content/blog/category.json', '{}')
    const { code, text } = await exec(
      ['add', 'taxonomy', 'categories', '--to', 'blog', '--archive', 'category', '--yes', '--cwd', root],
      registryDir(),
    )
    expect(code).toBe(2)
    expect(text).toContain('The blog entry "category" sits where the archive would start')
  })

  it('refuses an archive segment another taxonomy of the type already has', async () => {
    const root = site()
    const first = await exec(
      ['add', 'taxonomy', 'categories', '--hierarchical', '--to', 'blog', '--archive', 'category', '--yes', '--cwd', root],
      registryDir(),
    )
    expect(first.code).toBe(0)
    const before = fs.readFileSync(path.join(root, 'src/lib/types/blog.ts'), 'utf8')
    const { code, text } = await exec(
      ['add', 'taxonomy', 'topics', '--to', 'blog', '--archive', 'category', '--yes', '--cwd', root],
      registryDir(),
    )
    expect(code).toBe(2)
    expect(text).toContain('"category" is already the archive of categories')
    expect(fs.readFileSync(path.join(root, 'src/lib/types/blog.ts'), 'utf8')).toBe(before)
  })

  it('with --files-only, updates the starter files and declares nothing', async () => {
    const root = site()
    const { code, text } = await exec(['add', 'taxonomy', '--files-only', '--yes', '--cwd', root], registryDir())
    expect(code, text).toBe(0)
    for (const file of TAXONOMIES_GROUP.files) expect(exists(root, file), file).toBe(true)
    expect(exists(root, 'src/lib/taxonomies')).toBe(false)
    expect(text).toContain('npx bearminion add taxonomy categories')
    expect((await exec(['add', 'taxonomy', 'tags', '--files-only', '--cwd', root], registryDir())).code).toBe(2)
  })

  it('shows what it would write on --dry-run, and writes nothing', async () => {
    const root = site()
    const { code, text } = await exec(['add', 'taxonomy', 'tags', '--to', 'blog', '--dry-run', '--cwd', root], registryDir())
    expect(code).toBe(0)
    expect(text).toContain('create    src/lib/taxonomies/tags.ts')
    expect(text).toContain('update    src/lib/types/blog.ts')
    expect(exists(root, 'src/lib/taxonomies/tags.ts')).toBe(false)
  })

  it('lists the taxonomies in status', async () => {
    const registry = registryDir()
    const root = site()
    await exec(['add', 'taxonomy', 'tags', '--to', 'blog', '--yes', '--cwd', root], registry)
    const { text } = await exec(['status', '--cwd', root], registry)
    expect(text).toContain('Taxonomies: tags (blog) (from src/lib/taxonomies)')
  })
})

describe('add type --taxonomy', () => {
  it('binds taxonomies the site declares in the new type’s file', async () => {
    const registry = registryDir()
    const root = site()
    await exec(['add', 'taxonomy', 'tags', '--yes', '--cwd', root], registry)
    expect(read(root, 'src/lib/types/blog.ts')).not.toContain('taxonomies')
    const { code, text } = await exec(
      ['add', 'type', 'events', '--field', 'date:date', '--taxonomy', 'tags', '--yes', '--cwd', root],
      registry,
    )
    expect(code, text).toBe(0)
    expect(read(root, 'src/lib/types/events.ts')).toContain('  taxonomies: { tags: {} },\n})')
    const missing = await exec(['add', 'type', 'shows', '--field', 'date:date', '--taxonomy', 'genres', '--yes', '--cwd', root], registry)
    expect(missing.code).toBe(2)
    expect(missing.text).toContain('There is no taxonomy "genres"')
  })
})

describe('bindInTypeFile', () => {
  const binding = { type: 'blog', required: false, multiple: true, noindex: false }

  it('adds to a block over several lines, and to one on one line', () => {
    const multiline = 'export const blog = multi({\n  taxonomies: {\n    tags: {},\n  },\n})\n'
    expect(bindInTypeFile(multiline, 'topics', binding)).toEqual({
      action: 'update',
      source: 'export const blog = multi({\n  taxonomies: {\n    topics: { multiple: true },\n    tags: {},\n  },\n})\n',
    })
    const inline = 'export const blog = multi({\n  taxonomies: { tags: {} },\n})\n'
    expect(bindInTypeFile(inline, 'topics', binding)).toEqual({
      action: 'update',
      source: 'export const blog = multi({\n  taxonomies: { tags: {}, topics: { multiple: true } },\n})\n',
    })
  })

  it('says when the type already binds it, and when the file is shaped otherwise', () => {
    expect(bindInTypeFile('export const blog = multi({\n  taxonomies: { tags: {} },\n})\n', 'tags', binding).action).toBe('present')
    expect(bindInTypeFile('export const blog = makeType()\n', 'tags', binding).action).toBe('manual')
    expect(bindInTypeFile('export const blog = multi()\n', 'tags', binding)).toEqual({
      action: 'update',
      source: 'export const blog = multi({\n  taxonomies: { tags: { multiple: true } },\n})\n',
    })
  })
})
