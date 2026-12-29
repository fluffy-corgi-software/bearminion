import { z } from 'zod'
import type { UndoFile, UndoPlan } from '../api-types.js'
import { isAssetPath } from '../asset-paths.js'
import type { EditorContext } from '../editor-context.js'
import { limiter } from '../github-snapshot.js'
import { SCHEMA_VERSION_KEY } from '../migrate.js'
import { branchFor } from '../pr-scope.js'
import { REDIRECTS_KEY, targetPath } from '../redirects.js'
import { movedDocuments, undoChanges, undoFile, type UndoSource } from '../undo-plan.js'
import { fieldIssues } from '../validate.js'
import {
  isProjectPath,
  referencedAssets,
  type RestoreChange,
  type UndoSpace,
  type VersionCommit,
  VersionError,
  type VersionFile,
  type VersionsPort,
} from '../versions-types.js'
import { json, problem, readJsonBody, validation } from './body.js'
import { contextIn, rootOf } from './context.js'
import { documentText, readStoredJson } from './documents.js'
import { pendingUsesHidden } from './taxonomies.js'
import { checkUndo, followedRedirects, onStore, refuseChanges, storeWith, type Written } from './undo-checks.js'
import {
  addressOf,
  decoder,
  documentsOf,
  EDITS,
  type Item,
  keyAt,
  prefixOf,
  rowsIn,
  scopeOf,
  SHAPES,
  sharedScope,
  slugAt,
  subjectOf,
  VERSIONED,
} from './undo-subjects.js'

/*
 * `/versions/<sha>/undo`: what of a commit can be taken back, and taking the picked parts back in one new commit.
 * `undo-plan.ts` has the rules for one file. `undo-subjects.ts` says which document each file is, and `undo-checks.ts`
 * what stands in the way.
 */

/** Files read at a time. Locally each is a `git` of its own. */
const PARALLEL_FILES = 8

const encoder = new TextEncoder()

async function digest(bytes: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))
  return [...hash].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/* ---------- reading a commit ---------- */

type UndoAt = NonNullable<VersionsPort['undo']>

interface Plan {
  commit: VersionCommit
  items: Item[]
  changes: Map<Item, UndoFile['changes']>
  fingerprint: string
  space: UndoSpace
  scope: string
  /** The open pull request the commit waits on. */
  branch?: string
}

const changeId = (item: Item, id: string): string => `${item.file.path}#${id}`

