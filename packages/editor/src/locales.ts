import {
  HOME_SLUG,
  NOT_FOUND_SLUG,
  PAGES_TYPE,
  SINGLES_DIR,
  resolveTypes,
  resolveTypesIn,
  typeLocaleCodes,
  type ContentTypes,
} from './content-types.js'
import type { SiteDefinition, SiteOf } from './site.js'
import { stableStringify } from './stable-json.js'
import { PAGES_DIR } from './store-core.js'

/*
 * Locales: the languages a site is written in. Pure: no Node, Astro or Vite imports, so the build, the editor API and a
 * hosted editor resolve the same locales from the same config.
 *
 * The default locale keeps every path and address a site without locales has: `content/pages/about.json` at `/about`.
 * Every other locale lives one folder and one segment down: `content/de/pages/uber-uns.json` at `/de/uber-uns`, with
 * `site.de.json` beside `site.json`. A model without `locales` is a site with one language and nothing here applies.
 *
 * Documents are per locale. A page exists in one locale or in several; pages that translate each other share a
 * `translation` key (any slug-like name), within one content type. Home, 404 and singles pair by file name.
 */

/** The `locales` key of a content model, from `defineLocales`. */
export interface LocalesOptions {
  /** The site's main language. Must equal `lang` in `site.json` (absent there means `en`). */
  default: string
  /** Every locale, the default included, in the order the language switcher lists them. */
  list: readonly string[]
}

export interface ResolvedLocales {
  default: string
  /** Every locale, the default first. */
  list: readonly string[]
  /** The locales other than the default, which carry a folder and an address prefix. */
  others: readonly string[]
  has(code: string): boolean
}

/** A BCP 47 tag in lower case, used as it is for the folder and the address segment: `de`, `pt-br`. */
export const LOCALE_CODE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/
const OPTION_KEYS = new Set(['default', 'list'])

export class LocalesError extends Error {
  constructor(message: string) {
    super(`Locales: ${message}`)
    this.name = 'LocalesError'
  }
}

/** Declares the site's locales: `defineLocales({ default: 'en', list: ['en', 'de'] })`. Checks the shape where it is written. */
export function defineLocales(options: LocalesOptions): LocalesOptions {
  checkShape(options)
  return { default: options.default, list: [...options.list] }
}

function checkShape(options: LocalesOptions): void {
  if (typeof options !== 'object' || options === null) throw new LocalesError('`locales` must be { default, list }.')
  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.has(key)) throw new LocalesError(`unknown option "${key}". Use default and list.`)
  }
  if (!Array.isArray(options.list) || options.list.length === 0) {
    throw new LocalesError('list must name every locale, the default included: ["en", "de"].')
  }
  const seen = new Set<string>()
  for (const code of [options.default, ...options.list]) {
    if (typeof code !== 'string' || !LOCALE_CODE.test(code)) {
      throw new LocalesError(`"${String(code)}" is not a locale code. Use a lowercase language tag such as en, de or pt-br.`)
    }
  }
  for (const code of options.list) {
    if (seen.has(code)) throw new LocalesError(`"${code}" is listed twice.`)
    seen.add(code)
  }
  if (!seen.has(options.default)) throw new LocalesError(`the default "${options.default}" must also be in list.`)
}

export interface LocalesInput {
  locales?: LocalesOptions
  types?: ContentTypes
}

const cache = new WeakMap<LocalesOptions, ResolvedLocales>()

/** A type's addresses in another language name one of the site's other languages, and resolve there like the default's. */
function checkTypeLocales(types: ContentTypes | undefined, input: LocalesOptions): void {
  for (const code of typeLocaleCodes({ types })) {
    if (code === input.default || !input.list.includes(code)) {
      throw new LocalesError(
        code === input.default
          ? `A type gives addresses in "${code}", the default language: its own path and archive are those. Remove locales.${code}.`
          : `A type gives addresses in "${code}", which is not one of the site's languages (${input.list.join(', ')}).`,
      )
    }
    resolveTypesIn({ types }, code)
  }
}

/**
 * The site's locales, or `null` for a site without them. Throws when a locale code would take a folder or an address
 * that belongs to a content type. Pages are checked against the codes by {@link checkLocaleSlugs}, once they are read.
 */
