import fs from 'node:fs'
import path from 'node:path'
import { SITE_GROUP } from '../registry/group-names.js'
import { hashContent } from '../registry/hash.js'
import type { LockFile, Registry, RegistryGroup } from '../registry/types.js'
import { LOOK_FILE } from './plan.js'

/**
 * How a file of the site compares with the installed release.
 * - `current`: it is this release's file.
 * - `outdated`: you never changed it, and the release has. `add` replaces it.
 * - `edited`: you changed it, and the release has not changed it since you got it. Nothing to do.
 * - `conflict`: you changed it, and the release did too. `add` stops on it.
 * - `differs`: it is not this release's file, and there is no lock to say who changed it. `add` stops on it.
 * - `missing`: the site has no such file.
 */
export type FileState = 'current' | 'outdated' | 'edited' | 'conflict' | 'differs' | 'missing'

/** Decides the state of one file from its hash in the site, in the release, and in the lock. */
export function classify(siteHash: string | undefined, release: { hash: string; history: string[] }, lockHash?: string): FileState {
  if (siteHash === undefined) return 'missing'
  if (siteHash === release.hash) return 'current'
  if (release.history.includes(siteHash) || siteHash === lockHash) return 'outdated'
  if (lockHash === undefined) return 'differs'
  return lockHash === release.hash ? 'edited' : 'conflict'
}

/** The release has another version of the file to offer, or nobody can tell: more than your own edits set the two apart. */
export type BehindState = Extract<FileState, 'outdated' | 'conflict' | 'differs'>
export const isBehind = (state: FileState | undefined): state is BehindState =>
  state === 'outdated' || state === 'conflict' || state === 'differs'

/** The state of one of the release's files on this site. */
export function fileState(root: string, file: string, release: { hash: string; history: string[] }, lock: LockFile): FileState {
  const target = path.join(root, file)
  const siteHash = fs.existsSync(target) ? hashContent(file, fs.readFileSync(target)) : undefined
  return classify(siteHash, release, lock.files[file]?.hash)
}

export interface SectionStatus {
  dir: string
  label: string
  /** The site has the section's directory. */
  added: boolean
  /** Files by state, for an added section. */
  counts: Partial<Record<FileState, number>>
}

/** A group of files outside the sections: `site` (all of them), and what `hosted`, `types`, `locales` and `taxonomies` need. */
export interface GroupStatus {
  name: string
  label: string
  /** Files by state. A file the site lacks counts only when something in the site uses it. */
  counts: Partial<Record<FileState, number>>
}

export interface Status {
  version: string
  /** Every file of an added section or of a group that is not current, with the sections and groups that use it. */
  files: Array<{ path: string; state: FileState; sections: string[]; groups?: string[] }>
  sections: SectionStatus[]
  /** Absent in a release without groups. */
  groups?: GroupStatus[]
  /** Whether `add site-files` has something to write, and whether files changed by you make it stop. Absent without groups. */
  siteFiles?: {
    update: boolean
    blocked: string[]
    /**
     * The site's stylesheet, when the release has another one. `add site-files` leaves it alone and does not stop on it;
     * with `--styles` it replaces an `outdated` one.
     */
    styles?: BehindState
  }
  /** The sections that `add` can bring up to date without asking: outdated files and nothing else. */
  updatable: string[]
}

/** The files of `group` that the ones the site has use, themselves included: the only ones worth calling missing. */
export function neededFiles(root: string, group: RegistryGroup): Set<string> {
  const needed = new Set<string>()
  const queue = group.files.filter((file) => fs.existsSync(path.join(root, file)))
  while (queue.length > 0) {
    const file = queue.pop() as string
    if (needed.has(file)) continue
    needed.add(file)
    queue.push(...(group.imports?.[file] ?? []))
  }
  return needed
}

