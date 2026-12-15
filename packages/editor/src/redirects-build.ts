import fs from 'node:fs'
import path from 'node:path'
import { loadContent } from './load.js'
import type { ContentModel } from './model.js'
import { slashPolicy, type SlashConfig } from './public-path.js'
import { REDIRECTS_KEY, isTemporary, resolveRedirects, type RedirectStatus } from './redirects.js'
import { normalizePath } from './routing.js'

/*
 * What a local project does with `redirects.json`: `astro build` hands the list to Astro's own `redirects`, and
 * `astro dev` answers the old addresses itself, so a row saved in the editor works without a restart.
 */

interface BuildConfig extends SlashConfig {
  redirects?: Record<string, unknown>
  integrations?: readonly { name: string }[]
  adapter?: unknown
}

type AstroRedirects = Record<string, { status: RedirectStatus; destination: string }>

/**
 * The site's redirects as Astro's `redirects` option. Astro writes a page that sends the visitor on, or with a host's
 * adapter the host's real redirects. An address `astro.config.ts` already redirects keeps that rule. The hosted
 * editor's build gets none: it draws the repository's current content, where a page may live at that address again.
 */
export function astroRedirects(
  model: ContentModel,
  contentDir: string,
  config: BuildConfig,
): { redirects: AstroRedirects; skipped: string[] } {
  const hosted = config.integrations?.some((integration) => integration.name === 'bearminion:hosted-editor')
  if (hosted || !fs.existsSync(path.join(contentDir, REDIRECTS_KEY))) return { redirects: {}, skipped: [] }
  const content = loadContent(contentDir, model, { tolerateOrphans: true })
  const resolved = resolveRedirects(model, content, { slash: slashPolicy(config) })
  const own = new Set(Object.keys(config.redirects ?? {}).map(normalizePath))
  const redirects: AstroRedirects = {}
  for (const { from, to, status } of resolved.redirects) {
    const key = normalizePath(from)
    // Without a host's adapter Astro writes a page, and only a 302's page waits, which is how search engines tell that
    // a move is temporary: a 307 would be published as a permanent one.
    const written = config.adapter || !isTemporary(status) ? status : 302
    if (!own.has(key)) redirects[key] = { status: written, destination: to }
  }
  return { redirects, skipped: resolved.skipped }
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
