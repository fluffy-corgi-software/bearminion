import { useState } from 'preact/hooks'
import { anchorSet, getAt, type PageDraft, suggestPageSlug } from '../../draft.js'
import { isDraft } from '../../routing.js'
import { DesignForm } from '../design-form.js'
import { BrandLogoForm } from '../forms/brand-logo-form.js'
import { FooterForm } from '../forms/footer-form.js'
import { PageForm } from '../forms/page-form.js'
import { TermsForm } from '../forms/terms-form.js'
import { type ArchiveSeoFields, archiveAt, termArchivePath } from '../../terms-ui.js'
import { publicPath } from '../../public-path.js'
import { getTerms } from '../api-client.js'
import { TermCards } from './taxonomy-view.js'
import { ArchiveSeoCard } from './archive-seo.js'
import { taxonomyView } from '../../shell.js'
import { SectionForm } from '../forms/section-form.js'
import { Segmented } from '../forms/segmented.js'
import { SiteForm, SiteGroup, siteOptionControl } from '../forms/site-form.js'
import { TranslationsCard } from './languages.js'
import { NavForm } from '../nav.js'
import { text } from '../shared.js'
import { headerActions, navLinks, themeColorsOf } from '../site-draft.js'
import { useEditor } from '../state/editor.js'
import type { Catalog, SiteDraft } from '../types.js'

/** The inspector adds a section from its outline: the picker opens beside the inspector, at the button's height. */
const PICKER_HEIGHT = 440
const PICKER_OFFSET = 536

export function SectionPanel({ catalog }: { catalog: Catalog }) {
  const { doc, ui, edits, sections, preview } = useEditor()
  const page = doc.page.value
  const selected = page?.sections.find((section) => section.id === ui.selectedId.value)
  if (!page || !selected) return <p class="bm-note">Hover a section on the page to edit its options.</p>
  return (
    <SectionForm
      section={selected}
      index={page.sections.findIndex((section) => section.id === selected.id)}
      sections={page.sections}
      catalog={catalog}
      siteMotion={getAt(doc.site.value, 'theme.motion') !== false}
      onSelect={ui.selectSection}
      onDuplicate={() => sections.askDuplicate(selected.id)}
      onDelete={() => sections.askDelete(selected.id)}
      taken={anchorSet(page.sections.filter((item) => item.id !== selected.id))}
      images={doc.images.value}
      onField={edits.writeField}
      onUploaded={doc.addImage}
      onDeleted={doc.dropImage}
      onPreview={preview.schedulePage}
    />
  )
}

/** What the open document can be called in the inspector: a page (home and 404 included), an entry, a single, a listing page, an archive template. */
function documentKind(ref: { type: string; kind: 'entry' | 'single' | 'listing' | 'archive' }) {
  return ref.kind === 'entry' ? (ref.type === 'pages' ? 'page' : 'entry') : ref.kind
}

