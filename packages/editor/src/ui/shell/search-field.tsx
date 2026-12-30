import type { RefObject } from 'preact'
import { Icon } from '../icons.js'

/** The search field over a list, named like what it says inside: "Search pages". */
export function SearchField({
  label,
  value,
  onSearch,
  inputRef,
}: {
  label: string
  value: string
  onSearch: (query: string) => void
  inputRef?: RefObject<HTMLInputElement | null>
}) {
  return (
    <label class="bm-listing-search">
      <Icon name="search" size={16} />
      <input
        ref={inputRef}
        type="search"
        placeholder={label}
        aria-label={label}
        value={value}
        onInput={(event) => onSearch(event.currentTarget.value)}
      />
    </label>
  )
}
