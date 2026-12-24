import { z } from 'zod'
import { readSlug } from './request-guards.js'

/*
 * The body that creates a page or an entry: the API checks it with this schema, and the editor builds it as its type.
 * Pure: no Node imports, so it runs wherever the API does.
 */

export const createEntryBodySchema = z
  .object({
    slug: z.string(),
    title: z.string(),
    /** A section type to start with, or the slug of an entry to copy. Absent: the type's own template, or one Hero. */
    template: z.string().min(1).optional(),
    /** The entry's own fields, for a type that declares them. */
    fields: z.record(z.string(), z.unknown()).optional(),
    /** `draft` starts the entry as a draft. Absent: published. */
    status: z.enum(['published', 'draft']).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (readSlug(value.slug) === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Slug must be lowercase kebab-case (the home page uses "index")',
        path: ['slug'],
      })
    }
    if (value.title.trim() === '') {
      ctx.addIssue({ code: 'custom', message: 'Title is required', path: ['title'] })
    }
  })

/** `POST /pages` and `POST /types/<id>/entries`. */
export type CreateEntryRequest = z.input<typeof createEntryBodySchema>
