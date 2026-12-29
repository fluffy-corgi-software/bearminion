import type { ImageUse, UploadedImage } from './api-types.js'
import { draftImageUsages } from './asset-paths.js'
import type { KeyValueStorage } from './draft-store.js'
import { cleanAlt, followsLibrary, isBlankAlt } from './image-alts.js'
import { foldText } from './slugify.js'

/* What the Media screen works out without a browser: which view it opens in, where an image is used, what may go. */

export type MediaLayout = 'grid' | 'list'

const MEDIA_VIEW_KEY = 'bearminion:media-view'

/** The view last chosen in this browser. A grid until someone chooses, and where storage is blocked. */
export function readMediaLayout(storage: Pick<KeyValueStorage, 'getItem'> | null): MediaLayout {
  try {
    return storage?.getItem(MEDIA_VIEW_KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}

export function writeMediaLayout(storage: Pick<KeyValueStorage, 'setItem'> | null, layout: MediaLayout): void {
  try {
    storage?.setItem(MEDIA_VIEW_KEY, layout)
  } catch {
    // Storage full or blocked: the view holds until the screen closes.
  }
}

/** Images the grid shows at first, and adds with Load more: whole rows at four and at five in a row. */
export const GRID_BATCH = 40
/** The same for the library in the image picker, which has four in a row. */
export const PICKER_BATCH = 24

/** How many to show so that the one at `index` is among them, in whole batches. */
export function batchesTo(index: number, size: number): number {
  return (Math.floor(index / size) + 1) * size
}

/**
 * What the screen is at in this tab: the path of the image whose window is open, and the search it goes through. A saved
 * page reloads the editor, and both come back.
 */
export type MediaPlace = 'open' | 'search'
const placeKey = (place: MediaPlace) => `bearminion:media-${place}`

export function readMediaPlace(storage: Pick<KeyValueStorage, 'getItem'> | null, place: MediaPlace): string | null {
  try {
    return storage?.getItem(placeKey(place)) ?? null
  } catch {
    return null
  }
}

/** Null, or an empty search, forgets it. */
export function writeMediaPlace(
  storage: Pick<KeyValueStorage, 'setItem' | 'removeItem'> | null,
  place: MediaPlace,
  value: string | null,
): void {
  try {
    if (value) storage?.setItem(placeKey(place), value)
    else storage?.removeItem(placeKey(place))
  } catch {
    // Storage blocked: after a reload the window is closed and the search empty.
  }
}

/**
 * The images `query` finds, in the order they come: each of its words is in the file's name or in an alt text the library
 * has for it, in any language, with accents and case aside. All of them for an empty query. The image at `open` stays among
 * them whatever it says, so that saving another alt text does not close the window it was written in.
 */
export function filterImages<TImage extends Pick<UploadedImage, 'filename' | 'path' | 'alt' | 'alts'>>(
  images: readonly TImage[],
  query: string,
  open: string | null = null,
): TImage[] {
  const words = foldText(query)
    .split(/\s+/)
    .filter((word) => word !== '')
  return images.filter((image) => {
    if (image.path === open) return true
    const text = foldText([image.filename, image.alt ?? '', ...Object.values(image.alts ?? {})].join(' '))
    return words.every((word) => text.includes(word))
  })
}

/** The library's alt texts of one image by language code. A site in one language has the one key `''`. */
export type LibraryTexts = Record<string, string>

/** Every text the site can have for `image`, empty where there is none yet. `codes` is null on a site in one language. */
export function libraryTexts(image: UploadedImage, codes: readonly string[] | null): LibraryTexts {
  if (codes === null) return { '': image.alt ?? '' }
  return Object.fromEntries(codes.map((code) => [code, image.alts?.[code] ?? '']))
}

export function textsChanged(saved: LibraryTexts, texts: LibraryTexts): boolean {
  return Object.entries(texts).some(([code, text]) => cleanAlt(text) !== (saved[code] ?? ''))
}

const textFor = (library: LibraryTexts, use: ImageUse) => cleanAlt(library[use.locale ?? ''] ?? library[''] ?? '')

/** The places that would get another alt text if `texts` were saved over `saved` and written where the image is used. */
export function fillableUses(uses: readonly ImageUse[], saved: LibraryTexts, texts: LibraryTexts): ImageUse[] {
  return uses.filter((use) => {
    const next = textFor(texts, use)
    return use.alt !== undefined && next !== '' && use.alt !== next && followsLibrary(use.alt, textFor(saved, use) || undefined)
  })
}

/** The places Replace everywhere leaves without an alt text: theirs is the library's for the old image, and it has none for the new one. */
export function undescribedUses(uses: readonly ImageUse[], from: LibraryTexts, to: LibraryTexts): ImageUse[] {
  return uses.filter(
    (use) =>
      use.alt !== undefined && !isBlankAlt(use.alt) && followsLibrary(use.alt, textFor(from, use) || undefined) && textFor(to, use) === '',
  )
}

/** "PNG", "JPEG". */
export function fileTypeOf(filename: string): string {
  const extension = filename.slice(filename.lastIndexOf('.') + 1).toUpperCase()
  return extension === 'JPG' ? 'JPEG' : extension
}

/** The drafts open in the editor. The server knows only what is saved. */
export type OpenDrafts = Parameters<typeof draftImageUsages>[1]

/**
 * Where an image is used: what the server counted in the saved content, then what only the unsaved drafts point at. An
 * image the draft uses must not be deleted either, or the next save fails.
 */
export function mediaUsages(image: UploadedImage, drafts: OpenDrafts, labels: Record<string, string>): string[] {
  const saved = image.usages ?? []
  // The server marks the use of another language: "About page › Hero (de)".
  const known = new Set(saved.map((usage) => usage.replace(/ \([a-z0-9-]+\)$/, '')))
  const unsaved = draftImageUsages(image.path, drafts, labels).filter((usage) => !known.has(usage))
  return [...saved, ...unsaved.map((usage) => `${usage} (not saved yet)`)]
}

export interface MediaDeletePlan {
  delete: UploadedImage[]
  /** Selected and used, so they stay. */
  keep: { image: UploadedImage; usages: string[] }[]
}

/** Splits the selected images into the ones nothing uses and the ones that stay. */
export function mediaDeletePlan(
  images: readonly UploadedImage[],
  selected: ReadonlySet<string>,
  usagesOf: (image: UploadedImage) => string[],
): MediaDeletePlan {
  const plan: MediaDeletePlan = { delete: [], keep: [] }
  for (const image of images) {
    if (!selected.has(image.path)) continue
    const usages = usagesOf(image)
    if (usages.length > 0) plan.keep.push({ image, usages })
    else plan.delete.push(image)
  }
  return plan
}

/** "2 are used and stay: a.png, b.png." Empty when every selected image can go. */
export function keptImagesLine(plan: MediaDeletePlan): string {
  const names = plan.keep.map(({ image }) => image.filename).join(', ')
  if (plan.keep.length === 0) return ''
  return plan.keep.length === 1 ? `1 is used and stays: ${names}.` : `${plan.keep.length} are used and stay: ${names}.`
}
