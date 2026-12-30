import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { fieldDefinitions } from '../src/collections.js'
import type { Entry } from '../src/content-types.js'
import { canBeDraft, type DocumentRole, hasDraftField, withDraft } from '../src/draft-status.js'
import { isDraft } from '../src/routing.js'

describe('which documents can be drafts', () => {
  const roles: DocumentRole[] = ['home', 'system', 'page', 'entry', 'single', 'listing', 'archive']

  it('is pages and entries in the site’s own language, and the home page and the singles too in another', () => {
    expect(roles.filter((role) => canBeDraft(role, false))).toEqual(['page', 'entry'])
    expect(roles.filter((role) => canBeDraft(role, true))).toEqual(['home', 'page', 'entry', 'single'])
  })
})

describe('a type’s own draft field', () => {
  const of = (fields: z.ZodObject) => hasDraftField(fieldDefinitions(fields))

  it('is a boolean field of that name the editor can change', () => {
    expect(of(z.object({ date: z.iso.date(), draft: z.boolean().default(false) }))).toBe(true)
    expect(of(z.object({ draft: z.boolean().optional() }))).toBe(true)
    expect(of(z.object({ draft: z.string() }))).toBe(false)
    expect(of(z.object({ draft: z.unknown() }))).toBe(false)
    expect(of(z.object({ hidden: z.boolean() }))).toBe(false)
    expect(hasDraftField(null)).toBe(false)
  })
})

describe('withDraft', () => {
  const page: Pick<Entry, 'slug' | 'title'> & Partial<Entry> = { slug: 'about', title: 'About' }

  it('keeps the status of a page in `status`, and published as none at all', () => {
    expect(withDraft(page, true, false)).toEqual({ ...page, status: 'draft' })
    expect(withDraft({ ...page, status: 'draft' }, false, false)).toEqual(page)
    expect(withDraft({ ...page, status: 'published' }, false, false)).toEqual(page)
  })

  it('keeps it in the type’s own field when there is one, beside the others', () => {
    const post = { ...page, fields: { date: '2026-01-05', draft: false } }
    expect(withDraft(post, true, true)).toEqual({ ...page, fields: { date: '2026-01-05', draft: true } })
    expect(withDraft({ ...page, fields: { draft: true } }, false, true)).toEqual({ ...page, fields: { draft: false } })
  })

  it('publishes an entry that carries both marks, as translations made before did', () => {
    const translation = { ...page, status: 'draft' as const, fields: { draft: false } }
    expect(isDraft(translation)).toBe(true)
    const published = withDraft(translation, false, true)
    expect(published).toEqual({ ...page, fields: { draft: false } })
    expect(isDraft(published)).toBe(false)
  })

  it('leaves the document it was given alone', () => {
    const post = { ...page, status: 'draft' as const, fields: { draft: true } }
    withDraft(post, false, true)
    expect(post).toEqual({ ...page, status: 'draft', fields: { draft: true } })
  })
})
