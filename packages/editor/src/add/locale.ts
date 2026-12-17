import fs from 'node:fs'
import path from 'node:path'
import { LOCALE_CODE } from '../locales.js'
import { CONTENT_MODEL_PATH, afterLastImport } from './type.js'

/*
 * `bearminion add locale <code>`: after the starter's files (the `locales` group), declares one more language. It adds
 * the code to `defineLocales` in the content model (or declares the locales there, the site's own language first), copies
 * the home and 404 pages into `content/<code>/pages/` with the home page as a draft, and copies the theme's English
 * texts to `src/i18n/<code>.json` to be translated. The language switcher stays off; nothing is published until the
 * home page is.
 */

export const LOCALES_DOCS = 'https://docs.bearminion.com/locales/'

export interface LocaleWrite {
  path: string
  action: 'create' | 'update'
  source: string
  note: string
}

export interface LocalePlan {
  code: string
  /** The site's default language: `lang` in `site.json`, `en` when it has none. */
  main: string
  writes: LocaleWrite[]
  manual: string[]
  next: string[]
}

const SITE_LINE = /^([ \t]*)site: siteDefinition,[ \t]*$/m
const LIST = /(defineLocales\(\s*\{[\s\S]*?list\s*:\s*\[)([^\]]*)(\])/

/**
 * The site's default language, from `content/site.json`: `en` when it names none. Throws when the file is there and
 * cannot be read: a guess would be written into the content model as the language of every page.
 */
export function siteLanguage(root: string): string {
  const file = path.join(root, 'content/site.json')
  if (!fs.existsSync(file)) return 'en'
  let site: unknown
  try {
    site = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(
      `content/site.json could not be read, so the site's own language is not known: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const lang = typeof site === 'object' && site !== null && 'lang' in site ? site.lang : undefined
  return typeof lang === 'string' && lang !== '' ? lang.toLowerCase() : 'en'
}

/**
 * The language's name in English and in itself ("Polish", "polski"), from the language data Node ships, or undefined
 * for a code it does not know: a typo (`pl-pll`), a made-up code (`xx`), or now and then a rare language.
 */
export function languageNames(code: string): { english: string; native: string } | undefined {
  try {
    const english = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(code)
    if (english === undefined) return undefined
    const native = new Intl.DisplayNames([code], { type: 'language', fallback: 'none' }).of(code) ?? english
    return { english, native: native.charAt(0).toLocaleUpperCase(code) + native.slice(1) }
  } catch {
    return undefined
  }
}

/** Why `code` cannot be a language of the site at `root`, or undefined when it can. `force` takes a code Node does not know. */
export function localeProblem(root: string, code: string, force = false): string | undefined {
  if (!LOCALE_CODE.test(code)) return `"${code}" is not a language code. Use a lowercase tag such as de, fr or pt-br.`
  if (!force && languageNames(code) === undefined) {
    return `Node does not know "${code}" as a language. Check the code (${LOCALES_DOCS}#language-codes), or add it anyway with --force.`
  }
  let main: string
  try {
    main = siteLanguage(root)
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  if (code === main) return `${code} is already the site's language (lang in content/site.json).`
  if (code === 'pages' || code === 'singles') return `"${code}" is a folder of content/ and cannot be a language.`
  if (fs.existsSync(path.join(root, 'content/pages', `${code}.json`))) {
    return `The page /${code} is where the ${code} language would start. Rename that page first.`
  }
  if (fs.existsSync(path.join(root, 'src/lib/types', `${code}.ts`))) {
    return `The content type "${code}" uses content/${code}/ and /${code}. A language cannot share them.`
  }
  const folder = path.join(root, 'content', code)
  if (fs.existsSync(folder) && fs.readdirSync(folder).some((name) => name.endsWith('.json'))) {
    return `content/${code}/ holds the entries of a content type. A language cannot share it.`
  }
  return undefined
}

/** The content model with `code` declared, or why it was left as it is. */
export function declareLocale(
  source: string,
  main: string,
  code: string,
): { action: 'update'; source: string } | { action: 'present' | 'manual' } {
  const list = LIST.exec(source)
  if (list) {
    const items = (list[2] ?? '').match(/['"]([^'"]+)['"]/g)?.map((item) => item.slice(1, -1)) ?? []
    if (items.includes(code)) return { action: 'present' }
    const body = (list[2] ?? '').replace(/\s*,?\s*$/, '')
    const next = `${list[1]}${body}${body === '' ? '' : ', '}'${code}'${list[3]}`
    return { action: 'update', source: source.slice(0, list.index) + next + source.slice(list.index + list[0].length) }
  }
  if (/^\s*locales\s*:/m.test(source)) return { action: 'manual' }
  const site = SITE_LINE.exec(source)
  if (!site || !/^import /m.test(source)) return { action: 'manual' }
  const indent = site[1] ?? '  '
  const declared = source.replace(
    SITE_LINE,
    (line) => `${line}\n${indent}locales: defineLocales({ default: '${main}', list: ['${main}', '${code}'] }),`,
  )
  const named = /^import \{([^}]*)\} from 'bearminion'/m.exec(declared)
  if (named) {
    const names = (named[1] ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean)
    const line = `import { ${[...new Set([...names, 'defineLocales'])].sort().join(', ')} } from 'bearminion'`
    return { action: 'update', source: declared.replace(named[0], line) }
  }
  return { action: 'update', source: afterLastImport(declared, "import { defineLocales } from 'bearminion'") }
}

/**
 * `releaseTexts`: this release's `src/i18n/en.json`, for a site that does not have it yet (the starter's files are
 * written in the same run, before the language's copy).
 */
export function planLocale(root: string, code: string, releaseTexts?: string, force = false): LocalePlan | string {
  const problem = localeProblem(root, code, force)
  if (problem) return problem
  const main = siteLanguage(root)
  const writes: LocaleWrite[] = []
  const manual: string[] = []
  const modelFile = path.join(root, CONTENT_MODEL_PATH)
  const model = fs.existsSync(modelFile) ? declareLocale(fs.readFileSync(modelFile, 'utf8'), main, code) : ({ action: 'manual' } as const)
  if (model.action === 'manual') {
    manual.push(
      `${CONTENT_MODEL_PATH} is not shaped like the starter's, so it was left as it is. Declare the languages in your content model:`,
      '',
      "  import { defineLocales } from 'bearminion'",
      `  locales: defineLocales({ default: '${main}', list: ['${main}', '${code}'] }),`,
      '',
    )
  }
  const copy = (from: string, to: string, note: string, change: (value: Record<string, unknown>) => Record<string, unknown>) => {
    const source = path.join(root, from)
    if (!fs.existsSync(source) || fs.existsSync(path.join(root, to))) return
    const value = change(JSON.parse(fs.readFileSync(source, 'utf8')) as Record<string, unknown>)
    writes.push({ path: to, action: 'create', source: `${JSON.stringify(value, null, 2)}\n`, note })
  }
  copy('content/pages/index.json', `content/${code}/pages/index.json`, 'a copy of the home page, as a draft', (page) => ({
    ...page,
    status: 'draft',
  }))
  copy('content/pages/404.json', `content/${code}/pages/404.json`, 'a copy of the 404 page', (page) => page)
  const textsFile = `src/i18n/${code}.json`
  const ownTexts = path.join(root, 'src/i18n/en.json')
  const texts = fs.existsSync(ownTexts) ? fs.readFileSync(ownTexts, 'utf8') : releaseTexts
  if (texts !== undefined && !fs.existsSync(path.join(root, textsFile))) {
    writes.push({ path: textsFile, action: 'create', source: texts, note: "the theme's English texts, to translate" })
  }
  // Last, so the content model never names a language before its files are written.
  if (model.action === 'update')
    writes.push({ path: CONTENT_MODEL_PATH, action: 'update', source: model.source, note: `adds ${code} to the site's languages` })
  return {
    code,
    main,
    writes,
    manual,
    next: [
      `Next: start the site, open the editor and pick ${code.toUpperCase()} in the language picker above the page.`,
      `Translate the home page and publish it: until then nothing in ${code} is published. Translate src/i18n/${code}.json too.`,
      'Add translations of other pages from the Page tab (Translations). Turn the language switcher on in Site settings when the language is ready.',
      `More: ${LOCALES_DOCS}`,
    ],
  }
}

/** What is left for the person to do after `add locale --files-only`. */
export function localeFilesNextSteps(): string[] {
  return [
    'The site can now publish more than one language. To add one, run:',
    '',
    '  npx bearminion add locale de',
    '',
    `More: ${LOCALES_DOCS}`,
  ]
}

/** The note when `astro.config.*` builds the sitemap without the alternates of each language. */
export function sitemapNote(config: string): string {
  return `${config} is yours and was not changed. Its sitemap lists each page alone. To list the translations of each page too, pass createSitemapAlternates from src/lib/sitemap to sitemap(): ${LOCALES_DOCS}#the-sitemap`
}
