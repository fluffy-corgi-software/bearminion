import type { UndoFile } from '../api-types.js'
import { type Collection, sourceIssues } from '../collections.js'
import type { EditorContext } from '../editor-context.js'
import type { EntryTerms } from '../page.js'
import { redirectIssues, type Redirect, retarget, withoutTarget } from '../redirects.js'
import { isOrphanSection } from '../section-schema.js'
import type { Site } from '../site.js'
import type { ContentStore } from '../store-core.js'
import type { Taxonomy, Term } from '../taxonomies.js'
import type { FieldIssue } from '../validate.js'
import type { UndoSpace } from '../versions-types.js'
import { contentFailure, json, problem, validation } from './body.js'
import { contextIn, noun } from './context.js'
import { addedOrphans, loadStoredPages, missingAssets } from './documents.js'
import { readMediaFile } from './media-file.js'
import { entryRules, lockedMessage, reservedSlug, takenSlug } from './pages.js'
import { publishedAddresses, readRedirects, redirectWrites } from './redirects.js'
import { planSiteSave, readSite } from './site.js'
import { entryTermIssues, inUse, readTerms, subtree, termConflicts, termUses } from './taxonomies.js'
import { addressOf, EDITS, type Item, readCurrent, rowsIn, scopeOf, slugAt, slugOf } from './undo-subjects.js'

/*
 * What an undo is refused for (`undo.ts`): first what is known before anything is picked, so the list can say it, then
 * the checks a save runs, on the content as the undo would leave it.
 */

/* ---------- before anything is picked ---------- */

/** Marks as blocked, with the reason, what can be known to be refused before anything is picked. */
export async function refuseChanges(
  root: EditorContext,
  space: UndoSpace,
  scope: string,
  items: readonly Item[],
  changes: Map<Item, UndoFile['changes']>,
): Promise<void> {
  const open = (item: Item) => (changes.get(item) ?? []).some((change) => change.state === 'ready' || change.state === 'changed')
  const paths = items.filter(open).flatMap(({ file }) => [file.path, ...(file.from === undefined ? [] : [file.from])])
  const uncommitted = new Set(await space.uncommitted?.(paths))
  const here = onStore(root, storeWith(space.store))
  for (const item of items) {
    const list = changes.get(item) ?? []
    if (!open(item) && item.refused === undefined) continue
    const { file } = item
    let refused = item.refused
    if (refused === undefined && (uncommitted.has(file.path) || (file.from !== undefined && uncommitted.has(file.from)))) {
      refused = 'It has changes that are not committed. Commit them first.'
    }
    // Several documents go to one shared pull request, which would not have what waits in this one's own.
    if (refused === undefined && scope === EDITS && item.subject.kind !== 'asset' && (await space.pending?.(scopeOf(item)))) {
      refused = 'It has an open pull request of its own. Merge or close that one first.'
    }
    const context = item.code === undefined ? here : contextIn(here, item.code)
    const next: UndoFile['changes'] = []
    for (const change of list) {
      const reason =
        change.state === 'ready' || change.state === 'changed'
          ? (refused ?? (await refusedChange(context, space, { ...item, context }, change)))
          : undefined
      next.push(reason === undefined ? change : { ...change, state: 'blocked', reason })
    }
    changes.set(item, next)
  }
}

async function refusedChange(
  context: EditorContext,
  space: UndoSpace,
  item: Item,
  change: UndoFile['changes'][number],
): Promise<string | undefined> {
  const { subject, source } = item
  if (change.deletes) {
    if (subject.kind === 'site') return 'The site cannot be without its settings.'
    if (subject.kind === 'single' && subject.type.builtIn) return `Every site has its ${subject.type.label} page.`
    if (subject.kind === 'entry' && !entryRules(context, subject.type).delete) return lockedMessage('delete', subject.type)
    if (subject.kind === 'collection' && !subject.collection.delete)
      return `Deleting entries is turned off for ${subject.collection.label}.`
    return undefined
  }
  if (subject.kind === 'collection' && source.from !== undefined && !subject.collection.rename) {
    return `Renaming entries is turned off for ${subject.collection.label}.`
  }
  if (change.kind === 'section') {
    const id = change.id.slice(change.id.indexOf('/') + 1)
    const old = (source.before as { sections?: { id?: unknown; type?: unknown }[] } | undefined)?.sections?.find((item) => item.id === id)
    return old && isOrphanSection(context.sections, old) ? `The site has no "${String(old.type)}" section any more.` : undefined
  }
  if (subject.kind !== 'entry' && subject.kind !== 'term') return undefined
  const back = change.kind === 'page'
  if (!back && change.kind !== 'address') return undefined
  const path = back ? source.path : (source.from ?? source.path)
  const slug = slugOf(source.before) ?? slugAt(path)
  if (subject.kind === 'term') {
    const taken = back ? change.state === 'changed' : source.nowFrom !== undefined
    return taken ? 'A newer term has this key. Rename or delete it first.' : undefined
  }
  const { type } = subject
  if (!back && !entryRules(context, type).rename) return lockedMessage('rename', type)
  if (back && change.state === 'changed') return `A newer ${noun(type)} has this address. Rename or delete it first.`
  const loaded = await loadStoredPages(context, { allowMissing: true }, type)
  const taken = reservedSlug(context, type, slug) ?? loaded.response ?? (await takenSlug(context, type, slug, loaded.pages ?? []))
  if (taken) return ((await taken.json()) as { message: string }).message
  // Moved back, it is edited at that address again, where something else already waits.
  const waits = !back && (await space.pending?.(scopeOf(item, slug))) === true
  return waits ? `There is an open pull request for ${addressOf(item, path)} already. Merge or close it first.` : undefined
}

