/* Pure helpers: the editor overlay imports them too, so nothing here may touch node:*. */

/** Where the dev server and the hosted editor serve an image of the project: `/__bearminion/assets?src=src/assets/...`. */
export const ASSETS_ROUTE = '/__bearminion/assets'

/** A project-relative image path that content may point at, such as `src/assets/uploads/hero-a1b2c3d4.png`. */
export function isAssetPath(src: string): boolean {
  if (src.includes('..') || src.includes('\\') || src.startsWith('/')) return false
  return /^src\/assets\/[A-Za-z0-9][A-Za-z0-9._/-]*\.(?:png|jpe?g|webp|gif|avif)$/i.test(src)
}

export interface AssetRef {
  /** Dotted path of the string in the document: `sections.0.props.image.src`, `seo.ogImage`. */
  path: string
  src: string
}

/** Every local image path in a document, in document order. Remote URLs and placeholders are not files. */
export function assetRefs(document: unknown): AssetRef[] {
  const found: AssetRef[] = []
  const visit = (value: unknown, at: string) => {
    if (typeof value === 'string') {
      if (isAssetPath(value)) found.push({ path: at, src: value })
      return
    }
    if (Array.isArray(value)) {
      for (const [index, item] of value.entries()) visit(item, at === '' ? String(index) : `${at}.${index}`)
      return
    }
    if (typeof value === 'object' && value !== null) {
      for (const [key, item] of Object.entries(value)) visit(item, at === '' ? key : `${at}.${key}`)
    }
  }
  visit(document, '')
  return found
}

/**
 * A stored JSON file with every image path `from` replaced by `to`, and not one other byte changed: the layout, the key
 * order and the content version stay as the file has them. A path takes no JSON escapes, so its literal is swapped
 * where it stands; a file that escapes it anyway (`\\/`) is written out again.
 */
export function replaceAssetInJson(text: string, from: string, to: string): string {
  const swapped = text.replaceAll(JSON.stringify(from), JSON.stringify(to))
  if (!assetRefs(JSON.parse(swapped)).some((ref) => ref.src === from)) return swapped
  return `${JSON.stringify(replaceAsset(JSON.parse(text), from, to), null, 2)}\n`
}

/** A copy of `document` in which every image path `from` is `to`. The same object when it holds none. */
export function replaceAsset<TValue>(document: TValue, from: string, to: string): TValue {
  const visit = (value: unknown): unknown => {
    if (value === from) return to
    if (Array.isArray(value)) {
      const next = value.map(visit)
      return next.some((item, index) => item !== value[index]) ? next : value
    }
    if (typeof value !== 'object' || value === null) return value
    const entries = Object.entries(value).map(([key, item]) => [key, visit(item), item] as const)
    return entries.some(([, next, item]) => next !== item) ? Object.fromEntries(entries.map(([key, next]) => [key, next])) : value
  }
  return visit(document) as TValue
}

/** Site fields people know by name. Anything else is shown by its path. */
const SITE_FIELD_NAMES: Record<string, string> = {
  'brandLogo.src': 'brand logo',
  'favicon.src': 'favicon',
  'seo.ogImage': 'social preview image',
}

/** "Site settings › brand logo", "Home page › Hero", "About page › social preview image". */
export function describeSiteRef(ref: AssetRef): string {
  return `Site settings › ${SITE_FIELD_NAMES[ref.path] ?? ref.path}`
}

export function describePageRef(
  ref: AssetRef,
  page: { title: string; sections: readonly { type: string }[] },
  labels: Record<string, string>,
): string {
  const where = (() => {
    if (ref.path === 'seo.ogImage') return 'social preview image'
    const index = /^sections\.(\d+)\./.exec(ref.path)?.[1]
    const type = index === undefined ? undefined : page.sections[Number(index)]?.type
    return type === undefined ? ref.path : (labels[type] ?? type)
  })()
  return `${page.title || 'Untitled'} page › ${where}`
}

/**
 * Where the unsaved drafts use the image at `src`, in the words `describeSiteRef` and `describePageRef` use. The
 * server only reads saved files, so this is what stops an image that only the draft points at from being deleted.
 */
export function draftImageUsages(
  src: string,
  drafts: { page: { title: string; sections: readonly { type: string }[] } | null; site: unknown },
  labels: Record<string, string>,
): string[] {
  const usages: string[] = []
  for (const ref of assetRefs(drafts.site)) if (ref.src === src) usages.push(describeSiteRef(ref))
  if (drafts.page) for (const ref of assetRefs(drafts.page)) if (ref.src === src) usages.push(describePageRef(ref, drafts.page, labels))
  return usages
}

/** One validation issue per image path in `document` whose file does not exist. */
export async function missingAssetIssues(
  document: unknown,
  exists: (src: string) => Promise<boolean>,
): Promise<{ path: string; message: string }[]> {
  const refs = assetRefs(document)
  const present = await Promise.all(refs.map((ref) => exists(ref.src)))
  return refs.flatMap((ref, index) =>
    present[index] ? [] : [{ path: ref.path, message: `Image file not found: ${ref.src}. Choose another image or upload it again.` }],
  )
}
