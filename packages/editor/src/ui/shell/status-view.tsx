import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { SectionState, SiteFilesStatus, SiteStatus, StatusSection } from '../../api-types.js'
import { isNewerVersion } from '../../site-status.js'
import { getSiteStatus, latestVersion } from '../api-client.js'
import { Icon } from '../icons.js'
import { useEditor } from '../state/editor.js'
import { languageName } from './languages.js'

/**
 * How a section that is not plainly up to date is shown. `attention` rows go first, carry a note with a command, and
 * count in the summary. `edited` (you changed it, the release has nothing newer) and `custom` (not in the release) are
 * marked, but there is nothing to do about them.
 */
const FLAGS: Partial<
  Record<SectionState, { label: string; tone: 'amber' | 'grey'; attention: boolean; note?: string; command?: (dir: string) => string }>
> = {
  update: {
    label: 'Out of date',
    tone: 'amber',
    attention: true,
    note: 'A newer version ships with this release.',
    command: (dir) => `npx bearminion@latest add ${dir}`,
  },
  conflict: {
    label: 'Changed',
    tone: 'grey',
    attention: true,
    note: 'Edited in this project, and this release changed it too. Updating would replace your edits, so the file is left alone. See the difference first.',
    command: (dir) => `npx bearminion add ${dir} --diff`,
  },
  edited: { label: 'Changed', tone: 'grey', attention: false },
  custom: { label: 'Your own', tone: 'grey', attention: false },
}

/* Listed, not detected: the editor cannot tell reliably whether these are set up. */
const DOCS = 'https://docs.bearminion.com'

/** What else `bearminion add` brings, beyond sections, each with the docs page that sets it up. */
interface AddOn {
  label: string
  description: string
  command: string
  docs: string
}

const ADD_ONS: readonly AddOn[] = [
  {
    label: 'Hosted editor',
    description: 'Edit online, with GitHub sign-in. Writes the editor build and installs the Vercel adapter.',
    command: 'npx bearminion add hosted --install',
    docs: `${DOCS}/hosted-editor/#set-it-up`,
  },
  {
    label: 'Blog',
    description: 'A ready blog content type with a listing page.',
    command: 'npx bearminion add blog',
    docs: `${DOCS}/content-types/#add-a-type`,
  },
  {
    label: 'Content type',
    description: 'A type of your own: news, case studies, team members.',
    command: 'npx bearminion add type',
    docs: `${DOCS}/content-types/#add-a-type`,
  },
  {
    label: 'Form handler',
    description: 'Where the Contact form sends its messages.',
    command: 'npx bearminion add form --list',
    docs: `${DOCS}/forms/`,
  },
]

/** A language to show in the example command: the first of these the site does not have yet. */
const EXAMPLE_LOCALES = ['de', 'fr', 'es', 'pl', 'it', 'en'] as const

/** "Language": the site's languages, and the command that adds one more. */
function languageAddOn(list: readonly string[] | undefined): AddOn {
  const example = EXAMPLE_LOCALES.find((code) => !list?.includes(code)) ?? 'pt-br'
  const has = list && list.length > 1 ? ` This site: ${list.map(languageName).join(', ')}.` : ''
  return {
    label: 'Language',
    description: `Another language, with its pages under /${example}/ and a switcher you turn on in Site settings. Any language code works.${has}`,
    command: `npx bearminion add locale ${example}`,
    docs: `${DOCS}/locales/#add-a-language`,
  }
}

/** Taxonomy names to show in the example command: the first the site does not have yet. */
const EXAMPLE_TAXONOMIES = [
  { id: 'categories', flags: ' --hierarchical', archive: 'category' },
  { id: 'tags', flags: ' --multiple', archive: 'tag' },
  { id: 'topics', flags: ' --multiple', archive: 'topic' },
] as const

/**
 * "Taxonomy": the site's taxonomies, and a command that adds one to its first content type with a listing (or to
 * pages, without archive pages).
 */
