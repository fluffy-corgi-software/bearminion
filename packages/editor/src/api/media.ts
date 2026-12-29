import { z } from 'zod'
import type { ImageUse } from '../api-types.js'
import { type AssetRef, assetRefs, describePageRef, describeSiteRef, isAssetPath, replaceAssetInJson } from '../asset-paths.js'
import { entryPath, HOME_SLUG, listingPath, PAGES_TYPE } from '../content-types.js'
import type { EditorContext } from '../editor-context.js'
import {
  type AltDemands,
  altBeside,
  cleanAlt,
  demandsAlt,
  followAlt,
  followsLibrary,
  isBlankAlt,
  MAX_ALT_LENGTH,
  replaceAlts,
} from '../image-alts.js'
import { imageBodyLimit, imageTooLarge, kindFromMime, sniffImage } from '../image-sniff.js'
import { altRequiredFields } from '../section-fields.js'
import { SITE_KEY, type StoreOperation } from '../store-core.js'
import { StoreError } from '../store-error.js'
import { ARCHIVE_MIGRATION_TYPE, archiveKey } from '../taxonomies.js'
import { formatBytes, type UploadRules } from '../upload-rules.js'
import { fieldIssues } from '../validate.js'
import { sniffVideo, videoBodyLimit, videoKindFromMime } from '../video-sniff.js'
import { contentLength, json, problem, readJsonBody, validation } from './body.js'
import { at, contextIn, rootOf, scoped, taxonomiesOf, typesOf } from './context.js'
import { readStoredJson } from './documents.js'
import { changeAlts, libraryAlts, localesOf, mediaKey, readMediaFile } from './media-file.js'

/*
 * `/images` and `/videos`: uploads, where the content uses them, the library's alt texts, replacing an image everywhere,
 * and deleting what nothing uses.
 */

/**
 * The uploaded images and the upload rules. Each has the library's alt text, when it has one, on a site in several
 * languages also the one of each; with `?usage=1` it says where the saved content uses it.
 */
export async function getImages(context: EditorContext, withUsage = false): Promise<Response> {
  const limits: UploadRules = { maxBytes: context.maxImageBytes, convert: context.imageConvert }
  const uploads = scoped(context, { kind: 'uploads' })
  const library = scoped(rootOf(context), { kind: 'media' })
  const [listed, alts] = await Promise.all([uploads.store.uploads.list(), libraryAlts(library)])
  const own = alts.get(context.locale ?? library.locales?.default)
  const inLanguages = (src: string) => {
    if (!library.locales) return {}
    const found = [...alts].flatMap(([code, texts]) => (code !== undefined && texts.has(src) ? [[code, texts.get(src)]] : []))
    return found.length === 0 ? {} : { alts: Object.fromEntries(found) as Record<string, string> }
  }
  const images = listed.map((image) => {
    const alt = own?.get(image.path)
    return { ...image, ...(alt === undefined ? {} : { alt }), ...inLanguages(image.path) }
  })
  if (!withUsage) return json(200, { images, limits })
  const { bySrc } = await imageUsages(uploads)
  return json(200, {
    images: images.map((image) => {
      const uses = bySrc.get(image.path) ?? []
      return { ...image, usages: uses.map((use) => use.where), uses }
    }),
    limits,
  })
}

interface StoredShown {
  key: string
  name: string
  document: Record<string, unknown>
  /** The address, for a document that is a page of its own. */
  path?: string
  /** The images in its `fields` that its type refuses without an alt text. */
  altFields: readonly string[]
}

/**
 * Every stored document that is drawn as a page, read raw so one that fails validation still counts: the entries and
 * the listing page of each type, and the singles the site declares. The home and 404 pages are among the pages.
 */
