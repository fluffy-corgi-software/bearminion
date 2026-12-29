/*
 * Alt texts, for the server and the editor alike: nothing here may touch node:* or load Zod. The library keeps a default alt text for
 * an image, one per language. Content holds a copy of it, since the right text depends on the place: these are the rules
 * for when that copy is ours to write, and when it is someone's own words.
 */

import { fieldKey } from './field-rules.js'

/** What the editor stored for an image nobody had described, until 1.32. It says nothing, so it counts as no text. */
const FILLER = 'Image'

export const MAX_ALT_LENGTH = 1000

export function isBlankAlt(alt: string): boolean {
  const text = alt.trim()
  return text === '' || text === FILLER
}

/** One line, without the spaces around it. */
export function cleanAlt(alt: string): string {
  return alt.replace(/\s+/g, ' ').trim()
}

/**
 * Whether the alt text of one place may be written over: nobody described the picture there, or the text is the
 * library's own, copied when the picture was chosen. Anything else was written for that place.
 */
export function followsLibrary(alt: string, libraryAlt: string | undefined): boolean {
  return isBlankAlt(alt) || (libraryAlt !== undefined && alt.trim() === libraryAlt)
}

/** The path of an image field that holds no picture yet. */
const isEmptySrc = (src: string): boolean => src === '' || src === 'placeholder'

/** The alt text of a place whose picture changes from `from` to `to`. Empty when nobody has described the new one. */
export function altForPick(
  current: { src: string; alt: string },
  to: string,
  images: readonly { path: string; alt?: string | undefined }[],
): string {
  const libraryAlt = (src: string) => images.find((image) => image.path === src)?.alt
  // The words beside an empty slot say what belongs there, not what is in the picture chosen for it.
  if (!isEmptySrc(current.src) && !followsLibrary(current.alt, libraryAlt(current.src))) return current.alt
  return libraryAlt(to) ?? ''
}

/** A favicon is never read out, so its alt text is nobody's to fill in. `logo` is its name in older files. */
const UNREAD = new Set(['favicon', 'logo'])

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The alt text beside the image at `path` (`sections.0.props.image.src`), or undefined where there is none to have. */
export function altBeside(document: unknown, path: string): string | undefined {
  const keys = path.split('.')
  if (keys.pop() !== 'src' || UNREAD.has(keys.join('.'))) return undefined
  let at: unknown = document
  for (const key of keys) at = typeof at === 'object' && at !== null ? (at as Record<string, unknown>)[key] : undefined
  return isRecord(at) && typeof at.alt === 'string' ? at.alt : undefined
}

/**
 * A copy of `document` with the alt text of every use of `src` (null: of any image) run through `next`, which also gets
 * the path of the image (`sections.0.props.image`). The same object when none changes.
 */
export function mapAlts<TValue>(document: TValue, src: string | null, next: (alt: string, path: string) => string): TValue {
  const visit = (value: unknown, path: string): unknown => {
    const inside = (key: string | number) => (path === '' ? String(key) : `${path}.${key}`)
    if (Array.isArray(value)) {
      const items = value.map((item, index) => visit(item, inside(index)))
      return items.some((item, index) => item !== value[index]) ? items : value
    }
    if (!isRecord(value)) return value
    const own =
      typeof value.src === 'string' && (src === null || value.src === src) && typeof value.alt === 'string'
        ? next(value.alt, path)
        : undefined
    let changed = false
    const entries = Object.entries(value).map(([key, item]) => {
      const to = key === 'alt' && own !== undefined ? own : path === '' && UNREAD.has(key) ? item : visit(item, inside(key))
      changed ||= to !== item
      return [key, to] as const
    })
    return changed ? Object.fromEntries(entries) : value
  }
  return visit(document, '') as TValue
}

/** Gives every use of `src` the text `after`, unless it has one of its own. */
export function followAlt<TValue>(document: TValue, src: string, before: string | undefined, after: string): TValue {
  return mapAlts(document, src, (alt) => (followsLibrary(alt, before) ? after : alt))
}

/** The images a save refuses without an alt text, by field key: in the props of each section type, and in the document's own `fields`. */
export interface AltDemands {
  sections: Readonly<Record<string, readonly string[]>>
  fields: readonly string[]
}

/** Whether the image at `path` of `document` (`sections.0.props.images.1`) is one of them. */
export function demandsAlt(document: unknown, path: string, demands: AltDemands): boolean {
  const [top, index, , ...prop] = path.split('.')
  if (top === 'fields') return demands.fields.includes(fieldKey(path.slice('fields.'.length)))
  const sections = isRecord(document) && top === 'sections' ? document.sections : undefined
  const section: unknown = Array.isArray(sections) ? sections[Number(index)] : undefined
  return (
    isRecord(section) && typeof section.type === 'string' && demands.sections[section.type]?.includes(fieldKey(prop.join('.'))) === true
  )
}

/**
 * The alt texts of a document in which another image takes the place of `src`. `before` and `after` are what the library
 * has for the two. Words written for a place stay. The others were about the picture that goes, so they become the new
 * one's, or none when nobody has described it: as when one picture is chosen by hand (`altForPick`). Only where a save
 * needs an alt text the old one stays, and `staleAlts` names the place.
 */
export function replaceAlts<TValue>(
  document: TValue,
  src: string,
  { before, after }: { before: string | undefined; after: string | undefined },
  demands: AltDemands,
): TValue {
  return mapAlts(document, src, (alt, path) => {
    if (!followsLibrary(alt, before)) return alt
    if (after !== undefined) return after
    return isBlankAlt(alt) || demandsAlt(document, path, demands) ? alt : ''
  })
}
