import { isAssetPath } from './asset-paths.js'
import { branchFor, scopeKey } from './pr-scope.js'
import { NOWHERE, cacheFor, indexTree, limiter, type RepoTree } from './github-snapshot.js'
import type { ListedImage, SavedImage } from './images.js'
import { StoreError } from './store-error.js'
import { parseKey } from './store-core.js'
import type { ContentStore, StoredAsset, StoreOperation, UploadStore } from './store.js'
import { hasImageExtension, isUploadFilename, uploadFilename } from './upload-names.js'
import {
  changeSummary,
  isProjectPath,
  isSha,
  planRestore,
  restoreMessage,
  type UndoSpace,
  type VersionCommit,
  VersionError,
  type VersionFile,
  type VersionFileStatus,
  type VersionsPort,
} from './versions-types.js'

/*
 * A content store whose files live in a GitHub repository. Web-standard `fetch` only (no Node imports), so the same
 * code can run in a Worker or a serverless function.
 */

export interface GithubStoreOptions {
  /** `owner/name`. */
  repo: string
  /**
   * A token that may write to the repository: a fine-grained personal access token with "Contents: Read and write" on
   * this one repository. Keep it in the environment, never in a file the repository tracks.
   */
  token: string
  /** The branch edits are committed to. Default: the repository's default branch. */
  branch?: string
  /** The folder of the site inside the repository. Default: the repository root. */
  rootDir?: string
  /** The content folder, relative to `rootDir`. Default `content`. */
  contentDir?: string
  /** The folder uploaded images go to, relative to `rootDir`. Default `src/assets/uploads`. */
  uploadsDir?: string
  /** The commit message for a change. Default: `Update pages/about.json`, `Update 3 files`, `Upload photo-1a2b3c4d.jpg`. */
  message?: (change: { written: readonly string[]; removed: readonly string[] }) => string
  /**
   * `direct` (default): a save is a commit on `branch`. `pr`: a save is a commit on a branch of its own for the entry
   * being edited, with a pull request opened on the first save. Nothing here ever merges. Needs "Pull requests: Read
   * and write" besides "Contents: Read and write".
   */
  mode?: 'direct' | 'pr'
  /** `pr` mode: the title and body of the pull request opened for an entry. */
  pullRequest?: (change: { scope: string; written: readonly string[]; removed: readonly string[] }) => { title: string; body: string }
  /** `pr` mode: the label put on the pull requests. Default `bearminion`; `false` for none. */
  label?: string | false
  /**
   * For a store made for one request, as the hosted editor makes them: the branch is looked up once and every read
   * comes from that commit, with files that did not change since an earlier request answered from memory. A commit made
   * through the store is seen by its next read. Default `false`: every read asks GitHub, so a store that lives longer
   * sees what others push.
   */
  perRequest?: boolean
  /** The GitHub API. Default `https://api.github.com`. Set it for GitHub Enterprise. */
  apiUrl?: string
  /** Default: the global `fetch`. */
  fetch?: typeof fetch
}

type Change = { path: string; text: string } | { path: string; bytes: Uint8Array } | { path: string; remove: true }

interface Reply {
  status: number
  headers: Headers
  text: string
}

const API_VERSION = '2022-11-28'
const RAW = 'application/vnd.github.raw+json'
const JSON_TYPE = 'application/vnd.github+json'
/** GitHub's messages for a push that a branch rule refuses. */
const PROTECTED = /protected branch|must be made through a pull request|repository rule violation|required status check/i

function folder(value: string, name: string): string {
  const parts = value.split('/').filter((part) => part !== '')
  if (parts.some((part) => part === '.' || part === '..')) {
    throw new Error(`githubStore(): ${name} must stay inside the repository, got "${value}".`)
  }
  return parts.join('/')
}

const encodePath = (path: string): string => path.split('/').map(encodeURIComponent).join('/')

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

function messageOf(text: string): string {
  try {
    const body = JSON.parse(text) as { message?: unknown }
    return typeof body.message === 'string' ? body.message : ''
  } catch {
    return ''
  }
}

function defaultMessage({ written, removed }: { written: readonly string[]; removed: readonly string[] }): string {
  if (written.length + removed.length === 1) {
    return written.length === 1 ? `Update ${written[0]}` : `Remove ${removed[0]}`
  }
  const count = written.length + removed.length
  return `Update ${count} files`
}

/** What a store view needs to know about where it reads and writes. */
interface Target {
  /** The branch or sha reads come from. */
  readRef(): Promise<string>
  /** Every ref an upload may live on, nearest first. */
  refs(): Promise<string[]>
  /**
   * The branch a commit goes to; creates it first when it does not exist yet. `head`, the commit it was created at, only
   * then: for a moment GitHub answers that a new branch is not there.
   */
  writeBranch(): Promise<{ name: string; head?: string }>
  /** Runs after a commit landed on `branch`. */
  committed?(branch: string, change: { written: string[]; removed: string[] }): Promise<void>
}

/** `term:tags:premiere` reads "term: tags/premiere"; `term:de:tags:premiere` reads "term: tags/premiere (de)". */
function termTitle(scope: string): string {
  const parts = scope.split(':').slice(1)
  const [locale, taxonomy, slug] = parts.length === 3 ? parts : [undefined, ...parts]
  return `term: ${taxonomy}/${slug}${locale === undefined ? '' : ` (${locale})`}`
}

