import { useEffect, useRef, useState } from 'preact/hooks'
import type { ApiIssue } from '../../api-types.js'
import { publicPath } from '../../public-path.js'
import { cleanAddress, type Redirect } from '../../redirects.js'
import { getRedirects, putRedirects } from '../api-client.js'
import { ConfirmDialog } from '../dialogs/dialog.js'
import { documentHref } from '../forms/pages-form.js'
import { Icon } from '../icons.js'
import { ScrollLock } from '../scroll-lock.js'
import { text } from '../shared.js'
import { useEditor } from '../state/editor.js'
import type { PageSummary } from '../types.js'

/** The addresses a redirect can lead to, as suggestions for a text field: the published documents but `except`. */
export function AddressOptions({ id, pages, except = [] }: { id: string; pages: readonly PageSummary[]; except?: readonly PageSummary[] }) {
  return (
    <datalist id={id}>
      {pages
        .filter((item) => !item.draft && !item.system && !except.includes(item))
        .map((item) => (
          <option key={documentHref(item)} value={publicPath(documentHref(item))}>
            {item.title}
          </option>
        ))}
    </datalist>
  )
}

interface Row extends Redirect {
  key: number
}

const OPTIONS_ID = 'bm-redirect-pages'

/**
 * Old addresses and where each goes, as a list edited in place and saved as one file with the top bar's Save. The server
 * checks the addresses against the published pages; what it refuses is shown under the row.
 */
