import { createContext } from 'preact'
import type { FieldChoices, FieldIcons } from '../field-rules.js'
import type { OptionalContent } from '../section-optional.js'
import type { PageSummary, LinkRecord, Issue } from './types.js'

export const LinksContext = createContext<{
  pages: PageSummary[]
  currentSlug: string
  anchors: string[]
  editLink: (path: string, record: LinkRecord, rect: DOMRect) => void
}>({
  pages: [],
  currentSlug: 'index',
  anchors: [],
  editLink: () => {},
})

export const IssueContext = createContext<Issue[]>([])

/** Which props of the section being edited can be dropped. ValueEditor reads it to offer Remove, Add and "empty hides it". */
export const OptionalContext = createContext<{ content: OptionalContent | undefined }>({ content: undefined })

/**
 * What the schema of the section being edited says about its fields, by field key: fixed choices and their icons
 * (ValueEditor shows a picker), image fields (MissingField shows an image slot), and images that need an alt text to be
 * saved (ImageField says so).
 */
export const FieldsContext = createContext<{
  choices: FieldChoices | undefined
  icons: FieldIcons | undefined
  images: readonly string[] | undefined
  altRequired: readonly string[] | undefined
}>({
  choices: undefined,
  icons: undefined,
  images: undefined,
  altRequired: undefined,
})
