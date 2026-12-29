import { compare, excerpt, excerpts, fieldLabel, fieldName, isRecord, leaves, rowLabel, settingWords, siteArea } from './changes.js'
import { isDraft } from './routing.js'
import { stableStringify } from './stable-json.js'

/*
 * Undoing a commit, part by part. A commit took a file from one state to another (`before`, `after`), and the file may
 * have moved on since (`now`). Each part the commit changed is one change that can be taken back on its own: undoing it
 * puts that part of the file as it is now back to `before`, and leaves the rest of the file alone. Pure, so the same
 * rules hold for a local project and for GitHub. `api/undo.ts` reads the files, asks what else is in the way and writes.
 *
 * What belongs together is one change, since half of it breaks the content: an image with its alt text and position, a
 * heading with its marks (they are positions in the text), a link with its label. So is a list: its items have no ids,
 * and one item added on top would read as every item changed.
 */

export type UndoState =
  /** As the commit left it: undoing it loses nothing newer. */
  | 'ready'
  /** Changed again since the commit. Undoing it loses the newer value, `now`. */
  | 'changed'
  /** Already as it was before the commit. */
  | 'undone'
  /** It cannot be undone, for the `reason` given. */
  | 'blocked'

export interface UndoChange {
  /** Names the change in the request that undoes it. */
  id: string
  /** `page`: a whole document made or deleted. `address`: one that moved. `row`: a redirect, or an image's alt text. */
  kind: 'page' | 'address' | 'field' | 'section' | 'order' | 'row' | 'file'
  /** "Hero · heading". */
  label: string
  /** "#intro › heading", for whoever wants to find it in the file. */
  path?: string
  state: UndoState
  /** What the file says now. Absent when it has none. */
  now?: string
  /** What it says after the undo. Absent when it has none then. */
  after?: string
  /** Undoing it deletes the document. */
  deletes?: true
  /** Undoing it publishes the document, a draft now. */
  publishes?: true
  /** Changes that go with this one: the redirect written when a page was deleted or moved. */
  with?: string[]
  /** `blocked`: why. */
  reason?: string
}

/** What kind of file it is, which says what its parts are. */
export type UndoShape =
  /** A document with sections: a page, an entry, a single, a listing page, an archive template. */
  | 'page'
  /** A document of fields that is made and deleted as a whole: a term. */
  | 'fields'
  /** `site.json`. */
  | 'site'
  /** Another language's settings, laid over `site.json`: a file that is not there is one with nothing in it. */
  | 'overlay'
  | 'redirects'
  /** What the image library knows of its images. */
  | 'media'
  /** Anything else, taken whole: Markdown, an image, JSON the editor does not know. The values are compared as text. */
  | 'file'

export interface UndoSource {
  shape: UndoShape
  /** Where the commit left the file, or where it was when the commit deleted it. */
  path: string
  /** The commit moved it from here. */
  from?: string
  /** The parsed document, or the text of a `file`, before and after the commit. Undefined: it was not there. */
  before: unknown
  after: unknown
  /** What is at `path` now. */
  now: unknown
  /** What is at `from` now. */
  nowFrom?: unknown
  /** Names of the section types, by type. */
  labels?: Readonly<Record<string, string>>
  /** The address of a document stored at a path, for a move to say. Default: the path. */
  address?: (path: string) => string
}

/** What an undo makes of one file. */
export interface UndoneFile {
  write?: { path: string; value: unknown }
  remove?: string
}

type Doc = Record<string, unknown>
interface Section extends Doc {
  id: string
  type: string
}

const same = (a: unknown, b: unknown): boolean =>
  a === b || (a !== undefined && b !== undefined && stableStringify(a) === stableStringify(b))

const stateOf = (before: unknown, after: unknown, now: unknown): UndoState =>
  same(now, before) ? 'undone' : same(now, after) ? 'ready' : 'changed'

/* ---------- values as people read them ---------- */

const TITLES = ['title', 'heading', 'label', 'name', 'question', 'tag', 'text', 'value', 'alt', 'from', 'src']