export function resolveLocales(model: LocalesInput): ResolvedLocales | null {
  const input = model.locales
  if (input === undefined) return null
  // Checked on every call, not cached with the locales: the same locales can come with other types.
  checkTypeLocales(model.types, input)
  const cached = cache.get(input)
  if (cached) return cached
  checkShape(input)
  const others = input.list.filter((code) => code !== input.default)
  const types = resolveTypes({ types: model.types })
  /** Folder names under `content/` and first address segments, with what holds them. */
  const taken = new Map<string, string>([
    [PAGES_DIR, 'the pages folder'],
    [SINGLES_DIR, 'the singles folder'],
    [HOME_SLUG, 'the home page'],
    [NOT_FOUND_SLUG, 'the 404 page'],
  ])
  for (const type of types.multi) {
    if (type.id === PAGES_TYPE) continue
    claim(taken, type.dir, `the folder of the type "${type.id}"`)
    claim(taken, type.prefix, `the addresses of the type "${type.id}"`)
    if (type.listing) claim(taken, type.listing.slug, `the listing of the type "${type.id}"`)
  }
  for (const type of types.singles) if (!type.builtIn) claim(taken, type.slug, `the single "${type.id}"`)
  for (const code of others) {
    const holder = taken.get(code)
    if (holder !== undefined) {
      throw new LocalesError(`the locale "${code}" would use the folder content/${code}/ and the address /${code}, which are ${holder}.`)
    }
  }
  const all = [input.default, ...others]
  const codes = new Set(all)
  const result: ResolvedLocales = { default: input.default, list: all, others, has: (code) => codes.has(code) }
  cache.set(input, result)
  return result
}

/** Keeps the first holder of a name, so the message names the folder before the address of the same type. */
function claim(taken: Map<string, string>, name: string, holder: string): void {
  if (!taken.has(name)) taken.set(name, holder)
}

/** Throws when a page of the default locale sits at an address a locale prefix needs: a page `/de` and the locale `de`. */
export function checkLocaleSlugs(locales: ResolvedLocales | null, slugs: Iterable<string>, where: string): void {
  if (!locales) return
  for (const slug of slugs) {
    if (locales.others.includes(slug)) {
      throw new LocalesError(`${where}: the page "${slug}" is at /${slug}, where the locale "${slug}" starts. Rename the page.`)
    }
  }
}

/** Throws when `site.json`'s `lang` is not the default locale, which is what it renders as `<html lang>`. */
export function checkSiteLang(locales: ResolvedLocales | null, lang: string | undefined, where: string): void {
  if (!locales) return
  const actual = (lang ?? 'en').toLowerCase()
  if (actual !== locales.default) {
    throw new LocalesError(
      `${where}: lang is "${lang ?? 'en (not set)'}" but the default locale is "${locales.default}". Make them the same.`,
    )
  }
}

function checkLocale(locales: ResolvedLocales, locale: string): void {
  if (!locales.has(locale)) throw new LocalesError(`"${locale}" is not one of the site's locales: ${locales.list.join(', ')}.`)
}

/** The folder of a locale's documents, relative to the content directory: `''` for the default, `de/` for the others. */
export function localeDir(locales: ResolvedLocales | null, locale: string | undefined): string {
  if (!locales || locale === undefined || locale === locales.default) return ''
  checkLocale(locales, locale)
  return `${locale}/`
}

/** The store key of a document in `locale`: `pages/about.json` stays as it is in the default, `de/pages/about.json` otherwise. */
export function localizedKey(locales: ResolvedLocales | null, locale: string | undefined, key: string): string {
  return `${localeDir(locales, locale)}${key}`
}

/** The store key of the site settings of `locale`: `site.json`, or the overrides in `site.de.json`. */
export function siteKey(locales: ResolvedLocales | null, locale: string | undefined): string {
  if (!locales || locale === undefined || locale === locales.default) return 'site.json'
  checkLocale(locales, locale)
  return `site.${locale}.json`
}

/** The address of `path` in `locale`: `/about` stays, `/de/about` otherwise; the home page of `de` is `/de`. */
export function localePath(locales: ResolvedLocales | null, locale: string | undefined, path: string): string {
  if (!locales || locale === undefined || locale === locales.default) return path
  checkLocale(locales, locale)
  return path === '/' ? `/${locale}` : `/${locale}${path}`
}

/**
 * The parts of `site.json` a locale may change in `site.<locale>.json`: texts and links. Everything else (theme,
 * analytics, consent mode, robots, sitemap, the language switcher) is one setting for the whole site.
 */
