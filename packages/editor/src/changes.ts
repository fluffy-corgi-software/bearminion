/**
 * A readable list of what differs between the saved files and the draft, for the "Unsaved" review dialog.
 * Pure: it only compares two JSON documents.
 */

export type ChangeKind = 'added' | 'removed' | 'changed'

export interface ChangeEntry {
  /** Group heading in the dialog: "Page", "Hero · #intro", "Header"... */
  area: string
  /** Human label of the field, or a sentence for structural changes. */
  field: string
  kind: ChangeKind
  before?: string
  after?: string
}

type Json = unknown
type Sections = { id: string; type: string; anchor?: string }[]

const SITE_AREAS: Record<string, string> = {
  name: 'Brand',
  nameMarks: 'Brand',
  brandLogo: 'Brand',
  favicon: 'Brand',
  logo: 'Brand',
  header: 'Header',
  footer: 'Footer',
  theme: 'Design',
}

const MAX_VALUE = 48

export function isRecord(value: Json): value is Record<string, Json> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Every leaf of a document keyed by its dot path. Empty objects and arrays inside it count as leaves. */
export function leaves(value: Json, prefix = '', out = new Map<string, string>()): Map<string, string> {
  if (Array.isArray(value) && value.length > 0) {
    for (const [index, item] of value.entries()) leaves(item, prefix ? `${prefix}.${index}` : String(index), out)
  } else if (isRecord(value) && Object.keys(value).length > 0) {
    for (const [key, item] of Object.entries(value)) leaves(item, prefix ? `${prefix}.${key}` : key, out)
  } else if (value !== undefined && !(prefix === '' && isRecord(value))) {
    // A document that is not there, or has nothing in it, has no leaves: a row without a name would say nothing.
    out.set(prefix, Array.isArray(value) ? '[]' : isRecord(value) ? '{}' : typeof value === 'string' ? value : JSON.stringify(value))
  }
  return out
}

function shorten(value: string): string {
  const flat = value.replace(/\s+/g, ' ').trim()
  if (flat === '') return 'empty'
  return flat.length > MAX_VALUE ? `${flat.slice(0, MAX_VALUE - 1)}…` : flat
}

function words(segment: string): string {
  return segment
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]/g, ' ')
    .toLowerCase()
}

/** `props.plans.1.cta.label` → `plans › #2 › cta › label`. */
export function fieldLabel(path: string): string {
  return path
    .split('.')
    .filter((segment, index) => !(index === 0 && segment === 'props'))
    .map((segment) => (/^\d+$/.test(segment) ? `#${Number(segment) + 1}` : words(segment)))
    .join(' › ')
}

/** A setting the editor has other words for than its file, which leaves it out while it is as usual. */
interface Setting {
  name: string
  /** What it is when the file does not say. */
  usual: string
  /** The file's values in words. */
  words: ReadonlyMap<string, string>
}

const setting = (name: string, usual: string, words: Record<string, string>): Setting => ({
  name,
  usual,
  words: new Map(Object.entries(words)),
})

/** By their path in the file of a page or an entry, and in `site.json`. */
const SETTINGS = new Map([
  ['status', setting('status', 'published', { published: 'published', draft: 'draft' })],
  // A content type's own draft switch, which the Page tab shows as the same Status.
  ['fields.draft', setting('status', 'published', { false: 'published', true: 'draft' })],
  ['seo.robots', setting('search engines', 'on', { true: 'on', false: 'off' })],
  ['seo.sitemap', setting('sitemap', 'on', { true: 'on', false: 'off' })],
])

/**
 * A setting by its name, with its values in words: "published" for a page whose file has no status. Null for any other
 * field, and for one that only shares the path, which a value the setting does not know gives away.
 */
export function settingWords(path: string, values: readonly unknown[]): { name: string; words: string[] } | null {
  const found = SETTINGS.get(path)
  if (!found) return null
  const words = values.map((value) => (value === undefined ? found.usual : found.words.get(String(value))))
  return words.every((word) => word !== undefined) ? { name: found.name, words } : null
}

interface LeafChange {
  path: string
  kind: ChangeKind
  /** A setting's name. Any other field is named by its path. */
  name?: string
  before?: string
  after?: string
}

/** The leaves that differ, in the order the documents have them. */
export function compare(before: Map<string, string>, after: Map<string, string>): LeafChange[] {
  const paths = [...new Set([...before.keys(), ...after.keys()])]
  const result: LeafChange[] = []
  for (const path of paths) {
    const a = before.get(path)
    const b = after.get(path)
    if (a === b) continue
    if (a === undefined) result.push({ path, kind: 'added', after: b })
    else if (b === undefined) result.push({ path, kind: 'removed', before: a })
    else result.push({ path, kind: 'changed', before: a, after: b })
  }
  return result
}

