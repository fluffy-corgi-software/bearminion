import { z } from 'zod'
import { assetRefs, describePageRef, describeSiteRef, isAssetPath, replaceAssetInJson } from '../asset-paths.js'
import type { EditorContext } from '../editor-context.js'
import { imageBodyLimit, imageTooLarge, kindFromMime, sniffImage } from '../image-sniff.js'
import { SITE_KEY } from '../store-core.js'
import { StoreError } from '../store-error.js'
import { ARCHIVE_MIGRATION_TYPE, archiveKey } from '../taxonomies.js'
import { formatBytes, type UploadRules } from '../upload-rules.js'
import { fieldIssues } from '../validate.js'
import { sniffVideo, videoBodyLimit, videoKindFromMime } from '../video-sniff.js'
import { contentLength, json, problem, readJsonBody, validation } from './body.js'
import { contextIn, rootOf, taxonomiesOf, typesOf } from './context.js'
import { readStoredJson } from './documents.js'

/*
 * `/images` and `/videos`: uploads, where the content uses them, replacing one everywhere, and deleting what nothing uses.
 */

/** The uploaded images and the upload rules. With `?usage=1`, each image also says where the saved content uses it. */
export async function getImages(context: EditorContext, withUsage = false): Promise<Response> {
  const limits: UploadRules = { maxBytes: context.maxImageBytes, convert: context.imageConvert }
  const images = await context.store.uploads.list()
  if (!withUsage) return json(200, { images, limits })
  const { bySrc } = await imageUsages(context)
  return json(200, { images: images.map((image) => ({ ...image, usages: bySrc.get(image.path) ?? [] })), limits })
}

/**
 * Every stored document that is drawn as a page, read raw so one that fails validation still counts: the entries and
 * the listing page of each type, and the singles the site declares. The home and 404 pages are among the pages.
 */
async function storedDocuments(
  context: EditorContext,
  unreadable?: string[],
): Promise<{ key: string; name: string; document: Record<string, unknown> }[]> {
  const types = typesOf(context)
  const keys: [key: string, name: string][] = []
  for (const type of types.multi) {
    for (const file of (await context.store.list(type.dir)) ?? []) {
      if (file.endsWith('.json') && !file.startsWith('.')) keys.push([`${type.dir}/${file}`, file.replace(/\.json$/, '')])
    }
  }
  for (const type of types.singles) if (!type.builtIn) keys.push([type.key, type.label])
  const found: { key: string; name: string; document: Record<string, unknown> }[] = []
  const keep = (key: string, name: string, document: unknown) => {
    if (typeof document === 'object' && document !== null) found.push({ key, name, document: document as Record<string, unknown> })
  }
  for (const [key, name] of keys) keep(key, name, await readStoredJson(context, key, 'page', unreadable))
  // A taxonomy's archive template and its terms have sections and SEO images of their own.
  for (const taxonomy of taxonomiesOf(context).list) {
    // Named after the taxonomy: the template's own title is a pattern, such as "{term} articles".
    const archive = await readStoredJson(context, archiveKey(taxonomy), 'page', unreadable, ARCHIVE_MIGRATION_TYPE)
    if (typeof archive === 'object' && archive !== null)
      keep(archiveKey(taxonomy), `${taxonomy.label} archive`, { ...archive, title: `${taxonomy.label} archive` })
    for (const file of (await context.store.list(taxonomy.dir)) ?? []) {
      if (!file.endsWith('.json') || /^[._]/.test(file)) continue
      const term = await readStoredJson(context, `${taxonomy.dir}/${file}`, 'term', unreadable, taxonomy.id)
      const title = typeof term === 'object' && term !== null && 'title' in term && typeof term.title === 'string' ? term.title : file
      if (typeof term === 'object' && term !== null)
        keep(`${taxonomy.dir}/${file}`, `${taxonomy.label} › ${title}`, { ...term, title: `${taxonomy.label} › ${title}` })
    }
  }
  return found
}

interface ImageUsages {
  /** Where each image is used, by its path. */
  bySrc: Map<string, string[]>
  /** The files that use each image, by its path. Full store keys. */
  files: Map<string, Set<string>>
  /** Files that could not be read, so what they use is unknown. Full store keys. */
  unreadable: string[]
  /** The store's own error, when that is why. */
  failure?: StoreError
}