function titleOf(item: unknown): string {
  if (typeof item === 'string') return item
  if (Array.isArray(item)) return item.map(titleOf).join(' | ')
  if (!isRecord(item)) return JSON.stringify(item) ?? ''
  const key = TITLES.find((name) => typeof item[name] === 'string' && item[name] !== '')
  return key === undefined ? JSON.stringify(item) : (item[key] as string)
}

const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

function textOf(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    if (value.length === 0) return 'none'
    const names = value.map(titleOf).join(', ')
    return value.every((item) => typeof item === 'string') ? names : `${value.length} ${value.length === 1 ? 'item' : 'items'}: ${names}`
  }
  if (!isRecord(value)) return JSON.stringify(value)
  if (typeof value.src === 'string') return `${fileName(value.src)}${value.alt ? ` (“${String(value.alt)}”)` : ''}`
  if (typeof value.href === 'string') return `${titleOf(withoutKeys(value, ['href']))} (${value.href})`
  return JSON.stringify(value)
}

const withoutKeys = (value: Doc, keys: readonly string[]): Doc =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)))

const MORE = 3

/** `now` and `after` as two texts that differ: where the short form is the same, by the values inside that are not. */
function texts(now: unknown, after: unknown): { now?: string; after?: string } {
  let [a, b] = [textOf(now), textOf(after)]
  if (a !== undefined && a === b && !same(now, after)) {
    const inner = compare(leaves(now), leaves(after))
    const list = (side: 'before' | 'after') =>
      [
        ...inner.slice(0, MORE).map((change) => `${fieldName(change.path)}: ${change[side] ?? 'none'}`),
        ...(inner.length > MORE ? [`${inner.length - MORE} more`] : []),
      ].join('; ')
    ;[a, b] = [list('before'), list('after')]
  }
  return said(a, b)
}

function said(now: string | undefined, after: string | undefined): { now?: string; after?: string } {
  if (now !== undefined && after !== undefined) {
    const [a, b] = excerpts(now, after)
    return { now: a, after: b }
  }
  return { ...(now === undefined ? {} : { now: excerpt(now) }), ...(after === undefined ? {} : { after: excerpt(after) }) }
}

/* ---------- the fields of a document ---------- */

/** One field, with the keys beside it that only make sense together with it. */
interface Unit {
  /** The object that holds it. */
  at: readonly string[]
  /** The field's own key, then those of a text's marks: the file may have them by now, whatever the commit had. */
  keys: readonly string[]
}

const unitPath = ({ at, keys }: Unit): string => [...at, keys[0]].join('.')

/** Objects that are only a place for their fields: not there and empty are the same. */
const CONTAINERS = new Set(['seo', 'fields', 'terms', 'props', 'header', 'footer', 'theme', 'consent', 'analytics'])
/** One value, whatever it holds. */
const WHOLE = new Set(['jsonLd'])

/** A heading's marks (`marks`, `em`) and the site name's (`nameMarks`, `nameEm`) are positions in its text. */
const markKeys = (key: string): string[] => (key === 'heading' ? ['marks', 'em'] : [`${key}Marks`, `${key}Em`])

/** An image or a link: its parts are one value. */
const isValue = (value: unknown): boolean => isRecord(value) && (typeof value.src === 'string' || typeof value.href === 'string')

function holdsFields(key: string, before: unknown, after: unknown): boolean {
  if (WHOLE.has(key) || isValue(before) || isValue(after)) return false
  const [b, a] = [isRecord(before), isRecord(after)]
  if (b && a) return true
  return CONTAINERS.has(key) && ((b && after === undefined) || (a && before === undefined))
}

/** The fields that differ between two objects, going into the ones that only hold others. */
function changedUnits(before: Doc, after: Doc, at: readonly string[] = []): Unit[] {
  const units: Unit[] = []
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  const marks = new Set(names.flatMap(markKeys))
  for (const name of names) {
    if (marks.has(name)) continue
    if (holdsFields(name, before[name], after[name])) {
      units.push(...changedUnits((before[name] ?? {}) as Doc, (after[name] ?? {}) as Doc, [...at, name]))
      continue
    }
    const unit = { at, keys: [name, ...markKeys(name)] }
    if (!same(pick(before, unit), pick(after, unit))) units.push(unit)
  }
  return units
}

