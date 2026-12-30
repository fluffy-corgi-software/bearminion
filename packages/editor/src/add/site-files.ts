import fs from 'node:fs'
import path from 'node:path'
import { SITE_GROUP } from '../registry/group-names.js'
import type { LockFile, Registry } from '../registry/types.js'
import { recordFiles } from './lock.js'
import { missingPackages } from './packages.js'
import { LOOK_FILE } from './plan.js'
import { fileState, type FileState, neededFiles } from './status.js'

/*
 * `bearminion add site-files`: the starter's files that belong to no section (layouts, header, footer, page routes,
 * src/lib), brought up to this release. A file the person changed is never written unless they ask with `--overwrite`,
 * and the stylesheet that sets the site's look stays, changed or not, unless they ask for the release's with `--styles`.
 */

/**
 * What the command does with one file.
 * - `create`: new in this release, and a file of the site needs it.
 * - `same`: this release's already.
 * - `update`: an earlier release's, untouched.
 * - `keep`: changed by the person, with nothing newer in the release; a conflict left alone by `--skip-changed`; or the
 *   stylesheet, when nobody asked for the release's.
 * - `conflict`: changed by the person and by the release (or nobody knows by whom). Nothing is written.
 * - `overwrite`: a conflict that `--overwrite` replaces.
 * - `absent`: not in the site, and nothing in the site uses it: removed on purpose, so it stays away.
 */
export type SiteFileAction = 'create' | 'same' | 'update' | 'keep' | 'conflict' | 'overwrite' | 'absent'

export interface SiteFile {
  path: string
  state: FileState
  action: SiteFileAction
}

export interface SiteFilesPlan {
  files: SiteFile[]
  /** npm packages the files import that the site does not list. Empty when nothing is written. */
  npm: Record<string, string>
}

export interface SiteFilesOptions {
  /** Replace files the person changed. */
  overwrite?: boolean
  /** Leave files the person changed alone instead of stopping on them. */
  skipChanged?: boolean
  /** Treat the stylesheet like the other files: replace an untouched one, stop on a changed one. */
  styles?: boolean
}

const WRITES: ReadonlySet<SiteFileAction> = new Set(['create', 'update', 'overwrite'])
export const writesSiteFile = (action: SiteFileAction): boolean => WRITES.has(action)

/** Compares the site's files with the release and decides what to write. Reads the site, writes nothing. */
export function planSiteFiles(root: string, registry: Registry, lock: LockFile, options: SiteFilesOptions = {}): SiteFilesPlan {
  const group = registry.groups?.[SITE_GROUP]
  if (group === undefined) throw new Error('This copy of bearminion has no site files. Reinstall the package.')
  const needed = neededFiles(root, group)
  const files = group.files.map((file): SiteFile => {
    const entry = registry.files[file]
    if (entry === undefined) throw new Error(`The registry lists ${file} but holds no copy of it.`)
    const state = fileState(root, file, entry, lock)
    return { path: file, state, action: actionFor(file, state, needed.has(file), options) }
  })
  const writes = files.some((file) => writesSiteFile(file.action))
  return { files, npm: writes ? missingPackages(root, group.npm ?? {}) : {} }
}

function actionFor(file: string, state: FileState, needed: boolean, options: SiteFilesOptions): SiteFileAction {
  if (state === 'current') return 'same'
  if (state === 'edited') return 'keep'
  if (state === 'missing') return needed ? 'create' : 'absent'
  if (file === LOOK_FILE && !options.styles && !options.overwrite) return 'keep'
  if (state === 'outdated') return 'update'
  if (options.overwrite) return 'overwrite'
  return options.skipChanged ? 'keep' : 'conflict'
}

/** Writes what the plan says. Returns the paths written and the lock to save. A plan with conflicts is never applied. */
export function applySiteFiles(
  root: string,
  registryDir: string,
  registry: Registry,
  plan: SiteFilesPlan,
  lock: LockFile,
): { written: string[]; lock: LockFile } {
  if (plan.files.some((file) => file.action === 'conflict')) throw new Error('The plan has conflicts. Nothing was written.')
  const written: string[] = []
  for (const file of plan.files) {
    if (!writesSiteFile(file.action)) continue
    const target = path.join(root, file.path)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(path.join(registryDir, 'files', file.path), target)
    written.push(file.path)
  }
  // Only what now holds the release's content: a kept file stays recorded at the release it came from.
  const matching = plan.files.filter((file) => file.action === 'same' || writesSiteFile(file.action)).map((file) => file.path)
  return { written, lock: recordFiles(lock, registry, matching) }
}