function taxonomyAddOn(
  taxonomies: readonly { id: string; label: string }[],
  types: readonly { id: string; kind: string; builtIn?: boolean; listing?: unknown }[],
): AddOn {
  const example = EXAMPLE_TAXONOMIES.find((item) => !taxonomies.some((taxonomy) => taxonomy.id === item.id)) ?? {
    id: 'regions',
    flags: '',
    archive: 'region',
  }
  const listed = types.find((type) => type.kind === 'multi' && !type.builtIn && type.listing)
  const target = listed ? ` --to ${listed.id} --archive ${example.archive}` : ' --to pages'
  const has = taxonomies.length > 0 ? ` This site: ${taxonomies.map((taxonomy) => taxonomy.label).join(', ')}.` : ''
  return {
    label: 'Taxonomy',
    description: `Categories, tags or any list of terms that entries are filed under, with archive pages if you want them.${has}`,
    command: `npx bearminion add taxonomy ${example.id}${example.flags}${target}`,
    docs: `${DOCS}/taxonomies/#quick-start`,
  }
}

const needsAttention = (section: StatusSection): boolean => (section.state ? (FLAGS[section.state]?.attention ?? false) : false)

/** A command with a Copy button. `tone` picks the chip: grey on white, white on a tinted note, or full width. */
export function Command({ command, tone = 'fill' }: { command: string; tone?: 'fill' | 'outline' | 'block' }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])
  return (
    <span class={`bm-command bm-command-${tone}`}>
      <code>{command}</code>
      <button
        type="button"
        class="bm-command-copy"
        aria-label={copied ? 'Copied' : `Copy ${command}`}
        title={copied ? 'Copied' : 'Copy'}
        onClick={() => {
          void navigator.clipboard?.writeText(command).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }}
      >
        <Icon name={copied ? 'check' : 'copy'} size={14} />
      </button>
    </span>
  )
}

function GroupHead({ title, children }: { title: string; children?: ComponentChildren }) {
  return (
    <div class="bm-status-group-head">
      <h2 class="bm-status-group-title">{title}</h2>
      {children}
    </div>
  )
}

function InstalledRow({ section }: { section: StatusSection }) {
  const flag = section.state ? FLAGS[section.state] : undefined
  return (
    <li class="bm-status-row">
      <span class="bm-status-name">{section.label}</span>
      <span class="bm-status-desc" title={section.description}>
        {section.description}
      </span>
      <span class="bm-status-end">
        {flag && <span class={`bm-status-flag bm-status-flag-${flag.tone}`}>{flag.label}</span>}
        <code class="bm-status-key">{section.dir}</code>
      </span>
      {flag?.note && flag.command && (
        <div class={`bm-status-note bm-status-note-${flag.tone}`}>
          <span>{flag.note}</span>
          <Command command={flag.command(section.dir)} tone="outline" />
        </div>
      )}
    </li>
  )
}

