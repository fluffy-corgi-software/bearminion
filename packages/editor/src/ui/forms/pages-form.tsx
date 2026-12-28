import { useState } from 'preact/hooks'
import { pageHref, suggestPageSlug } from '../../draft.js'
import { createEntry, localeHref } from '../api-client.js'
import type { PageSummary } from '../types.js'
import { Field } from './fields.js'

/** The address a listed document is opened at. */
export const documentHref = (item: PageSummary): string => item.path ?? pageHref(item.slug)

/**
 * Title, slug and the sections a new document starts from: the type's template when it declares one, or one section. The slug follows the title until it is typed by hand, and
 * the title never changes it afterwards.
 */
export function NewDocumentForm({
  type = 'pages',
  path,
  noun = 'page',
  taken,
  labels,
  template: typeTemplate,
  canDraft = true,
  draftField = false,
  onNavigate,
}: {
  /** False when the document cannot be a draft. */
  canDraft?: boolean
  /** True for a type with its own `draft` field: "Start as a draft" sets that field instead of `status`. */
  draftField?: boolean
  type?: string
  path?: string
  noun?: 'page' | 'entry'
  /** Slugs already used in the type's folder. */
  taken: ReadonlySet<string>
  labels: Record<string, string>
  /** The section types the content type starts an entry with, when it declares them. */
  template?: readonly string[]
  onNavigate: (href: string) => void
}) {
  const start = noun === 'page' ? 'Notes' : 'Untitled'
  const [title, setTitle] = useState(start)
  const [slug, setSlug] = useState(() => suggestPageSlug(start, taken))
  /** True once the slug was typed by hand: from then on the title no longer changes it. */
  const [slugTyped, setSlugTyped] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const templates = Object.entries(labels)
  // Empty sends no template, which is the type's own.
  const [template, setTemplate] = useState(() => (typeTemplate ? '' : labels.hero !== undefined ? 'hero' : (templates[0]?.[0] ?? '')))
  const [draft, setDraft] = useState(true)
  return (
    <div class="bm-new-document-form">
      <Field
        label="Title"
        value={title}
        onChange={(value) => {
          setTitle(value)
          if (!slugTyped) setSlug(suggestPageSlug(value, taken))
        }}
      />
      <Field
        label="Slug"
        value={slug}
        mono
        hint={`The ${noun} address. Made from the title until you change it, and the title never changes it afterwards.`}
        onChange={(value) => {
          setSlug(value)
          setSlugTyped(true)
        }}
      />
      <label class="bm-label">
        Template
        <select value={template} onChange={(event) => setTemplate(event.currentTarget.value)}>
          {typeTemplate && (
            <option value="">
              {typeTemplate.length === 0 ? 'No sections' : typeTemplate.map((sectionType) => labels[sectionType] ?? sectionType).join(', ')}
            </option>
          )}
          {templates.map(([sectionType, label]) => (
            <option key={sectionType} value={sectionType}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {canDraft && (
        <label class="bm-switch-row">
          <span class="bm-switch-text">
            <span class="bm-switch-title">Start as a draft</span>
            <span class="bm-hint">Left out of the build until you set it to Published.</span>
          </span>
          <input type="checkbox" role="switch" checked={draft} onChange={(event) => setDraft(event.currentTarget.checked)} />
        </label>
      )}
      <button
        type="button"
        class="bm-primary"
        disabled={slug === '' || busy}
        aria-busy={busy}
        onClick={() => {
          setError('')
          setBusy(true)
          void createEntry(type, {
            slug,
            title,
            ...(template === '' ? {} : { template }),
            ...(canDraft && draft ? (draftField ? { fields: { draft: true } } : { status: 'draft' as const }) : {}),
          }).then((result) => {
            if (result.ok) onNavigate(path === undefined ? localeHref(pageHref(slug)) : path.replace('{slug}', slug))
            else {
              setBusy(false)
              setError(result.status === 0 ? `Could not create the ${noun}.` : result.message)
            }
          })
        }}
      >
        {busy && <span class="bm-spin" aria-hidden="true" />}
        {busy ? 'Creating…' : `Create ${noun}`}
      </button>
      {error && <p class="bm-error">{error}</p>}
    </div>
  )
}
