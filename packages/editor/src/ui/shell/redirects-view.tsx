import { useEffect, useState } from 'preact/hooks'
import type { RedirectDelivery, RedirectList } from '../../api-types.js'
import { publicPath } from '../../public-path.js'
import { cleanAddress, DEFAULT_REDIRECT_STATUS, isTemporary, redirectInputSchema, type RedirectStatus } from '../../redirects.js'
import {
  DEFAULT_REDIRECT_SORT,
  filterRedirects,
  paginate,
  redirectDate,
  type RedirectRow,
  type RedirectSort,
  type RedirectSortKey,
  relativeTime,
  sortRedirects,
} from '../../shell.js'
import { getRedirects, removeRedirects, saveRedirect, type ApiResult } from '../api-client.js'
import { ConfirmDialog, FormDialog } from '../dialogs/dialog.js'
import { AddressInput } from '../forms/address-input.js'
import { OptionSelect } from '../forms/option-select.js'
import { Icon } from '../icons.js'
import { Info } from '../info.js'
import { ScrollLock } from '../scroll-lock.js'
import { text } from '../shared.js'
import { useEditor } from '../state/editor.js'
import { SkeletonRows, useSlow } from './loading.js'
import { Pager } from './pager.js'

const COLUMNS: readonly { key: RedirectSortKey; label: string }[] = [
  { key: 'from', label: 'From' },
  { key: 'to', label: 'To' },
  { key: 'type', label: 'Type' },
  { key: 'date', label: 'Date' },
]

/** The type a new redirect starts with: a browser does not remember it, so a mistake can be put right. */
const NEW_REDIRECT_STATUS: RedirectStatus = 307

const TYPES: readonly { value: RedirectStatus; label: string; description: string }[] = [
  { value: 307, label: 'Temporary', description: 'The old address may be back. Search engines keep showing it.' },
  { value: 308, label: 'Permanent', description: 'The page moved for good. Search engines switch to the new address.' },
  { value: 302, label: 'Temporary (classic)', description: 'Same as 307 for links to pages. Every host supports it.' },
  { value: 301, label: 'Permanent (classic)', description: 'Same as 308 for links to pages. Every host supports it.' },
]

/** Addresses go in the query of a delete, so a large selection goes in parts. */
const DELETE_BATCH = 50

const rowsOf = ({ redirects, issues }: RedirectList): RedirectRow[] => {
  const problems = new Map(issues.map((issue) => [Number(issue.path.split('.')[1]), issue.message]))
  return redirects.map((row, index) => {
    const problem = problems.get(index)
    return { ...row, ...(problem === undefined ? {} : { problem }) }
  })
}

const fullDate = (iso: string): string => new Date(iso).toLocaleString()

/** "Added 3 h ago" until the row first changes, then "Updated …". Both dates are in the title. */
function RowDate({ row }: { row: RedirectRow }) {
  const shown = redirectDate(row)
  if (!shown) return <>—</>
  const title = [
    ...(row.createdAt ? [`Added ${fullDate(row.createdAt)}`] : []),
    ...(row.updatedAt ? [`Updated ${fullDate(row.updatedAt)}`] : []),
  ].join('\n')
  return (
    <span title={title}>
      {row.updatedAt ? 'Updated' : 'Added'} {relativeTime(shown).replace(/^(Just|Yesterday)/, (word) => word.toLowerCase())}
    </span>
  )
}

const HOST_DOCS = 'https://docs.bearminion.com/redirects/#how-your-host-answers'

/**
 * Whether visitors get a real redirect or a page that sends them on is up to the site's host, which the editor cannot
 * see: the tooltip says what is known. The line itself changes only where something is left to do. Nothing for a site
 * that writes its host's file itself.
 */
function DeliveryHint({ delivery }: { delivery: RedirectDelivery | undefined }) {
  if (delivery === undefined || delivery === 'own') return null
  return (
    <p class="bm-listing-hint" data-redirect-delivery={delivery}>
      <a href={HOST_DOCS} target="_blank" rel="noopener">
        {delivery === 'ready' ? 'How redirects work' : 'On Vercel, one step is left'}
      </a>
      <Info
        label="How redirects reach visitors"
        text={
          <>
            {delivery === 'ready' ? (
              'Vercel, Netlify and Cloudflare answer these themselves.'
            ) : (
              <>
                Netlify and Cloudflare answer these themselves. On Vercel, run <code>npx bearminion add redirects</code> once.
              </>
            )}{' '}
            On any other host a short page sends visitors on.
          </>
        }
      />
    </p>
  )
}