/** Each file of the commit as it was, as the commit left it, and as it is now, with what can be undone in it. */
async function planUndo(
  root: EditorContext,
  port: VersionsPort,
  undo: UndoAt,
  sha: string,
  also: readonly string[],
  branch: string | undefined,
): Promise<Plan | null> {
  const found = await port.get(sha, also)
  if (!found) return null
  const { commit } = found
  const limited = limiter(PARALLEL_FILES)
  const old = (path: string) =>
    commit.parent === undefined ? Promise.resolve(undefined) : limited(() => port.read(commit.parent as string, path))
  const left = (path: string) => limited(() => port.read(commit.sha, path))

  // A document that got another name is looked at as one deleted and one made: whether it is the same one is decided
  // by what is in it, by the same rule wherever the commits come from.
  const files = found.files.flatMap((file): VersionFile[] => {
    if (file.status !== 'renamed' || file.from === undefined || !file.key?.endsWith('.json')) return [file]
    const { from, ...rest } = file
    const key = from.startsWith(prefixOf(file)) ? from.slice(prefixOf(file).length) : undefined
    return [
      { ...rest, status: 'added' },
      { path: from, status: 'deleted', ...(key === undefined ? {} : { key }) },
    ]
  })

  const loaded = await Promise.all(
    files.map(async (file) => {
      const { subject, code } = subjectOf(root, file)
      const context = code === undefined ? root : contextIn(root, code)
      const kept = subject.kind === 'asset' && file.status === 'added'
      const [before, after] = await Promise.all([
        file.status === 'added' ? undefined : old(file.from ?? file.path),
        file.status === 'deleted' || kept ? undefined : left(file.path),
      ])
      return { file, subject, code, context, before, after, kept }
    }),
  )

  const documents = loaded.flatMap((entry) => {
    const { file, subject, context, before, after } = entry
    if (subject.kind !== 'entry' && subject.kind !== 'term') return []
    if (file.status !== 'added' && file.status !== 'deleted') return []
    const read = documentsOf(subject, context, { before, after })
    return read && !('refused' in read) ? [{ path: file.path, status: file.status, value: read.source.before ?? read.source.after }] : []
  })
  const moves = new Map(
    movedDocuments(
      documents.filter((item) => item.status === 'deleted'),
      documents.filter((item) => item.status === 'added'),
    ).map(([from, to]) => [to, from] as const),
  )
  const movedAway = new Set(moves.values())
  const kept = loaded.filter(({ file }) => !movedAway.has(file.path))

  const provisional = kept.map((entry): Item => {
    const from = moves.get(entry.file.path)
    const before = from === undefined ? entry.before : loaded.find(({ file }) => file.path === from)?.before
    const read = SHAPES[entry.subject.kind] === 'file' ? null : documentsOf(entry.subject, entry.context, { before, after: entry.after })
    const file = from === undefined ? entry.file : { ...entry.file, from }
    const documents = read && !('refused' in read) ? read.source : { before: undefined, after: undefined }
    const source: UndoSource = {
      shape: 'file',
      path: file.path,
      ...(file.from === undefined ? {} : { from: file.from }),
      ...documents,
      now: undefined,
    }
    return {
      file,
      subject: entry.subject,
      context: entry.context,
      ...(entry.code === undefined ? {} : { code: entry.code }),
      prefix: prefixOf(entry.file),
      source,
      written: source,
      ...(before === undefined ? {} : { bytes: before }),
    }
  })

  const waiting = branch?.startsWith(branchFor(EDITS)) ? EDITS : undefined
  const scope = waiting ?? sharedScope(provisional)
  const space = await undo({ scope, ...(branch === undefined ? {} : { branch }) })

  const marks: string[] = []
  const items = await Promise.all(
    provisional.map(async (item, index): Promise<Item> => {
      const { file, subject, context, source } = item
      const entry = kept[index] as (typeof kept)[number]
      const [now, nowFrom] = await Promise.all([
        limited(() => space.read(file.path)),
        source.from === undefined ? undefined : limited(() => space.read(source.from as string)),
      ])
      marks[index] = [file.path, now && (await digest(now)), source.from, nowFrom && (await digest(nowFrom))].join('\n')
      if (entry.kept) {
        return {
          ...item,
          source: { ...source, after: 'kept', now: now && 'kept' },
          refused: 'It stays in the library. Delete it in Media.',
        }
      }
      const labels = Object.fromEntries(Object.values(root.sections).map((section) => [section.type, section.label]))
      const shape = SHAPES[subject.kind]
      const { bytes: before } = item
      if (shape !== 'file') {
        const read = documentsOf(subject, context, { before, after: entry.after, now })
        const there = nowFrom === undefined ? undefined : documentsOf(subject, context, { now: nowFrom })
        if (read && 'refused' in read) return { ...item, ...(await whole(item, entry.after, now, nowFrom)), refused: read.refused }
        if (read) {
          const place = there && !('refused' in there) ? there : undefined
          const extra = { shape, labels, address: (path: string) => addressOf(item, path) }
          return {
            ...item,
            source: { ...source, ...read.source, nowFrom: place?.source.now, ...extra },
            written: { ...source, ...read.written, nowFrom: place?.written.now, ...extra },
          }
        }
      }
      return { ...item, ...(await whole(item, entry.after, now, nowFrom)) }
    }),
  )

  const changes = new Map(items.map((item) => [item, undoChanges(item.source)] as const))
  await refuseChanges(root, space, scope, items, changes)
  linkRedirects(items, changes)
  return {
    commit,
    items,
    changes,
    fingerprint: (await digest(encoder.encode(marks.join('\n\n')))).slice(0, 32),
    space,
    scope,
    ...(branch === undefined ? {} : { branch }),
  }
}

/** A file whose parts are not told apart: its versions as text to compare, which is all the plan does with them. */
async function whole(item: Item, after?: Uint8Array, now?: Uint8Array, nowFrom?: Uint8Array): Promise<Pick<Item, 'source' | 'written'>> {
  const mark = async (bytes: Uint8Array | undefined) => (bytes === undefined ? undefined : digest(bytes))
  const [b, a, n, f] = await Promise.all([item.bytes, after, now, nowFrom].map(mark))
  const source: UndoSource = { ...item.source, shape: 'file', before: b, after: a, now: n, nowFrom: f }
  return { source, written: source }
}