async function storedDocuments(context: EditorContext, unreadable?: string[]): Promise<StoredShown[]> {
  const types = typesOf(context)
  const keys: [key: string, name: string, pathOf: (slug: string) => string | null, altFields: readonly string[]][] = []
  const altFieldsOf = (type: { fields: z.ZodObject | null }) => (type.fields ? altRequiredFields(type.fields) : [])
  for (const type of types.multi) {
    const listing = type.listing ? listingPath(type) : null
    const altFields = altFieldsOf(type)
    const pathOf = (slug: string) => (type.id === PAGES_TYPE && slug === HOME_SLUG ? '/' : entryPath(type, slug))
    for (const file of (await context.store.list(type.dir)) ?? []) {
      if (file.endsWith('.json') && !file.startsWith('.'))
        keys.push([`${type.dir}/${file}`, file.replace(/\.json$/, ''), file.startsWith('_') ? () => listing : pathOf, altFields])
    }
  }
  for (const type of types.singles) if (!type.builtIn) keys.push([type.key, type.label, () => type.path, altFieldsOf(type)])
  const found: StoredShown[] = []
  const keep = (
    key: string,
    name: string,
    document: unknown,
    pathOf: (slug: string) => string | null = () => null,
    altFields: readonly string[] = [],
  ) => {
    if (typeof document !== 'object' || document === null) return
    const page = document as Record<string, unknown>
    const path = pathOf(typeof page.slug === 'string' ? page.slug : name)
    found.push({ key, name, document: page, altFields, ...(path === null ? {} : { path: at(context, path) }) })
  }
  for (const [key, name, pathOf, altFields] of keys)
    keep(key, name, await readStoredJson(context, key, 'page', unreadable), pathOf, altFields)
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

/** A file that uses an image. */
interface UsingFile {
  /** Its language, on a site that has several. */
  locale: string | undefined
  demands: AltDemands
}

interface ImageUsages {
  /** Where each image is used, by its path. */
  bySrc: Map<string, ImageUse[]>
  /** The uses among them that a save refuses without an alt text. */
  demanded: ReadonlySet<ImageUse>
  /** The files that use each image, by its path, then by their full store keys. */
  files: Map<string, Map<string, UsingFile>>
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
  const bySrc = new Map<string, ImageUse[]>()
  const unreadable: string[] = []
  let failure: StoreError | undefined
  const files = new Map<string, Map<string, UsingFile>>()
  const demanded = new Set<ImageUse>()
  const locales = root.locales ?? null
  const altSections = Object.fromEntries(
    Object.values(root.sections).map((definition) => [definition.type, altRequiredFields(definition.schema)]),
  )
  /** Notes every image of the document at `key`. */
  const collect = (
    document: unknown,
    key: string,
    locale: string | undefined,
    describe: (ref: AssetRef) => string,
    { path, altFields = [] }: { path?: string | undefined; altFields?: readonly string[] } = {},
  ) => {
    const demands: AltDemands = { sections: altSections, fields: altFields }
    for (const ref of assetRefs(document)) {
      const alt = altBeside(document, ref.path)
      const use: ImageUse = {
        where: describe(ref),
        ...(path === undefined ? {} : { path }),
        ...(locale === undefined ? {} : { locale }),
        ...(alt === undefined ? {} : { alt }),
      }
      bySrc.set(ref.src, [...(bySrc.get(ref.src) ?? []), use])
      if (alt !== undefined && demandsAlt(document, ref.path.replace(/\.src$/, ''), demands)) demanded.add(use)
      files.set(ref.src, (files.get(ref.src) ?? new Map<string, UsingFile>()).set(key, { locale, demands }))
    }
  }
  collect(await readStoredJson(root, SITE_KEY, 'site', unreadable), SITE_KEY, locales?.default, describeSiteRef)
  // Every language uses the one image library, so an image a German page shows is in use too.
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
      collect(overlay, key, code, (ref) => `${describeSiteRef(ref)}${tag}`)
    }
    const fullKey = (key: string) => (tag === '' ? key : `${code}/${key}`)
    const unreadableHere: string[] = []
    for (const { key, name, document: page, path, altFields } of await storedDocuments(scope, unreadableHere)) {
      const title = 'title' in page && typeof page.title === 'string' ? page.title : name
      const sections = 'sections' in page && Array.isArray(page.sections) ? (page.sections as { type: string }[]) : []
      collect(page, fullKey(key), code, (ref) => `${describePageRef(ref, { title, sections }, labels)}${tag}`, { path, altFields })
    }
    unreadable.push(...unreadableHere.map(fullKey))
  }
  return { bySrc, demanded, files, unreadable, ...(failure ? { failure } : {}) }
}