/**
 * Old addresses and where each goes: a list like the pages', with a row added or changed in a dialog of its own and
 * written when that is saved.
 */
export function RedirectsView() {
  const { ui } = useEditor()
  const [rows, setRows] = useState<RedirectRow[] | null>(null)
  const [delivery, setDelivery] = useState<RedirectDelivery | undefined>(undefined)
  const [failure, setFailure] = useState('')
  const [query, setQuery] = useState('')
  const [broken, setBroken] = useState(false)
  const [sort, setSort] = useState<RedirectSort>(DEFAULT_REDIRECT_SORT)
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  /** The row in the dialog, or `new`. */
  const [editing, setEditing] = useState<RedirectRow | 'new' | null>(null)
  const [deleting, setDeleting] = useState<string[] | null>(null)
  const [removing, setRemoving] = useState(false)

  useEffect(() => {
    void getRedirects().then((result) => {
      if (result.ok) {
        // A redirect saved before the list arrived brought a newer one.
        setRows((known) => known ?? rowsOf(result.value))
        setDelivery(result.value.delivery)
      } else setFailure([result.message, ...result.issues.map((issue) => issue.message)].join(' '))
    })
  }, [])

  const all = rows ?? []
  const brokenCount = all.filter((row) => row.problem !== undefined).length
  const current = paginate(sortRedirects(filterRedirects(all, query, broken), sort), page)
  const pageKeys = current.rows.map((row) => row.from)
  const allOnPage = pageKeys.length > 0 && pageKeys.every((key) => selected.has(key))

  const sortBy = (key: RedirectSortKey) => {
    setSort((previous) =>
      previous.key === key ? { key, dir: previous.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'date' ? 'desc' : 'asc' },
    )
    setPage(1)
  }

  function select(keys: readonly string[], on: boolean) {
    setSelected((previous) => {
      const next = new Set(previous)
      for (const key of keys) {
        if (on) next.add(key)
        else next.delete(key)
      }
      return next
    })
  }

  async function remove(list: readonly string[]) {
    if (removing) return
    setRemoving(true)
    let failed: string | undefined
    for (let start = 0; start < list.length && failed === undefined; start += DELETE_BATCH) {
      const result = await removeRedirects(list.slice(start, start + DELETE_BATCH))
      if (result.ok) setRows(rowsOf(result.value))
      else failed = result.message
    }
    setRemoving(false)
    setDeleting(null)
    setSelected(new Set())
    if (failed !== undefined) {
      ui.toasts.error('Could not delete every redirect.', { lines: [failed] })
      return
    }
    ui.toasts.info(list.length === 1 ? 'Deleted the redirect.' : `Deleted ${list.length} redirects.`)
  }

  return (
    <div class="bm-listing" data-redirects>
      <header class="bm-listing-head">
        <div class="bm-listing-heading">
          <div class="bm-listing-title-row">
            <h1 class="bm-screen-title">Redirects</h1>
            <button
              type="button"
              class="bm-primary bm-listing-new"
              aria-haspopup="dialog"
              aria-label="New redirect"
              disabled={failure !== ''}
              onClick={() => setEditing('new')}
            >
              <Icon name="plus" size={16} />
              New
            </button>
          </div>
          <p class="bm-screen-file">content/redirects.json</p>
        </div>
        <DeliveryHint delivery={delivery} />
      </header>
      {failure !== '' && (
        <p class="bm-error" role="alert">
          {failure}
        </p>
      )}
      <div class="bm-listing-toolbar">
        <div class="bm-listing-filters" role="tablist" aria-label="Show">
          {[
            { label: 'All', on: false, count: all.length },
            { label: 'Not working', on: true, count: brokenCount },
          ].map((tab) => (
            <button
              key={tab.label}
              type="button"
              role="tab"
              aria-selected={broken === tab.on}
              class={broken === tab.on ? 'bm-filter bm-filter-on' : 'bm-filter'}
              onClick={() => {
                setBroken(tab.on)
                setPage(1)
                setSelected(new Set())
              }}
            >
              {tab.label}
              {rows !== null && <span class="bm-filter-count">{tab.count}</span>}
            </button>
          ))}
        </div>
        <label class="bm-listing-search">
          <Icon name="search" size={16} />
          <input
            type="search"
            placeholder="Search redirects"
            aria-label="Search redirects"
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
          <button type="button" class="bm-bulk-clear" onClick={() => setSelected(new Set())}>
            Clear
          </button>
          <button type="button" class="bm-bulk-delete" onClick={() => setDeleting([...selected])}>
            <Icon name="trash" size={14} />
            Delete
          </button>
        </div>
      )}
      <div class="bm-table-wrap">
        <table class="bm-table bm-table-redirects" aria-label="Redirects">
          <colgroup>
            <col class="bm-col-check" />
            <col />
            <col />
            <col class="bm-col-redirect-type" />
            <col class="bm-col-redirect-date" />
          </colgroup>
          <thead>
            <tr class="bm-tr bm-thead">
              <th scope="col" class="bm-td bm-td-check">
                <input
                  type="checkbox"
                  aria-label="Select every row on this page"
                  checked={allOnPage}
                  disabled={pageKeys.length === 0}
                  onChange={() => select(pageKeys, !allOnPage)}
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
            </tr>
          </thead>
          <tbody>
            {rows === null && failure === '' && <SkeletonRows columns={5} label="Loading the redirects." />}
            {current.rows.length === 0 && (rows !== null || failure !== '') && (
              <tr>
                <td colSpan={5} class="bm-table-empty">
                  {rows === null
                    ? 'The redirects could not be read.'
                    : query.trim() !== ''
                      ? `Nothing matches “${query}”.`
                      : broken
                        ? 'Every redirect works.'
                        : 'No redirects yet. Add one to keep an old address working.'}
                </td>
              </tr>
            )}
            {current.rows.map((row) => {
              const checked = selected.has(row.from)
              return (
                <tr key={row.from} class={checked ? 'bm-tr bm-tr-on' : 'bm-tr'} data-redirect={row.from}>
                  <td class="bm-td bm-td-check">
                    <input
                      type="checkbox"
                      aria-label={`Select ${row.from}`}
                      checked={checked}
                      onChange={() => select([row.from], !checked)}
                    />
                  </td>
                  <td class="bm-td bm-td-title">
                    <span class="bm-row-title-line">
                      <button type="button" class="bm-row-title bm-redirect-address" title={row.from} onClick={() => setEditing(row)}>
                        {row.from}
                      </button>
                    </span>
                    <span class="bm-row-actions">
                      <button type="button" aria-label={`Edit ${row.from}`} onClick={() => setEditing(row)}>
                        Edit
                      </button>
                      <span aria-hidden="true">|</span>
                      <button type="button" class="bm-row-delete" aria-label={`Delete ${row.from}`} onClick={() => setDeleting([row.from])}>
                        Delete
                      </button>
                    </span>
                  </td>
                  <td class="bm-td">
                    <span class="bm-td-url bm-redirect-to" title={row.to}>
                      {publicPath(row.to)}
                    </span>
                    {row.problem !== undefined && <p class="bm-error">{row.problem}</p>}
                  </td>
                  <td class="bm-td">
                    {isTemporary(row.status ?? DEFAULT_REDIRECT_STATUS) ? 'Temporary' : 'Permanent'}{' '}
                    <span class="bm-mono-muted">{row.status ?? DEFAULT_REDIRECT_STATUS}</span>
                  </td>
                  <td class="bm-td bm-td-time">
                    <RowDate row={row} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <footer class="bm-pager">
        <span>{rows === null ? '' : `${current.range} redirects`}</span>
        <Pager page={current.page} pages={current.pages} onPage={setPage} />
      </footer>
      {editing !== null && (
        <RedirectDialog
          row={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(list) => {
            setRows(rowsOf(list))
            setEditing(null)
            // A row's key is its old address, which may have changed.
            setSelected(new Set())
            ui.toasts.info('Saved the redirect. It works once the site is built again.')
          }}
        />
      )}
      {deleting && (
        <div
          onKeyDown={(event) => {
            if (event.key === 'Escape') setDeleting(null)
          }}
        >
          <ScrollLock />
          <ConfirmDialog
            label={deleting.length === 1 ? 'Delete redirect' : `Delete ${deleting.length} redirects`}
            body={
              deleting.length === 1 ? (
                <>
                  Delete the redirect from <strong>{deleting[0]}</strong>?
                </>
              ) : (
                <>Delete {deleting.length} redirects?</>
              )
            }
            note="The old address will show the not-found page once the site is built again."
            tone="danger"
            icon="trash"
            busy={removing}
            confirmLabel={removing ? 'Deleting…' : 'Delete'}
            danger
            onConfirm={() => void remove(deleting)}
            onCancel={() => setDeleting(null)}
          />
        </div>
      )}
    </div>
  )
}

/** One redirect as a form: a new one (`row` null) or a stored one. Stays open with the reason when it is refused. */
function RedirectDialog({
  row,
  onClose,
  onSaved,
}: {
  row: RedirectRow | null
  onClose: () => void
  onSaved: (list: RedirectList) => void
}) {
  const { doc } = useEditor()
  const [from, setFrom] = useState(row?.from ?? '')
  const [to, setTo] = useState(row ? publicPath(row.to) : '')
  const [status, setStatus] = useState<RedirectStatus>(row ? (row.status ?? DEFAULT_REDIRECT_STATUS) : NEW_REDIRECT_STATUS)
  const [errors, setErrors] = useState<{ from?: string; to?: string; form?: string }>({})
  const [busy, setBusy] = useState(false)
  const slow = useSlow(busy)

  async function submit() {
    if (busy) return
    const siteUrl = text(doc.site.peek()?.url)
    const values = { from: cleanAddress(from, siteUrl), to: cleanAddress(to, siteUrl), status }
    if (values.from === '' || values.to === '') {
      setErrors({
        ...(values.from === '' ? { from: 'Enter the old address.' } : {}),
        ...(values.to === '' ? { to: 'Enter where it goes.' } : {}),
      })
      return
    }
    // The server checks the same, and what only it knows. This answers at once, where a save online takes seconds.
    const checked = redirectInputSchema.safeParse(values)
    if (!checked.success) {
      const of = (field: string) => checked.error.issues.find((issue) => issue.path[0] === field)?.message
      const [fromIssue, toIssue] = [of('from'), of('to')]
      setErrors({ ...(fromIssue ? { from: fromIssue } : {}), ...(toIssue ? { to: toIssue } : {}) })
      return
    }
    setBusy(true)
    const result: ApiResult<RedirectList> = await saveRedirect(values, row?.from)
    if (result.ok) {
      onSaved(result.value)
      return
    }
    setBusy(false)
    const of = (path: string) => result.issues.find((issue) => issue.path === path)?.message
    const [fromIssue, toIssue] = [of('from'), of('to')]
    setErrors({
      ...(fromIssue ? { from: fromIssue } : {}),
      ...(toIssue ? { to: toIssue } : {}),
      ...(fromIssue || toIssue ? {} : { form: result.message }),
    })
  }

  return (
    <FormDialog label={row ? 'Edit redirect' : 'New redirect'} onClose={onClose}>
      <form
        class="bm-redirect-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <fieldset class="bm-fields-lock" disabled={busy}>
          <label class="bm-label">
            From
            <input
              type="text"
              class="bm-mono"
              autocomplete="off"
              spellcheck={false}
              placeholder="/old-page"
              value={from}
              aria-invalid={errors.from ? true : undefined}
              onInput={(event) => {
                setFrom(event.currentTarget.value)
                setErrors(({ from: _from, ...rest }) => rest)
              }}
            />
            {errors.from && (
              <span class="bm-error" role="alert">
                {errors.from}
              </span>
            )}
          </label>
          <AddressInput
            label="To"
            pages={doc.pages.value}
            value={to}
            error={errors.to ?? ''}
            onChange={(value) => {
              setTo(value)
              setErrors(({ to: _to, ...rest }) => rest)
            }}
          />
          <OptionSelect
            label="Type"
            value={status}
            options={TYPES.map((type) => ({ ...type, tag: String(type.value) }))}
            onChange={setStatus}
          />
        </fieldset>
        {errors.form && (
          <p class="bm-error" role="alert">
            {errors.form}
          </p>
        )}
        {row?.createdAt && (
          <p class="bm-hint">
            Added {fullDate(row.createdAt)}
            {row.updatedAt && <> · Updated {fullDate(row.updatedAt)}</>}
          </p>
        )}
        <div class="bm-actions">
          <button type="submit" class="bm-primary" disabled={busy} aria-busy={busy}>
            {busy && <span class="bm-spin" aria-hidden="true" />}
            {busy ? 'Saving…' : 'Save'}
          </button>
          <button type="button" class="bm-tertiary" onClick={onClose}>
            {busy ? 'Close' : 'Cancel'}
          </button>
          <span class="bm-hint bm-slow-note" role="status">
            {slow && 'Writing to the repository. You can close this; the save goes on.'}
          </span>
        </div>
      </form>
    </FormDialog>
  )
}