/** A document's own fields: a page without its sections. Undefined for one that is not there. */
const ownFields = (document: Json): Json => (isRecord(document) ? { ...document, sections: undefined } : undefined)

/**
 * The fields that differ between two versions of a document. A setting is told in words, and a version that leaves it
 * out says what that means: "published → draft". Where there is only one version, only what that one has is told.
 */
function documentChanges(before: Json, after: Json): LeafChange[] {
  const both = isRecord(before) && isRecord(after)
  return compare(leaves(before ?? undefined), leaves(after ?? undefined)).flatMap((change): LeafChange[] => {
    const found = settingWords(change.path, both ? [change.before, change.after] : [change.before ?? change.after])
    if (!found) return [change]
    const { name, words } = found
    const [old, next] = words
    if (!both) return [{ ...change, name, ...(change.before === undefined ? { after: old } : { before: old }) }]
    return old === next ? [] : [{ path: change.path, kind: 'changed', name, before: old, after: next }]
  })
}

function entry(area: string, path: string, change: LeafChange): ChangeEntry {
  return {
    area,
    field: change.name ?? fieldLabel(path),
    kind: change.kind,
    ...(change.before === undefined ? {} : { before: shorten(change.before) }),
    ...(change.after === undefined ? {} : { after: shorten(change.after) }),
  }
}

function sectionsOf(page: Json): Sections {
  if (!isRecord(page) || !Array.isArray(page.sections)) return []
  return page.sections.filter(isRecord).map((section) => ({
    id: String(section.id),
    type: String(section.type),
    ...(typeof section.anchor === 'string' ? { anchor: section.anchor } : {}),
  }))
}

function sectionName(section: { type: string; anchor?: string }, labels: Record<string, string>): string {
  const label = labels[section.type] ?? section.type
  return section.anchor ? `${label} · #${section.anchor}` : label
}

/** Differences in a page file: its own fields, then each section. */
export function describePageChanges(saved: Json, draft: Json, labels: Record<string, string> = {}): ChangeEntry[] {
  const entries: ChangeEntry[] = []
  for (const change of documentChanges(ownFields(saved), ownFields(draft))) {
    entries.push(entry('Page', change.path, change))
  }

  const before = sectionsOf(saved)
  const after = sectionsOf(draft)
  const beforeIds = new Set(before.map((section) => section.id))
  const afterIds = new Set(after.map((section) => section.id))
  for (const section of after) {
    if (!beforeIds.has(section.id)) entries.push({ area: 'Sections', field: `${sectionName(section, labels)} added`, kind: 'added' })
  }
  for (const section of before) {
    if (!afterIds.has(section.id)) entries.push({ area: 'Sections', field: `${sectionName(section, labels)} removed`, kind: 'removed' })
  }
  const keptBefore = before.filter((section) => afterIds.has(section.id)).map((section) => section.id)
  const keptAfter = after.filter((section) => beforeIds.has(section.id)).map((section) => section.id)
  if (keptBefore.join('|') !== keptAfter.join('|')) {
    entries.push({ area: 'Sections', field: 'Order changed', kind: 'changed' })
  }

  const savedSections = isRecord(saved) && Array.isArray(saved.sections) ? saved.sections.filter(isRecord) : []
  const draftSections = isRecord(draft) && Array.isArray(draft.sections) ? draft.sections.filter(isRecord) : []
  for (const next of draftSections) {
    const previous = savedSections.find((item) => item.id === next.id)
    if (!previous) continue
    const area = sectionName({ type: String(next.type), ...(typeof next.anchor === 'string' ? { anchor: next.anchor } : {}) }, labels)
    for (const change of compare(leaves(previous), leaves(next))) {
      if (change.path === 'id') continue
      entries.push(entry(area, change.path, change))
    }
  }
  return entries
}

/** Differences in `site.json`, grouped as Brand, Header, Footer, Design and Site. */
export function describeSiteChanges(saved: Json, draft: Json): ChangeEntry[] {
  return documentChanges(saved, draft).map((change) => {
    // The area heading already says "Header", "Footer" or "Design", so the label starts below it.
    const { area, inner } = siteArea(change.path)
    return entry(area, inner, change)
  })
}

/** Entries grouped by area, keeping the order areas first appear in. */
export function groupChanges(entries: ChangeEntry[]): { area: string; entries: ChangeEntry[] }[] {
  const groups = new Map<string, ChangeEntry[]>()
  for (const item of entries) {
    const list = groups.get(item.area)
    if (list) list.push(item)
    else groups.set(item.area, [item])
  }
  return [...groups].map(([area, list]) => ({ area, entries: list }))
}

/* ---------- a version's changes, for the History screen ---------- */

