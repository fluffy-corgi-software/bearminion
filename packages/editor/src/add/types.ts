import fs from 'node:fs'
import path from 'node:path'
import type { LockFile, Registry } from '../registry/types.js'
import { recordFiles } from './lock.js'
import { sitemapNote } from './locale.js'
import { fileAction, type FileAction } from './plan.js'

/*
 * `bearminion add type` (and `--files-only` alone): brings the files of a site made before content types up to the ones that publish declared
 * types (the route, the collections, the content readers, the listing's components). It writes the starter's own files
 * only. The content model and `astro.config.ts` are the site's and are never touched; `notes` says what to do there.
 */

export interface TypesFile {
  path: string
  action: FileAction
}

export interface TypesPlan {
  files: TypesFile[]
  dirty: string[]
  notes: string[]
}

const CONFIG_FILES = ['astro.config.ts', 'astro.config.mts', 'astro.config.mjs', 'astro.config.js']
export const TYPES_DOCS = 'https://docs.bearminion.com/content-types/'

/** The starter's files of a registry group (`types`, or `locales`) as this site has them, and what to write. */
export function planTypes(
  root: string,
  registry: Registry,
  lock: LockFile,
  overwrite: boolean,
  name: 'types' | 'locales' | 'taxonomies' = 'types',
): TypesPlan {
  const group = registry.groups?.[name]
  if (group === undefined) {
    throw new Error(
      `This copy of bearminion has no ${name === 'types' ? 'content type' : name === 'locales' ? 'locale' : 'taxonomy'} files. Reinstall the package.`,
    )
  }
  const files: TypesFile[] = []
  // What the group's files import comes too: on a site whose starter files are older, the new ones would not build without it.
  for (const file of [...group.files, ...(group.needs ?? [])]) {
    const entry = registry.files[file]
    if (entry === undefined) throw new Error(`The registry lists ${file} for content types but holds no copy of it.`)
    files.push({ path: file, action: fileAction(root, file, entry, lock, overwrite) })
  }

  const notes: string[] = []
  const config = CONFIG_FILES.find((file) => fs.existsSync(path.join(root, file)))
  const configSource = config === undefined ? '' : fs.readFileSync(path.join(root, config), 'utf8')
  if (config !== undefined && name === 'locales' && !configSource.includes('createSitemapAlternates')) notes.push(sitemapNote(config))
  // The sitemap is filtered from a list the site's own config builds. A list of pages leaves entries out of it.
  if (config !== undefined && !configSource.includes('siteRoutes')) {
    notes.push(
      `${config} is yours and was not changed. It filters the sitemap by the site's pages only, so entries and listing pages would be left out of it. Pass the routes instead: ${TYPES_DOCS}#the-sitemap`,
    )
  }
  return { files, dirty: [], notes }
}

export const writesTypes = (action: FileAction): boolean => action === 'create' || action === 'update' || action === 'overwrite'

/** Writes what the plan says and notes the files in the lock. Returns the paths written. A plan with conflicts is never applied. */
export function applyTypes(
  root: string,
  registryDir: string,
  registry: Registry,
  plan: TypesPlan,
  lock: LockFile,
): { written: string[]; lock: LockFile } {
  if (plan.files.some((file) => file.action === 'conflict')) throw new Error('The plan has conflicts. Nothing was written.')
  const written: string[] = []
  for (const file of plan.files) {
    if (!writesTypes(file.action)) continue
    const target = path.join(root, file.path)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(path.join(registryDir, 'files', file.path), target)
    written.push(file.path)
  }
  return {
    written,
    lock: recordFiles(
      lock,
      registry,
      plan.files.filter((file) => file.action !== 'keep').map((file) => file.path),
    ),
  }
}

/** What is left for the person to do: declaring a type. */
export function nextSteps(): string[] {
  return [
    'The site can now publish content types. To declare one, run:',
    '',
    '  npx bearminion add type',
    '',
    `It asks what the type is and writes it to src/lib/types. More: ${TYPES_DOCS}`,
  ]
}
