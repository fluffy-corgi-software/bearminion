/*
 * A branch read as one commit: its head, the list of every file in that commit, then files by their content hash. What
 * a commit holds and what a hash names never change, so both are kept in memory between requests, and a request that
 * finds them there costs GitHub one call: where the branch is now. That call is always made, with the token of the
 * person asking, so nobody is answered from memory about a repository they cannot read. Only finished answers are kept:
 * Cloudflare Workers does not let one request wait for a call another one started.
 */

interface TreeFile {
  sha: string
  /** A symbolic link: its blob holds a path, not the text it points at. */
  link: boolean
  /** In bytes, when GitHub says it. */
  size?: number
}

export interface RepoTree {
  files: ReadonlyMap<string, TreeFile>
  /** The names of the files directly inside each folder, sorted. */
  folders: ReadonlyMap<string, readonly string[]>
}

/** Text kept in memory, in characters. Content is JSON and Markdown: this holds thousands of pages. */
const MAX_TEXT = 16_000_000
const MAX_TREES = 8
/** How long the name of a repository's default branch is believed. */
const BRANCH_NAME_MS = 60_000
/** How long GitHub may still answer with the commit before ours, or that a new branch is not there. */
const CATCH_UP_MS = 15_000
/** Where a branch was before it was created. */
export const NOWHERE = ''

export class RepoCache {
  private readonly trees = new Map<string, RepoTree>()
  private readonly texts = new Map<string, string>()
  private readonly defaults = new Map<string, { name: string; until: number }>()
  private readonly moves = new Map<string, { to: string; until: number }>()
  private size = 0

  /** A commit made from here moved `branch` from one commit to the next. */
  moved(branch: string, from: string, to: string): void {
    for (const [key, move] of this.moves) if (move.until <= Date.now()) this.moves.delete(key)
    this.moves.set(`${branch} ${from}`, { to, until: Date.now() + CATCH_UP_MS })
  }

  /** Where `branch` is, given GitHub's answer: for a moment after a commit it can still name the one before. */
  latest(branch: string, answer: string): string {
    let sha = answer
    const seen = new Set<string>()
    while (!seen.has(sha)) {
      seen.add(sha)
      const move = this.moves.get(`${branch} ${sha}`)
      if (!move || move.until <= Date.now()) break
      sha = move.to
    }
    return sha
  }

  /** Where a branch made from here a moment ago is, when GitHub answers that there is none. */
  created(branch: string): string | undefined {
    return this.latest(branch, NOWHERE) || undefined
  }

  defaultBranch(repo: string): string | undefined {
    const known = this.defaults.get(repo)
    return known && known.until > Date.now() ? known.name : undefined
  }

  keepDefaultBranch(repo: string, name: string): void {
    this.defaults.set(repo, { name, until: Date.now() + BRANCH_NAME_MS })
  }

  tree(key: string): RepoTree | undefined {
    return this.trees.get(key)
  }

  keepTree(key: string, tree: RepoTree): void {
    this.trees.delete(key)
    this.trees.set(key, tree)
    for (const oldest of this.trees.keys()) {
      if (this.trees.size <= MAX_TREES) break
      this.trees.delete(oldest)
    }
  }

  text(key: string): string | undefined {
    const text = this.texts.get(key)
    if (text === undefined) return undefined
    // Last in the map is last to go.
    this.texts.delete(key)
    this.texts.set(key, text)
    return text
  }

  keepText(key: string, text: string): void {
    if (this.texts.has(key) || text.length > MAX_TEXT) return
    this.texts.set(key, text)
    this.size += text.length
    for (const [oldest, dropped] of this.texts) {
      if (this.size <= MAX_TEXT) break
      this.texts.delete(oldest)
      this.size -= dropped.length
    }
  }
}

/** One cache per way of reaching GitHub: the global `fetch`, or the one a caller passed. */
const caches = new WeakMap<object, RepoCache>()
const GLOBAL = {}

export function cacheFor(fetcher: typeof fetch | undefined): RepoCache {
  const key = fetcher ?? GLOBAL
  let cache = caches.get(key)
  if (!cache) {
    cache = new RepoCache()
    caches.set(key, cache)
  }
  return cache
}

interface ApiTree {
  truncated?: boolean
  tree: { path: string; mode?: string; type: string; sha: string; size?: number }[]
}

/** GitHub's recursive tree, indexed. Undefined when GitHub cut it short, which it does past 100,000 files. */
export function indexTree(answer: ApiTree): RepoTree | undefined {
  if (answer.truncated) return undefined
  const files = new Map<string, TreeFile>()
  const folders = new Map<string, string[]>()
  for (const entry of answer.tree) {
    if (entry.type !== 'blob') continue
    const link = entry.mode === '120000'
    files.set(entry.path, { sha: entry.sha, link, ...(entry.size === undefined ? {} : { size: entry.size }) })
    if (link) continue
    const slash = entry.path.lastIndexOf('/')
    const folder = slash === -1 ? '' : entry.path.slice(0, slash)
    const names = folders.get(folder)
    if (names) names.push(entry.path.slice(slash + 1))
    else folders.set(folder, [entry.path.slice(slash + 1)])
  }
  for (const names of folders.values()) names.sort((a, b) => a.localeCompare(b))
  return { files, folders }
}

/** Runs at most `limit` tasks at a time. GitHub refuses a token with too many requests in flight. */
export function limiter(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0
  const waiting: (() => void)[] = []
  return async (task) => {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve))
    else running += 1
    try {
      return await task()
    } finally {
      // The slot passes straight to the next task, so nobody can take it in between.
      const next = waiting.shift()
      if (next) next()
      else running -= 1
    }
  }
}
