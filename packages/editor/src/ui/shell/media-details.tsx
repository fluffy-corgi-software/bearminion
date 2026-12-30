import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { ImageUse, UploadedImage } from '../../api-types.js'
import { cleanAlt, isBlankAlt, MAX_ALT_LENGTH } from '../../image-alts.js'
import { fileTypeOf, fillableUses, type LibraryTexts, libraryTexts, textsChanged } from '../../media-ui.js'
import { relativeTime } from '../../shell.js'
import { formatBytes } from '../../upload-rules.js'
import { saveImageAlt } from '../api-client.js'
import { ConfirmDialog, DialogClose } from '../dialogs/dialog.js'
import { isTyping } from '../dom.js'
import { Icon } from '../icons.js'
import { previewSrc } from '../image-field.js'
import { ScrollLock } from '../scroll-lock.js'
import { useEditor } from '../state/editor.js'
import { languageName } from './languages.js'
import { Command } from './status-view.js'

const FOCUSABLE = 'button:not(:disabled, [tabindex="-1"]), input:not(:disabled), textarea:not(:disabled), a[href]'

/**
 * One image of the library: the whole picture, what is known of the file, every place that shows it, and the alt text
 * it brings along when someone picks it. The arrows go through the images in the order the screen lists them.
 */
export function MediaDetails({
  image,
  usages,
  position,
  total,
  covered,
  onStep,
  onOpen,
  onSaved,
  onReplace,
  onDelete,
  onClose,
}: {
  image: UploadedImage
  /** Where it is used, with what only the unsaved drafts add. */
  usages: readonly string[]
  /** Its place in the list, from 1. */
  position: number
  total: number
  /** A question or the image picker stands over the window. */
  covered: boolean
  onStep: (by: 1 | -1) => void
  /** Goes to a page that shows the image. */
  onOpen: (path: string) => void
  /** The library's file is written: reads the list again. */
  onSaved: () => Promise<unknown>
  /** Absent when no saved content uses it. */
  onReplace?: () => void
  /** Absent while something uses it. */
  onDelete?: () => void
  onClose: () => void
}) {
  const { doc, ui, session, edits } = useEditor()
  const dialog = useRef<HTMLDivElement>(null)
  const locales = doc.catalog.value?.locales
  const codes = locales && locales.list.length > 1 ? locales.list : null
  const saved = libraryTexts(image, codes)
  /** What was typed and not saved, for the image at `path`: another image starts from what the library has. */
  const [typed, setTyped] = useState<{ path: string; texts: LibraryTexts }>({ path: image.path, texts: {} })
  const texts = { ...saved, ...(typed.path === image.path ? typed.texts : {}) }
  const dirty = textsChanged(saved, texts)
  const [apply, setApply] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /** What to do once the person agrees to lose the text they typed. */
  const [leaving, setLeaving] = useState<(() => void) | null>(null)
  const [size, setSize] = useState<{ path: string; width: number; height: number } | null>(null)
  /** Pull request mode: written, but the pages show it only once it is merged, so there is nothing to write again. */
  const [sent, setSent] = useState<string | null>(null)
  const fillable = sent === image.path && !dirty ? [] : fillableUses(image.uses ?? [], saved, texts)
  const canSave = !busy && (dirty || (apply && fillable.length > 0))

  const leave = (go: () => void) => {
    if (busy) return
    if (dirty) setLeaving(() => go)
    else go()
  }
  const step = (by: 1 | -1) => {
    if (total > 1)
      leave(() => {
        setError('')
        onStep(by)
      })
  }

  async function save() {
    if (!canSave) return
    setError('')
    setBusy(true)
    const filling = apply && fillable.length > 0
    const cleaned = Object.fromEntries(Object.entries(texts).map(([code, text]) => [code, cleanAlt(text)]))
    // What is being saved is no longer unsaved: the reload that a changed page sets off need not wait for an answer.
    ui.screenSave.value = null
    const write = async () => {
      const result = await saveImageAlt(image.filename, { alt: codes ? cleaned : (cleaned[''] ?? ''), ...(filling ? { apply: true } : {}) })
      if (!result.ok) {
        setError(result.message)
        setBusy(false)
        return
      }
      const { applied, files } = result.value
      const pullRequests = doc.catalog.peek()?.separateDrafts === true
      if (applied.length > 0 && !pullRequests) edits.followImageAlt(image.path, cleaned[locales?.current ?? ''] ?? cleaned[''] ?? '')
      if (pullRequests) setSent(image.path)
      setTyped({ path: image.path, texts: {} })
      const places = applied.length === 0 ? '' : ` It is now used in ${applied.length} ${applied.length === 1 ? 'place' : 'places'}.`
      if (files.length > 0)
        ui.toasts.info(
          pullRequests ? 'The alt text is in a pull request.' : `Saved the alt text.${places}`,
          pullRequests ? { lines: ['Merge it to publish the change.'] } : undefined,
        )
      await onSaved()
      // Written: the reload still to come does not keep the window shut to its keys.
      setBusy(false)
    }
    // Only a page that changes reloads the dev server. The library's own file is nobody's page.
    if (filling) await session.writeLists(write)
    else await write()
  }

  // ⌘S saves the alt text, and what leaves the screen asks first.
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    ui.screenSave.value = dirty && !busy ? { dirty, save: () => saveRef.current(), confirmLeave: (go) => setLeaving(() => go) } : null
    return () => {
      ui.screenSave.value = null
    }
  }, [dirty, busy])

  const keys = useRef({ step, close: () => leave(onClose), asking: false })
  keys.current = { step, close: () => leave(onClose), asking: leaving !== null }
  // Layout effect: focus is inside before the window is painted, so a key pressed the moment it appears is its own.
  useLayoutEffect(() => {
    const node = dialog.current
    const rootNode = node?.getRootNode()
    const activeElement = () => (rootNode instanceof ShadowRoot || rootNode instanceof Document ? rootNode.activeElement : null)
    const opener = activeElement()
    node?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (!node) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (keys.current.asking) setLeaving(null)
        else keys.current.close()
      } else if (keys.current.asking) {
        return
      } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !isTyping(event.target)) {
        event.preventDefault()
        keys.current.step(event.key === 'ArrowLeft' ? -1 : 1)
      } else if (event.key === 'Tab') {
        const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)]
        const index = items.indexOf(activeElement() as HTMLElement)
        const edge = event.shiftKey ? index <= 0 : index === items.length - 1
        if (!edge) return
        event.preventDefault()
        items[event.shiftKey ? items.length - 1 : 0]?.focus()
      }
    }
    node?.addEventListener('keydown', onKey)
    return () => {
      node?.removeEventListener('keydown', onKey)
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])

  // What stood over the window took the focus with it, and so do a button that a save disables and a checkbox that a save
  // leaves without a purpose: back inside, or Escape would be the screen's.
  const asked = covered || leaving !== null
  useLayoutEffect(() => {
    const node = dialog.current
    const rootNode = node?.getRootNode()
    if (asked || !node || !(rootNode instanceof ShadowRoot || rootNode instanceof Document)) return
    const { activeElement } = rootNode
    // The browser takes the focus from a disabled button only when it next draws the page.
    if (!node.contains(activeElement) || activeElement?.matches(':disabled')) node.focus()
  }, [asked, busy])

  const dimensions = size?.path === image.path ? `${size.width} × ${size.height} px` : null
  const facts: [string, string | null][] = [
    ['Type', fileTypeOf(image.filename)],
    ['Dimensions', dimensions ?? '…'],
    ['Size', image.bytes === undefined ? null : formatBytes(image.bytes)],
    ['Changed', image.updatedAt === undefined ? null : `${relativeTime(image.updatedAt)} (${new Date(image.updatedAt).toLocaleString()})`],
  ]
  const uses = image.uses ?? []
  const unsaved = usages.slice(uses.length)

  return (
    <div
      class="bm-scrim bm-details-scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) leave(onClose)
      }}
    >
      <ScrollLock />
      <div class="bm-modal bm-details" role="dialog" aria-modal="true" aria-label={image.filename} tabIndex={-1} ref={dialog}>
        <div class="bm-details-head">
          <h2 class="bm-dialog-title" title={image.filename}>
            {image.filename}
          </h2>
          <span class="bm-details-count" aria-live="polite">
            {position} of {total}
          </span>
          <button
            type="button"
            class="bm-icon-btn"
            aria-label="Previous image"
            title="Previous (←)"
            disabled={total < 2}
            onClick={() => step(-1)}
          >
            <Icon name="chevron-left" size={16} />
          </button>
          <button type="button" class="bm-icon-btn" aria-label="Next image" title="Next (→)" disabled={total < 2} onClick={() => step(1)}>
            <Icon name="chevron-right" size={16} />
          </button>
          <DialogClose onClose={() => leave(onClose)} />
        </div>
        <div class="bm-details-body">
          <div class="bm-details-stage">
            <img
              key={image.path}
              src={previewSrc(image.path)}
              alt={texts[locales?.current ?? ''] ?? texts[''] ?? ''}
              onLoad={(event) => {
                const { naturalWidth: width, naturalHeight: height } = event.currentTarget
                setSize({ path: image.path, width, height })
              }}
            />
          </div>
          <div class="bm-details-side">
            <dl class="bm-details-facts">
              {facts.map(
                ([name, value]) =>
                  value !== null && (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd>{value}</dd>
                    </div>
                  ),
              )}
            </dl>
            <Command command={image.path} tone="block" />

            <form
              class="bm-details-alt"
              onSubmit={(event) => {
                event.preventDefault()
                void save()
              }}
            >
              <h3>Alt text</h3>
              <p class="bm-note">Say what the picture shows. It is filled in wherever you pick this image, and can be changed there.</p>
              {Object.entries(texts).map(([code, text]) => (
                <label key={code} class="bm-stack bm-stack-tight">
                  {codes && <span class="bm-label">{languageName(code)}</span>}
                  <textarea
                    rows={2}
                    maxLength={MAX_ALT_LENGTH}
                    aria-label={codes ? `Alt text, ${languageName(code)}` : 'Alt text'}
                    lang={code || undefined}
                    value={text}
                    onInput={(event) => {
                      const next = event.currentTarget.value
                      setTyped({ path: image.path, texts: { ...(typed.path === image.path ? typed.texts : {}), [code]: next } })
                    }}
                    onKeyDown={(event) => {
                      // One line of text: Enter saves it.
                      if (event.key !== 'Enter' || event.isComposing) return
                      event.preventDefault()
                      void save()
                    }}
                  />
                </label>
              ))}
              {fillable.length > 0 && (
                <label class="bm-checkbox">
                  <input type="checkbox" checked={apply} onChange={(event) => setApply(event.currentTarget.checked)} />
                  Also use it in the {fillable.length === 1 ? '1 place' : `${fillable.length} places`} without an alt text of{' '}
                  {fillable.length === 1 ? 'its' : 'their'} own
                </label>
              )}
              {error && (
                <p class="bm-error" role="alert">
                  {error}
                </p>
              )}
              <div class="bm-actions">
                <button type="submit" class="bm-primary" disabled={!canSave} aria-busy={busy}>
                  {busy && <span class="bm-spin" aria-hidden="true" />}
                  {busy ? 'Saving…' : 'Save alt text'}
                </button>
              </div>
            </form>

            <section class="bm-details-uses" aria-label="Used on">
              <h3>{usages.length === 0 ? 'Not used' : `Used in ${usages.length} ${usages.length === 1 ? 'place' : 'places'}`}</h3>
              {usages.length > 0 && (
                <ul>
                  {uses.map((use, index) => (
                    // One image can be used twice in the same words, such as in two places of a section.
                    <li key={index}>
                      {use.path === undefined ? (
                        <span>{use.where}</span>
                      ) : (
                        <button type="button" class="bm-details-open" onClick={() => leave(() => onOpen(use.path as string))}>
                          {use.where}
                        </button>
                      )}
                      <UseAlt use={use} />
                    </li>
                  ))}
                  {unsaved.map((usage) => (
                    <li key={usage}>{usage}</li>
                  ))}
                </ul>
              )}
            </section>
            {(onReplace || onDelete) && (
              <div class="bm-actions bm-details-actions">
                {onReplace && (
                  <button type="button" class="bm-tertiary" onClick={() => leave(onReplace)}>
                    <Icon name="replace" size={14} />
                    Replace everywhere
                  </button>
                )}
                {onDelete && (
                  <button type="button" class="bm-tertiary bm-danger" onClick={() => leave(onDelete)}>
                    <Icon name="trash" size={14} />
                    Delete image
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        {leaving && (
          <ConfirmDialog
            label="Unsaved alt text"
            tone="warn"
            icon="alert"
            danger
            body={
              <>
                The alt text of <strong>{image.filename}</strong> is not saved.
              </>
            }
            confirmLabel="Discard"
            onConfirm={() => {
              const go = leaving
              ui.screenSave.value = null
              setLeaving(null)
              setTyped({ path: image.path, texts: {} })
              go()
            }}
            onCancel={() => setLeaving(null)}
          />
        )}
      </div>
    </div>
  )
}

/** What a screen reader says at one place that shows the image. Nothing where no alt text belongs. */
function UseAlt({ use }: { use: ImageUse }) {
  if (use.alt === undefined) return null
  if (isBlankAlt(use.alt)) return <span class="bm-details-noalt">No alt text</span>
  return <span class="bm-details-usealt">“{use.alt}”</span>
}
