import fs from 'node:fs'
import path from 'node:path'
import { vercelConfig } from './add/redirects.js'
import type { RedirectDelivery } from './api-types.js'
import { loadContent } from './load.js'
import type { ContentModel } from './model.js'
import { slashPolicy, type SlashConfig } from './public-path.js'
import { REDIRECTS_KEY, isTemporary, resolveRedirects, type RedirectStatus, type SiteRedirect } from './redirects.js'
import { normalizePath } from './routing.js'

/*
 * What a local project does with `redirects.json`: `astro build` writes the host's `_redirects` or hands the
 * list to Astro's own `redirects`, and
 * `astro dev` answers the old addresses itself, so a row saved in the editor works without a restart.
 */

interface BuildConfig extends SlashConfig {
  build?: SlashConfig['build'] & { redirects?: boolean }
  redirects?: Record<string, unknown>
  integrations?: readonly { name: string }[]
  adapter?: unknown
  publicDir?: URL
}

/** The hosts whose `_redirects` file the build writes. */
export type RedirectsHost = 'netlify' | 'cloudflare'

/** Cloudflare's limit of rules without a pattern in one `_redirects`. */
const CLOUDFLARE_RULES = 2000

type AstroRedirects = Record<string, { status: RedirectStatus; destination: string }>

/**
 * The host a static build runs on, where it reads `_redirects`: what the site says, or the variable the host sets in its
 * builds. With an adapter there is none, since the adapter hands Astro's redirects to its host itself.
 */
export function redirectsHost(
  config: BuildConfig,
  option?: RedirectsHost | 'pages',
  env: Readonly<Record<string, string | undefined>> = process.env,
): RedirectsHost | undefined {
  // `build.redirects: false` is a site that writes its host's file itself.
  if (config.adapter || config.build?.redirects === false || option === 'pages') return undefined
  if (option) return option
  if (env.NETLIFY === 'true') return 'netlify'
  return env.CF_PAGES === '1' || env.WORKERS_CI === '1' ? 'cloudflare' : undefined
}

/** The old addresses of a `_redirects` file. */
const sourcesOf = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => line.split(/\s+/)[0] ?? '')

/**
 * What a build publishes. `hosted`: the redirects for the host's own `_redirects`. `redirects`: the rest as Astro's
 * `redirects` option, for which Astro writes a page that sends the visitor on, or with an adapter the host's real
 * redirects. An address `astro.config.ts` already redirects keeps that rule. The hosted editor's build gets none: it
 * draws the repository's current content, where a page may live at that address again.
 */
export function planRedirects(
  model: ContentModel,
  contentDir: string,
  config: BuildConfig,
  host?: RedirectsHost,
): { redirects: AstroRedirects; hosted: SiteRedirect[]; skipped: string[] } {
  const editor = config.integrations?.some((integration) => integration.name === 'bearminion:hosted-editor')
  if (editor || !fs.existsSync(path.join(contentDir, REDIRECTS_KEY))) return { redirects: {}, hosted: [], skipped: [] }
  const content = loadContent(contentDir, model, { tolerateOrphans: true })
  const resolved = resolveRedirects(model, content, { slash: slashPolicy(config) })
  const own = new Set(Object.keys(config.redirects ?? {}).map(normalizePath))
  const rules = resolved.redirects.filter((item) => !own.has(normalizePath(item.from)))
  const hosted = host === undefined ? [] : rules.slice(0, host === 'cloudflare' ? cloudflareRoom(config) : undefined)
  const redirects: AstroRedirects = {}
  for (const { from, to, status } of rules.slice(hosted.length)) {
    // Without a host's adapter Astro writes a page, and only a 302's page waits, which is how search engines tell that
    // a move is temporary: a 307 would be published as a permanent one.
    redirects[normalizePath(from)] = { status: config.adapter || !isTemporary(status) ? status : 302, destination: to }
  }
  return { redirects, hosted, skipped: resolved.skipped }
}

/** How many redirects fit beside the site's own rules: each takes two, with and without a trailing slash. */
function cloudflareRoom({ publicDir }: BuildConfig): number {
  const file = publicDir && new URL('_redirects', publicDir)
  const own = file && fs.existsSync(file) ? sourcesOf(fs.readFileSync(file, 'utf8')).length : 0
  return Math.max(0, Math.floor((CLOUDFLARE_RULES - own) / 2))
}

/**
 * Writes `_redirects` into the built site. Rules the site has in `public/_redirects` stay: for the same old address
 * they win, and the rest come after the list, since a first match counts and theirs may end in a catch-all.
 */
export function writeRedirectsFile(dir: URL, rules: readonly SiteRedirect[], host: RedirectsHost): void {
  const file = new URL('_redirects', dir)
  const own = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  const taken = new Set(sourcesOf(own))
  const lines = rules.flatMap(({ sources, to, status }) => {
    // Netlify knows the classic codes only.
    const code = host === 'cloudflare' ? status : isTemporary(status) ? 302 : 301
    return sources.some((from) => taken.has(from)) ? [] : sources.map((from) => `${from} ${to} ${code}\n`)
  })
  if (lines.length > 0) fs.writeFileSync(file, `${lines.join('')}${own}`)
}

/**
 * How the site's redirects reach visitors, for the note on the Redirects screen. `own`: the site turned Astro's pages
 * off and writes its host's file itself. `ready`: Vercel gets them too, as Netlify and Cloudflare always do. `vercel`:
 * on Vercel `bearminion add redirects` is still to run, for the first time or to update the file of an earlier release.
 */
export function redirectDelivery(root: string, config: { build?: { redirects?: boolean } }): RedirectDelivery {
  if (config.build?.redirects === false) return 'own'
  const vercel = vercelConfig(root)
  return vercel?.redirects && !vercel.outdated ? 'ready' : 'vercel'
}

interface Request {
  method?: string
  url?: string
}
interface Response {
  statusCode: number
  setHeader: (name: string, value: string) => unknown
  end: () => unknown
}

/**
 * `astro dev`: an old address goes where the list says now. Always a `302` that is not kept, since a browser remembers
 * a `301` on localhost long after the row is gone. Drafts count as pages here, as they do everywhere in dev.
 */
export function createRedirectsMiddleware(model: ContentModel, contentDir: string) {
  const file = path.join(contentDir, REDIRECTS_KEY)
  return (request: Request, response: Response, next: () => void): void => {
    const [address = '', query] = (request.url ?? '').split('?')
    if ((request.method !== 'GET' && request.method !== 'HEAD') || address === '/' || !fs.existsSync(file)) {
      next()
      return
    }
    let to: string | undefined
    try {
      // Read as text first: the site's content is loaded only for an address the list names.
      if (!fs.readFileSync(file, 'utf8').includes(normalizePath(address))) {
        next()
        return
      }
      const content = loadContent(contentDir, model, { tolerateOrphans: true })
      to = resolveRedirects(model, content, { drafts: true }).redirects.find((item) => item.sources.includes(address))?.to
    } catch {
      // Content that does not load has its own error page.
      next()
      return
    }
    if (to === undefined) {
      next()
      return
    }
    response.statusCode = 302
    response.setHeader('location', query === undefined || to.includes('?') || to.includes('#') ? to : `${to}?${query}`)
    response.setHeader('cache-control', 'no-store')
    response.end()
  }
}
