import { existsSync, readFileSync } from 'node:fs'

// Real redirects on Vercel, from the list in the editor's Settings → Redirects. Other hosts do not read this file.
// Vercel runs it before it installs the site's packages, so import from Node only, never from `bearminion`.
const file = 'content/redirects.json'

interface Redirect {
  from: string
  to: string
  status?: number
}

const rows: Redirect[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).redirects : []

/** A page is at that address again, and wins: `/about` is content/pages/about.json, `/blog/x` content/blog/x.json. */
function isPage(from: string): boolean {
  const slug = from.slice(from.lastIndexOf('/'))
  const folder = from.slice(0, -slug.length)
  return existsSync(`content${folder}/pages${slug}.json`) || (folder !== '' && existsSync(`content${from}.json`))
}

/**
 * Vercel reads `:name` and `(…)` in an address as a pattern, and one it cannot resolve fails the whole deploy. In a path
 * their codes mean the same. In a query they do not help, so such a row is left to the build's page.
 */
function destination(to: string): string | undefined {
  const [, origin = '', path = '', query = '', anchor = ''] = /^(https?:\/\/[^/?#]*)?([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(to) ?? []
  if (/(?::|%3a)\w|\(|%28/i.test(query)) return undefined
  return `${origin}${path.replace(/[:()]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}${query}${anchor}`
}

// The online editor's project (it has BEARMINION_REPO) shows every page as it is now, so it redirects nothing.
// Vercel takes 2048 at most; the build covers the rest with pages that send the visitor on.
export const config = {
  redirects: process.env.BEARMINION_REPO
    ? []
    : rows
        .filter(({ from }) => !isPage(from))
        .flatMap(({ from, to, status = 301 }) => {
          const target = destination(to)
          return target === undefined ? [] : [{ source: `${from}{/}?`, destination: target, statusCode: status }]
        })
        .slice(0, 2048),
}
