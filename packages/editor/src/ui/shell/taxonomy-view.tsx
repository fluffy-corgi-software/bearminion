import { useEffect, useRef, useState } from 'preact/hooks'
import type { ContentTypeInfo, TaxonomyInfo, TermInfo, TermInUse } from '../../api-types.js'
import { suggestPageSlug } from '../../draft.js'
import { publicPath } from '../../public-path.js'
import { NEW_TERM, taxonomyView } from '../../shell.js'
import {
  type ArchiveSeoFields,
  archiveSeo,
  parentChoices,
  type TermDeletePlan,
  termArchivePath,
  termDeletePlan,
  termTree,
  usageLabel,
} from '../../terms-ui.js'
import { createTerm, deleteTerm, getArchiveTemplate, getTerms, renameTerm, saveTerm } from '../api-client.js'
import { ConfirmDialog, NoticeDialog } from '../dialogs/dialog.js'
import type { PageDraft } from '../../draft.js'
import { SeoDialog } from '../dialogs/seo-dialog.js'
import { Field } from '../forms/fields.js'
import { SeoCard } from '../forms/seo-card.js'
import { Icon } from '../icons.js'
import { ScrollLock } from '../scroll-lock.js'
import { text } from '../shared.js'
import { useEditor } from '../state/editor.js'
import { TranslationCell, Translations } from './languages.js'

/** What the delete or re-key of a term was refused for, as the dialog shows it. */
interface Refusal {
  /** The dialog's title: what could not be done to which term. */
  heading: string
  title: string
  message: string
  usedBy: TermInUse['usedBy']
  count: number
  pendingNotCounted: boolean
}

/** The type label of `id` for the "used by" list, or the id when the type is not known. */
function typeLabel(taxonomy: TaxonomyInfo, id: string): string {
  return taxonomy.types.find((item) => item.type === id)?.label ?? (id === 'pages' ? 'Pages' : id)
}

/** Where the terms of a taxonomy are used, in one line: "Blog (required, one term, archive /category/…) · Pages". */
function bindingsLine(taxonomy: TaxonomyInfo, types: readonly ContentTypeInfo[]): string {
  if (taxonomy.types.length === 0) return 'No content type uses it yet.'
  return taxonomy.types
    .map((item) => {
      const listing = types.find((type) => type.id === item.type)?.listing
      const notes = [
        item.required ? 'required' : null,
        item.multiple ? 'several terms' : 'one term',
        item.archive && listing ? `archive /${listing.slug}/${item.archive}/…` : null,
      ]
      return `${item.label} (${notes.filter((note) => note !== null).join(', ')})`
    })
    .join(' · ')
}

/**
 * A taxonomy's terms as a full-screen list: the tree of terms with how many entries use each, and New, Edit and Delete.
 * A term in use is never deleted or re-keyed: the refusal names the entries, so they can be moved to another term first.
 * With `term` (a slug, or `NEW_TERM`) it is that term's screen instead, like a settings screen.
 */