/** The inspector's Page tab: the open document's own fields, its search result and its sections. */
export function PagePanel({ catalog }: { catalog: Catalog }) {
  const { doc, ui, edits, sections, session } = useEditor()
  // Bumped after the term is saved here, so its cards start again from what was saved.
  const [termSaves, setTermSaves] = useState(0)
  const page = doc.page.value
  const site = doc.site.value
  const ref = doc.ref.value
  if (!page) {
    const archive = archiveAt(doc.types.value, location.pathname)
    const taxonomy = archive && doc.taxonomies.value.find((item) => item.id === archive.taxonomy)
    if (archive && taxonomy) {
      const term = doc.terms.value[taxonomy.id]?.find((item) => item.slug === archive.term)
      return (
        <div class="bm-stack" data-archive-note>
          <p class="bm-note">
            This is the archive of <strong>{term?.title ?? archive.term}</strong> in {taxonomy.label}: it lists the entries filed under it,
            and under the terms below it. Its title, description and SEO are the term's.
          </p>
          <button type="button" class="bm-tertiary" onClick={() => ui.openView(taxonomyView(taxonomy.id, term?.slug ?? archive.term))}>
            Edit {term?.title ?? archive.term}
          </button>
        </div>
      )
    }
    if (ui.loadError.value !== null) {
      return (
        <p class="bm-note" role="alert">
          This page could not be loaded: {ui.loadError.value} Reload to try again. Site settings are still editable.
        </p>
      )
    }
    return <p class="bm-note">This address is not a content document. Site settings are still editable.</p>
  }
  const archiveOf = ref.kind === 'archive' ? doc.taxonomies.value.find((item) => item.id === ref.taxonomy) : undefined
  const archiveTerm = archiveOf && doc.terms.value[archiveOf.id]?.find((item) => item.slug === page.slug)
  // Renamed and not saved yet, with a public address to lose: a draft never had one.
  const stored = doc.savedPageJson.value === '' ? null : (JSON.parse(doc.savedPageJson.value) as PageDraft)
  const renamed =
    ref.kind === 'entry' && doc.href.value !== null && stored !== null && !isDraft(stored) && page.slug !== doc.savedSlug.value
      ? publicPath(doc.href.value)
      : null
  async function refreshTerms(taxonomy: string) {
    const listed = await getTerms(taxonomy)
    if (listed.ok) doc.terms.value = { ...doc.terms.peek(), [taxonomy]: listed.value.terms }
  }
  return (
    <>
      {archiveOf && archiveTerm && (
        <TermCards
          key={`${archiveOf.id}|${archiveTerm.slug}|${termSaves}`}
          frame="panel"
          taxonomy={archiveOf}
          terms={doc.terms.value[archiveOf.id] ?? []}
          term={archiveTerm}
          keysShown
          translated={(doc.catalog.value?.locales?.list.length ?? 0) > 1}
          templateSeo={page.seo as unknown as ArchiveSeoFields}
          onBack={() => {}}
          onTranslated={() => refreshTerms(archiveOf.id)}
          onSaved={async (message, slug) => {
            ui.toasts.info(message)
            // A new slug is a new address: open the archive there. Otherwise the term's words reload with the page.
            if (slug !== archiveTerm.slug) {
              const path = termArchivePath(doc.types.value, archiveOf.id, doc.terms.peek()[archiveOf.id] ?? [], slug, archiveTerm.parent)
              if (path) session.requestLeave(publicPath(path))
              return
            }
            await refreshTerms(archiveOf.id)
            setTermSaves((count) => count + 1)
          }}
          onRefused={(_term, result) => ui.toasts.error(`Could not save ${archiveTerm.title}.`, { lines: [result.message] })}
        />
      )}
      <PageForm
        page={page}
        labels={catalog.sectionLabels}
        siteName={text(site?.name)}
        siteUrl={text(site?.url)}
        siteOgImage={text(getAt(site, 'seo.ogImage'))}
        selectedId={ui.selectedId.value}
        onChange={(next) => edits.updatePage(next)}
        canRename={doc.renameRule.value.allowed}
        fixedReason={doc.renameRule.value.reason}
        oldAddress={
          renamed === null
            ? undefined
            : {
                path: renamed,
                redirect: doc.redirectOld.value,
                onChange: (redirect) => {
                  doc.redirectOld.value = redirect
                },
              }
        }
        kind={documentKind(ref)}
        address={ref.kind === 'listing' || ref.kind === 'archive' ? location.pathname : (doc.href.value ?? undefined)}
        fields={ref.kind === 'listing' || ref.kind === 'archive' ? null : (doc.typeInfo.value?.fields ?? null)}
        images={doc.images.value}
        onUploaded={doc.addImage}
        onDeleted={doc.dropImage}
        onEditSeo={() => {
          ui.dialog.value = { kind: 'seo' }
        }}
        onAddSection={(anchor) => {
          ui.picker.value = {
            id: page.sections[page.sections.length - 1]?.id ?? '',
            where: 'below',
            at: {
              top: Math.max(8, Math.min(anchor.top - 300, window.innerHeight - PICKER_HEIGHT)),
              left: Math.max(8, window.innerWidth - ui.inspectorWidth.peek() - PICKER_OFFSET),
            },
          }
        }}
        onSelectSection={ui.showSection}
        onMoveSection={sections.move}
        onReorderSections={sections.reorder}
        onDuplicateSection={sections.askDuplicate}
        onRemoveSection={sections.askDelete}
        terms={
          ref.kind === 'entry' ? (
            <TermsForm
              bindings={
                ref.type === 'pages' && (page.slug === 'index' || page.slug === '404') ? [] : (doc.typeInfo.value?.taxonomies ?? [])
              }
              taxonomies={doc.taxonomies.value}
              terms={doc.terms.value}
              value={page.terms}
              draft={page.status === 'draft' || page.fields?.draft === true}
              pending={doc.newTerms.value}
              onChange={(terms) => {
                const { terms: _old, ...rest } = page
                edits.updatePage(terms === undefined ? rest : { ...rest, terms })
              }}
              onCreate={(taxonomy, title) => {
                // A new tag is kept until the entry's save, which writes it with the entry.
                const waiting = doc.newTerms.peek()[taxonomy] ?? []
                const taken = new Set([...(doc.terms.peek()[taxonomy] ?? []), ...waiting].map((term) => term.slug))
                const slug = suggestPageSlug(title, taken)
                doc.newTerms.value = { ...doc.newTerms.peek(), [taxonomy]: [...waiting, { slug, title, used: 0 }] }
                return slug
              }}
              onManage={(taxonomy) => ui.openView(taxonomyView(taxonomy))}
            />
          ) : undefined
        }
      />
      {/* Under the sections, as on every page: on an archive, its term's translations. */}
      <TranslationsCard onTermsChanged={archiveOf ? () => refreshTerms(archiveOf.id) : undefined} />
    </>
  )
}