/** The redirects a commit wrote because a page was deleted or moved go back with the page. */
function linkRedirects(items: readonly Item[], changes: Map<Item, UndoFile['changes']>): void {
  const list = items.find((item) => item.subject.kind === 'redirects' && item.source.shape === 'redirects')
  const rows = (list && changes.get(list))?.filter((change) => change.state === 'ready') ?? []
  if (!list || rows.length === 0) return
  const all = [...rowsIn(list.source.before), ...rowsIn(list.source.after)]
  const leadsTo = (from: string): string[] => all.filter((row) => row.from === from).map((row) => targetPath(row.to))
  for (const item of items) {
    if (item.subject.kind !== 'entry') continue
    const addresses = new Set([item.source.path, item.source.from ?? item.source.path].map((path) => addressOf(item, path)))
    const linked = rows.filter(({ id }) => addresses.has(id) || leadsTo(id).some((target) => addresses.has(target)))
    changes.set(
      item,
      (changes.get(item) ?? []).map((change) =>
        linked.length > 0 && (change.kind === 'page' || change.kind === 'address')
          ? { ...change, with: linked.map(({ id }) => changeId(list, id)) }
          : change,
      ),
    )
  }
}

function describePlan({ commit, items, changes, fingerprint }: Plan): UndoPlan {
  return {
    commit,
    fingerprint,
    files: items.flatMap((item): UndoFile[] => {
      const list = changes.get(item) ?? []
      if (list.length === 0) return []
      const { file, source } = item
      const document = source.shape === 'file' ? undefined : (source.now ?? source.nowFrom ?? source.after ?? source.before)
      const title = (document as { title?: unknown } | undefined)?.title
      return [
        {
          path: file.path,
          ...(file.from === undefined ? {} : { from: file.from }),
          ...(file.key === undefined ? {} : { key: file.key }),
          ...(file.asset ? { asset: true as const } : {}),
          ...(typeof title === 'string' && title !== '' ? { title } : {}),
          changes: list.map((change) => ({ ...change, id: changeId(item, change.id) })),
        },
      ]
    }),
  }
}

/* ---------- the routes ---------- */

const undoSchema = z
  .object({
    /** The ids of the changes to undo, as the GET lists them. */
    changes: z.array(z.string().min(1).max(2000)).min(1).max(5000),
    /** The GET's: the files have not changed since. */
    fingerprint: z.string().min(1).max(100),
  })
  .strict()

/** The document as its file had it before the commit, when that file is in today's content version. */
function currentText(context: EditorContext, { bytes, subject }: Item): string | undefined {
  if (bytes === undefined) return undefined
  const text = decoder.decode(bytes)
  const version = (JSON.parse(text) as Record<string, unknown>)[SCHEMA_VERSION_KEY]
  return !VERSIONED.has(subject.kind) || version === context.migrator.version ? text : undefined
}

/** "Undo 4 changes from a1b2c3d". */
const undoMessage = (count: number, short: string): string => `Undo ${count} ${count === 1 ? 'change' : 'changes'} from ${short}`

/**
 * `GET /versions/<sha>/undo` lists what the commit changed against the files as they are now, `POST` takes the picked
 * changes back. `?branch=` is the commit's `branch` from the list, when it waits on a pull request.
 */
