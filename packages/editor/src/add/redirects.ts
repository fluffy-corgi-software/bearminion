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

// The online editor's project (it has BEARMINION_REPO) shows every page as it is now, so it redirects nothing.
// Vercel takes 2048 at most; the build covers the rest with pages that send the visitor on.
export const config = {
  redirects: process.env.BEARMINION_REPO
    ? []
    : rows
        .filter(({ from }) => !isPage(from))
        .slice(0, 2048)
        .map(({ from, to, status = 301 }) => ({ source: \`\${from}{/}?\`, destination: to, statusCode: status })),
}
`

/** The project's Vercel config and whether it hands the redirects to Vercel. Undefined when it has none. */
export function vercelConfig(root: string): { file: string; redirects: boolean } | undefined {
  const file = VERCEL_CONFIGS.find((name) => fs.existsSync(path.join(root, name)))
  if (file === undefined) return undefined
  return { file, redirects: fs.readFileSync(path.join(root, file), 'utf8').includes('redirects.json') }
}
