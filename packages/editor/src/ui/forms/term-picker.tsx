import { useId, useRef, useState } from 'preact/hooks'
import type { TermInfo } from '../../api-types.js'
import { namesTerm, searchTerms, termLabel } from '../../terms-ui.js'

/**
 * A searchable term picker: the chosen terms as chips, and a box that lists the terms matching what is typed (a term
 * with parents by its path, `Culture › Theatre`). With `onCreate`, a query no term matches can be added as a new term.
 * One term (`multiple` off) replaces the chosen one. Keyboard: arrows move, Enter picks, Escape closes, Backspace in an
 * empty box removes the last chip.
 */
export function TermPicker({
  label,
  required,
  multiple,
  terms,
  chosen,
  onChange,
  onCreate,
}: {
  label: string
  required: boolean
  multiple: boolean
  /** The taxonomy's terms, those waiting to be created with the entry included. */
  terms: readonly TermInfo[]
  chosen: readonly string[]
  onChange: (slugs: string[]) => void
  /** Adds a term named `title` and answers its key. Absent: no new terms from here. */
  onCreate?: (title: string) => string
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const known = new Set(terms.map((term) => term.slug))
  const matches = searchTerms(terms, query).filter((option) => !chosen.includes(option.slug))
  const creatable = onCreate !== undefined && query.trim() !== '' && !namesTerm(terms, query)
  const choices: ({ kind: 'term'; slug: string; label: string } | { kind: 'create'; title: string })[] = [
    ...matches.map((option) => ({ kind: 'term' as const, ...option })),
    ...(creatable ? [{ kind: 'create' as const, title: query.trim() }] : []),
  ]
  const current = Math.min(active, Math.max(choices.length - 1, 0))

  function pick(index: number) {
    const choice = choices[index]
    if (!choice) return
    const slug = choice.kind === 'term' ? choice.slug : (onCreate?.(choice.title) ?? '')
    if (slug === '') return
    onChange(multiple ? [...chosen, slug] : [slug])
    setQuery('')
    setActive(0)
    // One term: the choice is made, so the list closes. Several: it stays open for the next.
    setOpen(multiple)
    input.current?.focus()
  }

  return (
    <div class="bm-label bm-term-combo-field">
      <span id={`${id}-label`}>
        {label}
        {required && <span class="bm-required"> (required)</span>}
      </span>
      <div class="bm-term-combo" data-term-combo>
        {chosen.length > 0 && (
          <ul class="bm-term-chips" aria-label={`${label}: chosen`}>
            {chosen.map((slug) => {
              const name = known.has(slug) ? termLabel(terms, slug) : slug
              return (
                <li key={slug} class="bm-term-chip" data-chip={slug}>
                  <span>{name}</span>
                  <button
                    type="button"
                    class="bm-term-chip-remove"
                    aria-label={`Remove ${name}`}
                    onClick={() => onChange(chosen.filter((item) => item !== slug))}
                  >
                    ×
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-labelledby={`${id}-label`}
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && choices.length > 0 ? `${id}-option-${current}` : undefined}
          placeholder={onCreate ? 'Search or add…' : 'Search…'}
          value={query}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onInput={(event) => {
            setQuery(event.currentTarget.value)
            setActive(0)
            setOpen(true)
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              setOpen(true)
              setActive(Math.min(current + 1, choices.length - 1))
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              setActive(Math.max(current - 1, 0))
            } else if (event.key === 'Enter') {
              // Enter never submits anything here: it picks what is highlighted, or nothing.
              event.preventDefault()
              if (open) pick(current)
            } else if (event.key === 'Escape' && open) {
              event.preventDefault()
              event.stopPropagation()
              setOpen(false)
            } else if (event.key === 'Backspace' && query === '' && chosen.length > 0) {
              onChange(chosen.slice(0, -1))
            }
          }}
        />
      </div>
      {open && (
        <div id={`${id}-list`} role="listbox" aria-labelledby={`${id}-label`} class="bm-term-combo-list">
          {choices.length === 0 && <p class="bm-term-combo-empty">{terms.length === 0 ? 'No terms yet.' : 'No term matches.'}</p>}
          {choices.map((choice, index) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/useFocusableInteractive: the combobox input owns focus and the keys (aria-activedescendant).
            <div
              key={choice.kind === 'term' ? choice.slug : '+new'}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={index === current}
              class={index === current ? 'bm-term-combo-option is-active' : 'bm-term-combo-option'}
              // Pressing on an option keeps the focus in the box, so its blur does not close the list first.
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => pick(index)}
            >
              {choice.kind === 'term' ? choice.label : <>Add “{choice.title}”</>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
