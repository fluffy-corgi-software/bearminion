import { useEffect, useState } from 'preact/hooks'
import type { TranslationsInfo } from '../../api-types.js'
import { suggestPageSlug } from '../../draft.js'
import { createTranslation, currentLocale, getTranslations, linkTranslation, localeHref, unlinkTranslation } from '../api-client.js'
import { Field } from '../forms/fields.js'
import { useEditor } from '../state/editor.js'

/*
 * The editor's side of locales: a language picker over the canvas, and on the Page tab the open document in every
 * language, with what can be done about a missing one. Both draw nothing on a site in one language.
 */

/** The language's own name for itself, for the picker: Deutsch, Polski. */
export function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1)
  } catch {
    return code
  }
}

/** What `/translations` is asked about for the open document, or null when it has no counterpart elsewhere (a listing page). */
function translationQuery(
  ref: { type: string; kind: 'entry' | 'single' | 'listing' | 'archive' },
  slug: string,
): { type: string; slug?: string } | null {
  if (ref.kind === 'listing' || ref.kind === 'archive') return null
  return ref.kind === 'single' ? { type: ref.type } : { type: ref.type, slug }
}

/** Switch the language being edited: to the open document's translation there, or to that language's home page. */
export function LanguagePicker() {
  const { doc, session } = useEditor()
  const locales = doc.catalog.value?.locales
  if (!locales || locales.list.length < 2) return null
  const current = locales.current
  const go = async (code: string) => {
    if (code === current) return
    const home = code === locales.default ? '/' : `/${code}`
    const query = translationQuery(doc.ref.peek(), doc.savedSlug.peek())
    const found = query ? await getTranslations(query.type, query.slug) : null
    const row = found?.ok ? found.value.locales.find((item) => item.locale === code) : undefined
    session.requestLeave(row?.linked && row.path ? row.path : home)
  }
  return (
    <label class="bm-language-picker" title="Language being edited">
      <span class="bm-visually-hidden">Language</span>
      <select value={current} onChange={(event) => void go(event.currentTarget.value)}>
        {locales.list.map((code) => (
          <option key={code} value={code}>
            {code.toUpperCase()} · {languageName(code)}
          </option>
        ))}
      </select>
    </label>
  )
}