/** Reads the site and compares it with the release. Writes nothing. */
export function statusOf(root: string, registry: Registry, lock: LockFile, sectionsPath: string): Status {
  const state = new Map<string, FileState>()
  const users = new Map<string, string[]>()
  const stateOf = (file: string): FileState => {
    let known = state.get(file)
    if (known === undefined) {
      known = fileState(root, file, registry.files[file] ?? { hash: '', history: [] }, lock)
      state.set(file, known)
    }
    return known
  }

  const sections: SectionStatus[] = []
  for (const item of Object.values(registry.items)) {
    const added = fs.existsSync(path.join(root, sectionsPath, item.dir, 'definition.ts'))
    const counts: SectionStatus['counts'] = {}
    if (added) {
      for (const file of item.files) {
        const fileState = stateOf(file)
        counts[fileState] = (counts[fileState] ?? 0) + 1
        users.set(file, [...(users.get(file) ?? []), item.dir])
      }
    }
    sections.push({ dir: item.dir, label: item.label, added, counts })
  }

  // The site group holds every file outside the sections, so it also says which of the other groups' files are needed.
  const site = registry.groups?.[SITE_GROUP]
  const groupUsers = new Map<string, string[]>()
  const groups: GroupStatus[] = []
  if (site) {
    const needed = neededFiles(root, site)
    const tracked = new Set(site.files)
    for (const [name, group] of Object.entries(registry.groups ?? {})) {
      const counts: GroupStatus['counts'] = {}
      for (const file of [...group.files, ...(group.needs ?? [])]) {
        // A section's file is reported with its section. The stylesheet is the site's look: no feature waits for a newer one.
        if (!tracked.has(file) || (file === LOOK_FILE && name !== SITE_GROUP)) continue
        const fileState = stateOf(file)
        if (fileState === 'missing' && !needed.has(file)) continue
        counts[fileState] = (counts[fileState] ?? 0) + 1
        groupUsers.set(file, [...(groupUsers.get(file) ?? []), name])
      }
      groups.push({ name, label: group.label, counts })
    }
  }

  const files = [...new Set([...users.keys(), ...groupUsers.keys()])]
    .sort()
    .map((file) => {
      const inGroups = groupUsers.get(file)
      return { path: file, state: stateOf(file), sections: users.get(file) ?? [], ...(inGroups ? { groups: inGroups } : {}) }
    })
    .filter((file) => file.state !== 'current')
  const updatable = sections
    .filter((section) => section.added && (section.counts.outdated ?? 0) > 0)
    .filter((section) => !section.counts.conflict && !section.counts.differs)
    .map((section) => section.dir)
  if (!site) return { version: registry.version, files, sections, updatable }
  const look = files.find((file) => file.path === LOOK_FILE)?.state
  const styles = isBehind(look) ? look : undefined
  const ofSite = files.filter((file) => file.groups?.includes(SITE_GROUP) && !(file.path === LOOK_FILE && styles))
  const siteFiles = {
    update: ofSite.some((file) => file.state === 'outdated' || file.state === 'missing'),
    blocked: ofSite.filter((file) => file.state === 'conflict' || file.state === 'differs').map((file) => file.path),
    ...(styles ? { styles } : {}),
  }
  return { version: registry.version, files, sections, groups, siteFiles, updatable }
}

/** Sections that stay an earlier release's while an update replaces files they share with others. */
export interface OlderSections {
  /** Nobody changed them: `add` brings them along when it is given their names. */
  outdated: string[]
  /** You changed files they need, so `add` would stop on them. */
  changed: string[]
}

/**
 * The sections of the site an update leaves behind: it is about to replace files they import, such as the type scale or
 * the buttons, and their own files are an earlier release's. They still build, but a page can then mix two looks.
 */
export function leftBehind(
  root: string,
  registry: Registry,
  lock: LockFile,
  sectionsPath: string,
  replaced: readonly string[],
  adding: readonly string[] = [],
): OlderSections {
  const older: OlderSections = { outdated: [], changed: [] }
  if (replaced.length === 0) return older
  const status = statusOf(root, registry, lock, sectionsPath)
  const behind = new Set(status.files.filter((file) => isBehind(file.state)).map((file) => file.path))
  for (const { dir, added } of status.sections) {
    const files = registry.items[dir]?.files ?? []
    // The stylesheet draws every section, though none imports it.
    const touched = replaced.some((file) => file === LOOK_FILE || files.includes(file))
    const own = files.filter((file) => file.startsWith(`${sectionsPath}/${dir}/`))
    if (!added || adding.includes(dir) || !touched || !own.some((file) => behind.has(file))) continue
    older[status.updatable.includes(dir) ? 'outdated' : 'changed'].push(dir)
  }
  return older
}
