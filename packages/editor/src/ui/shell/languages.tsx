import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { TranslationsInfo } from '../../api-types.js'
import type { DocumentRef } from '../types.js'
import { suggestPageSlug } from '../../draft.js'
import { showsPage } from '../../shell.js'
import {
  createTranslation,
  currentLocale,
  getTranslations,
  linkTranslation,
  localeHref,
  type TranslationQuery,
  unlinkTranslation,
} from '../api-client.js'
import { Field } from '../forms/fields.js'
import { Icon } from '../icons.js'
import { useEditor } from '../state/editor.js'
import { POPOVER_TRIGGER } from './popover.js'

/*
 * The editor's side of locales: a language picker in the top bar, and on the Page tab the open document in every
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

/**
 * What `/translations` is asked about for the open document: the document itself, or on an archive page the term it
 * lists. Null when it has no counterpart elsewhere (a listing page).
 */
function translationQuery(ref: DocumentRef, slug: string): TranslationQuery | null {
  if (ref.kind === 'listing') return null
  if (ref.kind === 'archive') return ref.taxonomy ? { taxonomy: ref.taxonomy, slug } : null
  return ref.kind === 'single' ? { type: ref.type } : { type: ref.type, slug }
}

/**
 * The language being edited, first in the top bar on every screen. Opens the list of the site's languages. With the page
 * in view the bar holds much more, so there it is the code alone.
 */
export function LanguagePicker() {
  const { doc, ui } = useEditor()
  const locales = doc.catalog.value?.locales
  if (!locales || locales.list.length < 2) return null
  const open = ui.dialog.value?.kind === 'language'
  const name = languageName(locales.current)
  return (
    <button
      type="button"
      class={open ? 'bm-language bm-language-open' : 'bm-language'}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={`Language: ${name}`}
      title={`Language being edited: ${name}`}
      data-language={locales.current}
      onClick={() => {
        ui.dialog.value = open ? null : { kind: 'language' }
      }}
      {...{ [POPOVER_TRIGGER]: '' }}
    >
      <span class="bm-language-code">{locales.current.toUpperCase()}</span>
      {!showsPage(ui.view.value) && <span class="bm-language-name">{name}</span>}
      <Icon name="chevron-down" size={16} />
    </button>
  )
}

/** The site's languages. Picking one goes to the open document's translation there, or to that language's home page. */
export function LanguageMenu({ onClose }: { onClose: () => void }) {
  const { doc, session } = useEditor()
  const root = useRef<HTMLDivElement>(null)
  const locales = doc.catalog.value?.locales

  // The focus goes to the current language, and back to the button when the list closes.
  useLayoutEffect(() => {
    const scope = root.current?.getRootNode()
    root.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
    return () => {
      if (scope instanceof ShadowRoot || scope instanceof Document) scope.querySelector<HTMLElement>('[data-language]')?.focus()
    }
  }, [])

  if (!locales) return null

  async function go(code: string) {
    onClose()
    if (!locales || code === locales.current) return
    const home = code === locales.default ? '/' : `/${code}`
    const query = translationQuery(doc.ref.peek(), doc.savedSlug.peek())
    const found = query ? await getTranslations(query) : null
    const row = found?.ok ? found.value.locales.find((item) => item.locale === code) : undefined
    session.requestLeave(row?.linked && row.path ? row.path : home)
  }

  function onKeyDown(event: KeyboardEvent) {
    const items = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])]
    const at = items.indexOf(event.target as HTMLElement)
    const next =
      event.key === 'ArrowDown'
        ? (at + 1) % items.length
        : event.key === 'ArrowUp'
          ? (at - 1 + items.length) % items.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : null
    if (next === null) return
    event.preventDefault()
    items[next]?.focus()
  }

  return (
    <div class="bm-language-menu" role="menu" aria-label="Language" ref={root} onKeyDown={onKeyDown}>
      {locales.list.map((code) => (
        <button
          key={code}
          type="button"
          role="menuitemradio"
          aria-checked={code === locales.current}
          tabIndex={code === locales.current ? 0 : -1}
          lang={code}
          onClick={() => void go(code)}
        >
          <span class="bm-language-code">{code.toUpperCase()}</span>
          <span class="bm-language-name">{languageName(code)}</span>
          {code === locales.default && (
            <span class="bm-language-note" lang="en">
              default
            </span>
          )}
          {code === locales.current && <Icon name="check" size={16} />}
        </button>
      ))}
    </div>
  )
}