/** The unit's value in the object that holds it: the field's own, or a text and its marks. */
function pick(holder: unknown, { keys }: Unit): unknown {
  if (!isRecord(holder)) return undefined
  const [name = '', ...marks] = keys
  const found = marks.filter((key) => holder[key] !== undefined)
  return found.length === 0 ? holder[name] : { text: holder[name], ...Object.fromEntries(found.map((key) => [key, holder[key]])) }
}

function holderOf(document: unknown, at: readonly string[]): unknown {
  let holder = document
  for (const key of at) holder = isRecord(holder) ? holder[key] : undefined
  return holder
}

/** `document` with the unit as `before` has it. An object that `before` did not have goes when nothing is left in it. */
function withUnit(document: Doc, before: Doc, unit: Unit, depth = 0): Doc {
  const key = unit.at[depth]
  if (key === undefined) {
    const next = withoutKeys(document, unit.keys)
    for (const name of unit.keys) if (before[name] !== undefined) next[name] = before[name]
    return next
  }
  const [inner, old] = [document[key], before[key]]
  const next = withUnit(isRecord(inner) ? inner : {}, isRecord(old) ? old : {}, unit, depth + 1)
  if (old === undefined && Object.keys(next).length === 0) return withoutKeys(document, [key])
  return { ...document, [key]: next }
}

/** Names of whole images and links, whose last key alone says too little. */
const UNIT_NAMES: Record<string, string> = {
  primary: 'main button',
  secondary: 'second button',
  cta: 'button',
  link: 'link',
  brandLogo: 'logo',
  jsonLd: 'structured data',
  translation: 'translation link',
}

function unitName(path: string): string {
  const last = path.slice(path.lastIndexOf('.') + 1)
  return Object.hasOwn(UNIT_NAMES, last) ? (UNIT_NAMES[last] as string) : fieldName(path)
}

/** A text with marks by its words. When only its formatting differs, both sides have the same ones and one says so. */
function unitTexts(unit: Unit, now: unknown, after: unknown): { now?: string; after?: string } {
  const marked = (value: unknown) => isRecord(value) && unit.keys.slice(1).some((key) => value[key] !== undefined)
  if (!marked(now) && !marked(after)) return texts(now, after)
  const words = (value: unknown) => textOf(marked(value) ? (value as Doc).text : value)
  const [a, b] = [words(now), words(after)]
  return a !== undefined && a === b && !same(now, after) ? said(a, `${b} (with its earlier formatting)`) : said(a, b)
}

/* ---------- sections ---------- */

function sectionsOf(document: unknown): Section[] {
  if (!isRecord(document) || !Array.isArray(document.sections)) return []
  return document.sections.filter((item): item is Section => isRecord(item) && typeof item.id === 'string')
}

const byId = (sections: readonly Section[], id: string): Section | undefined => sections.find((section) => section.id === id)

function sectionName(section: Section, labels: UndoSource['labels']): string {
  return labels?.[section.type] ?? section.type
}

/** "Text: A page of plain words." */
function sectionText(section: Section | undefined, labels: UndoSource['labels']): string | undefined {
  if (!section) return undefined
  const props = isRecord(section.props) ? section.props : {}
  const title = [props.heading, props.title, section.anchor].find((value) => typeof value === 'string' && value !== '')
  return `${sectionName(section, labels)}${title ? `: ${String(title)}` : ''}`
}

/** The ids both lists have, in the order of the first. */
const shared = (sections: readonly Section[], others: readonly Section[]): string[] =>
  sections.filter((section) => byId(others, section.id)).map((section) => section.id)

/** Whether `sections` and `others` have the sections of both in the same order. */
const sameOrder = (sections: readonly Section[], others: readonly Section[]): boolean =>
  shared(sections, others).join('|') === shared(others, sections).join('|')

