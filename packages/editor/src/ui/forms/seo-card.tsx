import { useContext } from 'preact/hooks'
import type { PageDraft } from '../../draft.js'
import { IssueContext } from '../context.js'
import { Icon } from '../icons.js'
import { text } from '../shared.js'
import { SerpPreview } from './serp-preview.js'

/** The page's search result and a summary of its SEO settings. The fields are edited in the SEO dialog. */
export function SeoCard({
  page,
  siteName,
  siteUrl,
  siteOgImage,
  system,
  address,
  note,
  compact = false,
  editLabel = 'Edit SEO',
  onEdit,
}: {
  page: PageDraft
  siteName: string
  siteUrl: string
  /** The site's default social image, which a page without its own uses. */
  siteOgImage: string
  system: boolean
  /** The document's address when it is not `/<slug>`: `/blog/first-post`. */
  address?: string
  /** A line under the preview, when the words shown are not the ones Edit SEO changes. */
  note?: string
  /** No search result: the settings only, for SEO whose words come from elsewhere (an archive template's). */
  compact?: boolean
  editLabel?: string
  onEdit: () => void
}) {
  const seo = page.seo
  const issues = useContext(IssueContext).filter((issue) => issue.path === 'seo' || issue.path.startsWith('seo.'))
  const jsonLd = Array.isArray(seo.jsonLd) ? seo.jsonLd.length : 0
  const badges = [
    system || seo.noindex === true ? 'noindex' : '',
    !system && seo.nofollow === true ? 'nofollow' : '',
    text(seo.canonical) ? 'canonical' : '',
    jsonLd > 0 ? `JSON-LD · ${jsonLd}` : '',
  ].filter(Boolean)
  return (
    <div class={compact ? 'bm-seo-card bm-seo-card-compact' : 'bm-seo-card'}>
      {!compact && (
        <SerpPreview
          seo={seo}
          pageTitle={page.title}
          slug={address === undefined ? page.slug : address === '/' ? 'index' : address.slice(1)}
          siteName={siteName}
          siteUrl={siteUrl}
          image={text(seo.ogImage) || siteOgImage || undefined}
        />
      )}
      {note && <span class="bm-hint">{note}</span>}
      {badges.length > 0 && (
        <ul class="bm-seo-badges" aria-label="SEO settings in use">
          {badges.map((badge) => (
            <li key={badge} class="bm-seo-badge">
              {badge}
            </li>
          ))}
        </ul>
      )}
      {issues.map((issue) => (
        <span class="bm-error" role="alert" key={`${issue.path}:${issue.message}`}>
          {issue.message}
        </span>
      ))}
      <button type="button" class="bm-tertiary bm-seo-edit" onClick={onEdit}>
        <Icon name="settings" size={14} />
        {editLabel}
      </button>
    </div>
  )
}