/** One changed value: a readable label, the raw path for whoever needs to match it, and the values. */
export interface DiffRow {
  /** "Hero · main button link". */
  label: string
  /** "#intro › primary › href". */
  path: string
  kind: ChangeKind
  /** What the value is, for the summary. */
  is: 'link' | 'image' | 'field'
  before?: string
  after?: string
}

export interface DocumentDiff {
  sectionsAdded: string[]
  sectionsRemoved: string[]
  reordered: boolean
  rows: DiffRow[]
  /** "1 section added · 5 removed · 1 link changed". Empty when nothing differs. */
  summary: string
}

const LONG_VALUE = 280
/** Text kept in front of the first difference when a long value is cut. */
const LEAD = 60

/** Two-segment names first (`primary.href`), then one segment (`heading`). Anything else is shown by its key. */
const FIELD_NAMES_2: Record<string, string> = {
  'primary.href': 'main button link',
  'primary.label': 'main button text',
  'secondary.href': 'second button link',
  'secondary.label': 'second button text',
  'cta.href': 'button link',
  'cta.label': 'button text',
  'link.href': 'link',
  'link.label': 'link text',
  'image.src': 'image',
  'image.alt': 'image description',
  'image.fit': 'image fit',
  'image.position': 'image position',
  'seo.title': 'SEO title',
  'seo.description': 'SEO description',
  'seo.ogImage': 'social preview image',
  'seo.noindex': 'hidden from search',
  'seo.nofollow': 'links not followed',
  'brandLogo.src': 'logo',
  'favicon.src': 'favicon',
}

const FIELD_NAMES_1: Record<string, string> = {
  href: 'link',
  url: 'link',
  label: 'text',
  heading: 'heading',
  subheading: 'subheading',
  eyebrow: 'eyebrow',
  body: 'text',
  text: 'text',
  title: 'title',
  description: 'description',
  variant: 'layout',
  tone: 'colour',
  anchor: 'anchor',
  src: 'image',
  alt: 'image description',
  name: 'name',
  slug: 'address',
}

/** `items.1.cta.href` → `item 2 › button link`. */
export function fieldName(path: string): string {
  const segments = path.split('.').filter((segment, index) => !(index === 0 && segment === 'props'))
  const last2 = segments.slice(-2).join('.')
  const last = segments.at(-1) ?? ''
  let name: string
  let rest: string[]
  if (segments.length >= 2 && FIELD_NAMES_2[last2]) {
    name = FIELD_NAMES_2[last2]
    rest = segments.slice(0, -2)
  } else {
    name = FIELD_NAMES_1[last] ?? words(last)
    rest = segments.slice(0, -1)
  }
  const context: string[] = []
  for (const segment of rest) {
    if (/^\d+$/.test(segment)) {
      const previous = context.pop()
      const noun = previous && previous.length > 3 && previous.endsWith('s') ? previous.slice(0, -1) : (previous ?? 'item')
      context.push(`${noun} ${Number(segment) + 1}`)
    } else context.push(words(segment))
  }
  // `links.4.href` reads "link 5", not "link 5 › link".
  const tail = context.at(-1)
  if (tail && tail.split(' ')[0] === name && /^\S+ \d+$/.test(tail)) return context.join(' › ')
  return [...context, name].join(' › ')
}

function rowKind(path: string): DiffRow['is'] {
  const last = path.split('.').at(-1) ?? ''
  if (last === 'href' || last === 'url') return 'link'
  if (last === 'src' || last === 'ogImage' || last === 'favicon') return 'image'
  return 'field'
}

const flatten = (value: string): string => value.replace(/\s+/g, ' ').trim()

/** At most {@link LONG_VALUE} characters of `flat`, starting at `from`, with an ellipsis where it is cut. */
function cut(flat: string, from = 0): string {
  if (flat === '') return 'empty'
  const room = LONG_VALUE - 1 - (from > 0 ? 1 : 0)
  const text = flat.slice(from, from + room)
  return `${from > 0 ? '…' : ''}${text}${flat.length > from + room ? '…' : ''}`
}

/** One value, short enough to read in a row. */
export const excerpt = (value: string): string => cut(flatten(value))

/**
 * Two values of one field, short enough to read side by side. Long ones are cut around the first difference, so an
 * edit near the end of a long text is seen, not two equal beginnings.
 */
export function excerpts(before: string, after: string): [before: string, after: string] {
  const [a, b] = [flatten(before), flatten(after)]
  if (a.length <= LONG_VALUE && b.length <= LONG_VALUE) return [cut(a), cut(b)]
  let same = 0
  while (same < a.length && same < b.length && a[same] === b[same]) same += 1
  // Seen from the start, with room for some of what follows it.
  if (same <= LONG_VALUE - LEAD) return [cut(a), cut(b)]
  const word = a.lastIndexOf(' ', same - LEAD)
  const from = word === -1 ? same - LEAD : word + 1
  return [cut(a, from), cut(b, from)]
}

