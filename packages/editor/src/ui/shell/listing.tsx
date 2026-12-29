import { useMemo, useRef, useState } from 'preact/hooks'
import {
  canDeleteRow,
  copySlug,
  DEFAULT_LISTING_SORT,
  filterRows,
  type ListingFilter,
  type ListingRow,
  type ListingSort,
  type ListingSortKey,
  paginate,
  relativeTime,
  sortRows,
  statusCounts,
} from '../../shell.js'
import { canBeDraft, hasDraftField, withDraft } from '../../draft-status.js'
import { publicPath } from '../../public-path.js'
import { cleanAddress, toSchema } from '../../redirects.js'
import { TranslationCell } from './languages.js'
import { createEntry, deleteEntry, getEntry, getSingle, putEntry, putSingle } from '../api-client.js'
import { ConfirmDialog, FormDialog } from '../dialogs/dialog.js'
import { AddressInput } from '../forms/address-input.js'
import { documentHref, NewDocumentForm } from '../forms/pages-form.js'
import { Icon } from '../icons.js'
import { ScrollLock } from '../scroll-lock.js'
import { text } from '../shared.js'
import { useEditor } from '../state/editor.js'
import type { Catalog, PageSummary } from '../types.js'
import { isPagesListed } from './nav-items.js'
import { Pager } from './pager.js'
import { useSelection } from './use-selection.js'

const FILTERS: readonly { id: ListingFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'published', label: 'Published' },
  { id: 'draft', label: 'Draft' },
  { id: 'unsaved', label: 'Unsaved' },
]

const COLUMNS: readonly { key: ListingSortKey; label: string }[] = [
  { key: 'title', label: 'Title' },
  { key: 'path', label: 'URL' },
  { key: 'status', label: 'Status' },
  { key: 'indexed', label: 'Indexed' },
  { key: 'updatedAt', label: 'Last updated' },
]

const STATUS_LABEL = { published: 'Published', draft: 'Draft', unsaved: 'Unsaved', missing: 'Not translated' } as const

/** Where a listed document lives: `pages/about.json`, `singles/pricing.json`, `blog/first-post.json`. */
const fileOf = (item: PageSummary): string => `${item.fixed === 'single' ? 'singles' : (item.type ?? 'pages')}/${item.file}`

/** A row's key: a single, a listing page and an entry can share a slug, never a file. */
const rowKey = (item: PageSummary): string => fileOf(item)

type Pending = { action: 'delete'; items: PageSummary[] } | null

/**
 * Every document of one content type as a table: search, status tabs, sorting, bulk delete, row actions and pages of
 * ten. `pages` lists the home and 404 pages and the singles too.
 */
