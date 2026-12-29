import { z } from 'zod'
import type { EditorContext } from '../editor-context.js'
import { COMMIT_MESSAGE_LIMIT, GitError, NO_GIT } from '../git-types.js'
import { imageMime } from '../upload-names.js'
import { fieldIssues } from '../validate.js'
import { isProjectPath, isSha, VersionError, type VersionsPort } from '../versions-types.js'
import { json, methodNotAllowed, problem, readJsonBody, validation } from './body.js'
import { undoRoute } from './undo.js'

/*
 * `/git` and `/versions`: Commit changes, and the history of the content and the uploads.
 */

const commitSchema = z
  .object({
    message: z.string().max(COMMIT_MESSAGE_LIMIT),
    paths: z.array(z.string().min(1).max(512)).max(500).optional(),
  })
  .strict()

export async function getGit(context: EditorContext): Promise<Response> {
  return json(200, await (context.commits ?? NO_GIT).info())
}

export async function postCommit(request: Request, context: EditorContext): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = commitSchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  try {
    return json(201, await (context.commits ?? NO_GIT).commit(parsed.data.message, parsed.data.paths))
  } catch (error) {
    if (!(error instanceof GitError)) throw error
    const status = error.code === 'failed' ? 500 : error.code === 'invalid' ? 400 : 409
    return problem(status, `git_${error.code}`, error.message)
  }
}

/* ---------- version history: the commits of the content and the uploads ---------- */

export const VERSION_PAGE_SIZE = 30

const restoreSchema = z.object({ paths: z.array(z.string().min(1).max(512)).max(500).optional() }).strict()

/** Folders besides the content and uploads whose commits count: the Markdown collections. */
const historyFolders = (context: EditorContext): string[] => Object.values(context.collections ?? {}).map((collection) => collection.dir)

/** The files of a commit that are shown beside the images. */
const MEDIA_TYPES: Record<string, string> = {
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
}

function versionProblem(error: unknown): Response {
  if (!(error instanceof VersionError)) throw error
  const status = { not_repo: 409, not_found: 404, dirty: 409, empty: 409, invalid: 400, failed: 500 }[error.code]
  return problem(status, `versions_${error.code}`, error.message)
}

/**
 * `GET /versions` (`?cursor=`), `GET /versions/<sha>`, `GET /versions/<sha>/file?path=`, `/versions/<sha>/undo` and
 * `POST /versions/<sha>/restore`, which the editor no longer uses. A context without a version port (no repository behind it) answers 404 `no_versions`.
 */
export async function versionsRoute(
  request: Request,
  context: EditorContext,
  parts: string[],
  method: string,
  url: URL,
): Promise<Response> {
  const port: VersionsPort | undefined = context.versions
  if (!port) return problem(404, 'no_versions', 'There is no commit history here: the content is not in a repository.')
  const also = historyFolders(context)
  try {
    if (parts.length === 0) {
      if (method !== 'GET') return methodNotAllowed(['GET'])
      const cursor = url.searchParams.get('cursor') ?? undefined
      const page = await port.list({ limit: VERSION_PAGE_SIZE, also, ...(cursor ? { cursor } : {}) })
      return json(200, { ...page, ...(port.undo ? { undo: true } : {}) })
    }
    const sha = parts[0] ?? ''
    if (!isSha(sha)) return problem(400, 'invalid_sha', 'Not a commit id.')
    if (parts.length === 1) {
      if (method !== 'GET') return methodNotAllowed(['GET'])
      const found = await port.get(sha, also)
      return found ? json(200, found) : problem(404, 'not_found', 'There is no such commit.')
    }
    if (parts.length === 2 && parts[1] === 'file') {
      if (method !== 'GET') return methodNotAllowed(['GET'])
      const file = url.searchParams.get('path') ?? ''
      if (!isProjectPath(file)) return problem(400, 'invalid_path', 'Not a file in the project.')
      const bytes = await port.read(sha, file)
      if (bytes === undefined) return problem(404, 'not_found', 'The file did not exist in that commit.')
      const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase()
      return new Response(bytes as BodyInit, {
        status: 200,
        headers: {
          'content-type': imageMime(file) ?? MEDIA_TYPES[ext] ?? 'text/plain; charset=utf-8',
          // A commit never changes: what it held can be cached for good.
          'cache-control': 'private, max-age=31536000, immutable',
          'x-content-type-options': 'nosniff',
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        },
      })
    }
    if (parts.length === 2 && parts[1] === 'undo') {
      if (method !== 'GET' && method !== 'POST') return methodNotAllowed(['GET', 'POST'])
      return await undoRoute(request, context, port, sha, also, url.searchParams.get('branch') ?? undefined)
    }
    if (parts.length === 2 && parts[1] === 'restore') {
      if (method !== 'POST') return methodNotAllowed(['POST'])
      const body = await readJsonBody(request)
      if (body.response) return body.response
      const parsed = restoreSchema.safeParse(body.value ?? {})
      if (!parsed.success) return validation(fieldIssues(parsed.error))
      return json(201, await port.restore(sha, { also, ...(parsed.data.paths ? { paths: parsed.data.paths } : {}) }))
    }
    return problem(404, 'not_found', 'Unknown editor API route.')
  } catch (error) {
    return versionProblem(error)
  }
}