export async function removeImage(context: EditorContext, filename: string): Promise<Response> {
  const image = (await context.store.uploads.list()).find((item) => item.filename === filename)
  if (!image) return problem(404, 'not_found', 'No uploaded image has that name.')
  const { bySrc, unreadable, failure } = await imageUsages(context)
  const usages = (bySrc.get(image.path) ?? []).map((use) => use.where)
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

const replaceImageSchema = z.object({ from: z.string(), to: z.string() }).strict()

/** A store file with `change` made to it, in the layout it has when nothing but a path changes. Null when nothing does. */
async function rewritten(context: EditorContext, key: string, change: (text: string) => string) {
  const text = (await context.store.read(key)) ?? '{}'
  const next = change(text)
  return next === text ? null : { type: 'write' as const, key, text: next }
}

/** The JSON in `text` with `change` made to its document. The same text when nothing changes. */
function changedJson(text: string, change: (document: unknown) => unknown): string {
  const document = JSON.parse(text) as unknown
  const next = change(document)
  return next === document ? text : `${JSON.stringify(next, null, 2)}\n`
}

const unreadableFiles = (what: string, unreadable: string[]): Response =>
  json(409, {
    error: 'usage_unknown',
    message: `${what}: ${unreadable.join(', ')} cannot be read, so the image may be used there too. Fix ${unreadable.length === 1 ? 'that file' : 'those files'} first.`,
    unreadable,
  })

/**
 * Points everything that shows the image `from` at `to`, in one write: the same places `imageUsages` counts, in every
 * language. Places without an alt text of their own get the library's for the new image, or none when it has none
 * (`replaceAlts`). The old file stays, unused, until someone deletes it.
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

  const { bySrc, demanded, files, unreadable, failure } = await imageUsages(context)
  // A file nobody can read may show the image too. "Everywhere" has to be true.
  if (failure) throw failure
  if (unreadable.length > 0) return unreadableFiles('Nothing was replaced', unreadable)
  const keys = [...(files.get(from) ?? [])].sort(([a], [b]) => (a < b ? -1 : 1))
  if (keys.length === 0) return problem(409, 'not_used', 'Nothing uses that image, so there is nothing to replace.')
  const alts = await libraryAlts(context)
  const textsIn = (locale: string | undefined) => ({ before: alts.get(locale)?.get(from), after: alts.get(locale)?.get(to) })
  const operations = await Promise.all(
    keys.map(([key, { locale, demands }]) =>
      rewritten(context, key, (text) =>
        replaceAssetInJson(
          changedJson(text, (document) => replaceAlts(document, from, textsIn(locale), demands)),
          from,
          to,
        ),
      ),
    ),
  )
  await store.apply(operations.filter((operation) => operation !== null))
  const uses = bySrc.get(from) ?? []
  /** Still about the picture that was there: nobody has described the new one, and a save needs some text. */
  const stale = ({ alt, locale }: ImageUse) =>
    alt !== undefined && !isBlankAlt(alt) && followsLibrary(alt, textsIn(locale).before) && textsIn(locale).after === undefined
  return json(200, {
    from,
    to,
    usages: uses.map((use) => use.where),
    files: keys.map(([key]) => key),
    staleAlts: uses.filter((use) => demanded.has(use) && stale(use)).map((use) => use.where),
  })
}

const altSchema = z.string().max(MAX_ALT_LENGTH, `Keep it to ${MAX_ALT_LENGTH} characters or fewer.`).transform(cleanAlt)
const saveAltSchema = z.object({ alt: z.union([altSchema, z.record(z.string(), altSchema)]), apply: z.boolean().optional() }).strict()

/**
 * The library's alt text for one image, in one language or several. With `apply`, every use without a text of its own
 * gets it too, in the same write: those that have none, and those that still have the library's text of before.
 */
export async function putImageAlt(request: Request, context: EditorContext, filename: string): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = saveAltSchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const root = rootOf(context)
  const locales = root.locales ?? null
  const { alt, apply = false } = parsed.data
  const wanted: [code: string | undefined, text: string][] =
    typeof alt === 'string' ? [[context.locale ?? locales?.default, alt]] : Object.entries(alt)
  const unknown = typeof alt === 'string' ? [] : Object.keys(alt).filter((code) => !locales?.has(code))
  if (unknown.length > 0)
    return validation(unknown.map((code) => ({ path: `alt.${code}`, message: `"${code}" is not one of the site's locales.` })))
  const uploaded = await scoped(root, { kind: 'uploads' }).store.uploads.list()
  const image = uploaded.find((item) => item.filename === filename)
  if (!image) return problem(404, 'not_found', 'No uploaded image has that name.')

  const library = scoped(root, { kind: 'media' })
  const known = new Set(uploaded.map((item) => item.path))
  const operations: StoreOperation[] = []
  for (const [code, text] of wanted) {
    const key = mediaKey(locales, code)
    const stored = await readMediaFile(library, key)
    if (stored instanceof Response) return stored
    const operation = changeAlts(key, stored, image.path, text, known)
    if (operation) operations.push(operation)
  }

  const applied: string[] = []
  if (apply) {
    const { bySrc, files, unreadable, failure } = await imageUsages(library)
    if (failure) throw failure
    if (unreadable.length > 0) return unreadableFiles('Nothing was saved', unreadable)
    const before = await libraryAlts(library)
    // Clearing the library's text takes nothing away from the places that show it: a page may need one.
    const after = new Map(localesOf(library).map((code) => [code, before.get(code)?.get(image.path)]))
    for (const [code, text] of wanted) after.set(code, text === '' ? undefined : text)
    for (const [key, { locale }] of [...(files.get(image.path) ?? [])].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const next = after.get(locale)
      if (next === undefined) continue
      const operation = await rewritten(library, key, (text) =>
        changedJson(text, (document) => followAlt(document, image.path, before.get(locale)?.get(image.path), next)),
      )
      if (operation) operations.push(operation)
    }
    for (const use of bySrc.get(image.path) ?? []) {
      const next = after.get(use.locale)
      if (
        use.alt !== undefined &&
        next !== undefined &&
        use.alt !== next &&
        followsLibrary(use.alt, before.get(use.locale)?.get(image.path))
      )
        applied.push(use.where)
    }
  }
  if (operations.length > 0) await library.store.apply(operations)
  return json(200, { filename, path: image.path, applied, files: operations.map((operation) => operation.key) })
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