/** `sections` with those `order` also has in its order. The others keep their place behind the one before them. */
function reorder(sections: readonly Section[], order: readonly Section[]): Section[] {
  const placed: Section[] = shared(order, sections).map((id) => byId(sections, id) as Section)
  sections.forEach((section, index) => {
    if (byId(order, section.id)) return
    const previous = sections[index - 1]
    placed.splice(previous ? placed.findIndex((item) => item.id === previous.id) + 1 : 0, 0, section)
  })
  return placed
}

/** `section` put back beside the neighbours it had in `order`. */
function insert(sections: readonly Section[], section: Section, order: readonly Section[]): Section[] {
  const at = order.findIndex((item) => item.id === section.id)
  const index = (item: Section) => sections.findIndex((other) => other.id === item.id)
  const previous = order
    .slice(0, at)
    .reverse()
    .find((item) => index(item) !== -1)
  const following = order.slice(at + 1).find((item) => index(item) !== -1)
  const place = previous ? index(previous) + 1 : following ? index(following) : sections.length
  return [...sections.slice(0, place), section, ...sections.slice(place)]
}

/** The sections the commit added, removed or replaced with one of another type, by id. */
function sectionPairs(source: UndoSource): { id: string; before?: Section; after?: Section }[] {
  const [before, after] = [sectionsOf(source.before), sectionsOf(source.after)]
  return [...new Set([...before, ...after].map((section) => section.id))].flatMap((id) => {
    const pair = { id, before: byId(before, id), after: byId(after, id) }
    return pair.before?.type === pair.after?.type ? [] : [pair]
  })
}

function sectionChanges(source: UndoSource, now: unknown): UndoChange[] {
  const { labels } = source
  const [before, after, current] = [sectionsOf(source.before), sectionsOf(source.after), sectionsOf(now)]
  const changes: UndoChange[] = []
  for (const { id, before: old, after: next } of sectionPairs(source)) {
    const here = byId(current, id)
    const [was, is] = [old && sectionName(old, labels), next && sectionName(next, labels)]
    changes.push({
      id: `sections/${id}`,
      kind: 'section',
      label: was && is ? `${was} section replaced with ${is}` : was ? `${was} section removed` : `${is} section added`,
      path: `sections › ${id}`,
      state: stateOf(old, next, here),
      ...said(sectionText(here, labels), sectionText(old, labels)),
    })
  }
  if (!sameOrder(before, after)) {
    const names = (list: readonly Section[]) => list.map((section) => sectionName(section, labels)).join(', ')
    changes.push({
      id: 'sections',
      kind: 'order',
      label: 'Section order',
      state: sameOrder(current, before) ? 'undone' : sameOrder(current, after) ? 'ready' : 'changed',
      ...said(names(current), names(reorder(current, before))),
    })
  }
  for (const section of after) {
    const old = byId(before, section.id)
    if (!old || old.type !== section.type) continue
    const here = byId(current, section.id)
    const gone = here?.type !== section.type
    const anchor = typeof section.anchor === 'string' && section.anchor !== '' ? `#${section.anchor}` : section.type
    for (const unit of changedUnits(withoutKeys(old, ['id']), withoutKeys(section, ['id']))) {
      const path = unitPath(unit)
      const value = pick(holderOf(here, unit.at), unit)
      const target = pick(holderOf(old, unit.at), unit)
      changes.push({
        id: `sections/${section.id}/${path}`,
        kind: 'field',
        label: rowLabel(sectionName(section, labels), unitName(path)),
        path: `${anchor} › ${fieldLabel(path)}`,
        ...(gone
          ? { state: 'blocked', reason: 'This section was deleted since.', ...said(undefined, unitTexts(unit, target, target).after) }
          : { state: stateOf(target, pick(holderOf(section, unit.at), unit), value), ...unitTexts(unit, value, target) }),
      })
    }
  }
  return changes
}

