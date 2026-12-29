import type { RefObject } from 'preact'
import { useEffect, useId, useRef, useState } from 'preact/hooks'
import { publicPath } from '../../public-path.js'
import { Icon } from '../icons.js'
import type { PageSummary } from '../types.js'
import { documentHref } from './pages-form.js'
import { usePanelBox } from './panel-box.js'

/** More than anyone reads: typing narrows the list, and a large site is not drawn at every key. */
const SHOWN = 50

const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/**
 * Where a redirect leads: an address typed by hand, or a published page picked from the list under the field, which
 * narrows by title and address as you type. Keyboard: arrows move, Enter picks, Escape closes.
 */
export function AddressInput({
  label,
  hideLabel = false,
  value,
  onChange,
  pages,
  except = [],
  error = '',
  disabled = false,
  inputRef,
}: {
  label: string
  hideLabel?: boolean
  value: string
  onChange: (value: string) => void
  pages: readonly PageSummary[]
  /** Pages that cannot be picked, such as those being deleted. */
  except?: readonly PageSummary[]
  error?: string
  disabled?: boolean
  inputRef?: RefObject<HTMLInputElement | null>
}) {
  const id = useId()
  const own = useRef<HTMLInputElement>(null)
  const input = inputRef ?? own
  const list = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  /** Typed since it opened: until then the whole list shows, whatever the field holds. */
  const [typed, setTyped] = useState(false)
  const [active, setActive] = useState(-1)
  const options = pages
    .filter((item) => !item.draft && !item.missing && !item.system && !except.includes(item))
    .map((item) => ({ title: item.title, path: publicPath(documentHref(item)) }))
  const needle = typed ? fold(value.trim()) : ''
  const matches = options.filter((option) => fold(`${option.title} ${option.path}`).includes(needle))
  const shown = matches.slice(0, SHOWN)
  // A whole link is typed or pasted, never picked.
  const elsewhere = /^https?:/i.test(value.trim())
  const visible = open && !disabled && !(typed && elsewhere)
  const box = usePanelBox(visible, () => input.current)

  useEffect(() => {
    list.current?.querySelector('.bm-combo-active')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  function show() {
    setOpen(true)
    setTyped(false)
    setActive(-1)
  }

  function pick(path: string) {
    onChange(path)
    setOpen(false)
    input.current?.focus()
  }

  return (
    <div class="bm-field bm-address">
      <label class={hideLabel ? 'bm-visually-hidden' : 'bm-label'} for={`${id}-input`}>
        {label}
      </label>
      <div class="bm-address-box">
        <input
          ref={input}
          id={`${id}-input`}
          type="text"
          class="bm-mono"
          role="combobox"
          autocomplete="off"
          spellcheck={false}
          aria-expanded={visible}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={visible && active >= 0 ? `${id}-option-${active}` : undefined}
          aria-invalid={error !== '' ? true : undefined}
          aria-describedby={error !== '' ? `${id}-error` : undefined}
          placeholder="Search pages or paste a link"
          value={value}
          disabled={disabled}
          onClick={() => {
            if (!open) show()
          }}
          onBlur={() => setOpen(false)}
          onInput={(event) => {
            onChange(event.currentTarget.value)
            setOpen(true)
            setTyped(true)
            setActive(-1)
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              if (visible) setActive(Math.min(active + 1, shown.length - 1))
              else show()
            } else if (event.key === 'ArrowUp' && visible) {
              event.preventDefault()
              setActive(Math.max(active - 1, 0))
            } else if (event.key === 'Enter' && visible && shown[active]) {
              // Enter picks what is highlighted; with nothing highlighted it submits the form, as in any field.
              event.preventDefault()
              pick(shown[active].path)
            } else if (event.key === 'Escape' && visible) {
              event.preventDefault()
              event.stopPropagation()
              setOpen(false)
            }
          }}
        />
        <button
          type="button"
          class="bm-address-toggle"
          tabIndex={-1}
          aria-label="Show pages"
          disabled={disabled}
          // Pressing it keeps the focus in the field, so its blur does not close the list first.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            input.current?.focus()
            if (visible) setOpen(false)
            else show()
          }}
        >
          <Icon name="chevron-down" size={16} />
        </button>
      </div>
      {error !== '' && (
        <p class="bm-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
      {visible && box && (
        <div class="bm-combo-panel" style={box}>
          <div class="bm-combo-list bm-address-list" role="listbox" id={`${id}-list`} aria-label="Pages" ref={list}>
            {shown.length === 0 && <p class="bm-combo-empty">No published page matches.</p>}
            {shown.map((option, index) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/useFocusableInteractive: the combobox input owns focus and the keys (aria-activedescendant).
              <div
                key={option.path}
                id={`${id}-option-${index}`}
                role="option"
                aria-selected={option.path === value}
                class={index === active ? 'bm-combo-option bm-combo-active' : 'bm-combo-option'}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActive(index)}
                onClick={() => pick(option.path)}
              >
                <span class="bm-address-title">{option.title}</span>
                <span class="bm-combo-value">{option.path}</span>
              </div>
            ))}
            {matches.length > shown.length && <p class="bm-combo-empty">{matches.length - shown.length} more. Type to narrow the list.</p>}
          </div>
        </div>
      )}
    </div>
  )
}
