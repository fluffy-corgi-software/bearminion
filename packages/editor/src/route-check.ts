import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { resolveTypes } from './content-types.js'
import { loadContent } from './load.js'
import { resolveLocales } from './locales.js'
import type { ContentModel } from './model.js'
import { matchPath, normalizePath, siteRoutes } from './routing.js'
import { resolveTaxonomies, termWarnings, termWarningsMessage } from './taxonomies.js'

/*
 * A site's route file is copied from the starter and stays the site's: `npm update bearminion` does not touch it. A
 * route file from before content types knows only pages, so a site that declares a type and keeps the old file would
 * build without a word and publish no entries. These checks say so instead. They look only at sites that declare a
 * type, single or listing of their own: a site with none is never checked and cannot be failed by them.
 */

export const TYPES_UPGRADE_DOCS = 'https://docs.bearminion.com/content-types/#upgrading-from-120'

const ROUTE_FILE = 'src/pages/[...slug].astro'

/** True when the model declares something beyond the built-in home page, 404 page and pages. */
function declaresTypes(model: Pick<ContentModel, 'types'>): boolean {
  const types = resolveTypes(model)
  return types.multi.length > 1 || types.singles.some((type) => !type.builtIn)
}

/** True when the model declares a locale besides the default, whose pages a route file from before 1.27 does not build. */
function declaresLocales(model: Pick<ContentModel, 'locales' | 'types'>): boolean {
  return (resolveLocales(model)?.others.length ?? 0) > 0
}

const TAXONOMIES_DOCS = 'See https://docs.bearminion.com/taxonomies/.'
const LOCALES_UPGRADE_DOCS = 'https://docs.bearminion.com/locales/#upgrading'

/** `/de/blog/category/x` without its locale prefix, for {@link matchPath}. */
function withoutLocale(model: ContentModel, routePath: string): string {
  const locales = resolveLocales(model)
  const code = routePath.split('/')[1]
  return locales && code && locales.others.includes(code) ? routePath.slice(code.length + 1) || '/' : routePath
}

/** `blog/first/`, `/blog/first/index.html` and `blog/first.html` are all the address `/blog/first`. */
function emittedPath(pathname: string): string {
  const trimmed = pathname.replace(/(^|\/)index\.html$/, '').replace(/\.html$/, '')
  return normalizePath(`/${trimmed.replace(/^\/+/, '')}`)
}

/**
 * The addresses of declared types, singles and listings that the build should have written and did not. `emitted` is
 * the `pathname` of every page Astro built. Empty for a model that declares nothing of its own.
 */
export function missingRoutes(model: ContentModel, contentDir: string, emitted: readonly string[]): string[] {
  if (!declaresTypes(model) && !declaresLocales(model)) return []
  const types = resolveTypes(model)
  const builtIn = new Set([types.home.id, types.notFound.id, types.pages.id])
  const content = loadContent(contentDir, model)
  const lang = (content.site as { lang?: unknown }).lang
  const built = new Set(emitted.map(emittedPath))
  return (
    siteRoutes(model, content, typeof lang === 'string' ? { locale: lang } : {})
      // Another locale's pages are new addresses too, whatever their type.
      .filter((route) => !builtIn.has(route.type) || (route.locale !== undefined && route.locale !== resolveLocales(model)?.default))
      .map((route) => route.path)
      .filter((routePath) => !built.has(routePath))
  )
}

export function missingRoutesMessage(missing: readonly string[], model?: ContentModel): string {
  const shown = missing.slice(0, 10).join(', ')
  const more = missing.length > 10 ? ` and ${missing.length - 10} more` : ''
  // Only archive pages missing: the route file is from before taxonomies, the rest of the site builds.
  const types = model && resolveTypes(model)
  if (types && missing.length > 0 && missing.every((routePath) => matchPath(types, withoutLocale(model, routePath))?.kind === 'archive')) {
    return (
      `The content model gives taxonomies archive pages, but the build wrote none of: ${shown}${more}. ` +
      `${ROUTE_FILE} and src/lib/content.ts are the starter's files from before taxonomies. ` +
      `Update the site's files with \`npx bearminion add taxonomy --files-only\`, then build again. ${TAXONOMIES_DOCS}`
    )
  }
  if (model && declaresLocales(model) && !declaresTypes(model)) {
    return (
      `The content model declares locales, but the build wrote no page for: ${shown}${more}. ` +
      `${ROUTE_FILE} and src/lib/content.ts are the starter's files from before locales. ` +
      `Update the site's files with \`npx bearminion add locale --files-only\`, then build again. ${LOCALES_UPGRADE_DOCS}`
    )
  }
  return (
    `The content model declares content types, but the build wrote no page for: ${shown}${more}. ` +
    `${ROUTE_FILE} is the starter's file from before content types and knows only pages. ` +
    `Update the site's files with \`npx bearminion add type --files-only\`, then build again. ${TYPES_UPGRADE_DOCS}`
  )
}

/** What a route file from an older starter does not know, and the sentence that says how to update it. */
export interface StaleRoute {
  /** The part of the content model it predates. */
  lacks: 'types' | 'locales' | 'archives'
  message: string
}

/**
 * Why the route file of the project at `root` cannot serve declared types, or undefined when it can, when the model
 * declares none, or when the site has its own routes. For `astro dev`, where pages are drawn one request at a time
 * and there is no list of built pages to compare.
 */
export function staleRouteFile(model: ContentModel, root: string): StaleRoute | undefined {
  const types = declaresTypes(model)
  const locales = declaresLocales(model)
  if (!types && !locales) return undefined
  const file = path.join(root, ROUTE_FILE)
  let source: string
  try {
    if (!existsSync(file)) return undefined
    source = readFileSync(file, 'utf8')
  } catch {
    return undefined
  }
  if (locales && !source.includes('routeAlternates')) {
    return {
      lacks: 'locales',
      message:
        `The content model declares locales, but ${ROUTE_FILE} is the starter's file from before locales: ` +
        `pages of other languages will answer 404. Update the site's files with \`npx bearminion add locale --files-only\`. ${LOCALES_UPGRADE_DOCS}`,
    }
  }
  const archives = resolveTypes(model).multi.some((type) => type.taxonomies.some((binding) => binding.archive !== null))
  if (archives && !source.includes("'archive'")) {
    return {
      lacks: 'archives',
      message:
        `The content model gives taxonomies archive pages, but ${ROUTE_FILE} is the starter's file from before taxonomies: ` +
        `archive pages will be drawn without their entries. Update the site's files with \`npx bearminion add taxonomy --files-only\`. ${TAXONOMIES_DOCS}`,
    }
  }
  if (!types || source.includes('getRoute')) return undefined
  return {
    lacks: 'types',
    message:
      `The content model declares content types, but ${ROUTE_FILE} is the starter's file from before content types: ` +
      `entries, singles and listing pages will answer 404. Update the site's files with ` +
      `\`npx bearminion add type --files-only\`. ${TYPES_UPGRADE_DOCS}`,
  }
}

/**
 * The build-log message for entries that name terms the site cannot use (see `termWarnings`), in every locale, or
 * undefined when there are none or the model declares no taxonomy. Such entries still build.
 */
export function taxonomyWarnings(model: ContentModel, contentDir: string): string | undefined {
  if (resolveTaxonomies(model).list.length === 0) return undefined
  const content = loadContent(contentDir, model)
  const warnings = [content, ...Object.values(content.localized ?? {})].flatMap((locale) => termWarnings(model, locale))
  return warnings.length > 0 ? termWarningsMessage(warnings) : undefined
}
