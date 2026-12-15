import { useEffect, useId, useRef, useState } from 'preact/hooks'
import { Icon } from '../icons.js'
import { usePanelBox } from './panel-box.js'

/**
 * A select whose options each carry a line that says what they mean. The trigger keeps the focus. Keyboard: arrows,
 * Enter or Space open it; then arrows move, Enter or Space picks, Escape closes.
 */
export function OptionSelect<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  /** `tag`: a short code beside the name, such as `301`. */
  options: readonly { value: T; label: string; description: string; tag?: string }[]
  onChange: (value: T) => void
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const box = usePanelBox(open, () => trigger.current)
  const chosen = options.find((option) => option.value === value)

  useEffect(() => {
    list.current?.querySelector('.bm-combo-active')?.scrollIntoView({ block: 'nearest' })
  }, [active, box !== null])

  function show() {
    setActive(
      Math.max(
        0,
        options.findIndex((option) => option.value === value),
      ),
    )
    setOpen(true)
  }

  function pick(index: number) {
    const option = options[index]
    if (option) onChange(option.value)
    setOpen(false)
  }

  function onKeyDown(event: KeyboardEvent) {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (step !== 0) {
      event.preventDefault()
      if (open) setActive(Math.min(Math.max(active + step, 0), options.length - 1))
      else show()
    } else if (open && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      pick(active)
    } else if (open && event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
  }

  return (
    <div class="bm-field">
      <span class="bm-label" id={`${id}-label`}>
        {label}
      </span>
      <button
        ref={trigger}
        type="button"
        class="bm-option-trigger"
        role="combobox"
        aria-labelledby={`${id}-label`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-option-${active}` : undefined}
        onClick={() => {
          // Safari does not focus a button that is clicked, and the keys and the blur need it.
          trigger.current?.focus()
          if (open) setOpen(false)
          else show()
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      >
        {chosen?.label}
        {chosen?.tag && <span class="bm-mono-muted">{chosen.tag}</span>}
        <Icon name="chevron-down" size={16} />
      </button>
      {open && box && (
        <div class="bm-combo-panel" style={box}>
          <div class="bm-combo-list bm-option-list" role="listbox" id={`${id}-list`} aria-labelledby={`${id}-label`} ref={list}>
            {options.map((option, index) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/useFocusableInteractive: the trigger owns focus and the keys (aria-activedescendant).
              <div
                key={option.value}
                id={`${id}-option-${index}`}
                role="option"
                aria-selected={option.value === value}
                class={index === active ? 'bm-combo-option bm-combo-active' : 'bm-combo-option'}
                // Pressing on an option keeps the focus on the trigger, so its blur does not close the list first.
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActive(index)}
                onClick={() => pick(index)}
              >
                <span class="bm-option-name">
                  {option.label}
                  {option.tag && <span class="bm-combo-value">{option.tag}</span>}
                </span>
                <span class="bm-option-text">{option.description}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
