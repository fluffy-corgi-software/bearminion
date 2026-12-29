import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { PageDraft } from '../../draft.js'
import { type JsonLdBlock, formatJsonLd, jsonLdWarnings, parseJsonLdInput } from '../../json-ld.js'
import { IssueContext } from '../context.js'
import { Field } from '../forms/fields.js'
import { SerpPreview } from '../forms/serp-preview.js'
import { type LibraryImage, ImageField } from '../image-field.js'
import { Info } from '../info.js'
import { isPattern } from '../../seo-patterns.js'
import { text } from '../shared.js'
import type { Issue } from '../types.js'
import { DialogClose } from './dialog.js'

const OPTIONAL_TEXT = new Set(['canonical', 'ogImage'])

/**
 * The SEO fields every document shares: search (title, description, canonical), social image, indexing and JSON-LD,
 * each group a card on a full screen. `seo` is edited in place through `onChange`; JSON-LD reaches it only once it
 * parses, and `onValid` says whether the text in its box does.
 */
function SeoFields({
  seo,
  shared = false,
  system,
  images,
  descriptionHint,
  onUploaded,
  onDeleted,
  onChange,
  onValid,
}: {
  seo: Record<string, unknown>
  /** SEO every archive of a taxonomy shares: no words or canonical, which are each archive's own. */
  shared?: boolean
  /** A system page (404) is never indexed, so the indexing switches are fixed. */
  system: boolean
  images: LibraryImage[]
  /** Under Description, when an empty one falls back to something: "Empty: the term's description." */
  descriptionHint?: string
  onUploaded: (image: LibraryImage) => void
  onDeleted: (image: LibraryImage) => void
  onChange: (seo: Record<string, unknown>) => void
  onValid?: (valid: boolean) => void
}) {
  const [jsonText, setJsonText] = useState(() => formatJsonLd(Array.isArray(seo.jsonLd) ? (seo.jsonLd as JsonLdBlock[]) : undefined))
  const parsed = parseJsonLdInput(jsonText)
  const warnings = parsed.ok ? jsonLdWarnings(parsed.value) : []

  function set(key: string, value: unknown) {
    const next = { ...seo }
    if (OPTIONAL_TEXT.has(key) && (value === '' || value === undefined)) delete next[key]
    else next[key] = value
    onChange(next)
  }

  function setJson(value: string) {
    setJsonText(value)
    const result = parseJsonLdInput(value)
    onValid?.(result.ok)
    if (!result.ok) return
    const next = { ...seo }
    if (result.value.length > 0) next.jsonLd = result.value
    else delete next.jsonLd
    onChange(next)
  }

  const description = text(seo.description)
  const blocks = parsed.ok ? parsed.value.length : 0
  // A shared title must stay non-empty in the file: without a pattern, the one it had (unused) stays.
  const [plainTitle] = useState(() => (isPattern(seo.title) ? 'Archive' : text(seo.title) || 'Archive'))
  return (
    <>
      {shared && (
        <div class="bm-stack" data-seo="patterns">
          <p class="bm-group">Search</p>
          <Field
            label="Title pattern"
            path="seo.title"
            value={isPattern(seo.title) ? seo.title : ''}
            onChange={(value) => set('title', value.trim() === '' ? plainTitle : value)}
            hint="{title} is the term's title: {title} – articles. Empty: the term's title. A term's own SEO title wins."
            mono
          />
          <Field
            label="Description pattern"
            path="seo.description"
            value={description}
            onChange={(value) => set('description', value)}
            hint="{title} and {description} are the term's. Empty: the term's description. Needs a placeholder to apply."
            mono
          />
        </div>
      )}
      {!shared && (
        <div class="bm-stack" data-seo="search">
          <p class="bm-group">Search</p>
          <Field label="SEO title" path="seo.title" value={text(seo.title)} onChange={(value) => set('title', value)} />
          <Field
            label="Description"
            path="seo.description"
            value={description}
            onChange={(value) => set('description', value)}
            multiline
            meta={`${description.length} / 160`}
            {...(descriptionHint ? { hint: descriptionHint } : {})}
          />
          <Field
            label="Canonical"
            path="seo.canonical"
            value={text(seo.canonical)}
            onChange={(value) => set('canonical', value)}
            hint="Overrides the generated address. Absolute URL or a path on this site."
            mono
          />
        </div>
      )}
      <div class="bm-stack" data-seo="social">
        <p class="bm-group">Social</p>
        <ImageField
          label="OG image"
          path="seo.ogImage"
          withAlt={false}
          value={{ src: text(seo.ogImage) }}
          images={images}
          onChange={(next) => set('ogImage', next.src)}
          onUploaded={onUploaded}
          onDeleted={onDeleted}
        />
      </div>
      {!system && (
        <div class="bm-stack" data-seo="indexing">
          <p class="bm-group">Indexing</p>
          <label class="bm-switch-row">
            <span class="bm-switch-text">
              <span class="bm-switch-title">
                noindex
                <Info label="About noindex" text="Emits noindex and drops the page from the sitemap." />
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={seo.noindex === true}
              onChange={(event) => set('noindex', event.currentTarget.checked)}
            />
          </label>
          <label class="bm-switch-row">
            <span class="bm-switch-text">
              <span class="bm-switch-title">nofollow</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={seo.nofollow === true}
              onChange={(event) => set('nofollow', event.currentTarget.checked)}
            />
          </label>
        </div>
      )}
      <div class="bm-stack" data-seo="structured-data">
        <p class="bm-group">Structured data</p>
        <label class="bm-label">
          <span class="bm-label-row">
            <span class="bm-label-text">
              JSON-LD
              <Info
                label="About JSON-LD"
                text="Replaces the WebPage markup the site generates. Paste an object, an array of objects, or a whole script tag. Leave empty to keep the generated markup."
              />
            </span>
            <span class="bm-meta-tag">{parsed.ok ? `${blocks} ${blocks === 1 ? 'block' : 'blocks'}` : 'invalid'}</span>
          </span>
          <textarea
            class="bm-mono bm-seo-json"
            rows={12}
            spellcheck={false}
            autocomplete="off"
            placeholder={'{\n  "@context": "https://schema.org",\n  "@type": "Article"\n}'}
            aria-invalid={!parsed.ok}
            value={jsonText}
            onInput={(event) => setJson(event.currentTarget.value)}
          />
          {!parsed.ok && (
            <span class="bm-error" role="alert">
              {parsed.error}
            </span>
          )}
          {warnings.map((warning) => (
            <span class="bm-hint" key={warning}>
              {warning}
            </span>
          ))}
        </label>
        <button
          type="button"
          class="bm-tertiary bm-seo-format"
          disabled={!parsed.ok || parsed.value.length === 0}
          onClick={() => parsed.ok && setJson(formatJsonLd(parsed.value))}
        >
          Format JSON
        </button>
      </div>
    </>
  )
}

