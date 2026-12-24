import { ContentReadError, ContentValidationError } from '../errors.js'
import { JSON_BODY_LIMIT } from '../request-guards.js'
import { StoreError } from '../store-error.js'
import type { FieldIssue } from '../validate.js'

/*
 * What every route reads and answers with: JSON bodies within their limit, and the shapes of an error.
 */

export function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return ''
  }
}

export async function readJsonBody(
  request: Request,
): Promise<{ value: unknown; response?: undefined } | { value?: undefined; response: Response }> {
  const length = contentLength(request)
  if (length !== null && length > JSON_BODY_LIMIT) {
    return { response: problem(413, 'too_large', 'JSON body exceeds 1MB.') }
  }
  const type = (request.headers.get('content-type') ?? '').toLowerCase()
  if (type.includes('multipart/form-data')) {
    return { response: problem(415, 'unsupported_media_type', 'This route expects a JSON body.') }
  }
  let text: string
  try {
    text = await request.text()
  } catch {
    return { response: problem(400, 'invalid_json', 'The request body could not be read.') }
  }
  if (new TextEncoder().encode(text).byteLength > JSON_BODY_LIMIT) {
    return { response: problem(413, 'too_large', 'JSON body exceeds 1MB.') }
  }
  try {
    return { value: JSON.parse(text) as unknown }
  } catch {
    return { response: problem(400, 'invalid_json', 'Request body is not valid JSON.') }
  }
}

export function contentLength(request: Request): number | null {
  const header = request.headers.get('content-length')
  if (header === null || header === '') return null
  const value = Number(header)
  if (!Number.isFinite(value) || value < 0) return null
  return value
}

export function contentFailure(error: unknown): Response {
  // A store failure is not a problem with the content; the request handler answers it with the store's own status.
  if (error instanceof StoreError) throw error
  if (error instanceof ContentValidationError) {
    return json(422, {
      error: 'validation',
      message: error.message,
      issues: error.issues.map((issue) => ({
        path: issue.path.length > 0 ? issue.path.map((part) => String(part)).join('.') : '(root)',
        message: issue.message,
      })),
    })
  }
  if (error instanceof ContentReadError) {
    return problem(error.missing ? 404 : 400, error.missing ? 'not_found' : 'invalid_json', error.message)
  }
  const message = error instanceof Error ? error.message : 'Unexpected error.'
  return problem(500, 'write_failed', message)
}

/** Name the document an issue belongs to, for the save route that validates a page and the site together. */
export function tagIssues(issues: FieldIssue[], file: 'page' | 'site'): FieldIssue[] {
  return issues.map((issue) => ({ ...issue, file }))
}

export function validation(issues: FieldIssue[]): Response {
  return json(400, { error: 'validation', message: 'The document failed schema validation.', issues })
}

export function badSlug(): Response {
  return problem(400, 'invalid_slug', 'Slug must be lowercase kebab-case and must not contain a path.')
}

export function methodNotAllowed(allow: string[]): Response {
  return json(405, { error: 'method_not_allowed', message: `Allowed: ${allow.join(', ')}.` }, { allow: allow.join(', ') })
}

export function problem(status: number, error: string, message: string): Response {
  return json(status, { error, message })
}

export function json(status: number, body: unknown, extra?: Record<string, string>): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  if (extra) {
    for (const [key, value] of Object.entries(extra)) headers.set(key, value)
  }
  return new Response(JSON.stringify(body), { status, headers })
}
