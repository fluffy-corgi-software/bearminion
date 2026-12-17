import { SLUG_PATTERN } from '../slug-pattern.js'
import fs from 'node:fs'
import path from 'node:path'
import { CONTENT_MODEL_PATH, TYPES_DIR, TYPES_INDEX, afterLastImport, linkContentModel, typesIndexSource, variableName } from './type.js'

/*
 * `bearminion add taxonomy <id>`: after the starter's files (the `taxonomies` group), declares a taxonomy and binds it to
 * content types. The taxonomy is a file of its own in src/lib/taxonomies, gathered in its index and passed to the content
 * model as `taxonomies`; a binding is a line in the type's own file (`taxonomies: { ... }` in `multi({ ... })`), or, for
 * the built-in pages, an entry in src/lib/types/index.ts. A file that is not shaped like the one this command writes is
 * left as it is, and the lines to add are printed instead. A second run for the same taxonomy only adds bindings.
 */

export const TAXONOMIES_DIR = 'src/lib/taxonomies'
export const TAXONOMIES_INDEX = `${TAXONOMIES_DIR}/index.ts`
export const TAXONOMIES_GUIDE = 'https://docs.bearminion.com/taxonomies/'

export interface TaxonomySpec {
  id: string
  label?: string
  hierarchical: boolean
  /** The types to bind it to, `pages` included, with how each uses it. */
  bindings: BindingSpec[]
}

export interface BindingSpec {
  type: string
  required: boolean
  multiple: boolean
  archive?: string
  noindex: boolean
}

export interface TaxonomyWrite {
  path: string
  action: 'create' | 'update'
  source: string
  note: string
}

export interface TaxonomyPlan {
  id: string
  /** The taxonomy was declared by an earlier run: only bindings are added. */
  existing: boolean
  writes: TaxonomyWrite[]
  manual: string[]
  next: string[]
}

const RESERVED = new Set(['site', 'page', 'pages', 'term', 'terms', 'edits', 'uploads', 'translations', 'listing'])
const quote = (value: string) => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`
const key = (id: string) => (variableName(id) === id ? id : quote(id))

/** Why `id` cannot be a taxonomy, or undefined. */
export function taxonomyIdProblem(id: string): string | undefined {
  if (!SLUG_PATTERN.test(id)) return `"${id}" is not a taxonomy id. Use lowercase kebab-case, like categories or event-types.`
  if (RESERVED.has(id)) return `"${id}" cannot be a taxonomy id: the editor uses it.`
  return undefined
}

const typeFile = (type: string) => `${TYPES_DIR}/${type}.ts`

/** The type file's source, or undefined when the type has no file of its own (pages, or a type declared some other way). */
function readType(root: string, type: string): string | undefined {
  const file = path.join(root, typeFile(type))
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined
}

/** True when the type file gives the type a listing page (`listing: { ... }`, not `listing: false`). */
function hasListing(source: string): boolean {
  return /^\s*listing\s*:\s*\{/m.test(source)
}

/** Why a binding cannot be made on the site at `root`, or undefined. */
/** `taxonomy`: the id being bound, whose own existing binding is not a clash. */
export function bindingProblem(root: string, binding: BindingSpec, taxonomy?: string): string | undefined {
  if (binding.type !== 'pages') {
    const source = readType(root, binding.type)
    if (source === undefined)
      return `There is no content type "${binding.type}" in ${TYPES_DIR}. Add it first: npx bearminion add type ${binding.type}`
    if (!/=\s*multi\(/.test(source)) return `"${binding.type}" is a single: one document, so it has nothing to file under a taxonomy.`
    if (binding.archive !== undefined && !hasListing(source)) {
      return `Archive pages live under the type's listing, and "${binding.type}" has none. Give it one (listing: {} in ${typeFile(binding.type)}), or leave out --archive.`
    }
  } else if (binding.archive !== undefined) {
    return 'The built-in pages have no listing, so their terms cannot have archive pages. Leave out --archive.'
  }
  if (binding.archive !== undefined) {
    if (!SLUG_PATTERN.test(binding.archive))
      return `--archive takes one lowercase kebab-case segment, like category. "${binding.archive}" is not.`
    if (binding.archive === 'page') return '"page" is where the listing\'s page numbers live. Pick another segment.'
    // Another taxonomy of the type already has its archives there: the content model would refuse the second.
    const source = binding.type === 'pages' ? undefined : readType(root, binding.type)
    const taken = source?.match(new RegExp(`([a-z0-9-]+|'[a-z0-9-]+')\\s*:\\s*\\{[^{}]*\\barchive:\\s*['"]${binding.archive}['"]`))
    if (taken && taken[1]?.replaceAll("'", '') !== taxonomy) {
      return `"${binding.archive}" is already the archive of ${taken[1]?.replaceAll("'", '')} in ${typeFile(binding.type)}. Pick another segment.`
    }
    if (fs.existsSync(path.join(root, 'content', binding.type, `${binding.archive}.json`))) {
      return `The ${binding.type} entry "${binding.archive}" sits where the archive would start (/${binding.type}/${binding.archive}). Rename it, or pick another segment.`
    }
  }
  if (binding.noindex && binding.archive === undefined)
    return '--noindex keeps archive pages out of search engines, and without --archive there are none.'
  return undefined
}

