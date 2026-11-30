import { hreflangLinks, resolveLocales, routeAlternates, type ContentModel, type Route } from 'bearminion'

export interface SitemapPage {
  slug: string
  seo: {
    noindex?: boolean
  }
}

/** One address of the site, as `siteRoutes()` lists them: a page, an entry, a single or one page of a listing. */
export interface SitemapRoute {
  path: string
  page: SitemapPage
}

/** Public path for a content slug. The home page is stored as `index`. */
export function pagePath(slug: string): string {
  return slug === 'index' ? '/' : `/${slug}`
}

/** Compare sitemap URLs and content paths with or without a trailing slash. */
export function normalizePathname(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) return pathname.slice(0, -1)
  return pathname || '/'
}

/**
 * Sitemap `filter` for `@astrojs/sitemap`.
 * Keeps only content-loader pages whose `seo.noindex` is not true.
 * Static routes that are not in the content directory (the style guide, for example) are left out.
 */
export function createSitemapFilter(pages: readonly (SitemapPage | SitemapRoute)[]): (pageUrl: string) => boolean {
  const indexable = new Set(
    pages
      // A route carries its own address. A bare page is at `/<slug>`.
      .map((item) => ('path' in item ? { path: item.path, seo: item.page.seo } : { path: pagePath(item.slug), seo: item.seo }))
      .filter((item) => item.seo.noindex !== true)
      .map((item) => item.path),
  )

  return (pageUrl: string) => {
    let pathname = pageUrl
    try {
      pathname = new URL(pageUrl).pathname
    } catch {
      pathname = pageUrl
    }
    return indexable.has(normalizePathname(pathname))
  }
}

/** One sitemap entry as `@astrojs/sitemap` hands it to `serialize`, with the alternates it may carry. */
interface SitemapEntry {
  url: string
  links?: { url: string; lang: string }[]
}

/**
 * The `serialize` option of `@astrojs/sitemap` for a site with locales: each page that is published in more than one
 * language lists its translations (`xhtml:link`), the same set as its `hreflang` tags. Nothing for a site in one
 * language, so its sitemap stays as it was.
 */
export function createSitemapAlternates(
  model: ContentModel,
  routes: readonly Route[],
  siteUrl: string,
): { serialize?: <TEntry extends SitemapEntry>(entry: TEntry) => TEntry } {
  if (!resolveLocales(model)) return {}
  const byPath = new Map(routes.map((route) => [route.path, route]))
  return {
    serialize(entry) {
      let pathname: string
      try {
        pathname = normalizePathname(new URL(entry.url).pathname)
      } catch {
        return entry
      }
      const route = byPath.get(pathname)
      const links = route ? hreflangLinks(routeAlternates(model, routes, route)) : []
      if (links.length === 0) return entry
      return { ...entry, links: links.map((link) => ({ url: new URL(link.path, siteUrl).href, lang: link.hreflang })) }
    },
  }
}