export async function undoRoute(
  request: Request,
  context: EditorContext,
  port: VersionsPort,
  sha: string,
  also: readonly string[],
  branch: string | undefined,
): Promise<Response> {
  const { undo } = port
  if (!undo) return problem(404, 'no_undo', 'Commits cannot be undone here: the store has no undo.')
  // Files are found by their full keys whatever language the request edits.
  const root = rootOf(context)
  const undoAt: UndoAt = (where) => undo.call(port, where)
  if (request.method.toUpperCase() === 'GET') {
    const plan = await planUndo(root, port, undoAt, sha, also, branch)
    return plan ? json(200, describePlan(plan)) : problem(404, 'not_found', 'There is no such commit.')
  }

  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = undoSchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const plan = await planUndo(root, port, undoAt, sha, also, branch)
  if (!plan) return problem(404, 'not_found', 'There is no such commit.')
  if (plan.fingerprint !== parsed.data.fingerprint) {
    return problem(409, 'versions_moved', 'These files changed after you opened this list. Open it again to see them as they are now.')
  }
  const picked = new Set(parsed.data.changes)
  const picks = new Map<Item, Set<string>>()
  for (const [item, changes] of plan.changes) {
    for (const change of changes) {
      const id = changeId(item, change.id)
      if (!picked.delete(id)) continue
      if (change.state === 'blocked') return problem(409, 'versions_blocked', `${change.label}: ${change.reason ?? 'it cannot be undone.'}`)
      if (change.state === 'undone') return problem(409, 'versions_empty', `${change.label}: it is already as it was before the commit.`)
      picks.set(item, (picks.get(item) ?? new Set()).add(change.id))
    }
  }
  const [unknown] = picked
  if (unknown !== undefined) return problem(400, 'unknown_change', `"${unknown}" is not a change of this commit.`)

  const { space, commit } = plan
  const now = onStore(root, storeWith(space.store))
  const written: Written[] = []
  const assets = new Map<string, Uint8Array>()
  for (const [item, ids] of picks) {
    // On the file as it is written, unless a default it leaves out is part of what was picked.
    const inFile = new Set(undoChanges(item.written).map((change) => change.id))
    const { write, remove } = undoFile([...ids].every((id) => inFile.has(id)) ? item.written : item.source, ids)
    if (remove !== undefined && item.subject.kind !== 'asset') written.push({ item, key: keyAt(item, remove), value: undefined })
    if (!write) continue
    if (item.source.shape !== 'file') {
      const text = ids.has('page') ? currentText(root, item) : undefined
      written.push({ item, key: keyAt(item, write.path), value: write.value, ...(text === undefined ? {} : { text }) })
      continue
    }
    const bytes = item.bytes
    if (bytes === undefined) return problem(409, 'versions_blocked', `${item.file.path} cannot be read as it was before the commit.`)
    if (item.subject.kind === 'asset') assets.set(write.path, bytes)
    else written.push({ item, key: keyAt(item, write.path), value: decoder.decode(bytes) })
  }

  const text = ({ item, key, value, text: exact }: Written): string | undefined =>
    value === undefined ? undefined : (exact ?? (item.source.shape === 'file' ? (value as string) : documentText(root, key, value)))
  const as = (list: readonly Written[]) => new Map(list.map((entry) => [entry.key, text(entry)] as const))
  // The images the content points at again and that are gone since come back with it.
  const known = new Set(assets.keys())
  for (const entry of written) {
    for (const src of referencedAssets(entry.key, text(entry) ?? '')) {
      if (known.has(src) || !isAssetPath(src) || (await space.store.assetExists?.(src)) !== false) continue
      const bytes = (commit.parent ? await port.read(commit.parent, src) : undefined) ?? (await port.read(commit.sha, src))
      if (bytes !== undefined) assets.set(src, bytes)
      known.add(src)
    }
  }
  const back = new Set(assets.keys())
  const followed = await followedRedirects(onStore(root, storeWith(space.store, as(written), back)), written)
  if (followed !== undefined) {
    const index = written.findIndex(({ key }) => key === REDIRECTS_KEY)
    if (index !== -1) written[index] = { ...(written[index] as Written), value: followed }
    else {
      const prefix = plan.items.find((item) => item.file.key !== undefined)?.prefix ?? ''
      const file: VersionFile = { path: `${prefix}${REDIRECTS_KEY}`, status: 'modified', key: REDIRECTS_KEY }
      const stored = await readStoredJson(now, REDIRECTS_KEY, 'site')
      const source: UndoSource = { shape: 'redirects', path: file.path, before: undefined, after: undefined, now: stored }
      written.push({
        item: { file, subject: { kind: 'redirects' }, context: root, prefix, source, written: source },
        key: REDIRECTS_KEY,
        value: followed,
      })
    }
  }
  const refused = await checkUndo(onStore(root, storeWith(space.store, as(written), back)), now, written, pendingUsesHidden(root))
  if (refused) return refused

  const changes: RestoreChange[] = [...assets].map(([path, bytes]) => ({ path, bytes }))
  for (const entry of written) {
    const { item, key } = entry
    const path = key.startsWith('/') ? key.slice(1) : `${item.prefix}${key}`
    if (!isProjectPath(path)) throw new VersionError('invalid', `"${path}" is outside the project.`)
    const next = text(entry)
    if (next === (await space.store.read(key))) continue
    changes.push(
      next === undefined
        ? { path, remove: true }
        : { path, bytes: item.source.shape === 'file' && item.bytes ? item.bytes : encoder.encode(next) },
    )
  }
  if (changes.length === 0) throw new VersionError('empty', 'Those files are already as they were before the commit.')

  const count = [...picks.values()].reduce((sum, ids) => sum + ids.size, 0)
  const target = await placeOfUndo(undoAt, plan, picks)
  const result = await target.write(changes, undoMessage(count, commit.short))
  return json(201, { ...result, changes: count })
}

/**
 * Where the undo is written: where the files were read. A page that goes back to its earlier address is edited there
 * from then on, so that is where its pull request is, with what was pending at the address it leaves.
 */
async function placeOfUndo(
  undo: UndoAt,
  { scope, space, branch }: Plan,
  picks: ReadonlyMap<Item, ReadonlySet<string>>,
): Promise<UndoSpace> {
  const moved = [...picks].find(([item, ids]) => item.source.from !== undefined && ids.has('address') && scopeOf(item) === scope)
  if (!moved) return space
  const [item] = moved
  const back = scopeOf(item, slugAt(item.source.from ?? item.source.path))
  return undo({ scope: back, from: scope, ...(branch === undefined ? {} : { branch }) })
}