function undoSections(source: UndoSource, now: Doc, picked: ReadonlySet<string>): Section[] {
  const [before, after] = [sectionsOf(source.before), sectionsOf(source.after)]
  let sections = sectionsOf(now).map((section) => {
    const [old, next] = [byId(before, section.id), byId(after, section.id)]
    if (!old || !next || old.type !== next.type || section.type !== next.type) return section
    return changedUnits(withoutKeys(old, ['id']), withoutKeys(next, ['id']))
      .filter((unit) => picked.has(`sections/${section.id}/${unitPath(unit)}`))
      .reduce<Doc>((document, unit) => withUnit(document, old, unit), section) as Section
  })
  for (const { id, before: old } of sectionPairs(source)) {
    if (!picked.has(`sections/${id}`)) continue
    if (!old) sections = sections.filter((section) => section.id !== id)
    else if (byId(sections, id)) sections = sections.map((section) => (section.id === id ? old : section))
    else sections = insert(sections, old, before)
  }
  return picked.has('sections') ? reorder(sections, before) : sections
}

/* ---------- files that are lists of rows ---------- */

type Rows = Map<string, Doc>

/** The rows of a file by what tells them apart: a redirect by its old address, an alt text by its image. */
function rowsOf(shape: 'redirects' | 'media', document: unknown): Rows {
  if (!isRecord(document)) return new Map()
  if (shape === 'media') {
    const images = isRecord(document.images) ? document.images : {}
    return new Map(Object.entries(images).flatMap(([src, image]) => (isRecord(image) ? [[src, image] as const] : [])))
  }
  const list = Array.isArray(document.redirects) ? document.redirects : []
  return new Map(list.flatMap((row) => (isRecord(row) && typeof row.from === 'string' ? [[row.from, row] as const] : [])))
}

/** What a row says, without the dates it was written on. */
const rowValue = (row: Doc | undefined): Doc | undefined => row && withoutKeys(row, ['createdAt', 'updatedAt'])

function rowText(shape: 'redirects' | 'media', row: Doc | undefined): string | undefined {
  if (!row) return undefined
  if (shape === 'media') return typeof row.alt === 'string' && row.alt !== '' ? row.alt : 'no alt text'
  return `goes to ${String(row.to)}${row.status === undefined ? '' : ` (${String(row.status)})`}`
}

function changedRows(shape: 'redirects' | 'media', source: UndoSource): string[] {
  const [before, after] = [rowsOf(shape, source.before), rowsOf(shape, source.after)]
  return [...new Set([...before.keys(), ...after.keys()])].filter((key) => !same(rowValue(before.get(key)), rowValue(after.get(key))))
}

function rowChanges(shape: 'redirects' | 'media', source: UndoSource): UndoChange[] {
  const [before, after, now] = [source.before, source.after, source.now].map((document) => rowsOf(shape, document)) as [Rows, Rows, Rows]
  return changedRows(shape, source).map((key) => {
    const [old, here] = [before.get(key), now.get(key)]
    const state = stateOf(rowValue(old), rowValue(after.get(key)), rowValue(here))
    return {
      id: key,
      kind: 'row',
      label: shape === 'media' ? fileName(key) : key,
      state,
      ...said(rowText(shape, here), rowText(shape, old)),
    }
  })
}

function undoRows(shape: 'redirects' | 'media', source: UndoSource, picked: ReadonlySet<string>): Doc {
  const before = rowsOf(shape, source.before)
  const rows = rowsOf(shape, source.now)
  for (const key of changedRows(shape, source)) {
    if (!picked.has(key)) continue
    const old = before.get(key)
    if (old) rows.set(key, old)
    else rows.delete(key)
  }
  const kept = isRecord(source.now) ? source.now : {}
  return shape === 'media' ? { ...kept, images: Object.fromEntries(rows) } : { ...kept, redirects: [...rows.values()] }
}

/* ---------- a whole file ---------- */

const PAGE = 'page'
const ADDRESS = 'address'
const FILE = 'file'