/**
 * The Page tab's Translations card: the open document in each other language, and add, link or unlink. On an archive
 * page it is the term's, whose translations the language switcher follows from archive to archive.
 */
export function TranslationsCard({ onTermsChanged }: { onTermsChanged?: () => void | Promise<void> } = {}) {
  const { doc, session } = useEditor()
  const locales = doc.catalog.value?.locales
  const ref = doc.ref.value
  const slug = doc.savedSlug.value
  const query = locales && locales.list.length > 1 ? translationQuery(ref, slug) : null
  if (!query) return null
  if ('taxonomy' in query) {
    const term = doc.terms.value[query.taxonomy]?.find((item) => item.slug === query.slug)
    return (
      <Translations
        key={`${query.taxonomy}|${query.slug}`}
        query={query}
        noun="term"
        title={term?.title ?? query.slug}
        onChanged={onTermsChanged}
        onCreated={onTermsChanged}
      />
    )
  }
  return (
    <Translations
      key={`${query.type}|${query.slug ?? ''}`}
      query={query}
      noun="page"
      title={doc.page.value?.title ?? ''}
      fixed={ref.kind !== 'entry' || slug === 'index' || slug === '404'}
      // Adding or linking writes this page too, so the editor must hold what is saved.
      blocked={doc.dirty.value ? 'Save this page first: adding or linking a translation also writes it.' : undefined}
      onChanged={() => session.load()}
      onCreated={(path) => path && session.requestLeave(path)}
    />
  )
}

/**
 * A document's or a term's translations: each other language with its translation (a link to open it), or a way to add
 * one or link one that exists, and unlinking. Pages and terms share it, so they work the same way.
 */
