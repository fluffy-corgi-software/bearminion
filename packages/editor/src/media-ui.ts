import type { UploadedImage } from './api-types.js'
import { draftImageUsages } from './asset-paths.js'
import type { KeyValueStorage } from './draft-store.js'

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