/** The Page tab's Translations card: the document in each other language, and add, link or unlink. */
export function TranslationsCard() {
  const { doc, ui, session } = useEditor()
  const locales = doc.catalog.value?.locales
  const ref = doc.ref.value
  const slug = doc.savedSlug.value
  const query = locales && locales.list.length > 1 ? translationQuery(ref, slug) : null
  const [info, setInfo] = useState<TranslationsInfo | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const key = query ? `${currentLocale() ?? ''}|${query.type}|${query.slug ?? ''}` : ''

  useEffect(() => {
    if (!query) return
    let live = true
    void getTranslations(query.type, query.slug).then((result) => {
      if (live) setInfo(result.ok ? result.value : null)
    })
    return () => {
      live = false
    }
  }, [key])

  if (!query || !info) return null
  const dirty = doc.dirty.value
  const others = info.locales.filter((row) => !row.current)

  /** Run a change that writes this document too, then reload it so the editor holds what was written. */
  async function act(run: () => Promise<{ ok: boolean; message?: string }>, failure: string, after?: () => void) {
    setBusy(true)
    const result = await run()
    setBusy(false)
    if (!result.ok) {
      ui.toasts.error(failure, { lines: [result.message ?? ''] })
      return
    }
    if (after) after()
    else await session.load()
  }

  return (
    <div class="bm-stack bm-stack-tight" data-translations>
      <p class="bm-group">Translations</p>
      {dirty && <p class="bm-hint">Save this page first: adding or linking a translation also writes it.</p>}
      <ul class="bm-translations">
        {others.map((row) => (
          <li key={row.locale} class="bm-translation" data-locale={row.locale}>
            <span class="bm-translation-lang" title={languageName(row.locale)}>
              {row.locale.toUpperCase()}
            </span>
            {row.linked && row.path ? (
              <>
                <button type="button" class="bm-translation-open" onClick={() => session.requestLeave(row.path)}>
                  {row.title ?? row.slug}
                </button>
                {row.draft && <span class="bm-chip bm-chip-amber">Draft</span>}
              </>
            ) : adding === row.locale ? (
              <AddTranslation
                locale={row.locale}
                title={doc.page.value?.title ?? ''}
                slug={slug}
                fixed={ref.kind !== 'entry' || slug === 'index' || slug === '404'}
                onCancel={() => setAdding(null)}
                onCreate={(input) =>
                  void act(
                    async () => {
                      const result = await createTranslation({
                        type: query.type,
                        ...(query.slug ? { slug: query.slug } : {}),
                        locale: row.locale,
                        ...input,
                      })
                      if (result.ok) session.requestLeave(result.value.path)
                      return result
                    },
                    'Could not add the translation.',
                    () => {},
                  )
                }
              />
            ) : (
              <span class="bm-translation-missing">
                <span class="bm-hint">Not translated</span>
                <button type="button" class="bm-tertiary" disabled={busy || dirty} onClick={() => setAdding(row.locale)}>
                  Add translation
                </button>
                {ref.kind === 'entry' && (info.candidates[row.locale]?.length ?? 0) > 0 && (
                  <select
                    aria-label={`Link to a page in ${languageName(row.locale)}`}
                    disabled={busy || dirty}
                    value=""
                    onChange={(event) => {
                      const other = event.currentTarget.value
                      if (other === '' || !query.slug) return
                      void act(
                        () => linkTranslation({ type: query.type, slug: query.slug ?? '', locale: row.locale, other }),
                        'Could not link the pages.',
                      )
                    }}
                  >
                    <option value="">Link existing…</option>
                    {info.candidates[row.locale]?.map((candidate) => (
                      <option key={candidate.slug} value={candidate.slug}>
                        {candidate.title} ({candidate.slug})
                      </option>
                    ))}
                  </select>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      {ref.kind === 'entry' && info.key !== null && (
        <button
          type="button"
          class="bm-tertiary"
          disabled={busy || dirty}
          onClick={() => void act(() => unlinkTranslation({ type: query.type, slug: query.slug ?? '' }), 'Could not unlink this page.')}
        >
          Unlink this page from its translations
        </button>
      )}
    </div>
  )
}

function AddTranslation({
  locale,
  title: start,
  slug: sourceSlug,
  fixed,
  onCancel,
  onCreate,
}: {
  locale: string
  title: string
  slug: string
  /** The home page, the 404 page and singles keep their file: no slug to choose. */
  fixed: boolean
  onCancel: () => void
  onCreate: (input: { title: string; newSlug?: string }) => void
}) {
  const [title, setTitle] = useState(start)
  const [slug, setSlug] = useState(sourceSlug)
  const [typed, setTyped] = useState(false)
  return (
    <div class="bm-new-document-form" data-add-translation={locale}>
      <p class="bm-hint">
        A copy of this page in {languageName(locale)}, as a draft at {localeHref(fixed ? '/' : `/${slug}`, locale)}. Translate it, then
        publish it.
      </p>
      <Field
        label="Title"
        value={title}
        onChange={(value) => {
          setTitle(value)
          if (!typed && !fixed) setSlug(suggestPageSlug(value, new Set()))
        }}
      />
      {!fixed && (
        <Field
          label="Slug"
          value={slug}
          mono
          onChange={(value) => {
            setSlug(value)
            setTyped(true)
          }}
        />
      )}
      <div class="bm-row">
        <button
          type="button"
          class="bm-primary"
          disabled={title.trim() === '' || (!fixed && slug === '')}
          onClick={() => onCreate({ title, ...(fixed ? {} : { newSlug: slug }) })}
        >
          Create draft
        </button>
        <button type="button" class="bm-tertiary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}