/**
 * Every SEO field of a page, an entry or a term. It edits a copy: Apply writes it to the document in one step, Cancel
 * and Escape drop it. Nothing reaches disk until the document is saved.
 */
export function SeoDialog({
  page,
  siteName,
  siteUrl,
  system,
  images,
  issues,
  address,
  sub = 'Applied to the page draft. Nothing is written until you save.',
  descriptionHint,
  shared = false,
  title,
  applyLabel = 'Apply',
  onUploaded,
  onDeleted,
  onApply,
  onClose,
}: {
  page: PageDraft
  siteName: string
  siteUrl: string
  /** A system page (404) is never indexed, so the indexing switches are fixed. */
  system: boolean
  images: LibraryImage[]
  issues: Issue[]
  /** The document's address when it is not `/<slug>`: a term's archive, `/blog/category/theatre`. */
  address?: string
  /** The line under the title: where Apply writes. */
  sub?: string
  /** Under Description, when an empty one falls back to something. */
  descriptionHint?: string
  /** What every archive of a taxonomy shares: social image, indexing, JSON-LD; no search result, words or canonical. */
  shared?: boolean
  /** The dialog's title, when it is not "SEO · <page title>". */
  title?: string
  applyLabel?: string
  onUploaded: (image: LibraryImage) => void
  onDeleted: (image: LibraryImage) => void
  onApply: (seo: Record<string, unknown>) => void
  onClose: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const [seo, setSeo] = useState<Record<string, unknown>>(() => ({ ...page.seo }))
  const [valid, setValid] = useState(true)

  // Layout effect: the first field has focus before the dialog is painted. Later, it would take the focus back from a
  // field already clicked, and what is typed there would land in the first one.
  useLayoutEffect(() => {
    root.current?.querySelector<HTMLElement>('input, textarea')?.focus()
  }, [])

  return (
    <div class="bm-scrim">
      <div class="bm-dialog bm-seo" role="dialog" aria-modal="true" aria-label="Edit SEO" ref={root}>
        <div class="bm-dialog-head">
          <div class="bm-dialog-heading">
            <h2 class="bm-dialog-title">{title ?? `SEO · ${page.title}`}</h2>
            <p class="bm-dialog-sub">{sub}</p>
          </div>
          <DialogClose onClose={onClose} />
        </div>
        <IssueContext.Provider value={issues}>
          <div class="bm-seo-body">
            {!shared && (
              <SerpPreview
                seo={seo}
                pageTitle={page.title}
                slug={address === undefined ? page.slug : address === '/' ? 'index' : address.slice(1)}
                siteName={siteName}
                siteUrl={siteUrl}
              />
            )}
            <SeoFields
              seo={seo}
              shared={shared}
              system={system}
              images={images}
              {...(descriptionHint ? { descriptionHint } : {})}
              onUploaded={onUploaded}
              onDeleted={onDeleted}
              onChange={setSeo}
              onValid={setValid}
            />
          </div>
        </IssueContext.Provider>
        <div class="bm-actions">
          <button type="button" class="bm-primary" disabled={!valid} onClick={() => valid && onApply(seo)}>
            {applyLabel}
          </button>
          <button type="button" class="bm-tertiary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