export const SITE_LOCALE_KEYS = {
  name: true,
  nameMarks: true,
  brandLogo: { alt: true },
  seo: { titleTemplate: true, description: true, ogImage: true, jsonLd: true },
  header: { links: true, actions: true },
  footer: { text: true, legal: true, badge: true, columns: true },
  consent: { title: true, body: true, accept: true, reject: true, settings: true, policyLabel: true, policyHref: true },
} as const

type KeyTree = { readonly [key: string]: true | KeyTree }

export interface OverlayIssue {
  path: string[]
  message: string
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** What is wrong with a `site.<locale>.json`: keys a locale cannot change. Values are checked once merged. */
export function siteOverlayIssues(overlay: unknown): OverlayIssue[] {
  if (!isRecord(overlay)) return [{ path: [], message: 'Expected an object of the settings this language changes.' }]
  const issues: OverlayIssue[] = []
  const walk = (value: Record<string, unknown>, allowed: KeyTree, path: string[]) => {
    for (const [key, child] of Object.entries(value)) {
      const rule = Object.hasOwn(allowed, key) ? allowed[key] : undefined
      const here = [...path, key]
      if (rule === undefined) {
        issues.push({ path: here, message: `"${here.join('.')}" is the same for every language and is set in site.json.` })
      } else if (rule !== true) {
        if (isRecord(child)) walk(child, rule, here)
        else issues.push({ path: here, message: `Expected an object with ${Object.keys(rule).join(', ')}.` })
      }
    }
  }
  walk(overlay, SITE_LOCALE_KEYS, [])
  return issues
}

/**
 * `site.json` with a locale's overrides laid over it. Objects merge key by key; a list or a text replaces what was there.
 * A translated `name` drops the default's marks (they point into the other text) unless the overrides bring their own.
 */
export function mergeSiteOverlay(base: unknown, overlay: unknown): unknown {
  const merged = mergeObjects(base, overlay)
  if (isRecord(merged) && isRecord(overlay) && 'name' in overlay && !('nameMarks' in overlay)) {
    delete merged.nameMarks
    delete merged.nameEm
  }
  return merged
}

function mergeObjects(base: unknown, overlay: unknown): unknown {
  if (!isRecord(base) || !isRecord(overlay)) return overlay === undefined ? base : overlay
  const merged: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(overlay)) {
    merged[key] = isRecord(value) && isRecord(base[key]) ? mergeObjects(base[key], value) : value
  }
  return merged
}

/**
 * The site settings of `code`: the default locale's settings (as validated, from `site.json`) with that locale's
 * overrides (`site.<code>.json`, raw) laid over them, validated again, with `lang` set to the code.
 */
export function localizeSite<TDefinition extends SiteDefinition>(
  definition: TDefinition,
  base: SiteOf<TDefinition>,
  overlay: unknown,
  code: string,
): SiteOf<TDefinition> {
  const own = overlay ?? {}
  const issues = siteOverlayIssues(own)
  if (issues.length > 0) {
    throw new LocalesError(`site.${code}.json: ${issues.map((issue) => issue.message).join(' ')}`)
  }
  const merged = mergeSiteOverlay(base, own) as Record<string, unknown>
  return definition.schema.parse({ ...merged, lang: code }) as SiteOf<TDefinition>
}

/**
 * The name of a locale's Astro collection: `bm-de-pages`, `bm-de-listings`, `bm-de-singles`, `bm-de-type-blog`,
 * `bm-de-terms-tags`.
 */
export function localeCollection(code: string, name: 'pages' | 'listings' | 'singles' | `type-${string}` | `terms-${string}`): string {
  return `bm-${code}-${name}`
}

/**
 * The Astro collection of every locale's `site.<code>.json`, entry id = the code. It also reads `site.json` (as
 * `_default`, unused), so a site whose languages have no overrides yet still matches a file.
 */
export const LOCALE_SITES_COLLECTION = 'bm-locale-sites'

export interface SiteOverlaySplit {
  /** What `site.<code>.json` should hold: the translatable values that differ from the default's. Empty: no file. */
  overlay: Record<string, unknown>
  /** Paths of settings every language shares that the submitted site changed. Change them in the default language. */
  shared: string[]
  /** Paths of translatable values the submitted site dropped. A language can change a text but not remove it. */
  removed: string[]
}

