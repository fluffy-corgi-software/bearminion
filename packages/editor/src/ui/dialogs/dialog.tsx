import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'
import { type IconName, Icon } from '../icons.js'
import { ScrollLock } from '../scroll-lock.js'

/** Focus stays on the primary action; Tab cycles inside the dialog. Shared by the alert dialogs. */
export function useDialogFocus(root: { current: HTMLDivElement | null }) {
  // Layout effect: focus is inside before the dialog is painted, so an Escape pressed the moment it appears is the
  // dialog's, not the screen's behind it.
  useLayoutEffect(() => {
    const dialog = root.current
    dialog?.querySelector<HTMLButtonElement>('.bm-primary')?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !dialog) return
      const items = [...dialog.querySelectorAll<HTMLElement>(':is(button, input):not(:disabled, [tabindex="-1"])')]
      if (items.length === 0) return
      const rootNode = dialog.getRootNode()
      const active = rootNode instanceof ShadowRoot ? rootNode.activeElement : document.activeElement
      const index = items.indexOf(active as HTMLElement)
      event.preventDefault()
      const next = event.shiftKey
        ? items[(index <= 0 ? items.length : index) - 1]
        : items[index < 0 || index === items.length - 1 ? 0 : index + 1]
      next?.focus()
    }
    dialog?.addEventListener('keydown', onKey)
    return () => dialog?.removeEventListener('keydown', onKey)
  }, [])
}

/** Alert layout: [icon tile] [title / body with the target in bold / muted note] [x], a footer rule, then the buttons. */
function AlertHead({
  tone,
  icon,
  title,
  body,
  note,
  extra,
  onClose,
}: {
  tone: 'warn' | 'danger' | 'neutral'
  icon: IconName
  title: string
  body: ComponentChildren
  note?: string
  /** Block content under the body, such as a list: the body itself is a paragraph. */
  extra?: ComponentChildren
  onClose: () => void
}) {
  return (
    <div class="bm-alert-main">
      <span class={`bm-tile bm-tile-${tone}`} aria-hidden="true">
        <Icon name={icon} />
      </span>
      <div class="bm-alert-copy">
        <h2 class="bm-dialog-title">{title}</h2>
        <p class="bm-alert-body">{body}</p>
        {extra}
        {note && <p class="bm-alert-note">{note}</p>}
      </div>
      <DialogClose onClose={onClose} />
    </div>
  )
}

export function ConfirmDialog({
  label,
  body,
  extra,
  note,
  tone,
  icon,
  confirmLabel,
  danger,
  wide = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  label: string
  body: ComponentChildren
  /** Its own block under the question, the width of the dialog, such as a field that belongs to it. */
  extra?: ComponentChildren
  note?: string
  tone: 'warn' | 'danger' | 'neutral'
  icon: IconName
  confirmLabel: string
  danger?: boolean
  /** Room for a field in `extra`. */
  wide?: boolean
  /** The action is running: a spinner in its button, which takes no second click. */
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  useDialogFocus(root)
  return (
    <div
      class={wide ? 'bm-dialog bm-dialog-confirm-wide' : 'bm-dialog'}
      role="alertdialog"
      aria-modal="true"
      aria-label={label}
      ref={root}
      // Centred without a transform: a dropdown in `extra` is placed against the window.
      style="top:24%;left:0;right:0;margin-inline:auto;"
    >
      <AlertHead tone={tone} icon={icon} title={label} body={body} note={note} onClose={onCancel} />
      {extra}
      <div class="bm-actions">
        <button
          type="button"
          class={danger ? 'bm-primary bm-danger' : 'bm-primary'}
          aria-disabled={busy || undefined}
          aria-busy={busy}
          onClick={() => {
            if (!busy) onConfirm()
          }}
        >
          {busy && <span class="bm-spin" aria-hidden="true" />}
          {confirmLabel}
        </button>
        <button type="button" class="bm-tertiary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}

/** Something the person has to know, not decide: the same alert as {@link ConfirmDialog}, with one button that closes it. */
export function NoticeDialog({
  label,
  body,
  extra,
  note,
  tone,
  icon,
  onClose,
}: {
  label: string
  body: ComponentChildren
  extra?: ComponentChildren
  note?: string
  tone: 'warn' | 'danger' | 'neutral'
  icon: IconName
  onClose: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  useDialogFocus(root)
  return (
    <div
      class="bm-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-label={label}
      ref={root}
      style="top:24%;left:50%;transform:translateX(-50%);"
    >
      <AlertHead tone={tone} icon={icon} title={label} body={body} note={note} extra={extra} onClose={onClose} />
      <div class="bm-actions">
        <button type="button" class="bm-primary" onClick={onClose}>
          OK
        </button>
      </div>
    </div>
  )
}

/** Leaving the page with unsaved edits. Discard is a secondary destructive action, so it sits on the left. */
export function LeaveDialog({ onSave, onDiscard, onCancel }: { onSave: () => void; onDiscard: () => void; onCancel: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  useDialogFocus(root)
  return (
    <div
      class="bm-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-label="Unsaved changes"
      ref={root}
      style="top:24%;left:50%;transform:translateX(-50%);"
    >
      <AlertHead
        tone="warn"
        icon="alert"
        title="Unsaved changes"
        body="You have unsaved changes. Save them before leaving this page?"
        note="Discard throws them away and reloads from the saved files."
        onClose={onCancel}
      />
      <div class="bm-actions">
        <button type="button" class="bm-primary" onClick={onSave}>
          Save
        </button>
        <button type="button" class="bm-tertiary" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" class="bm-tertiary bm-danger bm-actions-remove" onClick={onDiscard}>
          Discard
        </button>
      </div>
    </div>
  )
}

/**
 * A form as a modal over the editor. Escape, the X and a click on the backdrop close it, and focus goes back to the
 * button that opened it.
 */
export function FormDialog({
  label,
  meta,
  onClose,
  children,
}: {
  label: string
  /** The file it writes, beside the title. */
  meta?: string
  onClose: () => void
  children: ComponentChildren
}) {
  const dialog = useRef<HTMLDivElement>(null)
  // Before paint, so a key pressed the moment the dialog appears already reaches it.
  useLayoutEffect(() => {
    const node = dialog.current
    const rootNode = node?.getRootNode()
    const opener = rootNode instanceof ShadowRoot || rootNode instanceof Document ? rootNode.activeElement : null
    node?.querySelector<HTMLInputElement>('input')?.select()
    const onKey = (event: KeyboardEvent) => {
      // A list open in the form closes first, and says so by preventing the default.
      if (event.key !== 'Escape' || event.defaultPrevented) return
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

/** The X in a dialog's top right corner. Only for dialogs that can be dismissed without doing anything. */
export function DialogClose({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" class="bm-icon-btn bm-close bm-dialog-x" aria-label="Close" title="Close (Esc)" onClick={onClose}>
      <Icon name="x" size={16} />
    </button>
  )
}
