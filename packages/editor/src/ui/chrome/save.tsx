import { Icon } from '../icons.js'
import { POPOVER_TRIGGER } from '../shell/popover.js'

export type SaveStage = 'idle' | 'loading' | 'saving' | 'reloading'

const STAGE_LABEL: Record<Exclude<SaveStage, 'idle'>, string> = { loading: 'Loading…', saving: 'Saving…', reloading: 'Reloading…' }

/**
 * The save state and Save in one block, flush with the corner of the window: "Saved" while there is nothing to write,
 * then Save with ⌘S, and beside it how many changes wait, which opens the list of them. The block keeps its width in
 * every state, so nothing in the bar moves.
 */
export function SaveControl({
  dirty,
  stage = 'idle',
  changes,
  reviewing,
  onSave,
  onReview,
}: {
  dirty: boolean
  stage?: SaveStage
  changes: number
  /** The list of changes is open. */
  reviewing: boolean
  onSave: () => void
  /** Left out where there is no list: a screen's own file (a term), whose form already shows it. */
  onReview?: () => void
}) {
  const busy = stage !== 'idle'
  const count = changes > 0 ? ` · ${changes} ${changes === 1 ? 'change' : 'changes'}` : ''
  return (
    <div class="bm-save-block">
      <button
        type="button"
        class={stage !== 'loading' && (busy || dirty) ? 'bm-save' : 'bm-save bm-save-clean'}
        aria-keyshortcuts="Control+S Meta+S"
        aria-busy={busy}
        disabled={busy || !dirty}
        onClick={onSave}
      >
        {busy ? (
          <>
            <span class="bm-spin" aria-hidden="true" />
            {STAGE_LABEL[stage]}
          </>
        ) : dirty ? (
          <>
            Save
            <kbd aria-hidden="true">⌘S</kbd>
          </>
        ) : (
          <>
            <span class="bm-dot" aria-hidden="true" />
            Saved
          </>
        )}
      </button>
      {dirty && !busy && onReview && (
        <button
          type="button"
          class={reviewing ? 'bm-save-review bm-save-review-on' : 'bm-save-review'}
          aria-haspopup="dialog"
          aria-expanded={reviewing}
          aria-label={`Unsaved${count}`}
          title="Review unsaved changes"
          onClick={onReview}
          {...{ [POPOVER_TRIGGER]: '' }}
        >
          {changes > 0 && <span>{changes}</span>}
          <Icon name="chevron-down" size={14} />
        </button>
      )}
    </div>
  )
}

/** Commit what is saved but not committed, when the site runs with git. */
export function CommitButton({ files, onCommit }: { files: number; onCommit: () => void }) {
  return (
    <button
      type="button"
      class="bm-topbar-btn bm-topbar-commit"
      aria-label={`Commit changes (${files} ${files === 1 ? 'file' : 'files'})`}
      title="Commit changes…"
      disabled={files === 0}
      onClick={onCommit}
    >
      <Icon name="git-commit" size={18} />
      {files > 0 && <span class="bm-topbar-badge">{files}</span>}
    </button>
  )
}
