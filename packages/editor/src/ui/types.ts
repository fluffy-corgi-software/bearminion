import type { ListMeta, LocalesInfo } from '../api-types.js'
import type { ThemeDefinition } from '../theme.js'
import type { CountRule } from '../draft.js'
import type { OptionalContent } from '../section-optional.js'
import type { FieldChoices, FieldIcons, ShowWhen } from '../field-rules.js'
import type { Wireframe } from '../wireframe.js'
import type { SlashPolicy } from '../public-path.js'

export interface Option {
  name: string
  label: string
  type: 'enum' | 'boolean' | 'number' | 'string'
  choices?: readonly string[]
  default: string | boolean | number
  min?: number
  max?: number
}

export interface Catalog {
  sectionOptions: Record<string, readonly Option[]>
  siteOptions: readonly Option[]
  /** The site's languages and the one being edited. Absent for a site in one language. */
  locales?: LocalesInfo
  /** Caps from the site definition. Absent on an older API: the editor falls back to 2 and 3. */
  siteLimits?: { maxHeaderActions: number; maxFooterColumns: number }
  contentCounts: Record<string, Record<string, CountRule & { recommended?: number | string }>>
  sectionDefaults: Record<string, Record<string, unknown>>
  optionalContent?: Record<string, OptionalContent>
  /** Fixed choices per field key (`steps[].icon`), from each section schema's enums. */
  fieldChoices?: Record<string, FieldChoices>
  /** Picker icons per field key and choice, from each section's `icons`. */
  fieldIcons?: Record<string, FieldIcons>
  /** Image fields per section type, by field key (`poster`, `items[].image`), from each section schema. */
  fieldImages?: Record<string, readonly string[]>
  /** Those of them that cannot be saved without an alt text, by field key (`images[]`). */
  altRequired?: Record<string, readonly string[]>
  /** Props hidden while the section's options make them unused, from each section's `showWhen`. */
  showWhen?: Record<string, ShowWhen>
  /** The form handler each section type posts to (`contact` is `src/forms/contact.ts`), from each section's `form`. */
  sectionForms?: Record<string, string>
  /** Which page operations the site allows. Absent on an older API: everything is allowed. */
  pageRules?: { rename: boolean; delete: boolean }
  /** Whether the site's addresses end in a slash, from its Astro config. Absent on an older API: they do. */
  slashPolicy?: SlashPolicy
  /** Each entry's unpublished edits are kept apart (a pull request per entry), so a draft can differ from what the site draws. */
  separateDrafts?: boolean
  sectionLabels: Record<string, string>
  /** One line per type for the Add section picker, from each section's definition. */
  sectionDescriptions?: Record<string, string>
  /** Picker thumbnail per type, from each section's `wireframe.ts`. */
  sectionWireframes?: Record<string, Wireframe>
  projectId?: string
  /** What the theme tells the editor. Absent on an older API: the editor uses the system defaults. */
  theme?: ThemeDefinition
}

export interface DraftOffer {
  savedAt: number
  page: unknown | null
  site: unknown | null
  conflict: boolean
}

export interface Issue {
  path: string
  message: string
  file?: 'page' | 'site'
}

/** The inspector's tabs: the open document, and the selected section. */
export type InspectorTab = 'page' | 'section'

export type SiteDraft = Record<string, unknown>

export interface PageSummary extends ListMeta {
  slug: string
  title: string
  file: string
  system?: boolean
  anchors?: string[]
  /** Id of the content type. Absent for what `/pages` lists: pages, the home page and the 404 page. */
  type?: string
  /** The document's address, when it is not `/<slug>`: an entry of a declared type, a single, a listing page. */
  path?: string
  /** A single or a listing page: one document at a fixed address, which cannot be renamed or deleted. */
  fixed?: 'single' | 'listing'
  /** A single nobody has written in the language being edited, so nothing is published at its address there. */
  missing?: boolean
  /** What the list of a sorted type is ordered by, as text. */
  sortValue?: string
  /** On a site in more than one language, the translation in each other language (its title), or null. */
  translations?: Record<string, string | null>
}

/** Which document the editor has open. The home and 404 pages are entries of `pages`. */
export interface DocumentRef {
  type: string
  /** `archive`: a taxonomy's archive template, opened from the archive page of one of its terms. */
  kind: 'entry' | 'single' | 'listing' | 'archive'
  /** The taxonomy of an archive template. */
  taxonomy?: string
}

export type LinkRecord = { label: string; href: string; newTab?: boolean; id?: string; trackingId?: string; style?: string }

export interface ConfirmAction {
  id: string
  action: 'duplicate' | 'delete'
}

export interface LinkEdit {
  top: number
  left: number
  path: string
  label: string
  href: string
  newTab: boolean
  id: string
  /** Button look chosen in the editor: primary, secondary, tertiary, or empty for the section's own design (Default). */
  style: string
  button: boolean
  removable: boolean
  richIndex?: number
  /** The collapsed Advanced row (Style and ID). Opens by itself when either is already set. */
  advanced: boolean
}

export interface HeadingBar {
  top: number
  left: number
  path: string
  start: number
  end: number
}

export interface SaveAction {
  id: string
  label: string
  danger?: boolean
  disabled?: boolean
  /** Shown at the right of the item. */
  shortcut?: string
  /** Draws a divider above the item. */
  separated?: boolean
  onSelect: () => void
}

export interface GitState {
  enabled: boolean
  repo: boolean
  branch?: string
  files: { path: string; status: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' }[]
}
