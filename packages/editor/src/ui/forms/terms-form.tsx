import type { TaxonomyBindingInfo, TaxonomyInfo, TermInfo } from '../../api-types.js'
import type { EntryTerms } from '../../page.js'
import { unknownTerms, withTerms } from '../../terms-ui.js'
import { TermPicker } from './term-picker.js'

/**
 * The Terms group of an entry's Page tab: one searchable picker per taxonomy its type binds. A flat taxonomy (tags)
 * also takes a new term typed there, written with the entry; a hierarchical one (categories) is added to under
 * Taxonomies, where each term finds its place in the tree. Slugs the entry names that are no terms (a term deleted by
 * hand, a taxonomy unbound later) are shown so they can be removed, never dropped without a word.
 */
export function TermsForm({
  bindings,
  taxonomies,
  terms,
  value,
  draft,
  pending = {},
  onChange,
  onCreate,
  onManage,
}: {
  bindings: readonly TaxonomyBindingInfo[]
  taxonomies: readonly TaxonomyInfo[]
  /** The terms of each taxonomy in the language being edited. */
  terms: Readonly<Record<string, readonly TermInfo[]>>
  value: EntryTerms | undefined
  /** The entry is a draft: a required taxonomy may stay empty until it is published. */
  draft: boolean
  /** Terms typed in the pickers that are written with the entry's next save, by taxonomy. */
  pending?: Readonly<Record<string, readonly TermInfo[]>>
  onChange: (terms: EntryTerms | undefined) => void
  /** Adds a term to a flat taxonomy from its picker, to be written with the entry, and answers its key. */
  onCreate?: (taxonomy: string, title: string) => string
  /** Open the taxonomy's own screen, to add a term that is missing. */
  onManage: (taxonomy: string) => void
}) {
  // Taxonomies the entry still names but its type no longer binds: shown read-only, with Remove.
  const unbound = Object.keys(value ?? {}).filter((id) => !bindings.some((binding) => binding.taxonomy === id))
  if (bindings.length === 0 && unbound.length === 0) return null
  return (
    <div class="bm-stack" data-terms-form>
      <p class="bm-group">Terms</p>
      {bindings.map((binding) => {
        const taxonomy = taxonomies.find((item) => item.id === binding.taxonomy)
        const label = taxonomy?.label ?? binding.taxonomy
        // Terms typed in a picker before the save are offered like the rest.
        const list = [...(terms[binding.taxonomy] ?? []), ...(pending[binding.taxonomy] ?? [])]
        const chosen = value?.[binding.taxonomy] ?? []
        const unknown = unknownTerms(chosen, list)
        const missing = binding.required && chosen.length === 0
        const set = (slugs: string[]) => onChange(withTerms(value, binding.taxonomy, slugs))
        return (
          <div key={binding.taxonomy} class="bm-term-picker" data-taxonomy={binding.taxonomy}>
            <TermPicker
              label={label}
              required={binding.required}
              multiple={binding.multiple}
              terms={list}
              chosen={chosen}
              onChange={set}
              {...(taxonomy && !taxonomy.hierarchical && onCreate
                ? { onCreate: (title: string) => onCreate(binding.taxonomy, title) }
                : {})}
            />
            {unknown.length > 0 && (
              <p class="bm-error" data-unknown-terms>
                {unknown.join(', ')} {unknown.length === 1 ? 'is' : 'are'} not a term of {label}.{' '}
                <button type="button" class="bm-text-btn" onClick={() => set(chosen.filter((slug) => !unknown.includes(slug)))}>
                  Remove
                </button>
              </p>
            )}
            {missing && (
              <p class={draft ? 'bm-hint' : 'bm-error'}>
                {draft ? `Choose a term of ${label} before publishing.` : `Choose a term of ${label}.`}
              </p>
            )}
            <button type="button" class="bm-text-btn" onClick={() => onManage(binding.taxonomy)}>
              Manage {label.toLowerCase()}
            </button>
          </div>
        )
      })}
      {unbound.map((id) => (
        <p key={id} class="bm-note" data-unbound-taxonomy={id}>
          This entry is filed under {(value?.[id] ?? []).join(', ')} in "{taxonomies.find((item) => item.id === id)?.label ?? id}", which
          this content type no longer uses.{' '}
          <button type="button" class="bm-text-btn" onClick={() => onChange(withTerms(value, id, []))}>
            Remove
          </button>
        </p>
      ))}
    </div>
  )
}