export function TaxonomyView({ id, term: open = null }: { id: string; term?: string | null }) {
  const { doc, ui, session } = useEditor()
  const taxonomy = doc.taxonomies.value.find((item) => item.id === id)
  const terms = doc.terms.value[id] ?? []
  const [pendingNotCounted, setPendingNotCounted] = useState(false)
  const [deleting, setDeleting] = useState<TermInfo | null>(null)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  const [saves, setSaves] = useState(0)
  /** Slugs ticked in the list, and the bulk delete waiting for its confirmation. */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [bulk, setBulk] = useState<TermDeletePlan | null>(null)
  // The terms in the document were read with the site; reading them again on opening also tells
  // whether open pull requests were left out of the counts, so the note shows at once.
  useEffect(() => {
    if (taxonomy) void refresh()
  }, [id])
  if (!taxonomy) return <p class="bm-note">This taxonomy is not in the site's content model.</p>
  const keysShown = taxonomy.types.some((item) => item.archive !== null)
  const editing = open === null ? null : open === NEW_TERM ? 'new' : (terms.find((item) => item.slug === open) ?? null)
  /**
   * A term with an archive page is edited there: its cards are on the page's Page tab. One without, and a new term, on a
   * screen of its own.
   */
  const edit = (slug: string, list: readonly TermInfo[] = terms) => {
    const archive =
      keysShown && slug !== NEW_TERM
        ? termArchivePath(doc.types.value, id, list, slug, list.find((term) => term.slug === slug)?.parent)
        : null
    if (archive) {
      // The view is kept for the next load: the archive opens on the page, not under this list.
      ui.openView('canvas')
      session.requestLeave(publicPath(archive))
    } else ui.openView(taxonomyView(id, slug))
  }
  const back = () => ui.openView(taxonomyView(id))
  const tree = termTree(terms)
  const locales = doc.catalog.value?.locales
  // The other languages, each a column chip: is the term translated there.
  const others = locales && locales.list.length > 1 ? locales.list.filter((code) => code !== locales.current) : []
  const bySlug = new Map(terms.map((term) => [term.slug, term] as const))

  /** Reads the terms again; gives them back, or undefined when they could not be read. */
  async function refresh(): Promise<TermInfo[] | undefined> {
    const listed = await getTerms(id)
    if (!listed.ok) {
      ui.toasts.error(`Could not load the terms of ${taxonomy?.label ?? id}.`, { lines: [listed.message] })
      return undefined
    }
    doc.terms.value = { ...doc.terms.peek(), [id]: listed.value.terms }
    setPendingNotCounted(listed.value.pendingNotCounted === true)
    return listed.value.terms
  }

  function refused(term: TermInfo, result: { message: string; body?: Record<string, unknown> }) {
    const body = (result.body ?? {}) as Partial<TermInUse> & { children?: string[]; operation?: string }
    const count = body.count ?? 0
    // The API names the slug; the editor names the term, and says how to get it free.
    const message =
      body.children && body.children.length > 0
        ? `${term.title} has terms under it. Move or delete them first.`
        : count > 0 && body.operation === 'move'
          ? `${term.title} cannot move to another parent: ${count === 1 ? '1 entry is' : `${count} entries are`} filed under it or a term below it, and their archive addresses would change. Choose another term for ${count === 1 ? 'it' : 'them'} first.`
          : count > 0
            ? `${term.title} is used by ${count === 1 ? '1 entry' : `${count} entries`}. Choose another term for ${count === 1 ? 'it' : 'them'} first.`
            : result.message
    // What was refused: the API says for a term in use; a term with terms under it is refused on delete only.
    const heading =
      body.operation === 'move'
        ? `Can't move ${term.title}`
        : body.operation === 'rename'
          ? `Can't change the slug of ${term.title}`
          : body.children && body.children.length > 0
            ? `Can't delete ${term.title}`
            : count > 0
              ? `${term.title} is in use`
              : `Can't change ${term.title}`
    setRefusal({
      heading,
      title: term.title,
      message,
      usedBy: body.usedBy ?? [],
      count: body.count ?? 0,
      pendingNotCounted: body.pendingNotCounted === true,
    })
  }

  async function remove(term: TermInfo) {
    setDeleting(null)
    const result = await deleteTerm(id, term.slug)
    if (!result.ok) {
      if (result.status === 409) refused(term, result)
      else ui.toasts.error(`Could not delete ${term.title}.`, { lines: [result.message] })
      return
    }
    ui.toasts.info(`Deleted ${term.title}.`)
    await refresh()
  }

  /** From the latest selection, not the one this render saw: two quick ticks both count. */
  function toggle(slug: string) {
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(slug)) next.delete(slug)
      else next.add(slug)
      return next
    })
  }

  /** Deletes the plan's terms one by one, children first; what the server still refuses is listed in one toast. */
  async function removeAll(plan: TermDeletePlan) {
    setBulk(null)
    const failed: string[] = []
    for (const term of plan.delete) {
      const result = await deleteTerm(id, term.slug)
      if (!result.ok) failed.push(`${term.title}: ${result.message}`)
    }
    setSelected(new Set())
    const done = plan.delete.length - failed.length
    if (done > 0) ui.toasts.info(done === 1 ? 'Deleted 1 term.' : `Deleted ${done} terms.`)
    if (failed.length > 0)
      ui.toasts.error(failed.length === 1 ? 'Could not delete one term.' : `Could not delete ${failed.length} terms.`, { lines: failed })
    await refresh()
  }

  if (open !== null) {
    if (editing === null) {
      return (
        <div class="bm-screen">
          <p class="bm-note">{terms.length === 0 ? 'Loading the term.' : `${taxonomy.label} has no term "${open}".`}</p>
          <button type="button" class="bm-tertiary" onClick={back}>
            Back to {taxonomy.label}
          </button>
        </div>
      )
    }
    return (
      <>
        <TermCards
          frame="screen"
          key={`${open}:${saves}`}
          taxonomy={taxonomy}
          terms={terms}
          term={editing === 'new' ? null : editing}
          keysShown={keysShown}
          translated={(doc.catalog.value?.locales?.list.length ?? 0) > 1}
          onBack={back}
          onTranslated={async () => {
            await refresh()
          }}
          onSaved={async (message, slug) => {
            ui.toasts.info(message)
            const listed = await refresh()
            // A fresh screen from the saved term, so it opens clean; a new term with an archive opens there.
            setSaves((count) => count + 1)
            edit(slug, listed ?? terms)
          }}
          onRefused={refused}
        />
        {refusal && <RefusalDialog taxonomy={taxonomy} refusal={refusal} onClose={() => setRefusal(null)} />}
      </>
    )
  }

  return (
    <div class="bm-listing" data-taxonomy={id}>
      <header class="bm-listing-head">
        <div class="bm-listing-heading">
          <div class="bm-listing-title-row">
            <h1 class="bm-screen-title">{taxonomy.label}</h1>
            {keysShown ? (
              <span class="bm-chip bm-chip-green" data-archives="on" title="Each term has a page listing its entries">
                Archive pages
              </span>
            ) : (
              <span
                class="bm-chip bm-chip-grey"
                data-archives="off"
                title="Terms have no pages of their own. A content type's `archive` option in the content model gives them one."
              >
                No archive pages
              </span>
            )}
            <button type="button" class="bm-primary bm-listing-new" aria-label="New term" onClick={() => edit(NEW_TERM)}>
              <Icon name="plus" size={16} />
              New
            </button>
          </div>
          <p class="bm-screen-file">content/taxonomies/{id}/</p>
          <p class="bm-hint">{bindingsLine(taxonomy, doc.types.value)}</p>
        </div>
      </header>
      {pendingNotCounted && (
        <p class="bm-note" data-pending-note>
          Edits waiting in open pull requests are not counted below.
        </p>
      )}
      {selected.size > 0 && (
        <div class="bm-bulk" role="region" aria-label="Selection">
          <span>{selected.size} selected</span>
          <button type="button" class="bm-bulk-clear" onClick={() => setSelected(new Set())}>
            Clear
          </button>
          <button type="button" class="bm-bulk-delete" onClick={() => setBulk(termDeletePlan(terms, selected))}>
            <Icon name="trash" size={14} />
            Delete
          </button>
        </div>
      )}
      <div class="bm-table-wrap">
        <table class={others.length > 0 ? 'bm-table bm-table-langs' : 'bm-table'} aria-label={taxonomy.label}>
          <colgroup>
            <col class="bm-col-check" />
            <col class="bm-col-title" />
            {keysShown && <col />}
            {taxonomy.hierarchical && <col class="bm-col-parent" />}
            <col class="bm-col-used" />
            {keysShown && <col class="bm-col-seo" />}
            {others.length > 0 && <col class="bm-col-translations" />}
          </colgroup>
          <thead>
            <tr class="bm-tr bm-thead">
              <th scope="col" class="bm-td bm-td-check">
                <input
                  type="checkbox"
                  aria-label={`Select every term in ${taxonomy.label}`}
                  checked={terms.length > 0 && terms.every((term) => selected.has(term.slug))}
                  disabled={terms.length === 0}
                  onChange={() =>
                    setSelected(terms.every((term) => selected.has(term.slug)) ? new Set() : new Set(terms.map((term) => term.slug)))
                  }
                />
              </th>
              <th scope="col" class="bm-td">
                <span class="bm-th">Term</span>
              </th>
              {keysShown && (
                <th scope="col" class="bm-td">
                  <span class="bm-th">Slug</span>
                </th>
              )}
              {taxonomy.hierarchical && (
                <th scope="col" class="bm-td">
                  <span class="bm-th">Parent</span>
                </th>
              )}
              <th scope="col" class="bm-td">
                <span class="bm-th">Used</span>
              </th>
              {keysShown && (
                <th scope="col" class="bm-td">
                  <span class="bm-th">SEO</span>
                </th>
              )}
              {others.length > 0 && (
                <th scope="col" class="bm-td">
                  <span class="bm-th">Translations</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {tree.length === 0 && (
              <tr class="bm-tr">
                <td
                  class="bm-td bm-table-empty"
                  colSpan={3 + (keysShown ? 2 : 0) + (taxonomy.hierarchical ? 1 : 0) + (others.length > 0 ? 1 : 0)}
                >
                  No terms yet. Add the first with New.
                </td>
              </tr>
            )}
            {tree.map((option) => {
              const term = bySlug.get(option.slug)
              if (!term) return null
              const parent = term.parent === undefined ? undefined : bySlug.get(term.parent)
              const archive = keysShown ? termArchivePath(doc.types.value, id, terms, term.slug, term.parent) : null
              return (
                <tr key={term.slug} class={selected.has(term.slug) ? 'bm-tr bm-tr-on' : 'bm-tr'} data-term={term.slug}>
                  <td class="bm-td bm-td-check">
                    <input
                      type="checkbox"
                      aria-label={`Select ${term.title}`}
                      checked={selected.has(term.slug)}
                      onChange={() => toggle(term.slug)}
                    />
                  </td>
                  <td class="bm-td bm-td-title" style={`padding-inline-start:${0.75 + option.depth * 1.25}rem`}>
                    <span class="bm-row-title-line">
                      <button type="button" class="bm-row-title" onClick={() => edit(term.slug)}>
                        {option.depth > 0 && <span aria-hidden="true">— </span>}
                        {term.title}
                      </button>
                    </span>
                    <span class="bm-row-actions">
                      <button type="button" onClick={() => edit(term.slug)}>
                        Edit
                      </button>
                      {archive && (
                        <>
                          <span aria-hidden="true">|</span>
                          <a href={publicPath(archive)} target="_blank" rel="noopener">
                            View
                          </a>
                        </>
                      )}
                      <span aria-hidden="true">|</span>
                      <button type="button" class="bm-row-delete" onClick={() => setDeleting(term)}>
                        Delete
                      </button>
                    </span>
                  </td>
                  {keysShown && <td class="bm-td bm-td-slug bm-mono-muted">{term.slug}</td>}
                  {taxonomy.hierarchical && (
                    <td class="bm-td">{parent?.title ?? (term.parent ? <span class="bm-mono-muted">{term.parent}</span> : '—')}</td>
                  )}
                  <td class="bm-td">{usageLabel(term.used ?? 0)}</td>
                  {keysShown && (
                    <td class="bm-td" data-term-seo-state={term.seo ? 'custom' : 'auto'}>
                      <span class="bm-term-seo">
                        {term.seo ? (
                          <span class="bm-chip bm-chip-green" title="The term's own SEO, set on its screen">
                            Custom
                          </span>
                        ) : (
                          <span class="bm-chip bm-chip-grey" title="From the term's title and description">
                            Auto
                          </span>
                        )}
                        {term.seo?.noindex && <span class="bm-mono-muted">noindex</span>}
                      </span>
                    </td>
                  )}
                  {others.length > 0 && (
                    <td class="bm-td" data-term-translations>
                      <TranslationCell translations={term.translations} others={others} />
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {deleting && (
        <div
          onKeyDown={(event) => {
            if (event.key === 'Escape') setDeleting(null)
          }}
        >
          <ScrollLock />
          <ConfirmDialog
            label="Delete term"
            body={
              <>
                Delete <strong>{deleting.title}</strong> from {taxonomy.label}?
              </>
            }
            note="The file is removed now, not on the next save. A term that entries use is not deleted."
            tone="danger"
            icon="trash"
            confirmLabel="Delete"
            danger
            onConfirm={() => void remove(deleting)}
            onCancel={() => setDeleting(null)}
          />
        </div>
      )}
      {bulk && (
        <div
          onKeyDown={(event) => {
            if (event.key === 'Escape') setBulk(null)
          }}
        >
          <ScrollLock />
          {bulk.delete.length === 0 ? (
            <NoticeDialog
              label="Nothing to delete"
              tone="warn"
              icon="alert"
              body="None of the selected terms can be deleted now:"
              extra={<KeptList keep={bulk.keep} />}
              onClose={() => setBulk(null)}
            />
          ) : (
            <ConfirmDialog
              label={bulk.delete.length === 1 ? 'Delete term' : `Delete ${bulk.delete.length} terms`}
              body={
                <span data-term-bulk>
                  Delete {bulk.delete.map((term) => term.title).join(', ')} from {taxonomy.label}?
                </span>
              }
              note={
                bulk.keep.length > 0
                  ? `${keptLine(bulk.keep)} The files are removed now, not on the next save.`
                  : 'The files are removed now, not on the next save.'
              }
              tone="danger"
              icon="trash"
              confirmLabel="Delete"
              danger
              onConfirm={() => void removeAll(bulk)}
              onCancel={() => setBulk(null)}
            />
          )}
        </div>
      )}
      {refusal && <RefusalDialog taxonomy={taxonomy} refusal={refusal} onClose={() => setRefusal(null)} />}
    </div>
  )
}

/** The selected terms a bulk delete leaves, as a sentence for the confirmation. */
function keptLine(keep: TermDeletePlan['keep']): string {
  return `Kept: ${keep.map(({ term, reason }) => `${term.title} (${reason})`).join(', ')}.`
}

/** The selected terms a bulk delete leaves, each with why: used by entries, or a term under it stays. */
function KeptList({ keep }: { keep: TermDeletePlan['keep'] }) {
  return (
    <ul class="bm-term-uses">
      {keep.map(({ term, reason }) => (
        <li key={term.slug}>
          {term.title} <span class="bm-mono-muted">{reason}</span>
        </li>
      ))}
    </ul>
  )
}

/** The SEO a term stores, or none when every field is still its default: the archive then uses the term's words. */
function storedSeo(seo: Record<string, unknown>, title: string): Record<string, unknown> | undefined {
  const set =
    text(seo.title) !== '' ||
    text(seo.description) !== '' ||
    seo.noindex === true ||
    seo.nofollow === true ||
    text(seo.canonical) !== '' ||
    text(seo.ogImage) !== '' ||
    (Array.isArray(seo.jsonLd) && seo.jsonLd.length > 0)
  if (!set) return undefined
  // The title falls back to the term's, as the archive does.
  return {
    ...seo,
    title: text(seo.title) || title,
    description: text(seo.description),
    noindex: seo.noindex === true,
    nofollow: seo.nofollow === true,
  }
}

/**
 * New term and Edit term, as a full screen like the site settings: the term, its translations, and with archive pages
 * every SEO setting a page has. The slug is made from the title until it is typed by hand, and a title change never
 * changes it afterwards. Without archive pages the slug and SEO never show: the slug only ties entries to the term.
 */
/**
 * A term's cards (its fields, Translations and SEO), saved with the editor's Save: as a screen of their own, or on the
 * Page tab of the term's archive page, above the archive template.
 */
export function TermCards({
  frame,
  taxonomy,
  terms,
  term,
  keysShown,
  translated,
  templateSeo,
  onBack,
  onTranslated,
  onSaved,
  onRefused,
}: {
  /** `screen`: a full screen with a back button and a title; `panel`: the cards alone, on an archive's Page tab. */
  frame: 'screen' | 'panel'
  taxonomy: TaxonomyInfo
  terms: readonly TermInfo[]
  term: TermInfo | null
  keysShown: boolean
  /** The site has more than one language: the term's translations pair its archives across them. */
  translated: boolean
  /** The archive template's SEO, when the caller has it (the archive page edits it): read from the site otherwise. */
  templateSeo?: ArchiveSeoFields
  onBack: () => void
  /** A translation was added, linked or unlinked: the list reads the terms again. */
  onTranslated: () => void | Promise<void>
  /** Saved: the message for the toast and the term's slug, which a new term now has. */
  onSaved: (message: string, slug: string) => void | Promise<void>
  onRefused: (term: TermInfo, result: { message: string; body?: Record<string, unknown> }) => void
}) {
  const { doc, ui } = useEditor()
  const taken = new Set(terms.map((item) => item.slug))
  const [title, setTitle] = useState(term?.title ?? '')
  const [slug, setSlug] = useState(term?.slug ?? '')
  const [slugTyped, setSlugTyped] = useState(term !== null)
  const [description, setDescription] = useState(term?.description ?? '')
  const [parent, setParent] = useState(term?.parent ?? '')
  const [seo, setSeo] = useState<Record<string, unknown>>(() => ({ ...term?.seo }))
  const [editingSeo, setEditingSeo] = useState(false)
  // Changed by the Translations card, which writes it at once: a save then keeps what the card wrote.
  const [translation, setTranslation] = useState(term?.translation)
  // Linked or unlinked elsewhere (the Translations card under an archive's sections): a save keeps what is stored.
  useEffect(() => setTranslation(term?.translation), [term?.translation])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  /** Where to go once Discard is confirmed: back to the list, or the view picked in the nav. */
  const [leaving, setLeaving] = useState<(() => void) | null>(null)
  const parents = taxonomy.hierarchical ? parentChoices(terms, term?.slug ?? null) : []
  const site = doc.site.value
  // The template's shared SEO, for a preview of what the archive is built with.
  const [storedTemplate, setStoredTemplate] = useState<ArchiveSeoFields | undefined>(undefined)
  useEffect(() => {
    if (!keysShown || templateSeo) return
    void getArchiveTemplate(taxonomy.id).then((result) => {
      if (result.ok) setStoredTemplate(result.value.seo as unknown as ArchiveSeoFields)
    })
  }, [taxonomy.id, keysShown, templateSeo === undefined])
  const bindingNoindex = taxonomy.types.some((binding) => binding.archive !== null && binding.noindex)
  const address = termArchivePath(doc.types.value, taxonomy.id, terms, slug || 'new-term', parent || undefined)

  const fields = {
    title: title.trim(),
    ...(description.trim() === '' ? {} : { description: description.trim() }),
    ...(taxonomy.hierarchical && parent !== '' ? { parent } : {}),
  }
  const kept = storedSeo(seo, fields.title) as TermInfo['seo']
  // What a save would write, against what the screen opened with: leaving with a difference asks first.
  const snapshot = JSON.stringify([fields, slug, keysShown ? kept : null])
  const [opened] = useState(snapshot)
  const changed = snapshot !== opened
  const ready = !busy && title.trim() !== '' && slug !== ''

  /** Saved: the screen is clean, so the view change that follows does not ask. */
  async function done(message: string, saved: string) {
    ui.screenSave.value = null
    await onSaved(message, saved)
  }

  function failed(message: string) {
    setError(message)
    ui.toasts.error(`Could not save ${fields.title || 'the term'}.`, { lines: [message] })
  }

  // The top bar's Save and ⌘S save this screen; the nav asks before leaving it with changes.
  const submitRef = useRef(submit)
  submitRef.current = submit
  useEffect(() => {
    ui.screenSave.value = {
      dirty: changed,
      save: () => submitRef.current(),
      confirmLeave: (go) => setLeaving(() => go),
    }
  }, [changed])
  useEffect(
    () => () => {
      ui.screenSave.value = null
    },
    [],
  )

  async function submit() {
    if (!ready) {
      if (!busy) failed(title.trim() === '' ? 'A term needs a title.' : 'A term needs a slug.')
      return
    }
    setError('')
    setBusy(true)
    const withSeo = keysShown && kept ? { ...fields, seo: kept } : fields
    if (term === null) {
      const created = await createTerm(taxonomy.id, { slug, ...withSeo })
      setBusy(false)
      if (created.ok) await done(`Added ${fields.title}.`, slug)
      else failed(created.message)
      return
    }
    // The stored term keeps what this screen does not show: SEO without archive pages, the key on a one-language site.
    // `used` and `translations` are what the list reads about the term, not part of its file.
    const {
      used: _used,
      translations: _translations,
      description: _description,
      parent: _parent,
      translation: _translation,
      ...rest
    } = term
    if (keysShown) delete rest.seo
    const saved = await saveTerm(taxonomy.id, { ...rest, ...withSeo, ...(translation === undefined ? {} : { translation }) })
    if (!saved.ok) {
      setBusy(false)
      if (saved.status === 409) onRefused({ ...term, ...fields }, saved)
      else failed(saved.message)
      return
    }
    if (slug !== term.slug) {
      const renamed = await renameTerm(taxonomy.id, term.slug, slug)
      setBusy(false)
      if (!renamed.ok) {
        if (renamed.status === 409) onRefused({ ...term, ...fields }, renamed)
        else failed(renamed.message)
        return
      }
    }
    setBusy(false)
    await done(`Saved ${fields.title}.`, slug)
  }

  const label = term ? `Edit term · ${term.title}` : `New term in ${taxonomy.label}`
  const screen = frame === 'screen'
  return (
    <div
      class={screen ? 'bm-screen' : 'bm-stack'}
      role="region"
      aria-label={label}
      data-term-screen={term?.slug ?? 'new'}
      data-term-frame={frame}
    >
      {screen && (
        <header class="bm-screen-head">
          <button type="button" class="bm-tertiary bm-screen-back" onClick={() => (changed ? setLeaving(() => onBack) : onBack())}>
            <Icon name="chevron-left" size={14} />
            {taxonomy.label}
          </button>
          <h1 class="bm-screen-title">{term ? term.title : 'New term'}</h1>
          <p class="bm-screen-file">
            content/taxonomies/{taxonomy.id}/{slug || '…'}.json
          </p>
        </header>
      )}
      <div class={screen ? 'bm-screen-cards' : 'bm-stack'}>
        <div class="bm-stack">
          <div class="bm-stack" data-term-fields>
            <p class="bm-group">{screen ? 'Term' : `Archive · ${term?.title ?? ''}`}</p>
            <Field
              label="Title"
              value={title}
              onChange={(value) => {
                setTitle(value)
                if (!slugTyped) setSlug(suggestPageSlug(value, taken))
              }}
            />
            {keysShown && (
              <Field
                label="Slug"
                value={slug}
                mono
                hint={
                  term
                    ? 'The address of the archive page. Entries store it, so it cannot change while entries use the term.'
                    : 'The address of the archive page. Made from the title until you change it, and the title never changes it afterwards.'
                }
                onChange={(value) => {
                  setSlug(value)
                  setSlugTyped(true)
                }}
              />
            )}
            <Field label="Description" value={description} multiline onChange={setDescription} />
            {taxonomy.hierarchical && (
              <label class="bm-label">
                Parent
                <select value={parent} onChange={(event) => setParent(event.currentTarget.value)}>
                  <option value="">None (top level)</option>
                  {termTree(parents).map((option) => (
                    <option key={option.slug} value={option.slug}>
                      {'— '.repeat(option.depth)}
                      {option.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {/* On an archive's Page tab the translations are under the sections, as on every page. */}
          {screen &&
            translated &&
            (term ? (
              <Translations
                query={{ taxonomy: taxonomy.id, slug: term.slug }}
                noun="term"
                title={term.title}
                onChanged={async (info) => {
                  setTranslation(info?.key ?? undefined)
                  await onTranslated()
                }}
                onCreated={async (_path, info) => {
                  setTranslation(info?.key ?? undefined)
                  await onTranslated()
                }}
              />
            ) : (
              <div class="bm-stack">
                <p class="bm-group">Translations</p>
                <p class="bm-hint">Add the term first, then its translations: they show here once it is saved.</p>
              </div>
            ))}
          {keysShown && (
            <div class="bm-stack" data-term-seo>
              <p class="bm-group">SEO</p>
              <SeoCard
                page={
                  {
                    title: title.trim() || 'New term',
                    slug,
                    // As the build makes it: the template's shared SEO, the term's words, then the term's own SEO.
                    seo: archiveSeo(
                      templateSeo ?? storedTemplate,
                      {
                        title: title.trim() || 'New term',
                        ...(description.trim() === '' ? {} : { description: description.trim() }),
                        ...(kept ? { seo: kept as Partial<ArchiveSeoFields> } : {}),
                      },
                      bindingNoindex,
                    ),
                  } as unknown as PageDraft
                }
                siteName={text(site?.name)}
                siteUrl={text(site?.url)}
                siteOgImage={text((site?.seo as Record<string, unknown> | undefined)?.ogImage)}
                system={false}
                address={address ?? undefined}
                note="What the archive is built with. Edit SEO sets the term's own, which wins over the shared archive SEO."
                onEdit={() => setEditingSeo(true)}
              />
            </div>
          )}
          {error && <p class="bm-error">{error}</p>}
        </div>
      </div>
      {editingSeo && (
        <div
          onKeyDown={(event) => {
            if (event.key === 'Escape') setEditingSeo(false)
          }}
        >
          <ScrollLock />
          <SeoDialog
            page={{ title: title.trim() || 'New term', slug, seo } as unknown as PageDraft}
            siteName={text(site?.name)}
            siteUrl={text(site?.url)}
            system={false}
            images={doc.images.value}
            issues={[]}
            address={address ?? undefined}
            sub="Applied to the term. Nothing is written until you Save."
            descriptionHint="Empty: the term's description."
            onUploaded={doc.addImage}
            onDeleted={doc.dropImage}
            onApply={(next) => {
              setSeo(next)
              setEditingSeo(false)
            }}
            onClose={() => setEditingSeo(false)}
          />
        </div>
      )}
      {leaving && (
        <div
          onKeyDown={(event) => {
            if (event.key === 'Escape') setLeaving(null)
          }}
        >
          <ScrollLock />
          <ConfirmDialog
            label="Discard changes"
            body={<>Leave {term ? <strong>{term.title}</strong> : 'the new term'} without saving?</>}
            note="What you changed here is dropped. Translations added or linked above are saved already."
            tone="danger"
            icon="trash"
            confirmLabel="Discard"
            danger
            onConfirm={() => {
              const go = leaving
              ui.screenSave.value = null
              setLeaving(null)
              go()
            }}
            onCancel={() => setLeaving(null)}
          />
        </div>
      )}
    </div>
  )
}

/** Why a term was not deleted or re-keyed, with the entries that use it. */
function RefusalDialog({ taxonomy, refusal, onClose }: { taxonomy: TaxonomyInfo; refusal: Refusal; onClose: () => void }) {
  const more = refusal.count - refusal.usedBy.length
  return (
    <div
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <ScrollLock />
      <NoticeDialog
        label={refusal.heading}
        tone="warn"
        icon="alert"
        body={refusal.message}
        extra={
          refusal.usedBy.length > 0 ? (
            <ul class="bm-term-uses" data-term-refusal>
              {refusal.usedBy.map((use) => (
                <li key={`${use.type}/${use.slug}`}>
                  {use.title} <span class="bm-mono-muted">{typeLabel(taxonomy, use.type)}</span>
                </li>
              ))}
              {more > 0 && <li class="bm-hint">and {more} more</li>}
            </ul>
          ) : (
            <span data-term-refusal />
          )
        }
        note={refusal.pendingNotCounted ? 'Entries in open pull requests were not counted, so there may be more.' : undefined}
        onClose={onClose}
      />
    </div>
  )
}
