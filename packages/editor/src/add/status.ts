import fs from 'node:fs'
import path from 'node:path'
import { SITE_GROUP } from '../registry/group-names.js'
import { hashContent } from '../registry/hash.js'
import type { LockFile, Registry, RegistryGroup } from '../registry/types.js'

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
  siteFiles?: { update: boolean; blocked: string[] }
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
      const target = path.join(root, file)
      const siteHash = fs.existsSync(target) ? hashContent(file, fs.readFileSync(target)) : undefined
      known = classify(siteHash, registry.files[file] ?? { hash: '', history: [] }, lock.files[file]?.hash)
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
        // A section's file is reported with its section.
        if (!tracked.has(file)) continue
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
  const ofSite = files.filter((file) => file.groups?.includes(SITE_GROUP))
  const siteFiles = {
    update: ofSite.some((file) => file.state === 'outdated' || file.state === 'missing'),
    blocked: ofSite.filter((file) => file.state === 'conflict' || file.state === 'differs').map((file) => file.path),
  }
  return { version: registry.version, files, sections, groups, siteFiles, updatable }
}
