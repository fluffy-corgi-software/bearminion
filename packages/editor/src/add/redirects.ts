import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/*
 * `bearminion add redirects`: the one file a static site needs for real redirects on Vercel. Netlify and Cloudflare need
 * none, since the build writes `_redirects` there.
 */

export const VERCEL_FILE = 'vercel.ts'
const VERCEL_CONFIGS = ['vercel.json', 'vercel.ts', 'vercel.mts', 'vercel.js', 'vercel.mjs', 'vercel.cjs']

/** The same file a new site starts with (templates/default/vercel.ts; a test holds the two together). */
export const VERCEL_SOURCE = `import { existsSync, readFileSync } from 'node:fs'

// Real redirects on Vercel, from the list in the editor's Settings → Redirects. Other hosts do not read this file.
// Vercel runs it before it installs the site's packages, so import from Node only, never from \`bearminion\`.
const file = 'content/redirects.json'

interface Redirect {
  from: string
  to: string
  status?: number
}

const rows: Redirect[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).redirects : []

/** A page is at that address again, and wins: \`/about\` is content/pages/about.json, \`/blog/x\` content/blog/x.json. */
function isPage(from: string): boolean {
  const slug = from.slice(from.lastIndexOf('/'))
  const folder = from.slice(0, -slug.length)
  return existsSync(\`content\${folder}/pages\${slug}.json\`) || (folder !== '' && existsSync(\`content\${from}.json\`))
}

/**
 * Vercel reads \`:name\` and \`(…)\` in an address as a pattern, and one it cannot resolve fails the whole deploy. In a path
 * their codes mean the same. In a query they do not help, so such a row is left to the build's page.
 */
function destination(to: string): string | undefined {
  const [, origin = '', path = '', query = '', anchor = ''] = /^(https?:\\/\\/[^/?#]*)?([^?#]*)(\\?[^#]*)?(#.*)?$/i.exec(to) ?? []
  if (/(?::|%3a)\\w|\\(|%28/i.test(query)) return undefined
  return \`\${origin}\${path.replace(/[:()]/g, (char) => \`%\${char.charCodeAt(0).toString(16).toUpperCase()}\`)}\${query}\${anchor}\`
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
          return target === undefined ? [] : [{ source: \`\${from}{/}?\`, destination: target, statusCode: status }]
        })
        .slice(0, 2048),
}
`

/** `vercel.ts` as earlier releases wrote it (SHA-256). Such a file was never edited, so it can be replaced. */
const EARLIER_SOURCES = ['4daa8d6e5a82aef8d3e8ca95d43f20ef52b8bf67623ff8dfd9f174bf94124b98'] // 1.30.0

/**
 * The project's Vercel config, whether it hands the redirects to Vercel, and whether it is the untouched file of an
 * earlier release. Undefined when it has none.
 */
export function vercelConfig(root: string): { file: string; redirects: boolean; outdated: boolean } | undefined {
  const file = VERCEL_CONFIGS.find((name) => fs.existsSync(path.join(root, name)))
  if (file === undefined) return undefined
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  const hash = createHash('sha256').update(source.replaceAll('\r\n', '\n')).digest('hex')
  return { file, redirects: source.includes('redirects.json'), outdated: EARLIER_SOURCES.includes(hash) }
}