/**
 * Every image the saved content uses, with where: "Home page › Hero", "Site settings › brand logo". Read from the raw
 * files in one pass, so a page that fails validation still counts. Unsaved drafts are not on disk: the editor checks its
 * own drafts before it asks to delete, and saving a draft that still points at a deleted image fails validation.
 */
async function imageUsages(context: EditorContext): Promise<ImageUsages> {
  const root = rootOf(context)
  const labels = Object.fromEntries(Object.values(root.sections).map((definition) => [definition.type, definition.label]))
  const bySrc = new Map<string, string[]>()
  const unreadable: string[] = []
  let failure: StoreError | undefined
  const files = new Map<string, Set<string>>()
  const add = (src: string, where: string, key: string) => {
    bySrc.set(src, [...(bySrc.get(src) ?? []), where])
    files.set(src, (files.get(src) ?? new Set()).add(key))
  }
  const site = await readStoredJson(root, SITE_KEY, 'site', unreadable)
  for (const ref of assetRefs(site)) add(ref.src, describeSiteRef(ref), SITE_KEY)
  // Every language uses the one image library, so an image a German page shows is in use too.
  const locales = root.locales ?? null
  for (const code of locales?.list ?? [undefined]) {
    const scope = code === undefined ? root : contextIn(root, code)
    const tag = code === undefined || code === locales?.default ? '' : ` (${code})`
    if (code !== undefined && code !== locales?.default) {
      // Overrides carry no schema version, so they are read as they are.
      const key = `site.${code}.json`
      let overlay: unknown
      try {
        const text = await root.store.read(key)
        overlay = text === undefined ? undefined : JSON.parse(text)
      } catch (error) {
        if (error instanceof StoreError) failure ??= error
        unreadable.push(key)
      }
      for (const ref of assetRefs(overlay)) add(ref.src, `${describeSiteRef(ref)}${tag}`, key)
    }
    const fullKey = (key: string) => (tag === '' ? key : `${code}/${key}`)
    const unreadableHere: string[] = []
    for (const { key, name, document: page } of await storedDocuments(scope, unreadableHere)) {
      const title = 'title' in page && typeof page.title === 'string' ? page.title : name
      const sections = 'sections' in page && Array.isArray(page.sections) ? (page.sections as { type: string }[]) : []
      for (const ref of assetRefs(page)) add(ref.src, `${describePageRef(ref, { title, sections }, labels)}${tag}`, fullKey(key))
    }
    unreadable.push(...unreadableHere.map(fullKey))
  }
  return { bySrc, files, unreadable, ...(failure ? { failure } : {}) }
}

export async function removeImage(context: EditorContext, filename: string): Promise<Response> {
  const image = (await context.store.uploads.list()).find((item) => item.filename === filename)
  if (!image) return problem(404, 'not_found', 'No uploaded image has that name.')
  const { bySrc, unreadable, failure } = await imageUsages(context)
  const usages = bySrc.get(image.path) ?? []
  if (usages.length > 0) {
    return json(409, {
      error: 'in_use',
      message: `${filename} is still used: ${usages.join('; ')}. Choose another image there and save, then delete it.`,
      usages,
    })
  }
  // A file nobody can read may use the image. Deleting it is for good, so that has to be settled first.
  if (failure) throw failure
  if (unreadable.length > 0) {
    return json(409, {
      error: 'usage_unknown',
      message: `${filename} was not deleted: ${unreadable.join(', ')} cannot be read, so it may still be used there. Fix ${unreadable.length === 1 ? 'that file' : 'those files'} first.`,
      unreadable,
    })
  }
  if (!(await context.store.uploads.remove(filename))) {
    return problem(404, 'not_found', 'No uploaded image has that name.')
  }
  return json(200, { deleted: true, filename })
}

/** The pull-request scope of a replaced image: it touches many documents at once, so no single entry's fits. */
export const MEDIA_SCOPE = 'media'

const replaceImageSchema = z.object({ from: z.string(), to: z.string() }).strict()