export function DesignPanel({ site }: { site: SiteDraft }) {
  const { doc, edits } = useEditor()
  return (
    <DesignForm
      colors={themeColorsOf(site)}
      modeControl={
        <Segmented
          label="Color mode"
          value={text(getAt(site, 'theme.mode') || 'light')}
          options={['light', 'dark'].map((choice) => ({ value: choice, label: choice[0]?.toUpperCase() + choice.slice(1) }))}
          onChange={(value) => edits.writeField('theme.mode', value)}
        />
      }
      onChange={(path, value) => {
        edits.writeField(`theme.colors.${path}`, value)
        if (value !== undefined) return
        // Clearing the last override of a tone, then of a mode, leaves no empty objects in site.json.
        const parts = path.split('.')
        for (let depth = parts.length - 1; depth >= 1; depth -= 1) {
          const parent = `theme.colors.${parts.slice(0, depth).join('.')}`
          const node = getAt(doc.site.peek(), parent)
          if (typeof node === 'object' && node !== null && Object.keys(node).length === 0) edits.writeField(parent, undefined)
          else break
        }
      }}
    />
  )
}

export function SitePanel({ site, catalog, part = 'site' }: { site: SiteDraft; catalog: Catalog; part?: 'site' | 'seo' }) {
  const { doc, edits, ui } = useEditor()
  return (
    <div class="bm-stack">
      <SiteForm
        part={part}
        site={site}
        options={catalog.siteOptions}
        images={doc.images.value}
        onField={edits.writeField}
        onOptional={(path, value) => {
          edits.writeOrClear(path, value)
          // Clearing the last snippet leaves no empty `analytics` object in site.json.
          if (value !== '' || !path.startsWith('analytics.')) return
          const node = getAt(doc.site.peek(), 'analytics')
          if (typeof node === 'object' && node !== null && Object.keys(node).length === 0) edits.writeOrClear('analytics', '')
        }}
        onConsentEnabled={(enabled) => {
          // Only `false` is stored. Switching back on removes the key, and the last key takes `consent` with it.
          edits.writeField('consent.enabled', enabled ? undefined : false)
          const node = getAt(doc.site.peek(), 'consent')
          if (typeof node === 'object' && node !== null && Object.keys(node).length === 0) edits.writeOrClear('consent', '')
        }}
        onConsentMode={(advanced) => {
          // Only `advanced` is stored, like `enabled: false`: basic is the default.
          edits.writeField('consent.mode', advanced ? 'advanced' : undefined)
          const node = getAt(doc.site.peek(), 'consent')
          if (typeof node === 'object' && node !== null && Object.keys(node).length === 0) edits.writeOrClear('consent', '')
        }}
        onEditConsent={() => {
          ui.dialog.value = { kind: 'consent' }
        }}
        onJsonLd={(blocks) => edits.writeField('seo.jsonLd', blocks.length > 0 ? blocks : undefined)}
        onMarks={edits.applyMarksAt}
        onUploaded={doc.addImage}
        onDeleted={doc.dropImage}
      />
      {/* What every archive of a taxonomy shares sits with the site's SEO: it is a setting of the site, not of one term. */}
      {part === 'seo' && <ArchiveSeoCard />}
    </div>
  )
}

export function NavigationPanel({ site, catalog }: { site: SiteDraft; catalog: Catalog }) {
  const { doc, edits } = useEditor()
  return (
    <NavForm
      maxActions={catalog.siteLimits?.maxHeaderActions ?? 2}
      layout={
        <>
          <BrandLogoForm
            site={site}
            images={doc.images.value}
            onField={edits.writeField}
            onUploaded={doc.addImage}
            onDeleted={doc.dropImage}
          />
          <SiteGroup
            title="Header layout"
            items={catalog.siteOptions.filter((option) => option.name.startsWith('header.'))}
            control={(option) => siteOptionControl(site, option, edits.writeField)}
          />
        </>
      }
      links={navLinks(site)}
      pages={doc.pages.value}
      currentSlug={doc.linkKey.value}
      currentAnchors={doc.anchors.value}
      actions={headerActions(site)}
      onActions={(next) => {
        // Older drafts may still hold cta/signIn. Drop them so the draft never carries both forms.
        edits.writeOrClear('header.cta', '')
        edits.writeOrClear('header.signIn', '')
        edits.writeField('header.actions', next)
      }}
      onLinks={(links) => edits.writeField('header.links', links)}
    />
  )
}

export function FooterPanel({ site, catalog }: { site: SiteDraft; catalog: Catalog }) {
  const { doc, edits } = useEditor()
  return (
    <FooterForm
      site={site}
      options={catalog.siteOptions}
      maxColumns={catalog.siteLimits?.maxFooterColumns ?? 3}
      pages={doc.pages.value}
      currentSlug={doc.linkKey.value}
      currentAnchors={doc.anchors.value}
      onField={edits.writeField}
      onOptional={edits.writeOrClear}
    />
  )
}