/** `src/lib/taxonomies/<id>.ts`. */
export function taxonomyFileSource(spec: TaxonomySpec): string {
  const options = [...(spec.label ? [`label: ${quote(spec.label)}`] : []), ...(spec.hierarchical ? ['hierarchical: true'] : [])]
  return [
    "import { taxonomy } from 'bearminion'",
    '',
    '/**',
    ` * ${spec.hierarchical ? 'Terms with parents, like categories.' : 'A flat list of terms, like tags.'} Editors manage the terms under Taxonomies in the editor.`,
    " * Made by `npx bearminion add taxonomy`, and yours from here. Bind it to a content type in that type's file.",
    ` * Guide: ${TAXONOMIES_GUIDE}`,
    ' */',
    `export const ${variableName(spec.id)} = taxonomy(${options.length > 0 ? `{ ${options.join(', ')} }` : ''})`,
    '',
  ].join('\n')
}

const importLine = (id: string) => `import { ${variableName(id)} } from './${id}'`
const entryLine = (id: string) => (variableName(id) === id ? `  ${id},` : `  ${quote(id)}: ${variableName(id)},`)

function indexSource(id: string): string {
  return [
    "import { defineTaxonomies } from 'bearminion'",
    importLine(id),
    '',
    '/**',
    " * The site's taxonomies. `npx bearminion add taxonomy` adds a file to this folder and a line here.",
    ` * Guide: ${TAXONOMIES_GUIDE}`,
    ' */',
    'export const siteTaxonomies = defineTaxonomies({',
    entryLine(id),
    '})',
    '',
  ].join('\n')
}

const INDEX_BLOCK = /^export const siteTaxonomies = defineTaxonomies\(\{(\}\)|\n[\s\S]*?\n\}\))[ \t]*$/m

function registerTaxonomy(source: string, id: string): { action: 'update'; source: string } | { action: 'present' | 'manual' } {
  if (source.includes(`from './${id}'`)) return { action: 'present' }
  const block = INDEX_BLOCK.exec(source)
  if (!block) return { action: 'manual' }
  const body = block[1] === '})' ? '' : (block[1] ?? '').slice(0, -3)
  const replaced = `export const siteTaxonomies = defineTaxonomies({${body}\n${entryLine(id)}\n})`
  const next = source.slice(0, block.index) + replaced + source.slice(block.index + block[0].length)
  return { action: 'update', source: afterLastImport(next, importLine(id)) }
}

/** The content model with `taxonomies: siteTaxonomies`, after `types` or the site line. */
function linkTaxonomies(source: string): { action: 'update'; source: string } | { action: 'present' | 'other' | 'manual' } {
  if (/^\s*taxonomies\s*:\s*siteTaxonomies\s*,?\s*$/m.test(source)) return { action: 'present' }
  if (/^\s*taxonomies\s*:/m.test(source)) return { action: 'other' }
  const anchor = /^([ \t]*)types: siteTypes,[ \t]*$/m.exec(source) ?? /^([ \t]*)site: siteDefinition,[ \t]*$/m.exec(source)
  if (!anchor || !/^import /m.test(source)) return { action: 'manual' }
  const at = (anchor.index ?? 0) + anchor[0].length
  const next = `${source.slice(0, at)}\n${anchor[1] ?? '  '}taxonomies: siteTaxonomies,${source.slice(at)}`
  return { action: 'update', source: afterLastImport(next, "import { siteTaxonomies } from './taxonomies'") }
}

/** `{ required: true, archive: 'category' }`, or `{}` for the defaults. */
export function bindingExpression(binding: BindingSpec): string {
  const parts = [
    ...(binding.required ? ['required: true'] : []),
    ...(binding.multiple ? ['multiple: true'] : []),
    ...(binding.archive !== undefined ? [`archive: ${quote(binding.archive)}`] : []),
    ...(binding.noindex ? ['noindex: true'] : []),
  ]
  return parts.length > 0 ? `{ ${parts.join(', ')} }` : '{}'
}

