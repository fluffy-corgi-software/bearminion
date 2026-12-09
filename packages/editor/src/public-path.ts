/*
 * The form a route's address takes in links: with or without a trailing slash. `route.path` stays slash-less, since
 * routes are looked up by it; every address a theme prints (list items, page numbers, an entry's listing, previous,
 * next and terms, an archive's parents, the language switcher, `hreflang`) goes through `publicPath()`, so it matches
 * the canonical URL and the sitemap Astro writes. Pure: no Node, Astro or Vite imports.
 */

/** `always`: every address but `/` ends in `/`. `never`: none does. */
export type SlashPolicy = 'always' | 'never'

/** The parts of Astro's config that decide where the build writes a page, and so its address. */
export interface SlashConfig {
  trailingSlash?: 'always' | 'never' | 'ignore'
  build?: { format?: 'directory' | 'file' | 'preserve' }
}

/**
 * The policy `@astrojs/sitemap` follows for the same config: no slash with `trailingSlash: 'never'`, a slash with
 * `'always'`, and with `'ignore'` (Astro's default) a slash only when pages are written as folders
 * (`build.format: 'directory'`, Astro's default).
 */
export function slashPolicy(config: SlashConfig): SlashPolicy {
  const trailingSlash = config.trailingSlash ?? 'ignore'
  if (trailingSlash !== 'ignore') return trailingSlash
  return (config.build?.format ?? 'directory') === 'directory' ? 'always' : 'never'
}

/*
 * Held on `globalThis`, not in this module: `astro.config.ts` and the pages Astro renders can load two copies of this
 * package, and the integration sets the policy from the config one.
 */
const POLICY = Symbol.for('bearminion.slashPolicy')

/** Sets the policy {@link publicPath} applies. The Astro integration calls it with the site's config. */
export function setSlashPolicy(policy: SlashPolicy): void {
  ;(globalThis as Record<symbol, unknown>)[POLICY] = policy
}

/** The policy set by {@link setSlashPolicy}, or `always`: Astro's defaults. */
export function currentSlashPolicy(): SlashPolicy {
  const policy = (globalThis as Record<symbol, unknown>)[POLICY]
  return policy === 'never' ? 'never' : 'always'
}

/**
 * `href` in the form the site publishes its pages: `/blog/first-post` becomes `/blog/first-post/` when addresses end in
 * a slash, and the other way round. Only an address on the site is changed. A link elsewhere (`https://`, `mailto:`), an
 * anchor (`#faq`), a file (`/feed.xml`, `/files/menu.pdf`) and the root stay as they are; a query or hash is kept. The
 * not-found page (`/404`, `/de/404`) never takes a slash: Astro always writes it as `404.html`.
 */
export function publicPath(href: string, policy: SlashPolicy = currentSlashPolicy()): string {
  if (!href.startsWith('/') || href.startsWith('//')) return href
  const cut = href.search(/[?#]/)
  const path = cut === -1 ? href : href.slice(0, cut)
  const rest = cut === -1 ? '' : href.slice(cut)
  const trimmed = path.replace(/\/+$/, '')
  if (trimmed === '' || /\.[a-z0-9]+$/i.test(trimmed.slice(trimmed.lastIndexOf('/')))) return href
  if (/\/404$/.test(trimmed)) return `${trimmed}${rest}`
  return `${policy === 'always' ? `${trimmed}/` : trimmed}${rest}`
}
