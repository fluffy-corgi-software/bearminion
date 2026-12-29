import { z } from 'zod'
import type { HandleMeta } from './router.js'
import { createEntrySchema } from '../content-types.js'
import type { EditorContext } from '../editor-context.js'
import { mapAlts } from '../image-alts.js'
import { withoutOrphanSections } from '../page.js'
import { PreviewUnavailableError } from '../preview.js'
import { fieldIssues, validateEditorPage, validateSite } from '../validate.js'
import { json, problem, readJsonBody, validation } from './body.js'
import { typesOf } from './context.js'

/*
 * `/preview` and `/preview/site`: a draft drawn by the theme, without saving it.
 */

const previewBodySchema = z
  .object({
    page: z.unknown(),
    /** The id of the document's content type. Default `pages`. */
    type: z.string().optional(),
    motion: z.boolean().optional(),
  })
  .strict()

export async function postPreview(request: Request, context: EditorContext, meta: HandleMeta): Promise<Response> {
  if (!meta.renderPreview) {
    return problem(501, 'preview_unavailable', 'Live preview is not available here: no theme preview renderer is wired in.')
  }
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const payload = previewBodySchema.safeParse(body.value)
  if (!payload.success) return validation(fieldIssues(payload.error))
  const type = payload.data.type === undefined ? null : typesOf(context).get(payload.data.type)
  if (type === undefined) return problem(404, 'not_found', `Unknown content type "${payload.data.type}".`)
  const check = (page: unknown) =>
    type ? createEntrySchema(context.sections, type, { tolerateOrphans: true }).safeParse(page) : validateEditorPage(page, context.sections)
  let parsed = check(payload.data.page)
  // A picture just chosen has no alt text until someone writes it, and a section may demand one. The save still does; the
  // preview shows the picture in the meantime.
  if (!parsed.success) {
    const described = check(mapAlts(payload.data.page, null, (alt) => (alt === '' ? 'No alt text yet' : alt)))
    if (described.success) parsed = described
  }
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  // The site cannot render a section it does not define, so the preview leaves orphaned sections out.
  const renderable = withoutOrphanSections(parsed.data, context.sections)
  try {
    const html = await meta.renderPreview(renderable, payload.data.motion ?? true)
    return json(200, { html })
  } catch (error) {
    if (error instanceof PreviewUnavailableError) return problem(501, 'preview_unavailable', error.message)
    const message = error instanceof Error ? error.message : 'Preview failed.'
    console.error('[bearminion] preview failed', error)
    return problem(500, 'preview_failed', message)
  }
}

const sitePreviewBodySchema = z.object({ site: z.unknown(), pathname: z.string().max(2048) }).strict()

export async function postSitePreview(request: Request, context: EditorContext, meta: HandleMeta): Promise<Response> {
  if (!meta.renderSitePreview) {
    return problem(501, 'preview_unavailable', 'Live site preview is not available in this project.')
  }
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const payload = sitePreviewBodySchema.safeParse(body.value)
  if (!payload.success) return validation(fieldIssues(payload.error))
  const parsed = validateSite(payload.data.site, context.site)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  try {
    // The header's language switcher needs the page in every language: the same links the page itself was drawn with.
    const alternates = (await context.alternatesAt?.(payload.data.pathname)) ?? []
    return json(200, await meta.renderSitePreview(parsed.data, payload.data.pathname, alternates))
  } catch (error) {
    if (error instanceof PreviewUnavailableError) return problem(501, 'preview_unavailable', error.message)
    const message = error instanceof Error ? error.message : 'Preview failed.'
    console.error('[bearminion] site preview failed', error)
    return problem(500, 'preview_failed', message)
  }
}
