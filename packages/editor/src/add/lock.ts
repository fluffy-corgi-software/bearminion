import fs from 'node:fs'
import path from 'node:path'
import { LOCK_FILE, REGISTRY_SCHEMA_VERSION, type LockFile, type Registry } from '../registry/types.js'

function isLockShape(value: unknown): value is Omit<LockFile, 'schemaVersion'> & { schemaVersion: unknown } {
  if (typeof value !== 'object' || value === null) return false
  const { template, files } = value as Record<string, unknown>
  if (typeof template !== 'string' || typeof files !== 'object' || files === null || Array.isArray(files)) return false
  return Object.values(files).every(
    (file) => typeof file === 'object' && file !== null && typeof file.version === 'string' && typeof file.hash === 'string',
  )
}

/** The site's lock file, or an empty one for the template when it has none. Throws, saying why, when it cannot be used. */
export function readLock(root: string, template: string): LockFile {
  const file = path.join(root, LOCK_FILE)
  if (!fs.existsSync(file)) return { schemaVersion: REGISTRY_SCHEMA_VERSION, template, files: {} }
  let lock: unknown
  try {
    lock = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`${LOCK_FILE} could not be read: ${error instanceof Error ? error.message : String(error)}`)
  }
  // The version first: a later format may well have another shape.
  const version = typeof lock === 'object' && lock !== null && 'schemaVersion' in lock ? lock.schemaVersion : undefined
  if (typeof version === 'number' && version > REGISTRY_SCHEMA_VERSION) {
    throw new Error(`${LOCK_FILE} was written by a newer bearminion. Update the package: npm install bearminion@latest.`)
  }
  if (version !== REGISTRY_SCHEMA_VERSION || !isLockShape(lock)) {
    throw new Error(`${LOCK_FILE} is not a lock file bearminion wrote. Restore it from git.`)
  }
  if (lock.template !== template) {
    throw new Error(`${LOCK_FILE} belongs to the "${lock.template}" template, and this is "${template}".`)
  }
  return { ...lock, schemaVersion: REGISTRY_SCHEMA_VERSION }
}

/**
 * Notes that `paths` now hold what `registry` has, keeping an older entry whose hash is still right: the file has not
 * changed since that release, and that release is the one a later update has to start from.
 */
export function recordFiles(lock: LockFile, registry: Registry, paths: readonly string[]): LockFile {
  const files = { ...lock.files }
  for (const file of paths) {
    const hash = registry.files[file]?.hash
    if (hash === undefined) continue
    if (files[file]?.hash !== hash) files[file] = { version: registry.version, hash }
  }
  return { ...lock, files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))) }
}

export function writeLock(root: string, lock: LockFile): void {
  fs.writeFileSync(path.join(root, LOCK_FILE), `${JSON.stringify(lock, null, 2)}\n`)
}