/* ---------- on the content as it would be ---------- */

/** A document the undo writes or deletes. */
export interface Written {
  item: Item
  key: string
  /** Undefined: the file goes. */
  value: unknown
  /** The file as it was, for a document that comes back whole. */
  text?: string
}

export const onStore = (context: EditorContext, store: ContentStore): EditorContext => ({ ...context, store })

/**
 * `store` as it would be with `files` written, or gone where the text is undefined, and `assets` back in place. It is
 * one place: nothing in it is kept apart any more.
 */
export function storeWith(
  store: ContentStore,
  files: ReadonlyMap<string, string | undefined> = new Map(),
  assets: ReadonlySet<string> = new Set(),
): ContentStore {
  const changed: Partial<ContentStore> = {
    read: async (key) => (files.has(key) ? files.get(key) : store.read(key)),
    exists: async (key) => (files.has(key) ? files.get(key) !== undefined : store.exists(key)),
    list: async (dir) => {
      const names = new Set(await store.list(dir))
      for (const [key, text] of files) {
        const slash = key.lastIndexOf('/')
        if (key.slice(0, slash) !== dir) continue
        if (text === undefined) names.delete(key.slice(slash + 1))
        else names.add(key.slice(slash + 1))
      }
      return names.size === 0 ? undefined : [...names].sort((a, b) => a.localeCompare(b))
    },
    apply: async () => {
      throw new Error('Nothing is written while an undo is checked.')
    },
    ...(store.assetExists ? { assetExists: async (src) => assets.has(src) || (await store.assetExists?.(src)) === true } : {}),
  }
  // The rest is the store's own, a class of the site's included.
  return Object.assign(Object.create(store) as ContentStore, changed, { scoped: undefined })
}

const named = (item: Item, issues: readonly FieldIssue[]): (FieldIssue & { document: string })[] =>
  issues.map((issue) => ({ ...issue, document: item.file.path }))

/** The checks a save runs on each document it writes, on the content as the undo would leave it. Null when all pass. */
export async function checkUndo(
  here: EditorContext,
  root: EditorContext,
  written: readonly Written[],
  hidden: boolean,
): Promise<Response | null> {
  const issues: (FieldIssue & { document: string })[] = []
  const lists = new Map<string, () => Promise<Response | null>>()
  const taxonomies = new Map<string, { context: EditorContext; before: EditorContext; taxonomy: Taxonomy; changed: Written[] }>()
  for (const entry of written) {
    const { item, value } = entry
    const { subject, code } = item
    const context = code === undefined ? here : contextIn(here, code)
    const now = item.source.now ?? item.source.nowFrom
    if (subject.kind === 'term') {
      const key = `${code ?? ''}/${subject.taxonomy.id}`
      const before = code === undefined ? root : contextIn(root, code)
      const known = taxonomies.get(key) ?? { context, before, taxonomy: subject.taxonomy, changed: [] }
      known.changed.push(entry)
      taxonomies.set(key, known)
    }
    if (value === undefined) continue
    if (subject.kind === 'collection') issues.push(...named(item, await markdownIssues(subject.collection, value as string)))
    if (item.source.shape === 'file') continue
    const read = readCurrent(subject, context, value)
    if ('refused' in read) return problem(409, 'versions_blocked', read.refused)
    if (read.issues.length > 0) {
      issues.push(...named(item, read.issues))
      continue
    }
    issues.push(...named(item, await missingAssets(context, value)))
    const sections = (document: unknown) => (document as { sections?: { id: string; type: string }[] } | undefined)?.sections ?? []
    if (item.source.shape === 'page') issues.push(...named(item, addedOrphans(context, sections(now), sections(value))))
    if (subject.kind === 'entry') {
      const { type } = subject
      const page = value as { slug: string; status?: 'published' | 'draft'; terms?: EntryTerms; translation?: string }
      const terms = await entryTermIssues(context, type, page, (now as { terms?: EntryTerms } | undefined)?.terms)
      if (terms instanceof Response) return terms
      issues.push(...named(item, terms))
      lists.set(`${code ?? ''}/${type.id}`, async () => (await loadStoredPages(context, { allowMissing: true }, type)).response ?? null)
      const loaded = page.translation === undefined ? null : await loadStoredPages(context, { allowMissing: true }, type)
      const twin = loaded?.pages?.find((other) => other.page.slug !== page.slug && other.page.translation === page.translation)
      if (twin) {
        const message = `"${twin.page.slug}" already uses the translation key "${page.translation}".`
        issues.push(...named(item, [{ path: 'translation', message }]))
      }
    }
    if (subject.kind === 'site') issues.push(...named(item, (await planSiteSave(here, value as Site)).issues))
    if (subject.kind === 'site' || subject.kind === 'overlay') {
      try {
        await readSite(context)
      } catch (error) {
        return contentFailure(error)
      }
    }
    if (subject.kind === 'media') {
      const media = await readMediaFile(here, item.file.key ?? '')
      if (media instanceof Response) return media
    }
    if (subject.kind === 'redirects') issues.push(...named(item, await redirectProblems(here, item, rowsIn(read.parsed))))
  }
  if (issues.length > 0) {
    return json(400, { error: 'validation', message: 'The undo would leave content that cannot be saved.', issues })
  }
  for (const check of lists.values()) {
    const refused = await check()
    if (refused) return refused
  }
  for (const { context, before, taxonomy, changed } of taxonomies.values()) {
    const refused = await checkTerms(context, before, taxonomy, changed, hidden)
    if (refused) return refused
  }
  return null
}

