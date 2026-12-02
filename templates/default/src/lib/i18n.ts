import { createTranslator, resolveLocales, type ContentModel, type Dictionary } from 'bearminion'
import { contentModel } from './content-model'

/*
 * The theme's own texts (buttons, labels, messages) in each language: one file per locale in `src/i18n/`, named by its
 * code (`en.json`, `de.json`). A text a language lacks comes from `en.json`. Texts you write in the editor are content,
 * not these.
 */

const files = import.meta.glob<Dictionary>('../i18n/*.json', { eager: true, import: 'default' })
const dictionaries: Record<string, Dictionary> = Object.fromEntries(
  Object.entries(files).map(([file, dictionary]) => [file.replace(/^.*\/|\.json$/g, ''), dictionary]),
)
// Only a site with locales is told about missing texts: a one-language site in another language reads English as before.
const multilingual = resolveLocales(contentModel as ContentModel) !== null
/** Each missing file or text is reported once per server, not once per page drawn. */
const reported = new Set<string>()

function report(key: string, locale: string): void {
  if (!multilingual || locale === 'en') return
  const missingFile = !Object.hasOwn(dictionaries, locale)
  const id = missingFile ? locale : `${locale}:${key}`
  if (reported.has(id)) return
  reported.add(id)
  console.warn(
    missingFile
      ? `[bearminion] There is no src/i18n/${locale}.json: the theme's own texts show in English on ${locale} pages.`
      : `[bearminion] src/i18n/${locale}.json has no text for "${key}"; using src/i18n/en.json.`,
  )
}

/** `t(key)` for the language `lang` (the page's `site.lang`). */
export function translator(lang: string) {
  return createTranslator({ dictionaries, locale: lang.toLowerCase(), fallback: 'en', onMissing: report })
}
