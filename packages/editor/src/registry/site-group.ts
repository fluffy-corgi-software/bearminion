import fs from 'node:fs'
import path from 'node:path'
import { closureOf, filesUnder, localImportsOf, SITE_FILES } from './closure.js'
import { SITE_GROUP } from './group-names.js'
import { GROUPS } from './groups.js'
import type { RegistryGroup } from './types.js'

const SECTIONS = 'src/components/sections/'
const THEME_TEXTS = 'src/i18n/en.json'

/**
 * Files of the starter that belong to the site from the day it is made: what it declares, writes or generates.
 * `status` does not report them and `add` never writes them. When in doubt a file belongs here: a wrong entry means a
 * file to update by hand, a missing one means someone's work called out of date.
 */
export function isOwnedBySite(file: string): boolean {
  return (
    SITE_FILES.includes(file) ||
    file === 'src/lib/content-model.ts' ||
    file === 'src/components/organisms/site-definition.ts' ||
    file.endsWith('.gen.ts') ||
    file.startsWith('src/lib/types/') ||
    file.startsWith('src/lib/taxonomies/') ||
    file.startsWith('src/assets/uploads/') ||
    file.startsWith('src/dev/') ||
    (file.startsWith('src/i18n/') && file !== THEME_TEXTS)
  )
}

/** A file inside a section's directory: `add <section>` brings those. */
const inSection = (file: string) => file.startsWith(SECTIONS) && file.slice(SECTIONS.length).includes('/')

/**
 * Every file the template has under `src/` that belongs to no section and is not the site's own. Read from the
 * template rather than listed, so a file the starter gains is tracked from the release that adds it.
 */
export function siteGroup(templateDir: string): RegistryGroup {
  const files = filesUnder(templateDir, 'src').filter((file) => !isOwnedBySite(file) && !inSection(file))
  const own = new Set(files)
  const imports: Record<string, string[]> = {}
  for (const file of files) {
    const used = localImportsOf(templateDir, file)
    // src/lib/i18n.ts reads the texts with import.meta.glob, which is not an import statement.
    if (file === 'src/lib/i18n.ts') used.push(THEME_TEXTS)
    const inGroup = [...new Set(used)].filter((name) => own.has(name)).sort()
    if (inGroup.length > 0) imports[file] = inGroup
  }
  const { dependencies = {}, devDependencies = {} } = JSON.parse(fs.readFileSync(path.join(templateDir, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }
  const npm: Record<string, string> = {}
  for (const name of closureOf(templateDir, files).packages) {
    const range = dependencies[name] ?? devDependencies[name]
    if (range === undefined) throw new Error(`The starter's files import "${name}", which is not in the template's package.json.`)
    npm[name] = range
  }
  return {
    label: 'Site files',
    description: "The starter's files that belong to no section: layouts, header and footer, page routes, src/lib and the theme's texts.",
    files,
    npm,
    imports,
  }
}

/** Every group of the registry built from a template. */
export const groupsOf = (templateDir: string): Record<string, RegistryGroup> => ({ ...GROUPS, [SITE_GROUP]: siteGroup(templateDir) })
