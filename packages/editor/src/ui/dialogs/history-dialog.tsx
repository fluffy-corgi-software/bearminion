import { useMemo, useRef, useState } from 'preact/hooks'
import { groupChanges } from '../../changes.js'
import { changeSummary, clock, stepChanges } from '../history/shared.js'
import { Icon } from '../icons.js'
import { useEditor } from '../state/editor.js'
import { ChangeRow } from './changes-dialog.js'
import { DialogClose, useDialogFocus } from './dialog.js'

/** Ctrl+Z history of the open document in this tab, newest first. Picking a step goes there, as undo and redo would. */
function Steps() {
  const { undo, doc, ui } = useEditor()
  const { steps, current } = undo.steps.value
  const labels = doc.catalog.value?.sectionLabels ?? {}
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  const changes = useMemo(
    () => steps.map((step, index) => (index === 0 ? [] : stepChanges(steps[index - 1] ?? step, step, labels))),
    // `labels` comes from the catalog, which does not change while the editor is open.
    [steps],
  )
  if (steps.length <= 1) {
    return <p class="bm-note">No edits yet. Every change you make here is a step you can go back to until you close this tab.</p>
  }
  const rows = steps.map((step, index) => ({ step, index })).reverse()
  return (
    <ul class="bm-versions">
      {rows.map(({ step, index }) => {
        const list = changes[index] ?? []
        const isOpen = openIndex === index
        const undone = index > current
        return (
          <li key={index} class={undone ? 'bm-version bm-version-undone' : 'bm-version'}>
            <div class="bm-version-row">
              {index === 0 ? (
                <span class="bm-icon-btn" aria-hidden="true" />
              ) : (
                <button
                  type="button"
                  class="bm-icon-btn"
                  aria-expanded={isOpen}
                  aria-label={`${isOpen ? 'Hide' : 'Show'} what step ${index} changed`}
                  onClick={() => setOpenIndex(isOpen ? null : index)}
                >
                  <Icon name={isOpen ? 'chevron-up' : 'chevron-down'} size={16} />
                </button>
              )}
              <span class="bm-version-when">
                <span class="bm-version-line">
                  <span class="bm-version-rel">{index === 0 ? 'Start' : changeSummary(list.map((entry) => entry.item)) || 'Edit'}</span>
                  <span class="bm-version-abs">{step.at ? clock(step.at) : ''}</span>
                </span>
                {undone && <span class="bm-version-sum">Undone</span>}
              </span>
              {index === current ? (
                <span class="bm-badge bm-badge-on">now</span>
              ) : (
                <button
                  type="button"
                  class="bm-restore"
                  aria-label={index < current ? `Go back to step ${index}` : `Redo up to step ${index}`}
                  onClick={() => {
                    if (undo.goTo(index)) ui.status.value = index < current ? 'Went back.' : 'Redone.'
                  }}
                >
                  <Icon name={index < current ? 'undo' : 'redo'} size={14} />
                  {index < current ? 'Go back' : 'Redo'}
                </button>
              )}
            </div>
            {isOpen && (
              <div class="bm-version-diff">
                {list.length === 0 ? (
                  <p class="bm-note">Nothing that is shown as a field.</p>
                ) : (
                  (['page', 'site'] as const).map((scope) => {
                    const entries = list.filter((entry) => entry.scope === scope).map((entry) => entry.item)
                    return groupChanges(entries).map((area) => (
                      <section key={`${scope}:${area.area}`} aria-label={area.area}>
                        <h3 class="bm-changes-area">{scope === 'site' ? `Site › ${area.area}` : area.area}</h3>
                        <ul>
                          {area.entries.map((item) => (
                            <ChangeRow key={`${item.field}:${item.kind}`} item={item} scope={scope} />
                          ))}
                        </ul>
                      </section>
                    ))
                  })
                )}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/**
 * The undo steps of the open document and the site settings, from between the top bar's undo and redo. Kept until the
 * tab closes; the commits are on the History screen.
 */
export function HistoryDialog({ onClose }: { onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  useDialogFocus(root)
  return (
    <div
      class="bm-dialog bm-changes"
      role="dialog"
      aria-modal="true"
      aria-label="Undo history"
      ref={root}
      style="top:12%;left:50%;transform:translateX(-50%);"
    >
      <div class="bm-dialog-head">
        <div class="bm-dialog-heading">
          <h2 class="bm-dialog-title">Undo history</h2>
          <p class="bm-dialog-sub">Edits to this page and the site settings, kept until you close this tab.</p>
        </div>
        <DialogClose onClose={onClose} />
      </div>
      <div class="bm-changes-list">
        <Steps />
      </div>
    </div>
  )
}
