import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { readLock } from './add/lock.js'
import { SECTIONS_PATH } from './add/apply.js'
import { LOOK_FILE } from './add/plan.js'
import { statusOf, type Status } from './add/status.js'
import type { EditorContext } from './editor-context.js'
import { SITE_GROUP } from './registry/group-names.js'
import { REGISTRY_SCHEMA_VERSION, type Registry } from './registry/types.js'
import { buildSiteStatus, type FileCounts, sectionState, type SiteFilesStatus, type SiteStatus } from './site-status.js'
import { VERSION } from './version.js'

/** The registry `bearminion add` copies from, shipped next to `dist/` (and next to `src/` in this repository). */
const REGISTRY_FILE = fileURLToPath(new URL('../registry/default/registry.json', import.meta.url))

function readCatalog(file: string): Registry | undefined {
  try {
    const registry = JSON.parse(fs.readFileSync(file, 'utf8')) as Registry
    return registry.schemaVersion === REGISTRY_SCHEMA_VERSION ? registry : undefined
  } catch {
    return undefined
  }
}

/** The site's files outside its sections, when the release tracks them. */
function siteFilesOf(status: Status): SiteFilesStatus | undefined {
  const group = status.groups?.find((candidate) => candidate.name === SITE_GROUP)
  if (!group) return undefined
  const styles = status.siteFiles?.styles
  const changed = status.files
    .filter((file) => file.groups?.includes(SITE_GROUP) && !(styles && file.path === LOOK_FILE))
    .map((file) => ({ path: file.path, state: sectionState({ [file.state]: 1 }) as SiteFilesStatus['changed'][number]['state'] }))
  return {
    total: Object.values(group.counts).reduce((sum, count) => sum + count, 0),
    changed,
    ...(styles ? { styles: { path: LOOK_FILE, state: styles === 'outdated' ? 'update' : 'conflict' } } : {}),
  }
}

/** Site status of a local project: its section files compared with this release, as `bearminion status` does. */
export function localSiteStatus(context: EditorContext, registryFile = REGISTRY_FILE): () => Promise<SiteStatus> {
  return async () => {
    const catalog = readCatalog(registryFile)
    let files: Record<string, FileCounts> | undefined
    let siteFiles: SiteFilesStatus | undefined
    let problem: string | undefined
    if (catalog) {
      try {
        const status = statusOf(context.root, catalog, readLock(context.root, catalog.template), SECTIONS_PATH)
        files = Object.fromEntries(status.sections.filter((section) => section.added).map((section) => [section.dir, section.counts]))
        siteFiles = siteFilesOf(status)
      } catch (error) {
        // An unreadable lock or file: the list still shows what is installed, with the reason it says no more.
        problem = error instanceof Error ? error.message : String(error)
      }
    }
    return buildSiteStatus({
      version: VERSION,
      mode: 'local',
      sections: context.sections,
      ...(catalog ? { catalog } : {}),
      ...(files ? { files } : {}),
      ...(siteFiles ? { siteFiles } : {}),
      ...(problem === undefined ? {} : { problem }),
    })
  }
}