export function ListingView({ catalog, type }: { catalog: Catalog; type: string }) {
  const { doc, ui, session } = useEditor()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<ListingFilter>('all')
  const [sort, setSort] = useState<ListingSort>(DEFAULT_LISTING_SORT)
  const [page, setPage] = useState(1)
  const { selected, allOf, toggle, toggleAll, clear } = useSelection()
  const [creating, setCreating] = useState(false)
  const [pending, setPending] = useState<Pending>(null)

  const pagesType = type === 'pages'
  const info = doc.types.value.find((item) => item.id === type)
  const label = pagesType ? 'Pages' : (info?.label ?? type)
  const noun = pagesType ? 'page' : 'entry'
  const storage = pagesType ? 'content/pages/{slug}.json' : `content/${info?.id ?? type}/{slug}.json`
  /** A type with its own `draft` field keeps the status there; the others store it as a page status. */
  const draftField = !pagesType && hasDraftField(info?.fields)
  const canDelete = pagesType ? catalog.pageRules?.delete !== false : info?.delete !== false
  const ref = doc.ref.value
  const savedSlug = doc.savedSlug.value
  const pageDirty = doc.pageDirty.value
  const items = doc.pages.value.filter((item) => (pagesType ? isPagesListed(item) : item.type === type))
  const byKey = new Map(items.map((item) => [rowKey(item), item]))
  const isCurrent = (item: PageSummary) =>
    (item.type ?? 'pages') === ref.type &&
    (ref.kind === 'entry' ? item.fixed === undefined && item.slug === savedSlug : item.fixed === ref.kind)

  const rows: (ListingRow & { key: string })[] = items.map((item) => {
    const editing = isCurrent(item)
    return {
      key: rowKey(item),
      slug: item.slug,
      title: item.title,
      path: documentHref(item),
      status: editing && pageDirty ? 'unsaved' : item.missing ? 'missing' : item.draft ? 'draft' : 'published',
      indexed: item.noindex !== true && item.system !== true,
      ...(item.updatedAt ? { updatedAt: item.updatedAt } : {}),
      ...(item.slug === 'index' && item.type === undefined ? { home: true } : {}),
      ...(item.system ? { system: true } : {}),
      ...(item.fixed ? { fixed: true } : {}),
      ...(editing ? { editing: true } : {}),
    }
  })
  const counts = statusCounts(rows)
  const shown = useMemo(
    () => sortRows(filterRows(rows, query, filter), sort),
    [rows.map((row) => row.key + row.status).join(), query, filter, sort],
  )
  const current = paginate(shown, page)
  const deletable = (row: ListingRow) => canDelete && canDeleteRow(row)
  /** Where the editor goes when the open document is deleted: the type's listing, or else the home page. */
  const afterDeletingOpen = (() => {
    const all = doc.pages.value
    const listing = pagesType ? undefined : all.find((item) => item.type === type && item.fixed === 'listing')
    const home = all.find((item) => item.slug === 'index' && item.type === undefined)
    return (listing ?? home) ? documentHref((listing ?? home) as PageSummary) : '/'
  })()
  const pageKeys = current.rows.map((row) => row.key)

  const taken = new Set(items.filter((item) => !item.fixed).map((item) => item.slug))
  const templates = (() => {
    const allowed = pagesType ? doc.types.value.find((item) => item.id === 'pages')?.sections : info?.sections
    return allowed
      ? Object.fromEntries(Object.entries(catalog.sectionLabels).filter(([id]) => allowed.includes(id)))
      : catalog.sectionLabels
  })()

  /** Back to the canvas first: the view is kept across a reload, and the document should open on the page. */
  const open = (path: string) => {
    ui.openView('canvas')
    if (new URL(path, location.href).pathname !== location.pathname) session.requestLeave(path)
  }

  async function duplicate(item: PageSummary) {
    await session.writeLists(async () => {
      const slug = copySlug(item.slug, taken)
      const result = await createEntry(item.type ?? 'pages', {
        slug,
        title: `${item.title} (copy)`,
        template: item.slug,
        ...(draftField ? {} : { status: 'draft' as const }),
      })
      if (!result.ok) ui.toasts.error(`Could not duplicate ${item.title}.`, { lines: [result.message] })
    })
  }

  /**
   * Deletes the entries one by one; with `redirect`, the address of each published one leads there. Gives back why the
   * address was refused when nothing was deleted yet, so the dialog can stay open for another.
   */
  async function remove(list: PageSummary[], redirect?: string): Promise<string | undefined> {
    let answer: string | undefined
    await session.writeLists(async () => {
      answer = await removeAll(list, redirect)
    })
    return answer
  }

  async function removeAll(list: PageSummary[], redirect?: string): Promise<string | undefined> {
    const failed: string[] = []
    let refusedAddress: string | undefined
    // Drafts last: the first answer about the address then comes before anything is deleted. The open document last of
    // all: once it is gone the editor leaves for another page.
    const ordered = [...list].sort(
      (a, b) =>
        Number(isCurrent(a)) - Number(isCurrent(b)) || (redirect === undefined ? 0 : Number(a.draft === true) - Number(b.draft === true)),
    )
    const deleteOne = async (item: PageSummary, first: boolean): Promise<boolean> => {
      const result = await deleteEntry(item.type ?? 'pages', item.slug, item.draft ? undefined : redirect)
      if (result.ok) return true
      const refused = result.issues.find((issue) => issue.path === 'redirect')
      if (first && refused) refusedAddress = refused.message
      else failed.push(`${item.title}: ${refused?.message ?? result.message}`)
      return false
    }
    for (const [index, item] of ordered.entries()) {
      if (isCurrent(item)) {
        if (await session.deleteOpen(() => deleteOne(item, index === 0), afterDeletingOpen)) return
      } else await deleteOne(item, index === 0)
      if (refusedAddress !== undefined) return refusedAddress
    }
    setPending(null)
    clear()
    if (failed.length > 0)
      ui.toasts.error(failed.length === 1 ? 'Could not delete one item.' : `Could not delete ${failed.length} items.`, { lines: failed })
  }

  const locales = doc.catalog.value?.locales
  const otherLanguage = locales !== undefined && locales.current !== locales.default
  /** Documents a status change can reach: the ones that can be drafts in this language, once they are written. */
  const statusable = (item: PageSummary) =>
    !item.missing &&
    canBeDraft(
      item.fixed ?? (item.type !== undefined ? 'entry' : item.system ? 'system' : item.slug === 'index' ? 'home' : 'page'),
      otherLanguage,
    )
  const selectedRows = rows.filter((row) => {
    const item = byKey.get(row.key)
    return selected.has(row.key) && item !== undefined && statusable(item)
  })
  // The open document changes in the editor, where the change is saved with the rest of it.
  const openRows = selectedRows.filter((row) => row.editing)
  const toPublish = selectedRows.filter((row) => !row.editing && row.status === 'draft')
  const toDraft = selectedRows.filter((row) => !row.editing && row.status === 'published')

  /** Publishes or unpublishes the selected documents one by one: each is read as stored, its status set, and written back. */
  async function setStatus(list: readonly { key: string }[], draft: boolean) {
    await session.writeLists(() => writeStatus(list, draft))
  }

  async function writeStatus(list: readonly { key: string }[], draft: boolean) {
    const failed: string[] = []
    for (const { key } of list) {
      const item = byKey.get(key)
      if (!item) continue
      const itemType = item.type ?? 'pages'
      const single = item.fixed === 'single'
      const read = await (single ? getSingle(itemType) : getEntry(itemType, item.slug))
      if (!read.ok) {
        failed.push(`${item.title}: ${read.message}`)
        continue
      }
      // The singles listed among the pages may have fields of their own, so each document goes by its type.
      const ownField = hasDraftField(doc.types.peek().find((candidate) => candidate.id === itemType)?.fields)
      const next = withDraft(read.value, draft, ownField)
      const written = await (single ? putSingle(itemType, next) : putEntry(itemType, item.slug, next))
      if (!written.ok) failed.push(`${item.title}: ${written.message}`)
    }
    clear()
    const done = list.length - failed.length
    if (done > 0)
      ui.toasts.info(`${draft ? 'Unpublished' : 'Published'} ${done === 1 ? `1 ${noun}` : `${done} ${pagesType ? 'pages' : 'entries'}`}.`)
    if (openRows.length > 0)
      ui.toasts.info(`${openRows.map((row) => row.title).join(', ')} is open in the editor: change its status on its Page tab.`)
    if (failed.length > 0)
      ui.toasts.error(failed.length === 1 ? 'Could not change one status.' : `Could not change ${failed.length} statuses.`, {
        lines: failed,
      })
  }

  // The other languages, a column of where each document is translated.
  const others = locales && locales.list.length > 1 ? locales.list.filter((code) => code !== locales.current) : []

  const sortBy = (key: ListingSortKey) => {
    setSort((previous) =>
      previous.key === key ? { key, dir: previous.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'updatedAt' ? 'desc' : 'asc' },
    )
    setPage(1)
  }
  const selectedItems = [...selected].flatMap((key) => {
    const item = byKey.get(key)
    const row = rows.find((candidate) => candidate.key === key)
    return item && row && deletable(row) ? [item] : []
  })

  return (
    <div class="bm-listing">
      <header class="bm-listing-head">
        <div class="bm-listing-heading">
          <div class="bm-listing-title-row">
            <h1 class="bm-screen-title">{label}</h1>
            <button
              type="button"
              class="bm-primary bm-listing-new"
              aria-haspopup="dialog"
              aria-label={`New ${noun}`}
              onClick={() => setCreating(true)}
            >
              <Icon name="plus" size={16} />
              New
            </button>
          </div>
          <p class="bm-screen-file">{storage}</p>
        </div>
      </header>
      {creating && (
        <FormDialog label={`New ${noun}`} meta={storage} onClose={() => setCreating(false)}>
          <NewDocumentForm
            type={type}
            path={pagesType ? undefined : info?.path}
            noun={noun}
            taken={taken}
            labels={templates}
            template={info?.template}
            draftField={draftField}
            onNavigate={open}
          />
        </FormDialog>
      )}
      {/* The status tabs and the search share one row; the tablist holds only tabs. */}
      <div class="bm-listing-toolbar">
        <div class="bm-listing-filters" role="tablist" aria-label="Status">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              class={filter === item.id ? 'bm-filter bm-filter-on' : 'bm-filter'}
              onClick={() => {
                setFilter(item.id)
                setPage(1)
                clear()
              }}
            >
              {item.label}
              <span class="bm-filter-count">{counts[item.id]}</span>
            </button>
          ))}
        </div>
        <label class="bm-listing-search">
          <Icon name="search" size={16} />
          <input
            type="search"
            placeholder={`Search ${label.toLowerCase()}`}
            aria-label={`Search ${label.toLowerCase()}`}
            value={query}
            onInput={(event) => {
              setQuery(event.currentTarget.value)
              setPage(1)
            }}
          />
        </label>
      </div>
      {selected.size > 0 && (
        <div class="bm-bulk" role="region" aria-label="Selection">
          <span>{selected.size} selected</span>
          <button type="button" class="bm-bulk-clear" onClick={clear}>
            Clear
          </button>
          <button
            type="button"
            disabled={toPublish.length === 0}
            title={
              toPublish.length === 0
                ? openRows.length > 0
                  ? 'Open in the editor: change its status on its Page tab'
                  : 'None of the selected is a draft'
                : undefined
            }
            onClick={() => void setStatus(toPublish, false)}
          >
            Publish
          </button>
          <button
            type="button"
            disabled={toDraft.length === 0}
            title={
              toDraft.length === 0
                ? openRows.length > 0
                  ? 'Open in the editor: change its status on its Page tab'
                  : 'None of the selected is published, or it is always published'
                : undefined
            }
            onClick={() => void setStatus(toDraft, true)}
          >
            Unpublish
          </button>
          <button
            type="button"
            class="bm-bulk-delete"
            disabled={selectedItems.length === 0}
            title={selectedItems.length === 0 ? 'None of the selected can be deleted' : undefined}
            onClick={() => setPending({ action: 'delete', items: selectedItems })}
          >
            <Icon name="trash" size={14} />
            Delete
          </button>
        </div>
      )}
      <div class="bm-table-wrap">
        <table class={others.length > 0 ? 'bm-table bm-table-langs' : 'bm-table'} aria-label={label}>
          <colgroup>
            <col class="bm-col-check" />
            <col class="bm-col-title" />
            <col class="bm-col-url" />
            <col class="bm-col-status" />
            <col class="bm-col-indexed" />
            <col class="bm-col-time" />
            {others.length > 0 && <col class="bm-col-translations" />}
          </colgroup>
          <thead>
            <tr class="bm-tr bm-thead">
              <th scope="col" class="bm-td bm-td-check">
                <input
                  type="checkbox"
                  aria-label="Select every row on this page"
                  checked={allOf(pageKeys)}
                  disabled={pageKeys.length === 0}
                  onChange={() => toggleAll(pageKeys)}
                />
              </th>
              {COLUMNS.map((column) => {
                const on = sort.key === column.key
                return (
                  <th
                    key={column.key}
                    scope="col"
                    class="bm-td"
                    aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  >
                    <button type="button" class={on ? 'bm-th bm-th-on' : 'bm-th'} onClick={() => sortBy(column.key)}>
                      {column.label}
                      <span aria-hidden="true">{on ? (sort.dir === 'asc' ? '▲' : '▼') : ''}</span>
                    </button>
                  </th>
                )
              })}
              {others.length > 0 && (
                <th scope="col" class="bm-td">
                  {/* Not sortable, but labelled like the sortable headers beside it. */}
                  <span class="bm-th">Translations</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {current.rows.length === 0 && (
              <tr>
                <td colSpan={6 + (others.length > 0 ? 1 : 0)} class="bm-table-empty">
                  {query ? `Nothing matches “${query}”.` : `No ${pagesType ? 'pages' : 'entries'} here yet.`}
                </td>
              </tr>
            )}
            {current.rows.map((row) => {
              const item = byKey.get(row.key)
              if (!item) return null
              const checked = selected.has(row.key)
              return (
                <tr key={row.key} class={checked ? 'bm-tr bm-tr-on' : 'bm-tr'}>
                  <td class="bm-td bm-td-check">
                    <input type="checkbox" aria-label={`Select ${row.title}`} checked={checked} onChange={() => toggle(row.key)} />
                  </td>
                  <td class="bm-td bm-td-title">
                    <span class="bm-row-title-line">
                      <button type="button" class="bm-row-title" onClick={() => open(row.path)}>
                        {row.title}
                      </button>
                      {row.home && <span class="bm-chip bm-chip-amber">home</span>}
                      {row.system && (
                        <span class="bm-chip bm-chip-grey" title="Built-in page, can't be deleted">
                          system
                        </span>
                      )}
                      {item.fixed && (
                        <span class="bm-chip bm-chip-grey" title="One document at an address set in the content model">
                          {item.fixed === 'listing' ? 'listing' : 'single'}
                        </span>
                      )}
                      {row.editing && <span class="bm-chip bm-chip-green">editing</span>}
                    </span>
                    <span class="bm-row-actions">
                      <button type="button" onClick={() => open(row.path)}>
                        Edit
                      </button>
                      {!item.fixed && !row.system && (
                        <>
                          <span aria-hidden="true">|</span>
                          <button type="button" onClick={() => void duplicate(item)}>
                            Duplicate
                          </button>
                        </>
                      )}
                      <span aria-hidden="true">|</span>
                      <a href={publicPath(row.path)} target="_blank" rel="noopener">
                        View
                      </a>
                      {deletable(row) && (
                        <>
                          <span aria-hidden="true">|</span>
                          <button type="button" class="bm-row-delete" onClick={() => setPending({ action: 'delete', items: [item] })}>
                            Delete
                          </button>
                        </>
                      )}
                    </span>
                  </td>
                  <td class="bm-td bm-td-url">{publicPath(row.path)}</td>
                  <td class="bm-td">
                    <span class={`bm-status bm-status-${row.status}`}>
                      <span class="bm-dot" aria-hidden="true" />
                      {STATUS_LABEL[row.status]}
                    </span>
                  </td>
                  <td class="bm-td">{row.indexed ? 'Yes' : <span class="bm-mono-muted">noindex</span>}</td>
                  <td class="bm-td bm-td-time" title={row.updatedAt ? new Date(row.updatedAt).toLocaleString() : undefined}>
                    {relativeTime(row.updatedAt) || '—'}
                  </td>
                  {others.length > 0 && (
                    <td class="bm-td" data-translations-cell>
                      <TranslationCell translations={byKey.get(row.key)?.translations} others={others} />
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <footer class="bm-pager">
        <span>
          {current.range} {label.toLowerCase()}
        </span>
        <Pager page={current.page} pages={current.pages} onPage={setPage} />
      </footer>
      {pending && (
        <div
          onKeyDown={(event) => {
            if (event.key === 'Escape') setPending(null)
          }}
        >
          <ScrollLock />
          <DeleteDialog
            items={pending.items}
            noun={noun}
            open={pending.items.find(isCurrent)}
            unsaved={pageDirty}
            onDelete={remove}
            onCancel={() => setPending(null)}
          />
        </div>
      )}
    </div>
  )
}

/**
 * Deleting entries, and in the same step what happens to their addresses: nothing, or a redirect. One question and one
 * write, so a deleted page is never published without the redirect meant for it. Drafts have no public address to keep.
 */
function DeleteDialog({
  items,
  noun,
  open,
  unsaved,
  onDelete,
  onCancel,
}: {
  items: PageSummary[]
  noun: 'page' | 'entry'
  /** The one of `items` open in the editor, which it leaves once it is deleted. */
  open: PageSummary | undefined
  /** Whether the open document has edits that are not saved. */
  unsaved: boolean
  onDelete: (items: PageSummary[], redirect?: string) => Promise<string | undefined>
  onCancel: () => void
}) {
  const { doc } = useEditor()
  const [redirect, setRedirect] = useState(false)
  const [to, setTo] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const one = items.length === 1 ? items[0] : undefined
  const published = items.filter((item) => !item.draft)

  async function confirm() {
    if (busy) return
    const typed = cleanAddress(to, text(doc.site.peek()?.url))
    if (redirect && typed === '') {
      setError('Enter the address to send visitors to, or untick the redirect.')
      return
    }
    // Checked here first, as on the Redirects screen, and compared below in the form it is stored in.
    const checked = toSchema.safeParse(typed)
    if (redirect && !checked.success) {
      setError(checked.error.issues[0]?.message ?? 'Not an address.')
      return
    }
    const target = checked.data ?? ''
    // Deleted with the rest a moment later, when the server has already agreed to the first.
    const path = target.replace(/[?#].*$/, '')
    if (redirect && items.some((item) => publicPath(documentHref(item)) === publicPath(path))) {
      setError(one ? 'That is the address being deleted.' : 'That page is being deleted too.')
      return
    }
    setBusy(true)
    const refused = await onDelete(items, redirect ? target : undefined)
    if (refused === undefined) return
    setBusy(false)
    setError(refused)
  }

  return (
    <ConfirmDialog
      label={one ? `Delete ${noun}` : `Delete ${items.length} ${noun === 'page' ? 'pages' : 'entries'}`}
      body={
        one ? (
          <>
            Delete <strong>{one.title}</strong> and its file?
          </>
        ) : (
          <>Delete {items.map((item) => item.title).join(', ')} and their files?</>
        )
      }
      extra={
        published.length > 0 && (
          <div class="bm-delete-redirect">
            <label class="bm-checkbox">
              <input
                type="checkbox"
                checked={redirect}
                onChange={(event) => {
                  setRedirect(event.currentTarget.checked)
                  setError('')
                  if (event.currentTarget.checked) requestAnimationFrame(() => field.current?.focus())
                }}
              />
              {published.length === 1 ? 'Redirect the old address' : 'Redirect the old addresses'}
            </label>
            <AddressInput
              label="Send visitors to"
              hideLabel
              inputRef={field}
              pages={doc.pages.value}
              except={items}
              value={to}
              disabled={!redirect}
              error={error}
              onChange={(value) => {
                setTo(value)
                setError('')
              }}
            />
          </div>
        )
      }
      wide={published.length > 0}
      note={[
        redirect || published.length === 0
          ? 'Deleted now, not on the next save.'
          : 'Deleted now, not on the next save. Links to it will stop working.',
        open &&
          `${one ? 'It is' : `${open.title} is`} open in the editor, which goes to another page${unsaved ? ', and its unsaved changes are lost' : ''}.`,
      ]
        .filter(Boolean)
        .join(' ')}
      tone="danger"
      icon="trash"
      busy={busy}
      confirmLabel={busy ? 'Deleting…' : redirect ? 'Delete and redirect' : 'Delete'}
      danger
      onConfirm={() => void confirm()}
      onCancel={onCancel}
    />
  )
}
