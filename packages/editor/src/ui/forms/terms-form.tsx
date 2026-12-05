import type { TaxonomyBindingInfo, TaxonomyInfo, TermInfo } from '../../api-types.js'
import type { EntryTerms } from '../../page.js'
import { termTree, unknownTerms, withTerms } from '../../terms-ui.js'

/**
 * The Terms group of an entry's Page tab: one picker per taxonomy its type binds. One term is a select, several are a
 * list of checkboxes; a hierarchical taxonomy shows its tree. Slugs the entry names that are no terms (a term deleted by
 * hand, a taxonomy unbound later) are shown so they can be removed, never dropped without a word.
 */
export function TermsForm({
  bindings,
  taxonomies,
  terms,
  value,
  draft,
  onChange,
  onManage,
}: {
  bindings: readonly TaxonomyBindingInfo[]
  taxonomies: readonly TaxonomyInfo[]
  /** The terms of each taxonomy in the language being edited. */
  terms: Readonly<Record<string, readonly TermInfo[]>>
  value: EntryTerms | undefined
  /** The entry is a draft: a required taxonomy may stay empty until it is published. */
  draft: boolean
  onChange: (terms: EntryTerms | undefined) => void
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
        const list = terms[binding.taxonomy] ?? []
        const chosen = value?.[binding.taxonomy] ?? []
        const unknown = unknownTerms(chosen, list)
        const missing = binding.required && chosen.length === 0
        const set = (slugs: string[]) => onChange(withTerms(value, binding.taxonomy, slugs))
        const options = termTree(list)
        return (
          <div key={binding.taxonomy} class="bm-term-picker" data-taxonomy={binding.taxonomy}>
            {binding.multiple ? (
              <fieldset class="bm-label">
                <legend>
                  {label}
                  {binding.required && <span class="bm-required"> (required)</span>}
                </legend>
                {options.length === 0 ? (
                  <p class="bm-hint">No terms yet.</p>
                ) : (
                  <ul class="bm-term-checks">
                    {options.map((option) => (
                      <li key={option.slug} style={`padding-inline-start:${option.depth * 1.25}rem`}>
                        <label class="bm-check-row">
                          <input
                            type="checkbox"
                            checked={chosen.includes(option.slug)}
                            onChange={(event) =>
                              set(event.currentTarget.checked ? [...chosen, option.slug] : chosen.filter((slug) => slug !== option.slug))
                            }
                          />
                          {option.title}
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </fieldset>
            ) : (
              <label class="bm-label">
                <span>
                  {label}
                  {binding.required && <span class="bm-required"> (required)</span>}
                </span>
                <select
                  value={chosen[0] ?? ''}
                  onChange={(event) => {
                    const next = event.currentTarget.value
                    set(next === '' ? [] : [next])
                  }}
                >
                  <option value="">{binding.required ? 'Choose…' : 'None'}</option>
                  {options.map((option) => (
                    <option key={option.slug} value={option.slug}>
                      {'— '.repeat(option.depth)}
                      {option.title}
                    </option>
                  ))}
                  {unknown.map((slug) => (
                    <option key={slug} value={slug}>
                      {slug} (not a term)
                    </option>
                  ))}
                </select>
              </label>
            )}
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