/** Where the document is now, and what it says there. Undefined once it is at neither of its places. */
function placeNow(source: UndoSource): { path: string; value: Doc } | undefined {
  if (source.shape === 'overlay') return { path: source.path, value: isRecord(source.now) ? source.now : {} }
  if (isRecord(source.now)) return { path: source.path, value: source.now }
  if (source.from !== undefined && isRecord(source.nowFrom)) return { path: source.from, value: source.nowFrom }
  return undefined
}

/** Fields the page's other changes speak for: its sections, and its slug, which is its address. */
const OWN_ROWS = ['sections', 'slug']
const fieldsOf = (document: unknown): Doc => (isRecord(document) ? withoutKeys(document, OWN_ROWS) : {})

const titleIn = (document: unknown): string | undefined =>
  isRecord(document) && typeof document.title === 'string' ? document.title : undefined

/** The document was made, or deleted, by the commit: one change, whatever is in it. */
function wholeChange(source: UndoSource): UndoChange {
  const made = source.before === undefined
  const { now } = source
  const name = (document: unknown) => (document === undefined ? undefined : (titleIn(document) ?? fileName(source.path)))
  return {
    id: PAGE,
    kind: 'page',
    label: made ? 'Added' : 'Deleted',
    state: stateOf(source.before, source.after, now),
    ...texts(name(now), name(source.before)),
    ...(made ? { deletes: true as const } : {}),
  }
}

/** A file taken whole that got another name. It goes back as it was, while it is as the commit left it. */
function movedFile({ before, after, now, nowFrom, path, from = path, address = (value) => value }: UndoSource): UndoChange {
  const back = now === undefined && same(nowFrom, before)
  const ready = same(now, after) && nowFrom === undefined
  return {
    id: FILE,
    kind: 'file',
    label: 'Moved',
    ...(back || ready ? { state: back ? 'undone' : 'ready' } : { state: 'blocked', reason: 'This file was changed since.' }),
    now: address(back ? from : path),
    after: address(from),
  }
}

/** Each part of the file that the commit changed, and what undoing it would do to the file as it is now. */
export function undoChanges(source: UndoSource): UndoChange[] {
  const { shape, before, after } = source
  if (shape === 'redirects' || shape === 'media') return rowChanges(shape, source)
  if (shape === 'file') {
    if (source.from !== undefined) return [movedFile(source)]
    if (same(before, after)) return []
    const state = stateOf(before, after, source.now)
    const made = before === undefined
    return [
      {
        id: FILE,
        kind: 'file',
        label: made ? 'Added' : after === undefined ? 'Deleted' : 'Changed',
        // Its parts are not told apart, so whatever was written to it since would be lost with it.
        ...(state === 'changed' ? { state: 'blocked', reason: 'This file was changed since.' } : { state }),
        ...(made ? { deletes: true as const } : {}),
      },
    ]
  }
  if (shape !== 'overlay' && (before === undefined) !== (after === undefined)) return [wholeChange(source)]

  const here = placeNow(source)
  const changes: UndoChange[] = []
  if (source.from !== undefined) {
    const address = source.address ?? ((path: string) => path)
    changes.push({
      id: ADDRESS,
      kind: 'address',
      label: 'Address',
      state: here?.path === source.from ? 'undone' : 'ready',
      now: address(here?.path ?? source.path),
      after: address(source.from),
    })
  }
  const [old, next] = [fieldsOf(before), fieldsOf(after)]
  const undrafted: Unit[] = []
  for (const unit of changedUnits(old, next)) {
    const path = unitPath(unit)
    const [target, left, value] = [old, next, here?.value].map((document) => pick(holderOf(document, unit.at), unit))
    const { area, inner } = shape === 'site' || shape === 'overlay' ? siteArea(path) : { area: '', inner: path }
    // A setting has a value where the file leaves it out: a page without a status is published.
    const setting = settingWords(path, [target, left, value])
    const [was, is, says] = setting?.words ?? []
    if (setting && was === is) continue
    if (says === 'draft' && was === 'published') undrafted.push(unit)
    changes.push({
      id: `field/${path}`,
      kind: 'field',
      label: rowLabel(area, setting?.name ?? unitName(inner)),
      path: fieldLabel(path),
      ...(setting
        ? { state: stateOf(was, is, says), now: says, after: was }
        : { state: stateOf(target, left, value), ...unitTexts(unit, value, target) }),
    })
  }
  // A type with a draft switch of its own can have a status as well: the page is published when neither is left.
  if (here && !isDraft(undrafted.reduce<Doc>((document, unit) => withUnit(document, old, unit), here.value))) {
    const ids = new Set(undrafted.map((unit) => `field/${unitPath(unit)}`))
    for (const change of changes) if (ids.has(change.id)) change.publishes = true
  }
  if (shape === 'page') changes.push(...sectionChanges(source, here?.value))
  if (here) return changes
  const reason = 'It was deleted, or its address changed, since.'
  return changes.map(({ now: _now, reason: _reason, ...change }) => ({ ...change, state: 'blocked', reason }))
}