export function RedirectsView() {
  const { doc, ui } = useEditor()
  const root = useRef<HTMLDivElement>(null)
  const nextKey = useRef(0)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [saved, setSaved] = useState('[]')
  const [issues, setIssues] = useState<ApiIssue[]>([])
  const [failure, setFailure] = useState('')
  const [leaving, setLeaving] = useState<(() => void) | null>(null)

  const strip = (list: readonly Row[]): Redirect[] => list.map(({ key: _key, ...row }) => row)
  const changed = rows !== null && JSON.stringify(strip(rows)) !== saved

  function show(list: readonly Redirect[], problems: ApiIssue[]) {
    setRows(list.map((row) => ({ ...row, key: nextKey.current++ })))
    setSaved(JSON.stringify(list))
    setIssues(problems)
  }

  useEffect(() => {
    void getRedirects().then((result) => {
      if (result.ok) show(result.value.redirects, result.value.issues)
      else setFailure([result.message, ...result.issues.map((issue) => issue.message)].join(' '))
    })
  }, [])

  async function submit() {
    if (rows === null) return
    const siteUrl = text(doc.site.peek()?.url)
    // A row left empty was never filled in.
    const list = rows
      .map((row) => ({ ...row, from: cleanAddress(row.from, siteUrl), to: cleanAddress(row.to, siteUrl) }))
      .filter((row) => row.from !== '' || row.to !== '')
    setRows(list)
    const result = await putRedirects(strip(list))
    if (!result.ok) {
      setIssues(result.issues)
      ui.toasts.error('Could not save the redirects.', {
        key: 'redirects',
        lines: result.issues.map((issue) => {
          const row = list[Number(issue.path.split('.')[1])]
          return row ? `${row.from || 'New row'}: ${issue.message}` : issue.message
        }),
      })
      return
    }
    ui.toasts.dismissKey('redirects')
    ui.screenSave.value = null
    show(result.value.redirects, result.value.issues)
    ui.toasts.info('Saved the redirects. They work once the site is built again.')
  }

  // The top bar's Save and ⌘S save this screen; the nav asks before leaving it with changes.
  const submitRef = useRef(submit)
  submitRef.current = submit
  useEffect(() => {
    ui.screenSave.value = { dirty: changed, save: () => submitRef.current(), confirmLeave: (go) => setLeaving(() => go) }
  }, [changed])
  useEffect(
    () => () => {
      ui.screenSave.value = null
    },
    [],
  )

  const edit = (index: number, field: 'from' | 'to', value: string) => {
    setRows((list) => list?.map((row, at) => (at === index ? { ...row, [field]: value } : row)) ?? null)
    setIssues((list) => list.filter((issue) => !issue.path.startsWith(`redirects.${index}.`)))
  }
  const remove = (index: number) => {
    setRows((list) => list?.filter((_row, at) => at !== index) ?? null)
    // The issues name rows by number: those below the removed one move up with their rows.
    setIssues((list) =>
      list.flatMap((issue) => {
        const [head, number, ...rest] = issue.path.split('.')
        const at = Number(number)
        if (head !== 'redirects' || at < index) return [issue]
        return at === index ? [] : [{ ...issue, path: [head, at - 1, ...rest].join('.') }]
      }),
    )
  }
  const add = () => {
    setRows((list) => [...(list ?? []), { key: nextKey.current++, from: '', to: '' }])
    requestAnimationFrame(() => root.current?.querySelector<HTMLInputElement>('tbody tr:last-child input')?.focus())
  }

  return (
    <div class="bm-listing" data-redirects ref={root}>
      <header class="bm-listing-head">
        <div class="bm-listing-heading">
          <div class="bm-listing-title-row">
            <h1 class="bm-screen-title">Redirects</h1>
            <button type="button" class="bm-primary bm-listing-new" disabled={rows === null} onClick={add}>
              <Icon name="plus" size={16} />
              Add redirect
            </button>
          </div>
          <p class="bm-screen-file">content/redirects.json</p>
          <p class="bm-hint">Send visitors of an old address to a page that exists, so links from elsewhere keep working.</p>
        </div>
      </header>
      {failure !== '' ? (
        <p class="bm-error" role="alert">
          {failure}
        </p>
      ) : rows === null ? (
        <p class="bm-note">Loading the redirects.</p>
      ) : (
        <div class="bm-table-wrap">
          <AddressOptions id={OPTIONS_ID} pages={doc.pages.value} />
          <table class="bm-table bm-table-redirects" aria-label="Redirects">
            <colgroup>
              <col />
              <col />
              <col class="bm-col-remove" />
            </colgroup>
            <thead>
              <tr class="bm-tr bm-thead">
                <th scope="col" class="bm-td">
                  <span class="bm-th">From</span>
                </th>
                <th scope="col" class="bm-td">
                  <span class="bm-th">To</span>
                </th>
                <th scope="col" class="bm-td" aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={3} class="bm-table-empty">
                    No redirects yet.
                  </td>
                </tr>
              )}
              {rows.map((row, index) => (
                <tr key={row.key} class="bm-tr">
                  {(['from', 'to'] as const).map((field) => {
                    const issue = issues.find((item) => item.path === `redirects.${index}.${field}`)
                    const issueId = `bm-redirect-${row.key}-${field}`
                    return (
                      <td key={field} class="bm-td">
                        <input
                          class="bm-mono"
                          aria-label={field === 'from' ? `Old address, row ${index + 1}` : `New address, row ${index + 1}`}
                          aria-invalid={issue ? true : undefined}
                          aria-describedby={issue ? issueId : undefined}
                          placeholder={field === 'from' ? '/old-page' : '/new-page or https://…'}
                          list={field === 'to' ? OPTIONS_ID : undefined}
                          value={row[field]}
                          onInput={(event) => edit(index, field, event.currentTarget.value)}
                        />
                        {issue && (
                          <p class="bm-error" id={issueId}>
                            {issue.message}
                          </p>
                        )}
                      </td>
                    )
                  })}
                  <td class="bm-td">
                    <button
                      type="button"
                      class="bm-icon-btn bm-danger"
                      aria-label={`Remove the redirect from ${row.from || `row ${index + 1}`}`}
                      title="Remove"
                      onClick={() => remove(index)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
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
            body="Leave the redirects without saving?"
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
