import { useEffect, useState } from 'preact/hooks'
import type { TaxonomyInfo } from '../../api-types.js'
import type { PageDraft } from '../../draft.js'
import { getArchiveTemplate, putArchiveTemplate } from '../api-client.js'
import { SeoDialog } from '../dialogs/seo-dialog.js'
import { Icon } from '../icons.js'
import { ScrollLock } from '../scroll-lock.js'
import { isPattern } from '../../seo-patterns.js'
import { text } from '../shared.js'
import { useEditor } from '../state/editor.js'

/**
 * Settings → SEO: what every archive of a taxonomy shares (title and description patterns, the social image, indexing,
 * JSON-LD), one row per taxonomy with archive pages. A term's own SEO, set on its archive page, wins.
 */
export function ArchiveSeoCard() {
  const { doc, ui } = useEditor()
  const archived = doc.taxonomies.value.filter((taxonomy) => taxonomy.types.some((binding) => binding.archive !== null))
  const [editing, setEditing] = useState<{ taxonomy: TaxonomyInfo; template: PageDraft } | null>(null)
  const [templates, setTemplates] = useState<Record<string, PageDraft>>({})
  // Each template read once, so every row shows its settings without opening it.
  const ids = archived.map((taxonomy) => taxonomy.id).join('|')
  useEffect(() => {
    for (const taxonomy of archived) {
      void getArchiveTemplate(taxonomy.id).then((read) => {
        if (read.ok) setTemplates((known) => ({ ...known, [taxonomy.id]: read.value }))
      })
    }
  }, [ids])
  if (archived.length === 0) return null

  async function open(taxonomy: TaxonomyInfo) {
    const read = await getArchiveTemplate(taxonomy.id)
    if (!read.ok) {
      ui.toasts.error(`Could not read the ${taxonomy.label} archive template.`, { lines: [read.message] })
      return
    }
    setTemplates((known) => ({ ...known, [taxonomy.id]: read.value }))
    setEditing({ taxonomy, template: read.value })
  }

  /** Written at once into the archive template: it is not part of site.json, which the editor's Save writes. */
  async function save(seo: Record<string, unknown>) {
    if (!editing) return
    const { taxonomy, template } = editing
    const next = { ...template, seo } as PageDraft
    const written = await putArchiveTemplate(taxonomy.id, next)
    if (!written.ok) {
      ui.toasts.error(`Could not save the ${taxonomy.label} archive SEO.`, { lines: [written.message] })
      return
    }
    setTemplates((known) => ({ ...known, [taxonomy.id]: next }))
    setEditing(null)
    ui.toasts.info(`Saved the ${taxonomy.label} archive SEO.`)
  }

  return (
    <div class="bm-stack" data-archive-seo>
      <p class="bm-group">Archive SEO</p>
      <p class="bm-hint">
        What every archive of a taxonomy shares: title and description patterns, the social image, indexing and JSON-LD. A term's own SEO,
        set on its archive page, wins over what is set here. Saved at once.
      </p>
      <ul class="bm-archive-seo-list">
        {archived.map((taxonomy) => {
          const seo = (templates[taxonomy.id]?.seo ?? {}) as Record<string, unknown>
          const badges = [
            isPattern(seo.title) ? 'Title pattern' : '',
            isPattern(seo.description) ? 'Description pattern' : '',
            seo.noindex === true ? 'noindex' : '',
            seo.nofollow === true ? 'nofollow' : '',
            text(seo.ogImage) ? 'OG image' : '',
            Array.isArray(seo.jsonLd) && seo.jsonLd.length > 0 ? `JSON-LD · ${seo.jsonLd.length}` : '',
          ].filter(Boolean)
          return (
            <li key={taxonomy.id} class="bm-archive-seo-row" data-taxonomy={taxonomy.id}>
              <span class="bm-archive-seo-name">{taxonomy.label}</span>
              {badges.map((badge) => (
                <span key={badge} class="bm-seo-badge">
                  {badge}
                </span>
              ))}
              <button
                type="button"
                class="bm-tertiary bm-seo-edit"
                aria-label={`Edit the ${taxonomy.label} archive SEO`}
                onClick={() => void open(taxonomy)}
              >
                <Icon name="settings" size={14} />
                Edit
              </button>
            </li>
          )
        })}
      </ul>
      {editing && (
        <div
          onKeyDown={(event) => {
            if (event.key === 'Escape') setEditing(null)
          }}
        >
          <ScrollLock />
          <SeoDialog
            page={editing.template}
            shared
            title={`Archive SEO · ${editing.taxonomy.label}`}
            sub={`What every ${editing.taxonomy.label.toLowerCase()} archive shares. Each term's own SEO, on its archive, wins over it. Saved at once.`}
            applyLabel="Save"
            siteName={text(doc.site.value?.name)}
            siteUrl={text(doc.site.value?.url)}
            system={false}
            images={doc.images.value}
            issues={[]}
            onUploaded={doc.addImage}
            onDeleted={doc.dropImage}
            onApply={(seo) => void save(seo)}
            onClose={() => setEditing(null)}
          />
        </div>
      )}
    </div>
  )
}
