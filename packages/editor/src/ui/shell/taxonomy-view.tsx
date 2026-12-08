import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { TaxonomyInfo, TermInfo, TermInUse } from '../../api-types.js'
import { suggestPageSlug } from '../../draft.js'
import { parentChoices, termTree, usageLabel } from '../../terms-ui.js'
import { createTerm, deleteTerm, getTerms, renameTerm, saveTerm } from '../api-client.js'
import { ConfirmDialog, DialogClose } from '../dialogs/dialog.js'
import { Field } from '../forms/fields.js'
import { Icon } from '../icons.js'
import { ScrollLock } from '../scroll-lock.js'
import { useEditor } from '../state/editor.js'

/** What the delete or re-key of a term was refused for, as the dialog shows it. */
interface Refusal {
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
function bindingsLine(taxonomy: TaxonomyInfo): string {
  if (taxonomy.types.length === 0) return 'No content type uses it yet.'
  return taxonomy.types
    .map((item) => {
      const notes = [
        item.required ? 'required' : null,
        item.multiple ? 'several terms' : 'one term',
        item.archive ? `archive /${item.archive}/…` : null,
      ]
      return `${item.label} (${notes.filter((note) => note !== null).join(', ')})`
    })
    .join(' · ')
}

/**
 * A taxonomy's terms as a full-screen list: the tree of terms with how many entries use each, and New, Edit and Delete.
 * A term in use is never deleted or re-keyed: the refusal names the entries, so they can be moved to another term first.
 */
export function TaxonomyView({ id }: { id: string }) {
  const { doc, ui } = useEditor()
  const taxonomy = doc.taxonomies.value.find((item) => item.id === id)
  const terms = doc.terms.value[id] ?? []
  const [pendingNotCounted, setPendingNotCounted] = useState(false)
  const [editing, setEditing] = useState<TermInfo | 'new' | null>(null)
  const [deleting, setDeleting] = useState<TermInfo | null>(null)
  const [refusal, setRefusal] = useState<Refusal | null>(null)
  // The terms in the document were read with the site; reading them again on opening also tells
  // whether open pull requests were left out of the counts, so the note shows at once.
  useEffect(() => {
    if (taxonomy) void refresh()
  }, [id])
  if (!taxonomy) return <p class="bm-note">This taxonomy is not in the site's content model.</p>
  const keysShown = taxonomy.types.some((item) => item.archive !== null)
  const tree = termTree(terms)
  const bySlug = new Map(terms.map((term) => [term.slug, term] as const))

  async function refresh() {
    const listed = await getTerms(id)
    if (!listed.ok) {
      ui.toasts.error(`Could not load the terms of ${taxonomy?.label ?? id}.`, { lines: [listed.message] })
      return
    }
    doc.terms.value = { ...doc.terms.peek(), [id]: listed.value.terms }
    setPendingNotCounted(listed.value.pendingNotCounted === true)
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
    setRefusal({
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

  return (
    <div class="bm-listing" data-taxonomy={id}>
      <header class="bm-listing-head">
        <div class="bm-listing-heading">
          <div class="bm-listing-title-row">
            <h1 class="bm-screen-title">{taxonomy.label}</h1>
            <button type="button" class="bm-primary bm-listing-new" aria-haspopup="dialog" onClick={() => setEditing('new')}>
              <Icon name="plus" size={16} />
              New term
            </button>
          </div>
          <p class="bm-screen-file">content/taxonomies/{id}/</p>
          <p class="bm-hint">{bindingsLine(taxonomy)}</p>
        </div>
      </header>
      {pendingNotCounted && (
        <p class="bm-note" data-pending-note>
          Edits waiting in open pull requests are not counted below.
        </p>
      )}
      <div class="bm-table-wrap">
        <table class="bm-table" aria-label={taxonomy.label}>
          <thead>
            <tr class="bm-tr bm-thead">
              <th scope="col" class="bm-td">
                Term
              </th>
              {keysShown && (
                <th scope="col" class="bm-td">
                  Key
                </th>
              )}
              {taxonomy.hierarchical && (
                <th scope="col" class="bm-td">
                  Parent
                </th>
              )}
              <th scope="col" class="bm-td">
                Used
              </th>
            </tr>
          </thead>
          <tbody>
            {tree.length === 0 && (
              <tr class="bm-tr">
                <td class="bm-td bm-table-empty" colSpan={4}>
                  No terms yet. Add the first with New term.
                </td>
              </tr>
            )}
            {tree.map((option) => {
              const term = bySlug.get(option.slug)
              if (!term) return null
              const parent = term.parent === undefined ? undefined : bySlug.get(term.parent)
              return (
                <tr key={term.slug} class="bm-tr" data-term={term.slug}>
                  <td class="bm-td bm-td-title" style={`padding-inline-start:${0.75 + option.depth * 1.25}rem`}>
                    <span class="bm-row-title-line">
                      <button type="button" class="bm-row-title" onClick={() => setEditing(term)}>
                        {option.depth > 0 && <span aria-hidden="true">— </span>}
                        {term.title}
                      </button>
                    </span>
                    <span class="bm-row-actions">
                      <button type="button" onClick={() => setEditing(term)}>
                        Edit
                      </button>
                      <span aria-hidden="true">|</span>
                      <button type="button" class="bm-row-delete" onClick={() => setDeleting(term)}>
                        Delete
                      </button>
                    </span>
                  </td>
                  {keysShown && <td class="bm-td bm-mono-muted">{term.slug}</td>}
                  {taxonomy.hierarchical && (
                    <td class="bm-td">{parent?.title ?? (term.parent ? <span class="bm-mono-muted">{term.parent}</span> : '—')}</td>
                  )}
                  <td class="bm-td">{usageLabel(term.used ?? 0)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {editing && (
        <TermDialog
          taxonomy={taxonomy}
          terms={terms}
          term={editing === 'new' ? null : editing}
          keysShown={keysShown}
          translated={(doc.catalog.value?.locales?.list.length ?? 0) > 1}
          onClose={() => setEditing(null)}
          onSaved={async (message) => {
            setEditing(null)
            ui.toasts.info(message)
            await refresh()
          }}
          onRefused={(term, result) => {
            setEditing(null)
            refused(term, result)
          }}
        />
      )}
      {deleting && (
        <div
          class="bm-modal"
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
      {refusal && <RefusalDialog taxonomy={taxonomy} refusal={refusal} onClose={() => setRefusal(null)} />}
    </div>
  )
}

/** A modal with the editor's dialog chrome. Escape and the backdrop close it; focus goes back to what opened it. */
function Modal({
  label,
  meta,
  onClose,
  children,
}: {
  label: string
  meta?: string
  onClose: () => void
  children: preact.ComponentChildren
}) {
  const dialog = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = dialog.current
    const rootNode = node?.getRootNode()
    const opener = rootNode instanceof ShadowRoot || rootNode instanceof Document ? rootNode.activeElement : null
    node?.querySelector<HTMLInputElement>('input')?.select()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    node?.addEventListener('keydown', onKey)
    return () => {
      node?.removeEventListener('keydown', onKey)
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])
  return (
    <div
      class="bm-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <ScrollLock />
      <div class="bm-modal bm-new-document" role="dialog" aria-modal="true" aria-label={label} ref={dialog}>
        <div class="bm-modal-head">
          <h2 class="bm-dialog-title">{label}</h2>
          {meta && <span class="bm-meta-tag">{meta}</span>}
          <DialogClose onClose={onClose} />
        </div>
        <div class="bm-modal-body">{children}</div>
      </div>
    </div>
  )
}

/**
 * New term and Edit term. The key is made from the title until it is typed by hand, and a title change never changes it
 * afterwards. Without archive pages the key never shows: it only ties entries to the term.
 */
function TermDialog({
  taxonomy,
  terms,
  term,
  keysShown,
  translated,
  onClose,
  onSaved,
  onRefused,
}: {
  taxonomy: TaxonomyInfo
  terms: readonly TermInfo[]
  term: TermInfo | null
  keysShown: boolean
  /** The site has more than one language: the term gets a translation key, which pairs its archives across them. */
  translated: boolean
  onClose: () => void
  onSaved: (message: string) => void | Promise<void>
  onRefused: (term: TermInfo, result: { message: string; body?: Record<string, unknown> }) => void
}) {
  const taken = new Set(terms.map((item) => item.slug))
  const [title, setTitle] = useState(term?.title ?? '')
  const [slug, setSlug] = useState(term?.slug ?? '')
  const [slugTyped, setSlugTyped] = useState(term !== null)
  const [description, setDescription] = useState(term?.description ?? '')
  const [parent, setParent] = useState(term?.parent ?? '')
  const [seoTitle, setSeoTitle] = useState(term?.seo?.title ?? '')
  const [seoDescription, setSeoDescription] = useState(term?.seo?.description ?? '')
  const [noindex, setNoindex] = useState(term?.seo?.noindex === true)
  const [translation, setTranslation] = useState(term?.translation ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const parents = taxonomy.hierarchical ? parentChoices(terms, term?.slug ?? null) : []

  async function submit() {
    setError('')
    setBusy(true)
    const fields = {
      title: title.trim(),
      ...(description.trim() === '' ? {} : { description: description.trim() }),
      ...(taxonomy.hierarchical && parent !== '' ? { parent } : {}),
      ...(translated && translation.trim() !== '' ? { translation: translation.trim() } : {}),
    }
    // SEO is stored only when something in it was set; its title falls back to the term's.
    const seoSet = seoTitle.trim() !== '' || seoDescription.trim() !== '' || noindex
    const seo = seoSet
      ? {
          ...term?.seo,
          title: seoTitle.trim() === '' ? fields.title : seoTitle.trim(),
          description: seoDescription.trim(),
          noindex,
          nofollow: term?.seo?.nofollow ?? false,
        }
      : undefined
    const withSeo = keysShown && seo ? { ...fields, seo } : fields
    if (term === null) {
      const created = await createTerm(taxonomy.id, { slug, ...withSeo })
      setBusy(false)
      if (created.ok) await onSaved(`Added ${fields.title}.`)
      else setError(created.message)
      return
    }
    // The stored term keeps what this dialog does not show: SEO without archive pages, the key on a one-language site.
    const { used: _used, description: _description, parent: _parent, ...kept } = term
    if (keysShown) delete kept.seo
    if (translated) delete kept.translation
    const saved = await saveTerm(taxonomy.id, { ...kept, ...withSeo })
    if (!saved.ok) {
      setBusy(false)
      if (saved.status === 409) onRefused({ ...term, ...fields }, saved)
      else setError(saved.message)
      return
    }
    if (slug !== term.slug) {
      const renamed = await renameTerm(taxonomy.id, term.slug, slug)
      setBusy(false)
      if (!renamed.ok) {
        if (renamed.status === 409) onRefused({ ...term, ...fields }, renamed)
        else setError(renamed.message)
        return
      }
    }
    setBusy(false)
    await onSaved(`Saved ${fields.title}.`)
  }

  return (
    <Modal label={term ? 'Edit term' : 'New term'} meta={`content/taxonomies/${taxonomy.id}/`} onClose={onClose}>
      <div class="bm-new-document-form">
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
            label="Key"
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
        <label class="bm-label">
          Description
          <textarea rows={3} value={description} onInput={(event) => setDescription(event.currentTarget.value)} />
        </label>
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
        {translated && (
          <Field
            label="Translation key"
            value={translation}
            mono
            hint="The same key on a term in another language links the two: the language switcher goes from one archive to the other."
            onChange={setTranslation}
          />
        )}
        {keysShown && (
          <fieldset class="bm-fieldset" data-term-seo>
            <legend>Search engines</legend>
            <Field label="SEO title" value={seoTitle} hint={`Empty: "${title.trim() || 'the title'}".`} onChange={setSeoTitle} />
            <label class="bm-label">
              Meta description
              <textarea rows={2} value={seoDescription} onInput={(event) => setSeoDescription(event.currentTarget.value)} />
            </label>
            <label class="bm-check-row">
              <input type="checkbox" checked={noindex} onChange={(event) => setNoindex(event.currentTarget.checked)} />
              Hide the archive pages from search engines (noindex, left out of the sitemap)
            </label>
          </fieldset>
        )}
        <button type="button" class="bm-primary" disabled={busy || title.trim() === '' || slug === ''} onClick={() => void submit()}>
          {term ? 'Save term' : 'Add term'}
        </button>
        {error && <p class="bm-error">{error}</p>}
      </div>
    </Modal>
  )
}

/** Why a term was not deleted or re-keyed, with the entries that use it. */
function RefusalDialog({ taxonomy, refusal, onClose }: { taxonomy: TaxonomyInfo; refusal: Refusal; onClose: () => void }) {
  const more = refusal.count - refusal.usedBy.length
  return (
    <Modal label={`${refusal.title} is in use`} onClose={onClose}>
      <div class="bm-stack" data-term-refusal>
        <p>{refusal.message}</p>
        {refusal.usedBy.length > 0 && (
          <ul class="bm-term-uses">
            {refusal.usedBy.map((use) => (
              <li key={`${use.type}/${use.slug}`}>
                {use.title} <span class="bm-mono-muted">{typeLabel(taxonomy, use.type)}</span>
              </li>
            ))}
            {more > 0 && <li class="bm-hint">and {more} more</li>}
          </ul>
        )}
        {refusal.pendingNotCounted && <p class="bm-hint">Entries in open pull requests were not counted, so there may be more.</p>}
        <button type="button" class="bm-primary" onClick={onClose}>
          OK
        </button>
      </div>
    </Modal>
  )
}