/**
 * A type file with `id` bound in its `multi({ ... })`: into an existing `taxonomies: {` block, or as a new line before the
 * call's closing `})`. `present` when the type already binds it, `manual` when the file is shaped some other way.
 */
export function bindInTypeFile(
  source: string,
  id: string,
  binding: BindingSpec,
): { action: 'update'; source: string } | { action: 'present' | 'manual' } {
  const entry = `${key(id)}: ${bindingExpression(binding)}`
  const block = /^([ \t]*)taxonomies:\s*\{([^\n]*)$/m.exec(source)
  if (block) {
    const rest = source.slice(block.index)
    const end = rest.search(/^[ \t]*\},?[ \t]*$/m)
    const inline = /\}\s*,?\s*$/.test(block[2] ?? '')
    const within = inline ? block[0] : end === -1 ? rest : rest.slice(0, end)
    if (new RegExp(`(^|[\\s{,])(${id}|'${id}')\\s*:`).test(within.replace(/^[ \t]*taxonomies:/, ''))) return { action: 'present' }
    if (inline) {
      // `taxonomies: { tags: {} },` on one line: add before its closing brace.
      const line = block[0].replace(/\s*\}(\s*,?\s*)$/, (_match, tail: string) => `, ${entry} }${tail.trim() === ',' ? ',' : tail}`)
      return { action: 'update', source: source.replace(block[0], line.replace('{,', '{')) }
    }
    const indent = `${block[1] ?? '  '}  `
    const at = block.index + block[0].length
    return { action: 'update', source: `${source.slice(0, at)}\n${indent}${entry},${source.slice(at)}` }
  }
  const call = /^(export const [A-Za-z0-9_$]+ = multi\(\{)[\s\S]*?^(\}\))[ \t]*$/m.exec(source)
  if (!call) {
    if (/= multi\(\)[ \t]*$/m.test(source)) {
      return { action: 'update', source: source.replace(/= multi\(\)[ \t]*$/m, `= multi({\n  taxonomies: { ${entry} },\n})`) }
    }
    return { action: 'manual' }
  }
  const close = (call.index ?? 0) + call[0].lastIndexOf('})')
  return { action: 'update', source: `${source.slice(0, close)}  taxonomies: { ${entry} },\n${source.slice(close)}` }
}

