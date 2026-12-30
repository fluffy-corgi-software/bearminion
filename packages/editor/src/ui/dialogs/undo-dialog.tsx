import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ApiIssue, UndoChange, UndoFile, UndoPlan, UndoResult, VersionCommit } from '../../api-types.js'
import { getUndo, undoVersion, versionFileUrl } from '../api-client.js'
import { documentLabel } from '../history/shared.js'
import { canPick, groupFiles, initialPicks, type Picks, safeIds, setPicks, ticked, undoLabel } from '../history/undo-picks.js'
import { ScrollLock } from '../scroll-lock.js'
import { SkeletonLines } from '../shell/loading.js'
import { useEditor } from '../state/editor.js'
import { DialogClose, useDialogFocus } from './dialog.js'

/** A checkbox that stands for several: on, off, or in between. */
function GroupBox({
  ids,
  picks,
  label,
  disabled,
  onPick,
}: {
  ids: readonly string[]
  picks: Picks
  label: string
  disabled: boolean
  onPick: (ids: readonly string[], on: boolean) => void
}) {
  const box = useRef<HTMLInputElement>(null)
  const state = ticked(ids, picks)
  useLayoutEffect(() => {
    if (box.current) box.current.indeterminate = state === 'some'
  }, [state])
  return (
    <input
      type="checkbox"
      ref={box}
      aria-label={label}
      checked={state === 'all'}
      disabled={disabled}
      onChange={() => onPick(ids, state !== 'all')}
    />
  )
}

/** What the undo does to a document or a file it takes whole. */
function wholeText(file: UndoFile, change: UndoChange): string {
  const noun = file.asset ? 'image' : change.kind === 'file' ? 'file' : /(?:^|\/)taxonomies\//.test(file.key ?? '') ? 'term' : 'page'
  if (change.deletes) return `This commit added the ${noun}. Undoing it deletes the ${noun}.`
  if (change.label === 'Deleted') return `This commit deleted the ${noun}. Undoing it brings the ${noun} back.`
  return `Undoing it puts the whole ${noun} back as it was before this commit.`
}

/** What the file says now, struck through, and what it says after the undo. */
function NowAndAfter({ change }: { change: UndoChange }) {
  const { now, after, state } = change
  if (now === undefined && after === undefined) return null
  const same = state === 'undone'
  return (
    <span class="bm-diff-values">
      {now !== undefined && (
        <span class={same ? 'bm-diff-chip' : 'bm-diff-chip bm-diff-old'}>
          <span class="bm-visually-hidden">Now: </span>
          {now}
        </span>
      )}
      {!same && now !== undefined && after !== undefined && (
        <span class="bm-diff-arrow" aria-hidden="true">
          →
        </span>
      )}
      {!same && after !== undefined && (
        <span class="bm-diff-chip bm-diff-new">
          <span class="bm-visually-hidden">After the undo: </span>
          {after}
        </span>
      )}
    </span>
  )
}

/** One change: its checkbox, or why it has none, and the file now → after the undo. */
function ChangeRow({
  file,
  name,
  change,
  commit,
  picks,
  disabled,
  onPick,
}: {
  file: UndoFile
  name: string
  change: UndoChange
  commit: VersionCommit
  picks: Picks
  disabled: boolean
  onPick: (ids: readonly string[], on: boolean) => void
}) {
  const open = canPick(change)
  const whole = change.kind === 'page' || change.kind === 'file'
  const picture = file.asset && change.label === 'Deleted' && commit.parent && /\.(png|jpe?g|gif|webp|avif|svg)$/i.test(file.path)
  return (
    <li class={open ? 'bm-undo-row' : 'bm-undo-row bm-undo-row-off'}>
      {open ? (
        <input
          type="checkbox"
          aria-label={`${name}: ${change.label}`}
          checked={picks.has(change.id)}
          disabled={disabled}
          onChange={(event) => onPick([change.id], event.currentTarget.checked)}
        />
      ) : (
        <span aria-hidden="true" />
      )}
      <div class="bm-undo-what">
        <span class="bm-undo-label">
          {change.label}
          {change.deletes && open && <span class="bm-badge bm-badge-delete">Deletes it</span>}
          {change.publishes && open && <span class="bm-badge">Publishes it</span>}
          {change.state === 'undone' && <span class="bm-badge">Already undone</span>}
        </span>
        {change.path !== undefined && <span class="bm-diff-path">{change.path}</span>}
        {whole && open && <span class="bm-undo-note">{wholeText(file, change)}</span>}
        {change.reason !== undefined && <span class="bm-undo-note">{change.reason}</span>}
        {picture && change.state !== 'undone' && (
          <img class="bm-undo-image" src={versionFileUrl(commit.parent as string, file.path)} alt="" loading="lazy" />
        )}
        {(!whole || change.state === 'changed') && <NowAndAfter change={change} />}
      </div>
    </li>
  )
}