/**
 * How a site edited in another language splits up: the translatable texts and links that differ from the default
 * locale's settings (`base`) go to its overrides; anything else must be as the default has it. Both sites are as the
 * site schema returns them. `lang` is ignored: each language has its own.
 */
export function splitSiteOverlay(base: unknown, submitted: unknown): SiteOverlaySplit {
  const overlay: Record<string, unknown> = {}
  const removed: string[] = []
  const set = (path: readonly string[], value: unknown) => {
    let target = overlay
    for (const key of path.slice(0, -1)) {
      if (!isRecord(target[key])) target[key] = {}
      target = target[key] as Record<string, unknown>
    }
    target[path[path.length - 1] as string] = value
  }
  const walk = (allowed: KeyTree, from: unknown, to: unknown, path: string[]) => {
    for (const [key, rule] of Object.entries(allowed)) {
      const before = isRecord(from) ? from[key] : undefined
      const after = isRecord(to) ? to[key] : undefined
      const here = [...path, key]
      if (rule !== true) {
        walk(rule, before, after, here)
        continue
      }
      // A translated name drops the default's marks (see mergeSiteOverlay), so marks follow the name.
      const renamed = path.length === 0 && key === 'nameMarks' && overlay.name !== undefined
      if (renamed) {
        if (after !== undefined) set(here, after)
        continue
      }
      if (stableStringify(before) === stableStringify(after)) continue
      if (after === undefined) removed.push(here.join('.'))
      else set(here, after)
    }
  }
  walk(SITE_LOCALE_KEYS, base, submitted, [])
  const strip = (site: unknown): Record<string, unknown> => {
    const copy = structuredClone(isRecord(site) ? site : {}) as Record<string, unknown>
    delete copy.lang
    const prune = (target: Record<string, unknown>, allowed: KeyTree) => {
      for (const [key, rule] of Object.entries(allowed)) {
        if (rule === true) delete target[key]
        else if (isRecord(target[key])) prune(target[key] as Record<string, unknown>, rule)
      }
    }
    prune(copy, SITE_LOCALE_KEYS)
    return copy
  }
  const sharedBefore = strip(base)
  const sharedAfter = strip(submitted)
  const shared = [...new Set([...Object.keys(sharedBefore), ...Object.keys(sharedAfter)])]
    .filter((key) => stableStringify(sharedBefore[key]) !== stableStringify(sharedAfter[key]))
    .sort()
  return { overlay, shared, removed }
}

export interface TranslatableDocument {
  slug: string
  translation?: string
}

/** Documents of one type and one locale that claim the same `translation` key: each set holds one page per language. */
export function translationClashes(documents: readonly TranslatableDocument[]): { key: string; slugs: string[] }[] {
  const byKey = new Map<string, string[]>()
  for (const document of documents) {
    if (document.translation === undefined) continue
    byKey.set(document.translation, [...(byKey.get(document.translation) ?? []), document.slug])
  }
  return [...byKey].filter(([, slugs]) => slugs.length > 1).map(([key, slugs]) => ({ key, slugs }))
}

/** Theme texts by key, one dictionary per locale: `{ "listing.next": "Next" }`. */
export type Dictionary = Readonly<Record<string, string>>

export interface TranslatorOptions {
  /** Dictionaries by locale code. */
  dictionaries: Readonly<Record<string, Dictionary>>
  locale: string
  /** Where a missing key is looked up next. */
  fallback: string
  /** Told about each key `locale` lacks, once. Default: nothing. */
  onMissing?: (key: string, locale: string) => void
}

/**
 * `t(key)` for the theme's own texts in `locale`. A key the locale lacks comes from `fallback`; a key neither has is
 * returned as it is, so a page still renders. `{name}` placeholders are filled from `values`.
 */
export function createTranslator(options: TranslatorOptions): (key: string, values?: Record<string, string | number>) => string {
  const own = options.dictionaries[options.locale] ?? {}
  const fallback = options.dictionaries[options.fallback] ?? {}
  const reported = new Set<string>()
  return (key, values) => {
    let text = Object.hasOwn(own, key) ? own[key] : undefined
    if (text === undefined) {
      if (!reported.has(key)) {
        reported.add(key)
        options.onMissing?.(key, options.locale)
      }
      text = Object.hasOwn(fallback, key) ? fallback[key] : key
    }
    if (!values) return text as string
    return (text as string).replace(/\{(\w+)\}/g, (match, name: string) => (Object.hasOwn(values, name) ? String(values[name]) : match))
  }
}