/**
 * Points everything that shows the image `from` at `to`, in one write: the same places `imageUsages` counts, in every
 * language. Only the paths change. The old file stays, unused, until someone deletes it.
 */
export async function replaceImage(request: Request, context: EditorContext): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = replaceImageSchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const { from, to } = parsed.data
  const malformed = Object.entries(parsed.data).filter(([, src]) => !isAssetPath(src))
  if (malformed.length > 0)
    return validation(malformed.map(([path]) => ({ path, message: 'Give the path of an image, like src/assets/uploads/photo.png.' })))
  if (from === to) return problem(400, 'same_image', 'That is the image being replaced. Choose another one.')
  const { store } = context
  const present = store.assetExists ? await store.assetExists(to) : (await store.uploads.list()).some((image) => image.path === to)
  if (!present) return problem(404, 'not_found', `Image file not found: ${to}.`)

  const { bySrc, files, unreadable, failure } = await imageUsages(context)
  // A file nobody can read may show the image too. "Everywhere" has to be true.
  if (failure) throw failure
  if (unreadable.length > 0) {
    return json(409, {
      error: 'usage_unknown',
      message: `Nothing was replaced: ${unreadable.join(', ')} cannot be read, so the image may be used there too. Fix ${unreadable.length === 1 ? 'that file' : 'those files'} first.`,
      unreadable,
    })
  }
  const keys = [...(files.get(from) ?? [])].sort()
  if (keys.length === 0) return problem(409, 'not_used', 'Nothing uses that image, so there is nothing to replace.')
  const operations = await Promise.all(
    keys.map(async (key) => ({ type: 'write' as const, key, text: replaceAssetInJson((await store.read(key)) ?? '{}', from, to) })),
  )
  await store.apply(operations)
  return json(200, { from, to, usages: bySrc.get(from) ?? [], files: keys })
}

const NO_VIDEOS = 'This content store does not take video uploads.'

export async function getVideos(context: EditorContext): Promise<Response> {
  if (!context.store.videos) return json(200, { videos: [], maxBytes: context.maxVideoBytes })
  return json(200, { videos: await context.store.videos.list(), maxBytes: context.maxVideoBytes })
}

/** Every string in a JSON value. */
function* strings(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value
  else if (Array.isArray(value)) for (const item of value) yield* strings(item)
  else if (typeof value === 'object' && value !== null) for (const item of Object.values(value)) yield* strings(item)
}

/**
 * Where saved content links the video at `url`, named like the image usages: "Home page › Media". Every language uses
 * the one video folder, so a video only a German page shows is in use too.
 */
async function videoUsages(context: EditorContext, url: string): Promise<string[]> {
  const root = rootOf(context)
  const labels = Object.fromEntries(Object.values(root.sections).map((definition) => [definition.type, definition.label]))
  const usages: string[] = []
  const site = await readStoredJson(root, SITE_KEY, 'site')
  if ([...strings(site)].includes(url)) usages.push('Site settings')
  const locales = root.locales ?? null
  for (const code of locales?.list ?? [undefined]) {
    const scope = code === undefined ? root : contextIn(root, code)
    const tag = code === undefined || code === locales?.default ? '' : ` (${code})`
    if (tag !== '') {
      // Overrides carry no schema version, so they are read as they are.
      const text = await root.store.read(`site.${code}.json`)
      let overlay: unknown
      try {
        overlay = text === undefined ? undefined : JSON.parse(text)
      } catch {
        overlay = undefined
      }
      if ([...strings(overlay)].includes(url)) usages.push(`Site settings${tag}`)
    }
    for (const { name, document: page } of await storedDocuments(scope)) {
      const title = 'title' in page && typeof page.title === 'string' ? page.title : name
      const sections = 'sections' in page && Array.isArray(page.sections) ? (page.sections as { type?: string }[]) : []
      for (const section of sections) {
        if ([...strings(section)].includes(url)) usages.push(`${title} › ${labels[section.type ?? ''] ?? section.type ?? 'section'}${tag}`)
      }
      // A type's own fields sit beside the sections, not in them.
      if ('fields' in page && [...strings(page.fields)].includes(url)) usages.push(`${title} › fields${tag}`)
    }
  }
  return usages
}