function FileGroup({
  file,
  commit,
  picks,
  disabled,
  withBox,
  onPick,
}: {
  file: UndoFile
  commit: VersionCommit
  picks: Picks
  disabled: boolean
  /** A checkbox for the whole file, beside those of its changes. */
  withBox: boolean
  onPick: (ids: readonly string[], on: boolean) => void
}) {
  const { doc } = useEditor()
  const known = documentLabel(file.key, file.path, doc.pages.value)
  const name = known === file.path ? (file.title ?? file.path.slice(file.path.lastIndexOf('/') + 1)) : known
  const ids = safeIds([file])
  return (
    <section class="bm-undo-file" aria-label={name}>
      <h3 class="bm-undo-file-head">
        {withBox && ids.length > 1 && (
          <GroupBox ids={ids} picks={picks} label={`Everything in ${name}`} disabled={disabled} onPick={onPick} />
        )}
        <span class="bm-undo-file-name">{name}</span>
        <span class="bm-diff-path">{file.path}</span>
      </h3>
      <ul>
        {file.changes.map((change) => (
          <ChangeRow
            key={change.id}
            file={file}
            name={name}
            change={change}
            commit={commit}
            picks={picks}
            disabled={disabled}
            onPick={onPick}
          />
        ))}
      </ul>
    </section>
  )
}

/** "About › sections.0.props.image.src: Image file not found". */
const issueText = (issue: ApiIssue): string => `${issue.document ? `${issue.document} › ` : ''}${issue.path}: ${issue.message}`

/**
 * Choose what to undo: everything a commit changed, against the files as they are now, each with a checkbox. Undoing the
 * picked ones is one new commit; the rest of the files stays as it is.
 */
