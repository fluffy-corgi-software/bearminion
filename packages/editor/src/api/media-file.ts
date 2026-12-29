import { z } from 'zod'
import type { EditorContext } from '../editor-context.js'
import type { ResolvedLocales } from '../locales.js'
import { stableStringify } from '../stable-json.js'
import type { StoreOperation } from '../store-core.js'
import { StoreError } from '../store-error.js'
import { fieldIssues } from '../validate.js'
import { json, problem } from './body.js'

/*
 * `media.json`: what the image library knows about its images, which is their alt text. Only the editor reads it. A
 * page holds its own copy, so a site builds the same without the file.
 */

/** `media.json`, and `media.<code>.json` for another language, beside `site.json` and `site.<code>.json`. */
export function mediaKey(locales: ResolvedLocales | null, code: string | undefined): string {
  return code === undefined || code === locales?.default ? 'media.json' : `media.${code}.json`
}

/** Keys this version does not know are kept as they are. */
const mediaFileSchema = z.looseObject({
  images: z.record(z.string(), z.looseObject({ alt: z.string().optional() })).default({}),
})
type MediaFile = z.infer<typeof mediaFileSchema>

/** The site's languages, or the one of a site without them, which has no code. */
export const localesOf = (context: EditorContext): readonly (string | undefined)[] => context.locales?.list ?? [undefined]

/** The file at `key`, empty while there is none, or why it cannot be read. */
export async function readMediaFile(context: EditorContext, key: string): Promise<MediaFile | Response> {
  let raw: unknown
  try {
    const text = await context.store.read(key)
    if (text === undefined) return { images: {} }
    raw = JSON.parse(text)
  } catch (error) {
    if (error instanceof StoreError) throw error
    return problem(422, 'invalid_json', `${key} is not valid JSON.`)
  }
  const parsed = mediaFileSchema.safeParse(raw)
  if (parsed.success) return parsed.data
  return json(422, { error: 'validation', message: `Invalid content in ${key}.`, issues: fieldIssues(parsed.error) })
}

/**
 * The library's alt texts by language, then by image path. A file that cannot be read counts as none here: the library
 * still opens, and saving to that file says what is wrong with it.
 */
export async function libraryAlts(context: EditorContext): Promise<Map<string | undefined, Map<string, string>>> {
  const files = await Promise.all(
    localesOf(context).map(async (code) => [code, await readMediaFile(context, mediaKey(context.locales ?? null, code))] as const),
  )
  return new Map(
    files.map(([code, file]) => [
      code,
      new Map(
        file instanceof Response
          ? []
          : Object.entries(file.images).flatMap(([src, { alt }]) => (alt === undefined || alt === '' ? [] : [[src, alt] as const])),
      ),
    ]),
  )
}

/**
 * The write that gives `src` the text `alt` in `file`, or takes it away when empty. Null when it has it already. Images
 * that are no longer in the library leave with it. Without anything left to say, the file goes.
 */
export function changeAlts(key: string, file: MediaFile, src: string, alt: string, known: ReadonlySet<string>): StoreOperation | null {
  const stored = file.images[src]
  if ((stored?.alt ?? '') === alt) return null
  const { alt: _old, ...rest } = stored ?? {}
  const image = alt === '' ? rest : { ...rest, alt }
  const kept = Object.entries(file.images).filter(([path]) => path !== src && known.has(path))
  const images = Object.fromEntries(Object.keys(image).length === 0 ? kept : [...kept, [src, image]])
  if (Object.keys(images).length === 0 && Object.keys(file).every((name) => name === 'images')) return { type: 'remove', key }
  return { type: 'write', key, text: stableStringify({ ...file, images }) }
}