export async function removeVideo(context: EditorContext, filename: string): Promise<Response> {
  const videos = context.store.videos
  if (!videos) return problem(404, 'not_found', NO_VIDEOS)
  const video = (await videos.list()).find((item) => item.filename === filename)
  if (!video) return problem(404, 'not_found', 'No uploaded video has that name.')
  const usages = await videoUsages(context, video.url)
  if (usages.length > 0) {
    return json(409, {
      error: 'in_use',
      message: `${filename} is still used: ${usages.join('; ')}. Choose another video there and save, then delete it.`,
      usages,
    })
  }
  if (!(await videos.remove(filename))) return problem(404, 'not_found', 'No uploaded video has that name.')
  return json(200, { deleted: true, filename })
}

export async function postVideo(request: Request, context: EditorContext): Promise<Response> {
  const videos = context.store.videos
  if (!videos) return problem(404, 'not_found', NO_VIDEOS)
  const limitMb = Math.round(context.maxVideoBytes / 1_048_576)
  const tooLarge = () =>
    problem(413, 'too_large', `Videos must be ${limitMb}MB or smaller. Link a hosted video instead, or compress this one.`)
  const length = contentLength(request)
  if (length !== null && length > videoBodyLimit(context.maxVideoBytes)) return tooLarge()
  const type = request.headers.get('content-type') ?? ''
  if (!type.toLowerCase().includes('multipart/form-data')) {
    return problem(415, 'unsupported_media_type', 'Upload the video as multipart/form-data.')
  }
  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return problem(400, 'invalid_upload', 'The upload body could not be read.')
  }
  const entry = form.get('file')
  if (!(entry instanceof File)) return problem(400, 'invalid_upload', 'Expected a multipart file field named "file".')
  if (entry.size > context.maxVideoBytes) return tooLarge()
  const bytes = new Uint8Array(await entry.arrayBuffer())
  if (bytes.byteLength > context.maxVideoBytes) return tooLarge()
  const declared = videoKindFromMime(entry.type)
  const sniffed = sniffVideo(bytes)
  if (declared === null || sniffed === null || declared !== sniffed) {
    return problem(415, 'unsupported_media_type', 'Upload an mp4, webm, mov or ogv video whose contents match the declared type.')
  }
  try {
    return json(201, await videos.save({ originalName: entry.name, bytes, kind: sniffed }))
  } catch (error) {
    return problem(500, 'write_failed', error instanceof Error ? error.message : 'Upload failed.')
  }
}

export async function postImage(request: Request, context: EditorContext): Promise<Response> {
  const tooLarge = () => problem(413, 'too_large', `Images must be ${formatBytes(context.maxImageBytes)} or smaller.`)
  const length = contentLength(request)
  if (length !== null && length > imageBodyLimit(context.maxImageBytes)) return tooLarge()
  const type = request.headers.get('content-type') ?? ''
  if (!type.toLowerCase().includes('multipart/form-data')) {
    return problem(415, 'unsupported_media_type', 'Upload the image as multipart/form-data.')
  }

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return problem(400, 'invalid_upload', 'The upload body could not be read.')
  }
  const entry = form.get('file')
  if (!(entry instanceof File)) {
    return problem(400, 'invalid_upload', 'Expected a multipart file field named "file".')
  }
  if (imageTooLarge(entry.size, context.maxImageBytes)) return tooLarge()

  const bytes = new Uint8Array(await entry.arrayBuffer())
  if (imageTooLarge(bytes.byteLength, context.maxImageBytes)) return tooLarge()
  const declared = kindFromMime(entry.type)
  const sniffed = sniffImage(bytes)
  if (declared === null || sniffed === null || declared !== sniffed) {
    return problem(415, 'unsupported_media_type', 'Upload a png, jpeg, webp, gif, or avif file whose contents match the declared type.')
  }

  try {
    const saved = await context.store.uploads.save({ originalName: entry.name, bytes, kind: sniffed })
    return json(201, saved)
  } catch (error) {
    if (error instanceof StoreError) throw error
    const message = error instanceof Error ? error.message : 'Upload failed.'
    return problem(500, 'write_failed', message)
  }
}