/** The file with the `picked` changes (ids of {@link undoChanges}) undone and everything else in it as it is now. */
export function undoFile(source: UndoSource, picked: ReadonlySet<string>): UndoneFile {
  const { shape, before, path } = source
  if (picked.size === 0) return {}
  if (shape === 'redirects' || shape === 'media') {
    const value = undoRows(shape, source, picked)
    return before === undefined && rowsOf(shape, value).size === 0 ? { remove: path } : { write: { path, value } }
  }
  if (picked.has(FILE) && source.from !== undefined) return { write: { path: source.from, value: before }, remove: path }
  if (picked.has(FILE) || picked.has(PAGE)) return before === undefined ? { remove: path } : { write: { path, value: before } }
  const here = placeNow(source)
  if (!here) return {}
  const [old, next] = [fieldsOf(before), fieldsOf(source.after)]
  let value = changedUnits(old, next)
    .filter((unit) => picked.has(`field/${unitPath(unit)}`))
    .reduce<Doc>((document, unit) => withUnit(document, old, unit), here.value)
  if (shape === 'overlay' && Object.keys(value).length === 0) return { remove: path }
  if (shape === 'page' && Array.isArray(value.sections)) value = { ...value, sections: undoSections(source, here.value, picked) }
  if (source.from === undefined || !picked.has(ADDRESS)) return { write: { path: here.path, value } }
  // Back to its earlier address, with whatever was written to it since the move.
  const slug = isRecord(before) ? before.slug : undefined
  return { write: { path: source.from, value: slug === undefined ? value : { ...value, slug } }, remove: here.path }
}

/* ---------- telling a move from a delete ---------- */

const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1)

/** How much of two documents is the same: the share of the values in both, where 1 is all of them. */
function likeness(a: unknown, b: unknown): number {
  const [left, right] = [leaves(a), leaves(b)]
  const equal = [...left].filter(([key, value]) => right.get(key) === value).length
  return equal / Math.max(left.size, right.size, 1)
}

/** A document that moved keeps at least this much of itself. Git asks the same of a file it calls renamed. */
const MOVED = 0.5

/**
 * Which of the documents a commit deleted are, under another name, among those it made: a page whose address changed.
 * Pairs in the same folder, the most alike first, by path: `[from, to]`.
 */
export function movedDocuments(
  deleted: readonly { path: string; value: unknown }[],
  made: readonly { path: string; value: unknown }[],
): [from: string, to: string][] {
  const scored = deleted.flatMap((from) =>
    made
      .filter((to) => folderOf(to.path) === folderOf(from.path) && isRecord(to.value) && isRecord(from.value))
      .map((to) => ({ from: from.path, to: to.path, score: likeness(from.value, to.value) })),
  )
  const pairs: [string, string][] = []
  for (const { from, to, score } of scored.sort((a, b) => b.score - a.score)) {
    if (score < MOVED || pairs.some(([left, right]) => left === from || right === to)) continue
    pairs.push([from, to])
  }
  return pairs
}