/** The types index with `pages: multi({ taxonomies: { ... } })`, or the index made for it. */
function bindPages(
  root: string,
  id: string,
  binding: BindingSpec,
): { action: 'update' | 'create'; source: string } | { action: 'present' | 'manual' } {
  const file = path.join(root, TYPES_INDEX)
  const entry = `${key(id)}: ${bindingExpression(binding)}`
  if (!fs.existsSync(file)) {
    const source = typesIndexSource('pages')
      .replace("import { pages } from './pages'\n", '')
      .replace("import { defineTypes } from 'bearminion'", "import { defineTypes, multi } from 'bearminion'")
      .replace('  pages,', `  pages: multi({ taxonomies: { ${entry} } }),`)
    return { action: 'create', source }
  }
  const source = fs.readFileSync(file, 'utf8')
  const pages = /^([ \t]*)pages:\s*multi\(\{([^\n]*)\}\),?[ \t]*$/m.exec(source)
  if (pages) {
    if (new RegExp(`(^|[\\s{,])(${id}|'${id}')\\s*:`).test(pages[2] ?? '')) return { action: 'present' }
    if (/taxonomies\s*:\s*\{/.test(pages[2] ?? '')) {
      const line = pages[0].replace(/taxonomies\s*:\s*\{\s*/, (match) => `${match}${entry}, `)
      return { action: 'update', source: source.replace(pages[0], line) }
    }
    return { action: 'manual' }
  }
  if (/^\s*pages\s*:/m.test(source)) return { action: 'manual' }
  const block = /^export const siteTypes = defineTypes\(\{/m.exec(source)
  if (!block) return { action: 'manual' }
  const at = (block.index ?? 0) + block[0].length
  let next = `${source.slice(0, at)}\n  pages: multi({ taxonomies: { ${entry} } }),${source.slice(at)}`
  const named = /^import \{([^}]*)\} from 'bearminion'/m.exec(next)
  if (named && !/\bmulti\b/.test(named[1] ?? '')) {
    const names = [
      ...(named[1] ?? '')
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean),
      'multi',
    ].sort()
    next = next.replace(named[0], `import { ${names.join(', ')} } from 'bearminion'`)
  }
  return { action: 'update', source: next }
}

/** What `add taxonomy` writes for `spec`, in the order it writes it, and what is left to do by hand. */
export function planTaxonomy(root: string, spec: TaxonomySpec): TaxonomyPlan | string {
  const problem = taxonomyIdProblem(spec.id)
  if (problem) return problem
  for (const binding of spec.bindings) {
    const why = bindingProblem(root, binding, spec.id)
    if (why) return why
  }
  const archives = new Map<string, string>()
  for (const binding of spec.bindings) {
    if (binding.archive === undefined) continue
    if (archives.has(`${binding.type}/${binding.archive}`)) return `"${binding.archive}" is named twice for ${binding.type}.`
    archives.set(`${binding.type}/${binding.archive}`, binding.type)
  }
  const file = `${TAXONOMIES_DIR}/${spec.id}.ts`
  const existing = fs.existsSync(path.join(root, file))
  const writes: TaxonomyWrite[] = []
  const manual: string[] = []
  if (!existing) {
    writes.push({
      path: file,
      action: 'create',
      source: taxonomyFileSource(spec),
      note: spec.hierarchical ? 'a taxonomy with parents' : 'a flat taxonomy',
    })
    const index = path.join(root, TAXONOMIES_INDEX)
    if (fs.existsSync(index)) {
      const edit = registerTaxonomy(fs.readFileSync(index, 'utf8'), spec.id)
      if (edit.action === 'update')
        writes.push({ path: TAXONOMIES_INDEX, action: 'update', source: edit.source, note: `adds ${spec.id} to siteTaxonomies` })
      if (edit.action === 'manual') {
        manual.push(
          `${TAXONOMIES_INDEX} is not shaped like the one this command writes. Add the taxonomy to it:`,
          '',
          `  ${importLine(spec.id)}`,
          `  ${entryLine(spec.id).trim()}   (inside defineTaxonomies({ ... }))`,
          '',
        )
      }
    } else {
      writes.push({
        path: TAXONOMIES_INDEX,
        action: 'create',
        source: indexSource(spec.id),
        note: "gathers the site's taxonomies in siteTaxonomies",
      })
    }
  }
  // Bindings before the content model, so the model never names a taxonomy a type file does not yet expect.
  for (const binding of spec.bindings) {
    const entry = `${key(spec.id)}: ${bindingExpression(binding)}`
    if (binding.type === 'pages') {
      const edit = bindPages(root, spec.id, binding)
      if (edit.action === 'update' || edit.action === 'create') {
        writes.push({ path: TYPES_INDEX, action: edit.action, source: edit.source, note: `files pages under ${spec.id}` })
        if (edit.action === 'create') {
          const model = path.join(root, CONTENT_MODEL_PATH)
          const linked = fs.existsSync(model) ? linkContentModel(fs.readFileSync(model, 'utf8')) : ({ action: 'manual' } as const)
          if (linked.action === 'link')
            writes.push({ path: CONTENT_MODEL_PATH, action: 'update', source: linked.source, note: 'passes siteTypes as types' })
          else if (linked.action !== 'linked') manual.push(`Pass the types in ${TYPES_INDEX} to your content model: types: siteTypes,`, '')
        }
      } else if (edit.action === 'manual') {
        manual.push(`${TYPES_INDEX} declares pages some other way. Add this to the pages type's taxonomies:`, '', `  ${entry}`, '')
      }
      continue
    }
    const source = readType(root, binding.type) as string
    const edit = bindInTypeFile(source, spec.id, binding)
    if (edit.action === 'update')
      writes.push({ path: typeFile(binding.type), action: 'update', source: edit.source, note: `files ${binding.type} under ${spec.id}` })
    if (edit.action === 'manual')
      manual.push(
        `${typeFile(binding.type)} is not shaped like the files add type writes. Add this to its multi({ ... }):`,
        '',
        `  taxonomies: { ${entry} },`,
        '',
      )
  }
  // The content model may already have been rewritten above (types linked for pages): build on that.
  const modelWrite = writes.find((write) => write.path === CONTENT_MODEL_PATH)
  const modelFile = path.join(root, CONTENT_MODEL_PATH)
  const modelSource = modelWrite?.source ?? (fs.existsSync(modelFile) ? fs.readFileSync(modelFile, 'utf8') : undefined)
  const linked = modelSource === undefined ? ({ action: 'manual' } as const) : linkTaxonomies(modelSource)
  if (linked.action === 'update') {
    if (modelWrite) {
      modelWrite.source = linked.source
      modelWrite.note += ' and siteTaxonomies as taxonomies'
    } else writes.push({ path: CONTENT_MODEL_PATH, action: 'update', source: linked.source, note: 'passes siteTaxonomies as taxonomies' })
  } else if (linked.action === 'other') {
    manual.push(
      `${CONTENT_MODEL_PATH} already declares taxonomies. Pass the ones in ${TAXONOMIES_DIR} too:`,
      '',
      "  import { siteTaxonomies } from './taxonomies'",
      '  taxonomies: defineTaxonomies({ ...siteTaxonomies, /* the ones declared here */ }),',
      '',
    )
  } else if (linked.action === 'manual') {
    manual.push(
      `${CONTENT_MODEL_PATH} is not shaped like the starter's. Pass the taxonomies to your content model:`,
      '',
      "  import { siteTaxonomies } from './taxonomies'",
      '  taxonomies: siteTaxonomies,',
      '',
    )
  }
  // The model file must come last: move it there if a pages binding wrote it earlier.
  const at = writes.findIndex((write) => write.path === CONTENT_MODEL_PATH)
  if (at !== -1 && at !== writes.length - 1) writes.push(...writes.splice(at, 1))
  return { id: spec.id, existing, writes, manual, next: taxonomyNextSteps(spec) }
}

/** What comes next once the taxonomy is declared. */
export function taxonomyNextSteps(spec: TaxonomySpec): string[] {
  const label = spec.label ?? spec.id.charAt(0).toUpperCase() + spec.id.slice(1).replaceAll('-', ' ')
  const lines = [`Next: start the site, open the editor and add terms under Taxonomies > ${label}.`]
  const bound = spec.bindings.map((binding) => binding.type)
  if (bound.length > 0) lines.push(`Then file entries from their Page tab (Terms): ${bound.join(', ')}.`)
  else lines.push(`Bind it to a content type to use it: npx bearminion add taxonomy ${spec.id} --to <type>`)
  for (const binding of spec.bindings) {
    if (binding.archive !== undefined) lines.push(`Each term with entries gets an archive at /${binding.type}/${binding.archive}/<term>.`)
  }
  lines.push(`More: ${TAXONOMIES_GUIDE}`)
  return lines
}

/** What is left for the person to do after `add taxonomy --files-only`. */
export function taxonomyFilesNextSteps(): string[] {
  return [
    'The site can now publish taxonomy archives. To declare a taxonomy, run:',
    '',
    '  npx bearminion add taxonomy categories --hierarchical --to blog --archive category',
    '',
    `More: ${TAXONOMIES_GUIDE}`,
  ]
}

/** The taxonomies declared in src/lib/taxonomies and the types that bind each, from the files alone. For `status`. */
export function declaredTaxonomies(root: string): { id: string; types: string[] }[] {
  const dir = path.join(root, TAXONOMIES_DIR)
  if (!fs.existsSync(dir)) return []
  const ids = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.ts') && name !== 'index.ts')
    .map((name) => name.slice(0, -'.ts'.length))
    .sort()
  const typeSources: [string, string][] = []
  const typesDir = path.join(root, TYPES_DIR)
  if (fs.existsSync(typesDir)) {
    for (const name of fs
      .readdirSync(typesDir)
      .filter((file) => file.endsWith('.ts'))
      .sort()) {
      typeSources.push([name === 'index.ts' ? 'pages' : name.slice(0, -'.ts'.length), fs.readFileSync(path.join(typesDir, name), 'utf8')])
    }
  }
  return ids.map((id) => ({
    id,
    types: typeSources.filter(([, source]) => topLevelKeys(taxonomiesBlock(source)).includes(id)).map(([type]) => type),
  }))
}

/** The text of the first `taxonomies: { ... }` object in `source`, braces matched, or empty. */
function taxonomiesBlock(source: string): string {
  const start = /taxonomies\s*:\s*\{/.exec(source)
  if (!start) return ''
  const open = start.index + start[0].length - 1
  let depth = 0
  for (let at = open; at < source.length; at++) {
    if (source[at] === '{') depth++
    else if (source[at] === '}' && --depth === 0) return source.slice(open + 1, at)
  }
  return ''
}

/** The keys of an object literal's body at its own level: `tags: {}, 'event-types': { a: 1 }` gives tags, event-types. */
function topLevelKeys(body: string): string[] {
  const keys: string[] = []
  let depth = 0
  let start = 0
  for (let at = 0; at <= body.length; at++) {
    const char = body[at]
    if (char === '{' || char === '(' || char === '[') depth++
    else if (char === '}' || char === ')' || char === ']') depth--
    if ((char === ',' && depth === 0) || at === body.length) {
      const key = /^\s*['"]?([a-z0-9-]+)['"]?\s*:/.exec(body.slice(start, at))?.[1]
      if (key) keys.push(key)
      start = at + 1
    }
  }
  return keys
}
