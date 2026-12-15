import { useComputed } from '@preact/signals'
import { DEVICE_WIDTHS, savesFromTopBar, showsPage, undoPosition, type Viewport } from '../../shell.js'
import { CommitButton, SaveControl } from '../chrome/save.js'
import { unsavedFiles } from '../dialogs/editor-dialogs.js'
import { Icon, type IconName } from '../icons.js'
import { useEditor } from '../state/editor.js'
import { LanguagePicker } from './languages.js'
import { POPOVER_TRIGGER } from './popover.js'

function IconButton({
  icon,
  label,
  title,
  disabled,
  pressed,
  onClick,
}: {
  icon: IconName
  label: string
  title?: string
  disabled?: boolean
  pressed?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      class={pressed ? 'bm-topbar-btn bm-topbar-btn-on' : 'bm-topbar-btn'}
      aria-label={label}
      title={title ?? label}
      disabled={disabled}
      aria-pressed={pressed}
      onClick={onClick}
    >
      <Icon name={icon} size={18} />
    </button>
  )
}

/** The open document's name (on an archive, its term's), cut to what fits. Its address is in the tooltip and on the inspector's Page tab. */
function DocumentTitle() {
  const { doc, ui } = useEditor()
  const ref = doc.ref.value
  const page = doc.page.value
  // Every archive of a taxonomy shares one template, so its own title would be the same on all of them.
  const term = ref.kind === 'archive' && ref.taxonomy ? doc.terms.value[ref.taxonomy]?.find((item) => item.slug === page?.slug) : undefined
  const title = term?.title || page?.title || doc.savedSlug.value
  if (!ui.loaded.value)
    return (
      <span class="bm-topbar-title" aria-hidden="true">
        <span class="bm-skeleton bm-topbar-title-loading" />
      </span>
    )
  const address = ref.kind === 'listing' || ref.kind === 'archive' ? location.pathname : (doc.href.value ?? location.pathname)
  return (
    <span class="bm-topbar-title" title={`${title}\n${address}`}>
      {title}
    </span>
  )
}

/** Undo and redo, and between them where you are in this tab's steps, which opens the list of them. */
function UndoControls({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const editor = useEditor()
  const { undo } = editor
  const { step, of } = undoPosition(undo.steps.value)
  return (
    <div class="bm-undo" data-undo>
      <IconButton icon="undo" label="Undo" title="Undo (⌘Z)" disabled={!undo.undoable.value} onClick={editor.stepUndo} />
      <button
        type="button"
        class={open ? 'bm-topbar-btn bm-topbar-btn-on bm-undo-steps' : 'bm-topbar-btn bm-undo-steps'}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Undo history, step ${step} of ${of}`}
        title="Undo history"
        disabled={of === 0}
        onClick={onToggle}
        {...{ [POPOVER_TRIGGER]: '' }}
      >
        {step}/{of}
      </button>
      <IconButton icon="redo" label="Redo" title="Redo (⇧⌘Z)" disabled={!undo.redoable.value} onClick={editor.stepRedo} />
    </div>
  )
}

const VIEWPORTS: readonly { id: Viewport; label: string; icon: IconName }[] = [
  { id: 'desktop', label: 'Desktop', icon: 'monitor' },
  { id: 'tablet', label: `Tablet · ${DEVICE_WIDTHS.tablet}px`, icon: 'tablet' },
  { id: 'mobile', label: `Mobile · ${DEVICE_WIDTHS.mobile}px`, icon: 'smartphone' },
]

/** Desktop edits the page; tablet and mobile show it in a device frame. */
function ViewportSwitch() {
  const { ui } = useEditor()
  const current = ui.viewport.value
  return (
    <div class="bm-viewport" role="radiogroup" aria-label="Viewport">
      {VIEWPORTS.map((item) => (
        <button
          key={item.id}
          type="button"
          role="radio"
          aria-checked={current === item.id}
          aria-label={item.label}
          title={item.label}
          class={current === item.id ? 'bm-viewport-on' : undefined}
          onClick={() => {
            ui.viewport.value = item.id
          }}
        >
          <Icon name={item.icon} size={18} />
        </button>
      ))}
    </div>
  )
}

/**
 * The bar over the canvas. The language being edited comes first on every screen. With the page in view: its title,
 * undo and redo, the viewport, the inspector, preview and Save. A screen that covers the page has its own heading and
 * the navigation marks it, so there nothing follows the language, Preview has nothing to show, and Save appears only
 * while something waits to be written. In preview a slimmer bar has the viewport and the way out.
 */
export function TopBar() {
  const editor = useEditor()
  const { doc, ui, session, chrome } = editor
  const view = ui.view.value
  const dialog = ui.dialog.value?.kind
  const screen = ui.screenSave.value
  const screenDirty = screen?.dirty ?? false
  const dirty = screenDirty || doc.dirty.value
  const stage = ui.saveStage.value
  const changes = useComputed(() => (doc.dirty.value ? unsavedFiles(doc).reduce((sum, file) => sum + file.entries.length, 0) : 0)).value
  const git = ui.gitState.value
  const toggle = (kind: 'history' | 'changes') => {
    ui.dialog.value = ui.dialog.peek()?.kind === kind ? null : { kind }
  }

  if (ui.previewing.value) {
    return (
      <header class="bm-topbar bm-topbar-preview bm-chrome">
        <div class="bm-topbar-left">
          <span class="bm-topbar-preview-note">Preview · how visitors see this page</span>
        </div>
        <ViewportSwitch />
        <div class="bm-topbar-right">
          <button type="button" class="bm-exit-preview" onClick={chrome.exitPreview}>
            <Icon name="x" size={14} />
            Exit preview
            <kbd aria-hidden="true">Esc</kbd>
          </button>
        </div>
      </header>
    )
  }

  const page = showsPage(view)
  return (
    <header class="bm-topbar bm-chrome">
      <div class="bm-topbar-left">
        <LanguagePicker />
        {page && (
          <>
            <DocumentTitle />
            <UndoControls open={dialog === 'history'} onToggle={() => toggle('history')} />
          </>
        )}
      </div>
      {page && <ViewportSwitch />}
      <div class="bm-topbar-right">
        {view === 'canvas' && (
          <IconButton
            icon="panel-right"
            label={ui.open.value ? 'Hide inspector' : 'Show inspector'}
            title={`${ui.open.value ? 'Hide' : 'Show'} inspector (⌘E)`}
            pressed={ui.open.value}
            onClick={() => {
              ui.open.value = !ui.open.peek()
            }}
          />
        )}
        {git?.enabled && git.repo && (
          <CommitButton
            files={git.files.length}
            onCommit={() => {
              ui.dialog.value = { kind: 'commit' }
            }}
          />
        )}
        {savesFromTopBar(view) && (
          <button type="button" class="bm-preview-btn" title="Preview without the editor" onClick={chrome.enterPreview}>
            <Icon name="eye" size={18} />
            <span class="bm-preview-text">Preview</span>
          </button>
        )}
        {(savesFromTopBar(view) || screen !== null || dirty || stage !== 'idle') && (
          <SaveControl
            dirty={dirty}
            stage={ui.loaded.value ? stage : 'loading'}
            changes={screenDirty ? 0 : changes}
            reviewing={dialog === 'changes'}
            onSave={() => void session.saveAndGo(null)}
            {...(screenDirty ? {} : { onReview: () => toggle('changes') })}
          />
        )}
      </div>
    </header>
  )
}
