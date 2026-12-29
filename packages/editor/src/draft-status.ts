import { type FieldInfo, valueSchema } from './type-fields.js'

/*
 * Drafts: which documents can be one, and how their files say so. `isDraft()` in routing.ts reads it back, for the build
 * and the editor alike. Pure: the API and the editor's forms and lists share these rules.
 */

/** A type's own `draft` switch: a boolean field named `draft`, which the build reads as "not published". */
export function isDraftField(field: FieldInfo): boolean {
  return field.name === 'draft' && !field.readOnly && field.schema !== null && valueSchema(field.schema).type === 'boolean'
}

/** Whether a type keeps its documents' status in its own `draft` field rather than in `status`. */
export function hasDraftField(fields: readonly FieldInfo[] | null | undefined): boolean {
  return (fields ?? []).some(isDraftField)
}

/** What a document is, as far as its status goes. `home` and `system` are the pages every site has: `/` and the 404 page. */
export type DocumentRole = 'home' | 'system' | 'page' | 'entry' | 'single' | 'listing' | 'archive'

/**
 * Whether a document has a status at all. In the site's own language the home page and the singles are always published;
 * in another language each of them waits until it is translated, so there they can be drafts. The 404 page, listing pages
 * and archive templates have no status in any language.
 */
export function canBeDraft(role: DocumentRole, otherLanguage: boolean): boolean {
  if (role === 'home' || role === 'single') return otherLanguage
  return role === 'page' || role === 'entry'
}

/** The two marks of a draft. The build takes either of them for one. */
interface DraftMarks {
  status?: 'published' | 'draft'
  fields?: Record<string, unknown>
}

/**
 * `document` as a draft, or published. With `ownField` (see {@link hasDraftField}) the type's own `draft` field says so;
 * otherwise `status` does, where published is the default and stored as no status at all. A `status` beside the type's
 * own field goes: the entry would stay a draft however often that field was switched off.
 */
export function withDraft<TDocument extends DraftMarks>(document: TDocument, draft: boolean, ownField: boolean): TDocument {
  const { status: _status, ...rest } = document
  const mark: DraftMarks = ownField ? { fields: { ...document.fields, draft } } : draft ? { status: 'draft' } : {}
  return { ...rest, ...mark } as TDocument
}
