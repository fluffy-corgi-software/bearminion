import type { ContentTypeInfo } from './api-types.js'

/* A content type's own fields as `GET /types` describes them. Pure: the API and the editor's forms read them alike. */

/** One of a content type's own fields, with its JSON Schema. */
export type FieldInfo = NonNullable<ContentTypeInfo['fields']>[number]
export type Schema = Record<string, unknown>

/** The schema that holds the value: an optional field is described as "this or nothing". */
export function valueSchema(schema: Schema): Schema {
  const options = (schema.anyOf ?? schema.oneOf) as Schema[] | undefined
  if (!Array.isArray(options)) return schema
  return options.find((option) => option.type !== 'null') ?? schema
}

/** Whether an image field cannot be saved without an alt text: the type's schema gives it a shortest length. */
export function needsAlt(field: FieldInfo): boolean {
  const alt = field.schema === null ? undefined : (valueSchema(field.schema).properties as Record<string, Schema> | undefined)?.alt
  return typeof alt?.minLength === 'number' && alt.minLength > 0
}
