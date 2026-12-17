import { SLUG_PATTERN } from './slug-pattern.js'
/*
 * How a content type binds a taxonomy: the `taxonomies` option of `multi()`. Apart from `taxonomies.ts` so that
 * `content-types.ts` can check bindings without importing the module that resolves taxonomies from types.
 */

const BINDING_KEYS = new Set(['required', 'multiple', 'archive', 'noindex'])

export class TaxonomiesError extends Error {
  constructor(message: string) {
    super(`Taxonomies: ${message}`)
    this.name = 'TaxonomiesError'
  }
}

/** How a type uses a taxonomy, in the type's own `taxonomies` option. */
export interface TaxonomyBinding {
  /** Every entry must have a term of this taxonomy. Checked when the editor saves, never when the site builds. Default false. */
  required?: boolean
  /** An entry may have several terms of this taxonomy. Default false: one at most. */
  multiple?: boolean
  /**
   * The address segment of the taxonomy's archive pages under the type's listing: `'category'` gives
   * `/blog/category/<term>`. Needs the type's `listing`. Absent: the terms have no pages of their own.
   */
  archive?: string
  /** Keep the archive pages out of search engines and the sitemap. Default false: archives are indexed. */
  noindex?: boolean
}

export interface ResolvedBinding {
  /** Id of the taxonomy. */
  taxonomy: string
  required: boolean
  multiple: boolean
  /** The archive's address segment, or null when the terms have no pages under this type. */
  archive: string | null
  noindex: boolean
}

/**
 * Checks one type's `taxonomies` option and fills in its defaults. Called by `resolveTypes`, which knows the type but not
 * the taxonomies the model declares; {@link resolveTaxonomies} checks that every bound taxonomy exists.
 */
export function resolveBindings(
  where: string,
  input: unknown,
  type: { id: string; hasListing: boolean; isPages: boolean },
): ResolvedBinding[] {
  if (input === undefined) return []
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TaxonomiesError(`${where}: taxonomies must be an object of bindings by taxonomy id, like { tags: { multiple: true } }.`)
  }
  const archives = new Map<string, string>()
  return Object.entries(input as Record<string, unknown>).map(([id, raw]) => {
    const at = `${where}.taxonomies.${id}`
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new TaxonomiesError(`${at} must be an object, like { multiple: true }. Use {} for the defaults.`)
    }
    const binding = raw as Record<string, unknown>
    for (const key of Object.keys(binding)) {
      if (!BINDING_KEYS.has(key)) throw new TaxonomiesError(`${at} has an unknown option "${key}". Known: ${[...BINDING_KEYS].join(', ')}.`)
    }
    for (const key of ['required', 'multiple', 'noindex'] as const) {
      if (binding[key] !== undefined && typeof binding[key] !== 'boolean') throw new TaxonomiesError(`${at}.${key} must be true or false.`)
    }
    const archive = binding.archive
    if (archive !== undefined) {
      if (typeof archive !== 'string' || !SLUG_PATTERN.test(archive)) {
        throw new TaxonomiesError(`${at}.archive must be one lowercase kebab-case segment, like "category".`)
      }
      if (type.isPages) {
        throw new TaxonomiesError(
          `${at}.archive: the built-in pages type has no listing, so its terms cannot have archive pages. Remove archive.`,
        )
      }
      if (!type.hasListing) {
        throw new TaxonomiesError(`${at}.archive: archive pages live under the type's listing, and "${type.id}" has none. Add listing: {}.`)
      }
      if (archive === 'page') throw new TaxonomiesError(`${at}.archive: "page" is where the listing's page numbers live.`)
      const holder = archives.get(archive)
      if (holder !== undefined) throw new TaxonomiesError(`${at}.archive: "${archive}" is already the archive of "${holder}".`)
      archives.set(archive, id)
    } else if (binding.noindex !== undefined) {
      throw new TaxonomiesError(`${at}.noindex: there are no archive pages to keep out of search engines. Set archive, or remove noindex.`)
    }
    return {
      taxonomy: id,
      required: binding.required === true,
      multiple: binding.multiple === true,
      archive: typeof archive === 'string' ? archive : null,
      noindex: binding.noindex === true,
    }
  })
}