async function markdownIssues(collection: Collection, source: string): Promise<FieldIssue[]> {
  try {
    return await sourceIssues(collection, source)
  } catch (error) {
    return [{ path: '(root)', message: error instanceof Error ? error.message : String(error) }]
  }
}

/** Rows that come back and lead nowhere now, or start at a page that is there. */
async function redirectProblems(here: EditorContext, item: Item, rows: readonly Redirect[]): Promise<FieldIssue[]> {
  const known = new Map(rowsIn(item.source.now).map((row) => [row.from, row.to] as const))
  const returned = rows.flatMap((row, index) => (known.get(row.from) === row.to ? [] : [index]))
  if (returned.length === 0) return []
  const live = await publishedAddresses(here)
  if (live instanceof Response) return []
  return redirectIssues(rows, live).filter((issue) => returned.some((index) => issue.path.startsWith(`redirects.${index}.`)))
}

/** What Taxonomies would refuse: a term in use, or with others under it, that goes, moves or changes its key. */
async function checkTerms(
  context: EditorContext,
  before: EditorContext,
  taxonomy: Taxonomy,
  changed: readonly Written[],
  /** Open pull requests, whose uses of a term are not counted. */
  hidden: boolean,
): Promise<Response | null> {
  const [stored, then] = [await readTerms(context, taxonomy), await readTerms(before, taxonomy)]
  if (stored instanceof Response) return stored
  const terms = stored.map(({ term }) => term)
  const old = then instanceof Response ? [] : then.map(({ term }) => term)
  const uses = await termUses(context, taxonomy)
  if (uses instanceof Response) return uses
  for (const { item, key, value } of changed) {
    const slug = slugAt(key)
    if (value === undefined) {
      const under = terms.filter((term) => term.parent === slug).map((term) => term.slug)
      if (under.length > 0) {
        return json(409, {
          error: 'term_has_children',
          message: `"${slug}" cannot be deleted: ${under.join(', ')} ${under.length === 1 ? 'is' : 'are'} under it. Move or delete them first.`,
          children: under,
        })
      }
      const usedBy = uses.get(slug) ?? []
      if (usedBy.length > 0) return inUse(slug, item.source.from === undefined ? 'delete' : 'rename', usedBy, hidden)
      continue
    }
    const term = value as Term
    const others = terms.filter((other) => other.slug !== term.slug)
    const conflicts = termConflicts(taxonomy, term, others)
    if (conflicts.length > 0) return validation(conflicts)
    const was = old.find((other) => other.slug === term.slug)
    if (was && (was.parent ?? null) !== (term.parent ?? null)) {
      const usedBy = [...subtree(terms, term.slug)].flatMap((moved) => uses.get(moved) ?? [])
      if (usedBy.length > 0) return inUse(term.slug, 'move', usedBy, hidden)
    }
  }
  return null
}

/** The redirects once pages have gone or moved: rows follow a page that moved, and go with one that is gone. */
export async function followedRedirects(here: EditorContext, written: readonly Written[]): Promise<Written['value']> {
  const moved = written.flatMap(({ item, value }) => {
    if (item.subject.kind !== 'entry' || value !== undefined) return []
    const target = written.find((other) => other.item === item && other.value !== undefined)
    return [{ from: addressOf(item, item.source.path), to: target && addressOf(item, item.source.from ?? item.source.path) }]
  })
  if (moved.length === 0) return undefined
  const stored = await readRedirects(here)
  if (stored instanceof Response) return undefined
  const next = moved.reduce((rows, { from, to }) => (to === undefined ? withoutTarget(rows, from) : retarget(rows, from, to)), stored)
  return redirectWrites(stored, next)[0]?.[1]
}