export function UndoDialog({
  commit,
  commits,
  onUndone,
  onSettled,
  onClose,
}: {
  /** From the list: with `branch` when it waits on a pull request. */
  commit: VersionCommit
  /** An undo makes a commit. False for a local project with `git` off. */
  commits: boolean
  /** Written. The dev server's reload is still held back. */
  onUndone: (result: UndoResult) => void
  /** The editor has caught up with what was written to the files `keys`, unless it is reloading anyway. */
  onSettled: (keys: readonly string[]) => void
  onClose: () => void
}) {
  const { doc, session } = useEditor()
  const root = useRef<HTMLDivElement>(null)
  const [plan, setPlan] = useState<UndoPlan | null>(null)
  const [picks, setPicked] = useState<Picks>(new Set())
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<{ message: string; lines: string[] } | null>(null)
  const closing = useRef(onClose)
  closing.current = () => {
    if (!busy) onClose()
  }

  useDialogFocus(root)
  useLayoutEffect(() => {
    const node = root.current
    const rootNode = node?.getRootNode()
    const opener = rootNode instanceof ShadowRoot || rootNode instanceof Document ? rootNode.activeElement : null
    node?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      closing.current()
    }
    node?.addEventListener('keydown', onKey)
    return () => {
      node?.removeEventListener('keydown', onKey)
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])

  async function load(): Promise<void> {
    const result = await getUndo(commit)
    if (!result.ok) {
      setFailed({ message: result.message, lines: [] })
      return
    }
    setPlan(result.value)
    setPicked(initialPicks(result.value.files))
  }
  useEffect(() => {
    void load()
  }, [commit.sha])

  async function undo() {
    if (!plan || picks.size === 0 || busy) return
    setBusy(true)
    setFailed(null)
    let undone = false
    // The dev server reloads the page for each file written: held until all of them are.
    const reloading = await session.writeLists(async () => {
      const result = await undoVersion(commit, { changes: [...picks], fingerprint: plan.fingerprint })
      if (result.ok) {
        undone = true
        onUndone(result.value)
        return
      }
      setBusy(false)
      const named = result.issues.filter((issue) => issue.message !== result.message)
      setFailed({ message: result.message, lines: named.map(issueText) })
      // What is there now is not what was chosen from.
      if (result.error === 'versions_moved') await load()
    })
    if (!undone || reloading) return
    onSettled(plan.files.filter((file) => file.changes.some((change) => picks.has(change.id))).map((file) => file.key ?? file.path))
  }

  const pick = (ids: readonly string[], on: boolean) => {
    if (plan) setPicked(setPicks(plan.files, picks, ids, on))
  }
  const groups = plan && groupFiles(plan.files)
  const safe = plan ? safeIds(plan.files) : []
  const choices = plan ? plan.files.flatMap((file) => file.changes).filter(canPick).length : 0
  const pullRequests = doc.catalog.value?.separateDrafts === true
  const note = !commits
    ? 'The files are written to the project. Commit them yourself.'
    : pullRequests
      ? 'This adds one commit to a pull request, and is published when that is merged.'
      : 'This adds one new commit. Nothing in the history is rewritten.'

  return (
    <div
      class="bm-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closing.current()
      }}
    >
      <ScrollLock />
      <div class="bm-modal bm-undo-window" role="dialog" aria-modal="true" aria-label="Choose what to undo" tabIndex={-1} ref={root}>
        <div class="bm-modal-head">
          <h2 class="bm-dialog-title">Choose what to undo</h2>
          <span class="bm-meta-tag" title={commit.message}>
            {commit.short} · {commit.message}
          </span>
          <DialogClose onClose={() => closing.current()} />
        </div>
        {plan && safe.length > 0 && (
          <label class="bm-checkbox bm-undo-all">
            <GroupBox ids={safe} picks={picks} label="Select all" disabled={busy} onPick={pick} />
            Select all
            <span class="bm-undo-count" aria-live="polite">
              {picks.size} of {choices} selected
            </span>
          </label>
        )}
        <div class="bm-undo-body" aria-busy={plan === null && failed === null}>
          {plan === null && failed === null && <SkeletonLines label="Comparing the commit with the files as they are now." />}
          {plan && choices === 0 && <p class="bm-note">There is nothing left to undo in this commit.</p>}
          {groups?.files.map((file) => (
            <FileGroup key={file.path} file={file} commit={commit} picks={picks} disabled={busy} withBox onPick={pick} />
          ))}
          {groups && groups.since.length > 0 && (
            <section class="bm-undo-since" aria-label="Changed since">
              <h3 class="bm-undo-since-title">Changed since</h3>
              <p class="bm-note">These were edited again after this commit. Undoing one loses the newer value, the one crossed out.</p>
              {groups.since.map((file) => (
                <FileGroup key={file.path} file={file} commit={commit} picks={picks} disabled={busy} withBox={false} onPick={pick} />
              ))}
            </section>
          )}
        </div>
        <div class="bm-undo-foot">
          {failed && (
            <div class="bm-error" role="alert">
              {failed.message}
              {failed.lines.length > 0 && (
                <ul>
                  {failed.lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <p class="bm-hint">{note}</p>
          <div class="bm-actions">
            <button
              type="button"
              class="bm-primary"
              disabled={picks.size === 0}
              aria-disabled={busy || undefined}
              aria-busy={busy}
              onClick={() => void undo()}
            >
              {busy && <span class="bm-spin" aria-hidden="true" />}
              {busy ? 'Undoing…' : undoLabel(picks.size)}
            </button>
            <button type="button" class="bm-tertiary" onClick={() => closing.current()}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