export function Translations({
  query,
  noun,
  title,
  fixed = false,
  blocked,
  onChanged,
  onCreated,
}: {
  query: TranslationQuery
  noun: 'page' | 'term'
  /** The title a new translation starts with. */
  title: string
  /** The home page, the 404 page and singles keep their file: no slug to choose, nothing to link or unlink. */
  fixed?: boolean
  /** Why adding, linking and unlinking wait, when they do. */
  blocked?: string
  /** After a link or unlink. Default: the card reads the languages again. */
  onChanged?: (info: TranslationsInfo | null) => void | Promise<void>
  /** After a translation is added, with its address (null: a term without archive pages). Default: the card reads again. */
  onCreated?: (path: string | null, info: TranslationsInfo | null) => void
}) {
  const { ui, session } = useEditor()
  const [info, setInfo] = useState<TranslationsInfo | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const slug = query.slug ?? ''
  const key = `${currentLocale() ?? ''}|${'taxonomy' in query ? `~${query.taxonomy}` : query.type}|${slug}`

  async function reload(): Promise<TranslationsInfo | null> {
    const result = await getTranslations(query)
    const next = result.ok ? result.value : null
    setInfo(next)
    return next
  }

  useEffect(() => {
    let live = true
    void getTranslations(query).then((result) => {
      if (live) setInfo(result.ok ? result.value : null)
    })
    return () => {
      live = false
    }
  }, [key])

  if (!info) return null
  const others = info.locales.filter((row) => !row.current)
  const linkable = !fixed
  const locked = busy || blocked !== undefined

  /** Run a change, then tell the owner, or read the languages again. */
  async function act(run: () => Promise<{ ok: boolean; message?: string }>, failure: string, after?: () => void | Promise<void>) {
    setBusy(true)
    const result = await run()
    setBusy(false)
    if (!result.ok) {
      ui.toasts.error(failure, { lines: [result.message ?? ''] })
      return
    }
    if (after) await after()
    else await reload()
  }

  return (
    <div class="bm-stack bm-stack-tight" data-translations={noun}>
      <p class="bm-group">Translations</p>
      {blocked && <p class="bm-hint">{blocked}</p>}
      <ul class="bm-translations">
        {others.map((row) => (
          <li key={row.locale} class="bm-translation" data-locale={row.locale}>
            <span class="bm-translation-lang" title={languageName(row.locale)}>
              {row.locale.toUpperCase()}
            </span>
            {row.linked ? (
              <>
                {row.path ? (
                  <button type="button" class="bm-translation-open" onClick={() => session.requestLeave(row.path)}>
                    {row.title ?? row.slug}
                  </button>
                ) : (
                  <span class="bm-translation-open">{row.title ?? row.slug}</span>
                )}
                {row.draft && <span class="bm-chip bm-chip-amber">Draft</span>}
                {linkable && row.slug !== null && (
                  <button
                    type="button"
                    class="bm-tertiary bm-translation-unlink"
                    disabled={locked}
                    aria-label={`Unlink ${row.title ?? row.slug} (${languageName(row.locale)})`}
                    title={`Unlink: this ${noun} and ${row.title ?? row.slug} stop being translations of each other`}
                    onClick={() =>
                      void act(
                        () => unlinkTranslation({ ...query, slug: row.slug ?? '', locale: row.locale }),
                        `Could not unlink ${row.title ?? row.slug}.`,
                        onChanged ? async () => onChanged(await reload()) : undefined,
                      )
                    }
                  >
                    <Icon name="unlink" size={14} />
                    Unlink
                  </button>
                )}
              </>
            ) : adding === row.locale ? (
              <AddTranslation
                locale={row.locale}
                noun={noun}
                title={title}
                slug={slug}
                fixed={fixed}
                onCancel={() => setAdding(null)}
                onCreate={(input) =>
                  void act(
                    async () => {
                      const result = await createTranslation({ ...query, locale: row.locale, ...input })
                      if (result.ok) {
                        setAdding(null)
                        const next = await reload()
                        if (onCreated) onCreated(result.value.path, next)
                      }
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
                <button type="button" class="bm-tertiary" disabled={locked} onClick={() => setAdding(row.locale)}>
                  Add translation
                </button>
                {linkable && (info.candidates[row.locale]?.length ?? 0) > 0 && (
                  <select
                    aria-label={`Link to a ${noun} in ${languageName(row.locale)}`}
                    disabled={locked}
                    value=""
                    onChange={(event) => {
                      const other = event.currentTarget.value
                      if (other === '') return
                      void act(
                        () => linkTranslation({ ...query, slug, locale: row.locale, other }),
                        `Could not link the ${noun}s.`,
                        onChanged ? async () => onChanged(await reload()) : undefined,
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
    </div>
  )
}

function AddTranslation({
  locale,
  noun,
  title: start,
  slug: sourceSlug,
  fixed,
  onCancel,
  onCreate,
}: {
  locale: string
  noun: 'page' | 'term'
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
        {noun === 'term'
          ? `A copy of this term in ${languageName(locale)}, at the top level: set its parent there if it has one.`
          : `A copy of this page in ${languageName(locale)}, as a draft at ${localeHref(fixed ? '/' : `/${slug}`, locale)}. Translate it, then publish it.`}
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
          {noun === 'term' ? 'Create term' : 'Create draft'}
        </button>
        <button type="button" class="bm-tertiary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

/**
 * Where a document or a term is translated, in a list: a chip per language it has a translation in, its title on hover, and the languages it
 * has none in named as such. With one other language, untranslated reads "None".
 */
export function TranslationCell({
  translations,
  others,
}: {
  translations: Record<string, string | null> | undefined
  others: readonly string[]
}) {
  const linked = others.filter((code) => (translations?.[code] ?? null) !== null)
  const missing = others.filter((code) => !linked.includes(code))
  if (linked.length === 0 && others.length === 1) {
    const [code = ''] = others
    return (
      <span class="bm-chip bm-chip-grey" data-locale={code} title={`${languageName(code)}: not translated`}>
        None
      </span>
    )
  }
  return (
    <ul class="bm-term-langs">
      {linked.map((code) => (
        <li
          key={code}
          class="bm-chip bm-chip-green"
          data-locale={code}
          data-linked=""
          title={`${languageName(code)}: ${translations?.[code]}`}
        >
          {code.toUpperCase()}
          <span class="bm-visually-hidden">: {translations?.[code]}</span>
        </li>
      ))}
      {missing.map((code) => (
        <li key={code} class="bm-chip bm-chip-grey" data-locale={code} title={`${languageName(code)}: not translated`}>
          {code.toUpperCase()}: none
        </li>
      ))}
    </ul>
  )
}