/** "Hero · main button link", or "SEO title" for a field of the page itself. */
export function rowLabel(area: string, name: string): string {
  return area ? `${area} · ${name}` : name.replace(/^./, (first) => first.toUpperCase())
}

function diffRow(area: string, rawPrefix: string, path: string, change: LeafChange): DiffRow {
  const raw = fieldLabel(path)
  const { before, after } = change
  const values =
    before !== undefined && after !== undefined
      ? excerpts(before, after)
      : [before === undefined ? before : excerpt(before), after === undefined ? after : excerpt(after)]
  return {
    label: rowLabel(area, change.name ?? fieldName(path)),
    path: rawPrefix ? `${rawPrefix} › ${raw}` : raw,
    kind: change.kind,
    is: rowKind(path),
    ...(values[0] === undefined ? {} : { before: values[0] }),
    ...(values[1] === undefined ? {} : { after: values[1] }),
  }
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

function summarize(diff: Omit<DocumentDiff, 'summary'>): string {
  const parts: string[] = []
  const added = diff.sectionsAdded.length
  const removed = diff.sectionsRemoved.length
  if (added > 0) parts.push(`${plural(added, 'section', 'sections')} added`)
  if (removed > 0) parts.push(added > 0 ? `${removed} removed` : `${plural(removed, 'section', 'sections')} removed`)
  if (diff.reordered) parts.push('order changed')
  const count = (is: DiffRow['is']) => diff.rows.filter((row) => row.is === is).length
  const links = count('link')
  const images = count('image')
  const fields = count('field')
  if (links > 0) parts.push(`${plural(links, 'link', 'links')} changed`)
  if (images > 0) parts.push(`${plural(images, 'image', 'images')} changed`)
  if (fields > 0) parts.push(`${plural(fields, 'field', 'fields')} changed`)
  return parts.join(' · ')
}

/** What a version changed in a page file: sections added, removed or moved, and each changed value. */
export function describePageDiff(before: Json, after: Json, labels: Record<string, string> = {}): DocumentDiff {
  const rows: DiffRow[] = []
  for (const change of documentChanges(ownFields(before), ownFields(after))) {
    if (change.path === 'schemaVersion') continue
    rows.push(diffRow('', '', change.path, change))
  }
  const old = sectionsOf(before)
  const next = sectionsOf(after)
  const oldIds = new Set(old.map((section) => section.id))
  const nextIds = new Set(next.map((section) => section.id))
  const name = (section: { type: string }) => labels[section.type] ?? section.type
  const sectionsAdded = next.filter((section) => !oldIds.has(section.id)).map(name)
  const sectionsRemoved = old.filter((section) => !nextIds.has(section.id)).map(name)
  const keptOld = old.filter((section) => nextIds.has(section.id)).map((section) => section.id)
  const keptNew = next.filter((section) => oldIds.has(section.id)).map((section) => section.id)

  const oldSections = isRecord(before) && Array.isArray(before.sections) ? before.sections.filter(isRecord) : []
  const newSections = isRecord(after) && Array.isArray(after.sections) ? after.sections.filter(isRecord) : []
  for (const section of newSections) {
    const previous = oldSections.find((item) => item.id === section.id)
    if (!previous) continue
    const area = labels[String(section.type)] ?? String(section.type)
    const prefix = typeof section.anchor === 'string' && section.anchor !== '' ? `#${section.anchor}` : words(String(section.type))
    for (const change of compare(leaves(previous), leaves(section))) {
      if (change.path === 'id') continue
      rows.push(diffRow(area, prefix, change.path, change))
    }
  }
  const diff = { sectionsAdded, sectionsRemoved, reordered: keptOld.join('|') !== keptNew.join('|'), rows }
  return { ...diff, summary: summarize(diff) }
}

/** The area a site setting belongs to ("Header"), and its path below that area's name. */
export function siteArea(path: string): { area: string; inner: string } {
  const [top = '', ...rest] = path.split('.')
  const below = (top === 'header' || top === 'footer' || top === 'theme') && rest.length > 0
  return { area: SITE_AREAS[top] ?? 'Site', inner: below ? rest.join('.') : path }
}

/** What a version changed in `site.json`: each changed value, labelled by area (Brand, Header, Footer, Design). */
export function describeSiteDiff(before: Json, after: Json): DocumentDiff {
  const rows = documentChanges(before, after)
    .filter((change) => change.path !== 'schemaVersion')
    .map((change) => {
      const { area, inner } = siteArea(change.path)
      const row = diffRow(area, '', inner, change)
      return { ...row, path: fieldLabel(change.path) }
    })
  const diff = { sectionsAdded: [], sectionsRemoved: [], reordered: false, rows }
  return { ...diff, summary: summarize(diff) }
}