const MAX_BRANCHES_PER_SCOPE = 20
/** GitHub asks for fewer than 100 requests at a time per person, and the editor sends several API calls at once. */
const PARALLEL_READS = 12
/** Scopes without an entry part that another language suffixes with its code: `site:de`, `edits:de`, `translations:de`. */
const LOCALIZED_SCOPES = new Set(['site', 'edits', 'translations'])

/** What the image library knows about its images, in one language or another. */
const MEDIA_FILE = /^media(?:\.[a-z0-9-]+)?\.json$/

export function githubStore(options: GithubStoreOptions): ContentStore {
  const match = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(options.repo)
  if (!match) throw new Error(`githubStore(): repo must be "owner/name", got "${options.repo}".`)
  if (typeof options.token !== 'string' || options.token === '') {
    throw new Error('githubStore(): token is required. Use a fine-grained token with "Contents: Read and write" on this repository.')
  }
  const repo = `${match[1]}/${match[2]}`
  const api = (options.apiUrl ?? 'https://api.github.com').replace(/\/+$/, '')
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init))
  const rootDir = folder(options.rootDir ?? '', 'rootDir')
  const contentDir = folder(options.contentDir ?? 'content', 'contentDir')
  const uploadsDir = folder(options.uploadsDir ?? 'src/assets/uploads', 'uploadsDir')
  const message = options.message ?? defaultMessage
  const prMode = options.mode === 'pr'
  if (options.mode !== undefined && options.mode !== 'direct' && options.mode !== 'pr') {
    throw new Error(`githubStore(): mode must be "direct" or "pr", got "${String(options.mode)}".`)
  }

  const inRepo = (...parts: string[]): string => [rootDir, ...parts].filter((part) => part !== '').join('/')

  /** The repository path of a store key, checked the way the file store checks it. */
  function contentPath(key: string): string {
    const { base, parts } = parseKey(key)
    return base === 'root' ? inRepo(...parts) : inRepo(contentDir, ...parts)
  }

  async function send(
    method: string,
    route: string,
    init: { body?: unknown; accept?: string; headers?: Record<string, string> } = {},
  ): Promise<Reply> {
    let response: Response
    try {
      response = await doFetch(`${api}${route}`, {
        method,
        headers: {
          accept: init.accept ?? JSON_TYPE,
          authorization: `Bearer ${options.token}`,
          'x-github-api-version': API_VERSION,
          'user-agent': 'bearminion',
          ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...init.headers,
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'the request failed'
      throw new StoreError(502, 'github_unreachable', `Could not reach GitHub: ${reason}.`)
    }
    return { status: response.status, headers: response.headers, text: await response.text() }
  }

  /** A GET whose answer is bytes (an image), which `send` would turn into text. 304 is passed on, as are 404 and other answers. */
  async function fetchBytes(
    route: string,
    ifNoneMatch?: string,
  ): Promise<{ status: number; etag: string | null; bytes: Uint8Array; text: string }> {
    let response: Response
    try {
      response = await doFetch(`${api}${route}`, {
        method: 'GET',
        headers: {
          accept: RAW,
          authorization: `Bearer ${options.token}`,
          'x-github-api-version': API_VERSION,
          'user-agent': 'bearminion',
          ...(ifNoneMatch ? { 'if-none-match': ifNoneMatch } : {}),
        },
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'the request failed'
      throw new StoreError(502, 'github_unreachable', `Could not reach GitHub: ${reason}.`)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    const ok = response.status === 200
    return { status: response.status, etag: response.headers.get('etag'), bytes, text: ok ? '' : new TextDecoder().decode(bytes) }
  }

  /** What went wrong, in words the person editing can act on. */
  function failure(reply: Reply, action: string): StoreError {
    const detail = messageOf(reply.text)
    if (reply.status === 401)
      return new StoreError(502, 'github_auth', 'GitHub refused the token. Check that it is valid and has not expired.')
    if (reply.status === 403 || reply.status === 429) {
      if (reply.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(detail)) {
        return new StoreError(429, 'github_rate_limited', 'GitHub is rate limiting this token. Wait a few minutes and try again.')
      }
      return new StoreError(502, 'github_forbidden', `GitHub refused to ${action}. The token needs "Contents: Read and write" on ${repo}.`)
    }
    if (reply.status === 404) {
      return new StoreError(
        502,
        'github_not_found',
        `GitHub could not find ${repo} or the branch. Check the name, and that the token can see this repository.`,
      )
    }
    return new StoreError(502, 'github_error', `GitHub could not ${action}: ${detail || `HTTP ${reply.status}`}.`)
  }

  async function json<T>(reply: Promise<Reply>, action: string, ok: readonly number[] = [200, 201]): Promise<T> {
    const settled = await reply
    if (!ok.includes(settled.status)) throw failure(settled, action)
    return JSON.parse(settled.text) as T
  }

  /** What stays in memory between requests, and this repository's part of its keys. */
  const shared = cacheFor(options.fetch)
  const site = `${api} ${repo}`

  let branchName: Promise<string> | undefined
  /** The branch edits are based on: the configured one, or the repository's default. */
  function baseBranch(): Promise<string> {
    if (options.branch) return Promise.resolve(options.branch)
    const known = options.perRequest ? shared.defaultBranch(site) : undefined
    if (known !== undefined) return Promise.resolve(known)
    branchName ??= json<{ default_branch: string }>(send('GET', `/repos/${repo}`), 'read the repository').then(
      (info) => {
        shared.keepDefaultBranch(site, info.default_branch)
        return info.default_branch
      },
      (error: unknown) => {
        branchName = undefined
        throw error
      },
    )
    return branchName
  }

  /** GETs that GitHub can answer with 304 Not Modified, which costs no rate limit. */
  const cache = new Map<string, { etag: string; text: string }>()
  async function cached(route: string, accept: string): Promise<Reply> {
    const key = `${accept} ${route}`
    const known = cache.get(key)
    const reply = await send('GET', route, { accept, headers: known ? { 'if-none-match': known.etag } : {} })
    if (reply.status === 304 && known) return { ...reply, status: 200, text: known.text }
    const etag = reply.headers.get('etag')
    if (reply.status === 200 && etag) cache.set(key, { etag, text: reply.text })
    return reply
  }

  const contentsRoute = (path: string, ref: string): string => `/repos/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`

  /* ---------- reads of a store made for one request ---------- */

  const limited = limiter(PARALLEL_READS)
  /** What this request already looked up. A commit empties it. */
  const lookups = new Map<string, Promise<unknown>>()

  /** `run`, once per request under `key`. Always runs in a store that outlives a request. */
  function remembered<T>(key: string, run: () => Promise<T>): Promise<T> {
    if (!options.perRequest) return run()
    const known = lookups.get(key) as Promise<T> | undefined
    if (known) return known
    const started = run()
    lookups.set(key, started)
    started.catch(() => lookups.get(key) === started && lookups.delete(key))
    return started
  }

  /** The commit `ref` points at and its files; `tree` is missing in a repository too large to list. */
  function snapshot(ref: string): Promise<{ sha: string; tree: RepoTree | undefined } | undefined> {
    return remembered(`snapshot ${ref}`, async () => {
      const sha = isSha(ref) ? ref : await branchHead(ref)
      if (sha === undefined) return undefined
      const key = `${site} ${sha}`
      const known = shared.tree(key)
      if (known) return { sha, tree: known }
      const answer = await send('GET', `/repos/${repo}/git/trees/${sha}?recursive=1`)
      // 409: a repository without a commit.
      if (answer.status === 404 || answer.status === 409) return { sha, tree: undefined }
      if (answer.status !== 200) throw failure(answer, 'list the files')
      const tree = indexTree(JSON.parse(answer.text) as Parameters<typeof indexTree>[0])
      if (tree) shared.keepTree(key, tree)
      return { sha, tree }
    })
  }

  async function blobText(path: string, sha: string): Promise<string> {
    const key = `${site} ${sha}`
    const known = shared.text(key)
    if (known !== undefined) return known
    return remembered(`blob ${sha}`, async () => {
      const reply = await limited(() => send('GET', `/repos/${repo}/git/blobs/${sha}`, { accept: RAW }))
      if (reply.status !== 200) throw failure(reply, `read ${path}`)
      shared.keepText(key, reply.text)
      return reply.text
    })
  }

  /** A content file as `ref` has it. */
  async function readText(path: string, ref: string): Promise<string | undefined> {
    if (!options.perRequest) return readFileAt(path, ref)
    const at = await snapshot(ref)
    if (!at) return undefined
    const file = at.tree?.files.get(path)
    if (at.tree && !file) return undefined
    return file && !file.link ? blobText(path, file.sha) : readFileAt(path, at.sha)
  }

  async function listNames(path: string, ref: string): Promise<string[] | undefined> {
    if (!options.perRequest) return listFilesAt(path, ref)
    const at = await snapshot(ref)
    if (!at) return undefined
    if (!at.tree) return listFilesAt(path, at.sha)
    const names = at.tree.folders.get(path)
    return names && [...names]
  }

  /** Whoever lists a content folder reads its files next, one by one: start on them together. */
  async function readAhead(path: string, names: readonly string[], ref: string): Promise<void> {
    const tree = (await snapshot(ref))?.tree
    for (const name of names) {
      const file = tree?.files.get(path === '' ? name : `${path}/${name}`)
      // A failure is not reported here: the read that wants the file asks again and reports its own.
      if (file && /\.(json|mdx?)$/.test(name)) void blobText(name, file.sha).catch(() => undefined)
    }
  }

  async function readFileAt(path: string, ref: string): Promise<string | undefined> {
    const reply = await cached(contentsRoute(path, ref), RAW)
    if (reply.status === 404) return undefined
    if (reply.status !== 200) throw failure(reply, `read ${path}`)
    return reply.text
  }

  /** The names of the files directly inside `path`, or `undefined` when there is no such folder. */
  async function listFilesAt(path: string, ref: string): Promise<string[] | undefined> {
    const reply = await cached(contentsRoute(path, ref), JSON_TYPE)
    if (reply.status === 404) return undefined
    if (reply.status !== 200) throw failure(reply, `list ${path}`)
    const entries = JSON.parse(reply.text) as unknown
    if (!Array.isArray(entries)) return undefined
    return entries
      .filter((entry): entry is { name: string; type: string } => typeof entry === 'object' && entry !== null && 'name' in entry)
      .filter((entry) => entry.type === 'file')
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b))
  }

  async function branchHead(name: string): Promise<string | undefined> {
    const reply = await send('GET', `/repos/${repo}/git/ref/heads/${encodePath(name)}`)
    if (reply.status === 404) return options.perRequest ? shared.created(`${site} ${name}`) : undefined
    if (reply.status !== 200) throw failure(reply, `read the branch "${name}"`)
    const { sha } = (JSON.parse(reply.text) as { object: { sha: string } }).object
    return options.perRequest ? shared.latest(`${site} ${name}`, sha) : sha
  }

  type PullState = 'open' | 'closed' | 'none'
  /** The state of the pull requests whose head is `name`: any open one wins, then closed or merged ones. */
  async function pullState(name: string): Promise<PullState> {
    const head = encodeURIComponent(`${match?.[1] ?? ''}:${name}`)
    const pulls = await json<{ state: string }[]>(
      send('GET', `/repos/${repo}/pulls?head=${head}&state=all&per_page=100`),
      'look up pull requests',
    )
    if (pulls.some((pull) => pull.state === 'open')) return 'open'
    return pulls.length > 0 ? 'closed' : 'none'
  }

  /**
   * One commit on the target's branch holding all of `changes`. Its sha, or undefined when nothing changed. `once` for
   * changes worked out from the files as they were read: they are not written over a commit someone else made meanwhile.
   */
  async function commitOn(
    target: Target,
    changes: readonly Change[],
    describe: (applied: readonly Change[]) => string,
    once = false,
  ): Promise<string | undefined> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { name, head } = await target.writeBranch()
      const headSha = head ?? (await branchHead(name))
      if (headSha === undefined) throw failure({ status: 404, headers: new Headers(), text: '' }, `read the branch "${name}"`)
      const parent = await json<{ tree: { sha: string } }>(send('GET', `/repos/${repo}/git/commits/${headSha}`), 'read the latest commit')

      const entries: Record<string, unknown>[] = []
      const applied: Change[] = []
      for (const change of changes) {
        if ('remove' in change) {
          // Removing what is not there is not an error, as it is not for the file store.
          if ((await readFileAt(change.path, headSha)) === undefined) continue
          entries.push({ path: change.path, mode: '100644', type: 'blob', sha: null })
          applied.push(change)
        } else if ('text' in change) {
          entries.push({ path: change.path, mode: '100644', type: 'blob', content: change.text })
          applied.push(change)
        } else {
          const blob = await json<{ sha: string }>(
            send('POST', `/repos/${repo}/git/blobs`, { body: { content: toBase64(change.bytes), encoding: 'base64' } }),
            `upload ${change.path}`,
          )
          entries.push({ path: change.path, mode: '100644', type: 'blob', sha: blob.sha })
          applied.push(change)
        }
      }
      if (entries.length === 0) return undefined

      const tree = await json<{ sha: string }>(
        send('POST', `/repos/${repo}/git/trees`, { body: { base_tree: parent.tree.sha, tree: entries } }),
        'write the files',
      )
      const created = await json<{ sha: string }>(
        send('POST', `/repos/${repo}/git/commits`, { body: { message: describe(applied), tree: tree.sha, parents: [headSha] } }),
        'create the commit',
      )
      const update = await send('PATCH', `/repos/${repo}/git/refs/heads/${encodePath(name)}`, {
        body: { sha: created.sha, force: false },
      })
      if (update.status === 200) {
        lookups.clear()
        shared.moved(`${site} ${name}`, headSha, created.sha)
        await target.committed?.(name, {
          written: applied.filter((change) => !('remove' in change)).map((change) => change.path),
          removed: applied.filter((change) => 'remove' in change).map((change) => change.path),
        })
        return created.sha
      }

      if ((update.status === 403 || update.status === 422) && PROTECTED.test(messageOf(update.text))) {
        throw new StoreError(
          409,
          'branch_protected',
          `The branch "${name}" is protected, so edits cannot be committed to it directly. Allow this token to push to it, use another branch, or set mode: 'pr'.`,
        )
      }
      // Someone pushed between reading the branch and moving it. The commit above is unreachable now; start again once
      // from the new head. Changes are whole files, so this never merges two edits of the same file.
      if (update.status === 422 && attempt === 0 && !once) continue
      if (update.status === 422) {
        throw new StoreError(409, 'branch_moved', 'The branch changed while saving. Reload the editor and try again.')
      }
      throw failure(update, `update the branch "${name}"`)
    }
  }

  /* ---------- version history ---------- */

  interface ApiCommit {
    sha: string
    parents?: { sha: string }[]
    commit: { message: string; author?: { name?: string; date?: string }; committer?: { date?: string } }
  }

  const toCommit = (item: ApiCommit, branch?: string): VersionCommit => {
    const parent = item.parents?.[0]?.sha
    return {
      sha: item.sha,
      short: item.sha.slice(0, 7),
      message: item.commit.message.split('\n')[0] ?? '',
      author: item.commit.author?.name ?? '',
      at: item.commit.committer?.date ?? item.commit.author?.date ?? '',
      ...(parent ? { parent } : {}),
      ...(branch ? { branch } : {}),
    }
  }

  /** Project-relative folders whose commits count: the content, the uploads and `also`. */
  function historyDirs(also: readonly string[] = []): string[] {
    return [...new Set([contentDir, uploadsDir, ...also.filter(isProjectPath)])].filter((dir) => dir !== '')
  }

  /** The project-relative path of a repository path, or undefined outside the site folder. */
  function projectPath(repoPath: string): string | undefined {
    if (rootDir === '') return repoPath
    return repoPath.startsWith(`${rootDir}/`) ? repoPath.slice(rootDir.length + 1) : undefined
  }

  const under = (file: string, dir: string): boolean => dir === '' || file === dir || file.startsWith(`${dir}/`)

  function describeFile(file: string, status: VersionFileStatus, from?: string): VersionFile {
    const asset = file.startsWith('src/assets/') || under(file, uploadsDir)
    const key = !asset && under(file, contentDir) ? (contentDir === '' ? file : file.slice(contentDir.length + 1)) : undefined
    return { path: file, status, ...(from ? { from } : {}), ...(key ? { key } : {}), ...(asset ? { asset: true } : {}) }
  }

  /** Cursor: the time of the last commit shown, and the commits at exactly that time that were shown already. */
  function parseCursor(cursor: string | undefined): { until?: string; seen: Set<string> } {
    if (cursor === undefined) return { seen: new Set() }
    const [until, seen = ''] = cursor.split('|')
    if (!until || Number.isNaN(Date.parse(until))) throw new VersionError('invalid', 'Not a history cursor.')
    return { until, seen: new Set(seen.split(',').filter(isSha)) }
  }

  async function pendingCommits(base: string): Promise<VersionCommit[]> {
    const pulls = await json<{ number: number; head: { ref: string } }[]>(
      send('GET', `/repos/${repo}/pulls?state=open&base=${encodeURIComponent(base)}&per_page=100`),
      'list pull requests',
    )
    const found: VersionCommit[] = []
    const ours = pulls.filter((item) => item.head.ref.startsWith('bearminion/')).sort((a, b) => b.number - a.number)
    for (const pull of ours) {
      const commits = await json<ApiCommit[]>(
        send('GET', `/repos/${repo}/pulls/${pull.number}/commits?per_page=100`),
        'list the commits of a pull request',
      )
      // An entry that moved has its earlier commits on two branches. The newer one is where it is edited.
      for (const item of commits) if (!found.some(({ sha }) => sha === item.sha)) found.push(toCommit(item, pull.head.ref))
    }
    return found.sort((a, b) => b.at.localeCompare(a.at))
  }

  /** The scope a restore is committed in: the one entry it touches, or the shared `edits` scope. */
  function restoreScope(files: readonly VersionFile[]): string {
    const scopes = new Set(
      files
        .filter((file) => !file.asset)
        .map((file) => {
          if (file.key === 'site.json') return 'site'
          if (file.key === 'redirects.json') return 'redirects'
          if (file.key && MEDIA_FILE.test(file.key)) return 'media'
          const page = file.key ? /^pages\/([^/]+)\.json$/.exec(file.key) : null
          return page?.[1] ? scopeKey({ kind: 'page', slug: page[1] }) : 'edits'
        }),
    )
    const [only] = scopes
    return scopes.size === 1 && only ? only : 'edits'
  }

  /** The bytes of a project file at `ref`. JSON comes from what is in memory, where the store keeps files there. */
  async function bytesAt(file: string, ref: string): Promise<Uint8Array | undefined> {
    if (options.perRequest && file.endsWith('.json')) {
      const text = await readText(inRepo(file), ref)
      return text === undefined ? undefined : new TextEncoder().encode(text)
    }
    const reply = await limited(() => fetchBytes(contentsRoute(inRepo(file), ref)))
    if (reply.status === 404) return undefined
    if (reply.status !== 200) throw failure({ status: reply.status, headers: new Headers(), text: reply.text }, `read ${file}`)
    return reply.bytes
  }

  /** The place of an undo that reads and writes on `target`. */
  function undoSpace(target: Target, pending?: UndoSpace['pending']): UndoSpace {
    let ref: Promise<string> | undefined
    return {
      store: view(target),
      async read(file) {
        if (!isProjectPath(file)) return undefined
        ref ??= target.readRef()
        return bytesAt(file, await ref)
      },
      ...(pending ? { pending } : {}),
      async write(changes, message) {
        const created = await commitOn(
          target,
          changes.map((change) =>
            'remove' in change ? { path: inRepo(change.path), remove: true } : { path: inRepo(change.path), bytes: change.bytes },
          ),
          () => message,
          true,
        )
        return { ...(created ? { commit: created.slice(0, 7) } : {}), ...changeSummary(changes) }
      },
    }
  }

  function versionsOn(targetFor: (scope: string) => Target, undo: NonNullable<VersionsPort['undo']>): VersionsPort {
    async function read(sha: string, file: string): Promise<Uint8Array | undefined> {
      return isSha(sha) && isProjectPath(file) ? bytesAt(file, sha) : undefined
    }

    async function get(sha: string, also?: readonly string[]) {
      if (!isSha(sha)) return undefined
      const reply = await send('GET', `/repos/${repo}/commits/${sha}`)
      if (reply.status === 404 || reply.status === 422) return undefined
      if (reply.status !== 200) throw failure(reply, 'read the commit')
      const item = JSON.parse(reply.text) as ApiCommit & { files?: { filename: string; status: string; previous_filename?: string }[] }
      const dirs = historyDirs(also)
      const files: VersionFile[] = []
      for (const entry of item.files ?? []) {
        const file = projectPath(entry.filename)
        if (file === undefined || !dirs.some((dir) => under(file, dir))) continue
        const status: VersionFileStatus =
          entry.status === 'added' || entry.status === 'copied'
            ? 'added'
            : entry.status === 'removed'
              ? 'deleted'
              : entry.status === 'renamed'
                ? 'renamed'
                : 'modified'
        const from = entry.previous_filename === undefined ? undefined : projectPath(entry.previous_filename)
        files.push(describeFile(file, status, status === 'renamed' ? from : undefined))
      }
      return { commit: toCommit(item), files }
    }

    return {
      read,
      get,
      undo,

      async list({ cursor, limit, also }) {
        const base = await baseBranch()
        const { until, seen } = parseCursor(cursor)
        // One request per folder (the API takes one path), each the newest `limit` + what was shown before. The newest
        // `limit` of their union are the newest `limit` overall.
        const perPage = Math.min(100, limit + seen.size + 1)
        const lists = await Promise.all(
          historyDirs(also).map((dir) =>
            json<ApiCommit[]>(
              send(
                'GET',
                `/repos/${repo}/commits?sha=${encodeURIComponent(base)}&path=${encodeURIComponent(inRepo(dir))}&per_page=${perPage}${until ? `&until=${encodeURIComponent(until)}` : ''}`,
              ),
              'list commits',
            ),
          ),
        )
        const bySha = new Map<string, VersionCommit>()
        for (const list of lists) for (const item of list) if (!seen.has(item.sha)) bySha.set(item.sha, toCommit(item))
        const merged = [...bySha.values()].sort((a, b) => b.at.localeCompare(a.at) || a.sha.localeCompare(b.sha))
        const shown = merged.slice(0, limit)
        const more = merged.length > limit || lists.some((list) => list.length === perPage)
        const last = shown.at(-1)
        let next: string | undefined
        if (more && last) {
          const sameTime = shown.filter((item) => item.at === last.at).map((item) => item.sha)
          const carried = last.at === until ? [...seen] : []
          next = `${last.at}|${[...carried, ...sameTime].join(',')}`
        }
        const pending = cursor === undefined && prMode ? await pendingCommits(base) : []
        return { commits: [...pending, ...shown], ...(next ? { cursor: next } : {}), branch: base, restoreCommits: true }
      },

      async restore(sha, { paths, also }) {
        const found = await get(sha, also)
        if (!found) throw new VersionError('not_found', 'There is no such commit.')
        const chosen = paths === undefined ? found.files : found.files.filter((file) => paths.includes(file.path))
        if (chosen.length === 0) throw new VersionError('empty', 'That commit changed none of those files.')
        const target = targetFor(restoreScope(chosen))
        const ref = await target.readRef()
        const current = async (file: string) => {
          const reply = await fetchBytes(contentsRoute(inRepo(file), ref))
          return reply.status === 200 ? reply.bytes : undefined
        }
        const changes = await planRestore(found.commit.sha, chosen, {
          read,
          exists: async (file) => (await current(file)) !== undefined,
          same: async (file, bytes) => {
            const now = await current(file)
            return now !== undefined && now.length === bytes.length && now.every((byte, index) => byte === bytes[index])
          },
        })
        if (changes.length === 0) throw new VersionError('empty', 'Those files are already as they were in that commit.')
        const created = await commitOn(
          target,
          changes.map((change) =>
            'remove' in change ? { path: inRepo(change.path), remove: true } : { path: inRepo(change.path), bytes: change.bytes },
          ),
          () => restoreMessage(found.commit.short, changes),
        )
        return { ...(created ? { commit: created.slice(0, 7) } : {}), ...changeSummary(changes) }
      },
    }
  }

  function view(target: Target): ContentStore {
    async function readFile(path: string): Promise<string | undefined> {
      return readText(path, await target.readRef())
    }

    async function listFile(path: string): Promise<string[] | undefined> {
      const ref = await target.readRef()
      const names = await listNames(path, ref)
      if (options.perRequest && names) await readAhead(path, names, ref)
      return names
    }

    async function listAcross(path: string): Promise<string[]> {
      const names = new Set<string>()
      for (const ref of await target.refs()) for (const name of (await listNames(path, ref)) ?? []) names.add(name)
      return [...names].sort((a, b) => a.localeCompare(b))
    }

    const commit = (changes: readonly Change[], describe: (applied: readonly Change[]) => string) => commitOn(target, changes, describe)

    const uploads: UploadStore = {
      async list(): Promise<ListedImage[]> {
        const names = await listAcross(inRepo(uploadsDir))
        // The tree the names came from has the sizes too. When a file changed would take a request per file.
        const trees = options.perRequest ? await Promise.all((await target.refs()).map(async (ref) => (await snapshot(ref))?.tree)) : []
        return names
          .filter((name) => !name.startsWith('.') && hasImageExtension(name))
          .map((filename) => {
            const bytes = trees.map((tree) => tree?.files.get(inRepo(uploadsDir, filename))?.size).find((size) => size !== undefined)
            return { filename, path: `${uploadsDir}/${filename}`, ...(bytes === undefined ? {} : { bytes }) }
          })
      },

      async save({ originalName, bytes, kind }): Promise<SavedImage> {
        const taken = new Set(await listAcross(inRepo(uploadsDir)))
        for (let attempt = 0; attempt < 8; attempt += 1) {
          const filename = uploadFilename(originalName, kind)
          if (taken.has(filename)) continue
          await commit([{ path: inRepo(uploadsDir, filename), bytes }], () => `Upload ${filename}`)
          return { filename, path: `${uploadsDir}/${filename}`, bytes: bytes.byteLength }
        }
        throw new Error('Unable to allocate a unique upload filename.')
      },

      async remove(filename): Promise<boolean> {
        if (!isUploadFilename(filename)) return false
        if (!(await listAcross(inRepo(uploadsDir))).includes(filename)) return false
        await commit([{ path: inRepo(uploadsDir, filename), remove: true }], () => `Remove ${filename}`)
        return true
      },
    }

    return {
      async read(key) {
        return readFile(contentPath(key))
      },

      async exists(key) {
        return (await readFile(contentPath(key))) !== undefined
      },

      async list(dir) {
        return listFile(contentPath(dir))
      },

      async apply(operations: readonly StoreOperation[]) {
        // Resolve every key first so a bad one fails before anything is sent.
        const changes: Change[] = operations.map((operation) =>
          operation.type === 'write'
            ? { path: contentPath(operation.key), text: operation.text }
            : { path: contentPath(operation.key), remove: true },
        )
        if (changes.length === 0) return
        await commit(changes, (applied) =>
          message({
            written: applied.filter((change) => !('remove' in change)).map((change) => change.path),
            removed: applied.filter((change) => 'remove' in change).map((change) => change.path),
          }),
        )
      },

      uploads,

      async readAsset(src, readOptions = {}): Promise<StoredAsset | undefined> {
        if (!isAssetPath(src)) return undefined
        const path = inRepo(src)
        const refs = await target.refs()
        for (const ref of refs) {
          // One validator only fits one branch. With several to try, ask for the bytes unless it is the only one.
          const reply = await fetchBytes(contentsRoute(path, ref), refs.length === 1 ? readOptions.ifNoneMatch : undefined)
          if (reply.status === 404) continue
          if (reply.status === 304 && readOptions.ifNoneMatch) return { notModified: true, etag: readOptions.ifNoneMatch }
          if (reply.status !== 200) throw failure({ status: reply.status, headers: new Headers(), text: reply.text }, `read ${path}`)
          return { bytes: reply.bytes, ...(reply.etag ? { etag: reply.etag } : {}) }
        }
        return undefined
      },

      async assetExists(src) {
        if (!isAssetPath(src)) return false
        const slash = src.lastIndexOf('/')
        const folder = inRepo(src.slice(0, slash))
        const name = src.slice(slash + 1)
        for (const ref of await target.refs()) {
          if ((await listNames(folder, ref))?.includes(name)) return true
        }
        return false
      },
    }
  }

  const direct: Target = {
    readRef: baseBranch,
    refs: async () => [await baseBranch()],
    writeBranch: async () => ({ name: await baseBranch() }),
  }
  if (!prMode) {
    return {
      ...view(direct),
      versions: versionsOn(
        () => direct,
        async () => undoSpace(direct),
      ),
    }
  }

  /** The branch of one entry's pull request: `bearminion/<scope>`, then `-2`, `-3` once earlier pull requests are closed. */
  async function activeBranch(scope: string): Promise<{ name: string; exists: boolean }> {
    const stem = branchFor(scope)
    for (let index = 1; index <= MAX_BRANCHES_PER_SCOPE; index += 1) {
      const name = index === 1 ? stem : `${stem}-${index}`
      if ((await branchHead(name)) === undefined) return { name, exists: false }
      // A branch with a merged or closed pull request is finished with; the next save starts a fresh one.
      if ((await pullState(name)) !== 'closed') return { name, exists: true }
    }
    throw new StoreError(
      409,
      'branch_exhausted',
      `There are already ${MAX_BRANCHES_PER_SCOPE} closed pull requests for "${scope}". Delete some of the bearminion/ branches.`,
    )
  }

  const labelName = options.label === undefined ? 'bearminion' : options.label

  /**
   * The title of the shared `edits` pull request: the entry its first save changed (`Edit blog: opening-night`),
   * or `Edit content` when that save changed several entries or none. Terms created with the entry are not counted;
   * an archive template counts as `<taxonomy> archive`.
   */
  function editsTitle(change: { written: string[]; removed: string[] }, locale: string | undefined): string {
    const entries = new Set<string>()
    for (const path of [...change.written, ...change.removed]) {
      const archive = /\/taxonomies\/([^/]+)\/_archive\.json$/.exec(path)
      if (archive?.[1]) entries.add(`${archive[1]} archive`)
      if (path.includes('/taxonomies/')) continue
      const match = /(?:^|\/)content\/(?:.*\/)?([^/]+)\/([^/]+)\.json$/.exec(path)
      if (!match?.[1] || !match[2] || match[1] === locale || match[1] === 'content') continue
      entries.add(match[1] === 'pages' ? `page: ${match[2]}` : `${match[1]}: ${match[2]}`)
    }
    const [only] = entries
    const name = entries.size === 1 && only ? only : 'content'
    return `Edit ${name}${locale ? ` (${locale})` : ''}`
  }

  async function openPullRequest(
    scope: string,
    name: string,
    change: { written: string[]; removed: string[] },
    movedFrom?: string,
  ): Promise<void> {
    if ((await pullState(name)) === 'open') return
    const [head, collectionId, entrySlug] = scope.split(':')
    const kind =
      head === 'term'
        ? termTitle(scope)
        : head === 'collection' && collectionId && entrySlug
          ? `${collectionId}: ${entrySlug}`
          : // `page:de:about` reads "page: about (de)"; `site:de` reads "site (de)".
            entrySlug !== undefined
            ? `${head}: ${entrySlug} (${collectionId})`
            : collectionId !== undefined && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(collectionId) && LOCALIZED_SCOPES.has(head ?? '')
              ? `${head} (${collectionId})`
              : scope.replace(':', ': ')
    const title = head === 'edits' ? editsTitle(change, collectionId) : head === 'media' && !collectionId ? 'Edit images' : `Edit ${kind}`
    const files = [...change.written.map((path) => `- ${path}`), ...change.removed.map((path) => `- ${path} (removed)`)].join('\n')
    const text = options.pullRequest?.({ scope, ...change }) ?? {
      title,
      body: `Opened by the BearMinion editor. Merge it to publish the change.\n\nFirst save changed:\n${files}\n\n${
        head === 'edits'
          ? 'Later saves from the editor are added to this pull request.'
          : head === 'media' && !collectionId
            ? 'Later changes to images are added to this pull request.'
            : 'Later saves of the same entry are added to this pull request.'
      }${movedFrom ? `\n\nThe address changed: everything in \`${movedFrom}\` is in here too, so its pull request can be closed.` : ''}`,
    }
    const reply = await send('POST', `/repos/${repo}/pulls`, {
      body: { title: text.title, head: name, base: await baseBranch(), body: text.body },
    })
    if (reply.status === 422 && /already exists/i.test(messageOf(reply.text))) return
    if (reply.status !== 201) throw failure(reply, 'open the pull request')
    if (labelName === false) return
    // A label is a nicety: when it cannot be added, the pull request still stands.
    const { number } = JSON.parse(reply.text) as { number: number }
    await send('POST', `/repos/${repo}/issues/${number}/labels`, { body: { labels: [labelName] } })
  }

  /** Where a scope without a branch of its own starts: at the pending edits of `from`, when it has any, or the base. */
  async function startOf(from: string | undefined): Promise<string> {
    const before = from === undefined ? undefined : await activeBranch(from)
    return before?.exists ? before.name : baseBranch()
  }

  /** Where an upload may be, seen from the branch `own`: there, in the uploads pull request, or merged. */
  async function refsBeside(own: string): Promise<string[]> {
    const uploads = await remembered('uploads branch', () => activeBranch('uploads'))
    return [...new Set([own, ...(uploads.exists ? [uploads.name] : []), await baseBranch()])]
  }

  /** An open pull request, whatever it is about. */
  const branchTarget = (name: string): Target => ({
    readRef: async () => name,
    refs: () => refsBeside(name),
    writeBranch: async () => ({ name }),
  })

  /** A commit that waits on a pull request is undone there: nowhere else has it. Any other, where its entry is edited. */
  async function undoIn({ scope, from, branch }: { scope: string; from?: string; branch?: string }): Promise<UndoSpace> {
    const waits = branch?.startsWith('bearminion/') && (await branchHead(branch)) !== undefined && (await pullState(branch)) === 'open'
    return undoSpace(waits && branch ? branchTarget(branch) : scopeTarget(scope, from), async (other) => (await activeBranch(other)).exists)
  }

  function scopeTarget(scope: string, from?: string): Target {
    /** The branch this scope's own was started from, when that is another scope's. */
    let movedFrom: string | undefined
    const readRef = (): Promise<string> =>
      remembered(`ref ${scope} ${from ?? ''}`, async () => {
        const active = await activeBranch(scope)
        return active.exists ? active.name : startOf(from)
      })
    return {
      readRef,
      refs: async () => refsBeside(await readRef()),
      async writeBranch() {
        const active = await activeBranch(scope)
        if (active.exists) return { name: active.name }
        const start = await startOf(from)
        const sha = await branchHead(start)
        if (sha === undefined) throw failure({ status: 404, headers: new Headers(), text: '' }, `read the branch "${start}"`)
        if (start !== (await baseBranch())) movedFrom = start
        const created = await send('POST', `/repos/${repo}/git/refs`, { body: { ref: `refs/heads/${active.name}`, sha } })
        // 422: someone created it a moment ago. Use theirs.
        if (created.status !== 201 && created.status !== 422) throw failure(created, `create the branch "${active.name}"`)
        if (created.status === 422) return { name: active.name }
        shared.moved(`${site} ${active.name}`, NOWHERE, sha)
        return { name: active.name, head: sha }
      },
      committed: (name, change) => openPullRequest(scope, name, change, movedFrom),
    }
  }

  const scoped = (scope: string, from?: string): ContentStore => view(scopeTarget(scope, from))
  const base = view(direct)
  const edits = scoped('edits')
  const uploadScope = scoped('uploads')
  // In pull request mode nothing is written to the base branch. Reads outside any entry see the base; writes outside
  // any entry land in shared pull requests (`edits` for batch saves, `uploads` for images).
  return {
    read: base.read,
    exists: base.exists,
    list: base.list,
    apply: edits.apply,
    uploads: uploadScope.uploads,
    assetExists: base.assetExists,
    // An image uploaded in pull request mode lives on the uploads branch until it is merged, so look there as well.
    readAsset: uploadScope.readAsset,
    scoped,
    versions: versionsOn((scope) => scopeTarget(scope), undoIn),
  }
}