/** The starter's files outside the sections: the ones that are not this release's, and the command that updates them. */
function SiteFiles({ files }: { files: SiteFilesStatus }) {
  const behind = files.changed.filter((file) => file.state === 'update').length
  const both = files.changed.filter((file) => file.state === 'conflict').length
  const rank = (state: SectionState) => (state === 'update' ? 0 : state === 'conflict' ? 1 : 2)
  const rows = [...files.changed].sort((a, b) => rank(a.state) - rank(b.state) || a.path.localeCompare(b.path))
  const attention = behind + both
  // The stylesheet is the site's look, so an older one needs no attention. One you changed is worth comparing all the same.
  const { styles } = files
  const toCompare = both + (styles?.state === 'conflict' ? 1 : 0)
  // Without it the command would stop on a file changed here.
  const skip = both > 0 ? ' --skip-changed' : ''
  return (
    <div class="bm-status-group" data-site-files>
      <GroupHead title="Site files">
        <span class={`bm-status-flag bm-status-flag-${attention > 0 ? 'amber' : 'green'}`}>
          {attention > 0 ? `${files.total} · ${attention} need${attention === 1 ? 's' : ''} attention` : `${files.total} · all up to date`}
        </span>
      </GroupHead>
      {behind > 0 && (
        <div class="bm-status-note bm-status-note-amber">
          <span>
            {behind === 1 ? 'A newer version of one file ships' : `Newer versions of ${behind} files ship`} with this release. Files you
            changed are left alone.
          </span>
          <Command command={`npx bearminion@latest add site-files${skip}`} tone="outline" />
        </div>
      )}
      {toCompare > 0 && (
        <div class="bm-status-note bm-status-note-grey">
          <span>
            {toCompare === 1
              ? 'One file was edited in this project and differs'
              : `${toCompare} files were edited in this project and differ`}{' '}
            from this release. See how, and merge by hand what the release changed.
          </span>
          <Command command="npx bearminion add site-files --diff --dry-run" tone="outline" />
        </div>
      )}
      {styles?.state === 'update' && (
        <div class="bm-status-note bm-status-note-grey" data-site-styles>
          <span>
            This release has a newer <code>{styles.path}</code>. It sets how your site looks, so yours is left alone until you ask for the
            new one.
          </span>
          <Command command={`npx bearminion@latest add site-files --styles${skip}`} tone="outline" />
        </div>
      )}
      {(rows.length > 0 || styles) && (
        <ul class="bm-status-list bm-status-list-files">
          {rows.map((file) => {
            const flag = FLAGS[file.state]
            return (
              <li key={file.path} class="bm-status-row">
                <code class="bm-status-key">{file.path}</code>
                <span class="bm-status-end">{flag && <span class={`bm-status-flag bm-status-flag-${flag.tone}`}>{flag.label}</span>}</span>
              </li>
            )
          })}
          {styles && (
            <li class="bm-status-row">
              <code class="bm-status-key">{styles.path}</code>
              <span class="bm-status-end">
                <span class="bm-status-flag bm-status-flag-grey">{styles.state === 'conflict' ? 'Changed' : 'Older, kept'}</span>
              </span>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}

/** The newest release on npm, once asked: undefined while asking, null when npm could not be reached. */
function useLatest(): string | null | undefined {
  const [latest, setLatest] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void latestVersion().then((value) => {
      if (live) setLatest(value)
    })
    return () => {
      live = false
    }
  }, [])
  return latest
}

function StatusCard({ status, installed, missing }: { status: SiteStatus; installed: StatusSection[]; missing: number }) {
  const latest = useLatest()
  const newer = latest && isNewerVersion(latest, status.version) ? latest : null
  const attention = installed.filter(needsAttention).length
  const filesBehind = (status.siteFiles?.changed ?? []).filter((file) => file.state !== 'edited').length
  const fileCount = `${filesBehind} site ${filesBehind === 1 ? 'file' : 'files'}`
  const hosted = status.mode === 'hosted'
  const tone = hosted ? 'grey' : status.problem || attention + filesBehind > 0 ? 'amber' : 'green'
  const line = hosted
    ? `${installed.length} ${installed.length === 1 ? 'section' : 'sections'} installed${missing > 0 ? ` · ${missing} not installed` : ''}`
    : status.problem
      ? `The site’s files could not be compared with the release. ${status.problem}`
      : attention > 0
        ? `${attention} of ${installed.length} sections${filesBehind > 0 ? ` and ${fileCount}` : ''} need attention${missing > 0 ? ` · ${missing} not installed` : ''}`
        : filesBehind > 0
          ? `All ${installed.length} sections up to date · ${fileCount} need${filesBehind === 1 ? 's' : ''} attention`
          : `All ${installed.length} sections up to date`
  return (
    <section class="bm-status-card" aria-label="Status">
      <div class="bm-status-running">
        <span class="bm-status-group-title">Running</span>
        <span class="bm-status-version">
          bearminion <code>{status.version}</code>
        </span>
        {latest === undefined ? (
          <span class="bm-status-flag bm-status-flag-grey">Checking npm…</span>
        ) : latest === null ? (
          <span class="bm-status-flag bm-status-flag-grey" title="npm could not be reached">
            Latest release unknown
          </span>
        ) : newer ? (
          <span class="bm-status-flag bm-status-flag-amber">Update available · {newer}</span>
        ) : (
          <span class="bm-status-flag bm-status-flag-green">Latest release</span>
        )}
      </div>
      <div class="bm-status-summary">
        <div class="bm-status-line">
          <span class={`bm-status-icon bm-status-icon-${tone}`} aria-hidden="true">
            {tone === 'amber' ? '!' : tone === 'green' ? '✓' : 'i'}
          </span>
          <span>{line}</span>
        </div>
        {newer && (
          <div class="bm-status-step">
            <span>Update the library first, then compare the site with the new release.</span>
            <Command command="npm install bearminion@latest" />
          </div>
        )}
        <div class="bm-status-step">
          <span>
            {hosted
              ? 'The online editor cannot compare the site’s files with the release. Run this in the project to see what is out of date or changed.'
              : 'Compare the site with the release. Lists every file that is out of date or changed, without writing anything.'}
          </span>
          <Command command={newer ? 'npx bearminion@latest status' : 'npx bearminion status'} />
        </div>
      </div>
    </section>
  )
}

/** Site status, for the developer: the version, the installed sections and what can be added, with commands to copy. */
export function StatusView() {
  const { doc } = useEditor()
  // Taxonomies go with content types: after Content type, before Form handler.
  const typeAt = ADD_ONS.findIndex((item) => item.label === 'Content type') + 1
  const addOns = [
    ...ADD_ONS.slice(0, typeAt),
    taxonomyAddOn(doc.taxonomies.value, doc.types.value),
    ...ADD_ONS.slice(typeAt),
    languageAddOn(doc.catalog.value?.locales?.list),
  ]
  const [status, setStatus] = useState<SiteStatus | null | 'failed'>(null)
  useEffect(() => {
    let live = true
    void getSiteStatus().then((result) => {
      if (live) setStatus(result.ok ? result.value : 'failed')
    })
    return () => {
      live = false
    }
  }, [])

  const ready = status && status !== 'failed' ? status : null
  // Sections that need attention first, then by name.
  const installed = (ready?.sections ?? [])
    .filter((section) => section.installed)
    .sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || a.label.localeCompare(b.label))
  const missing = (ready?.sections ?? []).filter((section) => !section.installed)
  const attention = installed.filter(needsAttention).length
  // Whether the status knows the release's sections: locally, and online when the editor's build read them.
  const knowsRelease = ready?.releaseKnown !== false

  return (
    <div class="bm-listing bm-history bm-site-status">
      <header class="bm-listing-head">
        <div class="bm-listing-heading">
          <div class="bm-listing-title-row">
            <h1 class="bm-screen-title">Site status</h1>
          </div>
          <p class="bm-history-sub">
            For your developer: what this site runs and what can be added. Run the commands in the project folder.
          </p>
        </div>
      </header>
      {status === null && <p class="bm-note">Loading…</p>}
      {status === 'failed' && <p class="bm-note">Could not load the site status.</p>}
      {ready && (
        <div class="bm-status-body">
          <div class="bm-status-main">
            <StatusCard status={ready} installed={installed} missing={missing.length} />

            <div class="bm-status-group">
              <GroupHead title="Installed sections">
                <span
                  class={`bm-status-flag ${
                    ready.mode === 'hosted' || ready.problem
                      ? 'bm-status-flag-grey'
                      : attention > 0
                        ? 'bm-status-flag-amber'
                        : 'bm-status-flag-green'
                  }`}
                >
                  {ready.mode === 'hosted' || ready.problem
                    ? installed.length
                    : attention > 0
                      ? `${installed.length} · ${attention} need${attention === 1 ? 's' : ''} attention`
                      : `${installed.length} · all up to date`}
                </span>
              </GroupHead>
              <ul class="bm-status-list">
                {installed.map((section) => (
                  <InstalledRow key={section.type} section={section} />
                ))}
              </ul>
            </div>

            {ready.siteFiles && <SiteFiles files={ready.siteFiles} />}

            <div class="bm-status-group">
              <GroupHead title="Not installed">
                <span class="bm-status-hint">In this release, not in this site yet</span>
              </GroupHead>
              {missing.length > 0 ? (
                <ul class="bm-status-list bm-status-list-missing">
                  {missing.map((section) => (
                    <li key={section.type} class="bm-status-row">
                      <span class="bm-status-name">{section.label}</span>
                      <span class="bm-status-desc" title={section.description}>
                        {section.description}
                      </span>
                      <span class="bm-status-end">
                        <Command command={`npx bearminion add ${section.dir}`} />
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p class="bm-note" data-none-missing>
                  {knowsRelease
                    ? 'Every section of this release is installed.'
                    : 'The release\u2019s list of sections is not available here. Run this in the project to see what can be added:'}
                  {!knowsRelease && <Command command="npx bearminion status" />}
                </p>
              )}
            </div>
          </div>

          <aside class="bm-status-group bm-status-side" aria-label="More to add">
            <GroupHead title="More to add" />
            {addOns.map((item) => (
              <div key={item.label} class="bm-status-addon">
                <div class="bm-status-addon-text">
                  <span class="bm-status-addon-head">
                    <span class="bm-status-name">{item.label}</span>
                    <a class="bm-status-docs" href={item.docs} target="_blank" rel="noreferrer" aria-label={`${item.label} in the docs`}>
                      Docs
                      <Icon name="external-link" size={12} />
                    </a>
                  </span>
                  <span class="bm-status-addon-desc">{item.description}</span>
                </div>
                <Command command={item.command} tone="block" />
              </div>
            ))}
          </aside>
        </div>
      )}
    </div>
  )
}
