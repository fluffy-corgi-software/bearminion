import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { applyPlan, SECTIONS_PATH } from './add/apply.js'
import { formatCommand, detectPackageManager, installCommand, missingPackages, runInstall, type Exec } from './add/packages.js'
import { checkForm } from './add/check-form.js'
import { applyForm, detectHost, GLUE, HANDLER_PATH, HANDLERS, planForm } from './add/forms.js'
import { applyHosted, BUILD_SCRIPT, checklist, HOSTS, planHosted, writesHosted } from './add/hosted.js'
import { readLock, writeLock } from './add/lock.js'
import {
  CONTENT_MODEL_PATH,
  describeSpec,
  linkContentModel,
  manualSteps,
  PRESETS,
  registerType,
  specProblem,
  TYPES_DIR,
  TYPES_INDEX,
  type TypeSpec,
  typeFileSource,
  typeNextSteps,
  typesIndexSource,
  withSiteSections,
} from './add/type.js'
import { VERCEL_FILE, VERCEL_SOURCE, vercelConfig } from './add/redirects.js'
import { addressProblem, askSpec, hasShapeFlags, idProblem, specFromFlags, declaredLocales } from './add/type-input.js'
import { languageNames, localeFilesNextSteps, planLocale } from './add/locale.js'
import {
  bindInTypeFile,
  declaredTaxonomies,
  planTaxonomy,
  TAXONOMIES_DIR,
  taxonomyFilesNextSteps,
  taxonomyIdProblem,
  type BindingSpec,
  type TaxonomySpec,
} from './add/taxonomy.js'
import { applySiteFiles, planSiteFiles, type SiteFileAction, writesSiteFile } from './add/site-files.js'
import { applyTypes, nextSteps, planTypes, writesTypes } from './add/types.js'
import { dirtyFiles, isPresent, LOOK_FILE, planAdd, replacedFiles, writesFile, type FileAction, type Plan } from './add/plan.js'
import { fileState, isBehind, leftBehind, type OlderSections, statusOf, type FileState } from './add/status.js'
import { SITE_GROUP } from './registry/group-names.js'
import { REGISTRY_SCHEMA_VERSION, type Registry, type RegistryItem } from './registry/types.js'
import { SectionsError, staleSectionsMessage, syncSections } from './sections-manifest.js'

const DEFAULT_SECTIONS_DIR = 'src/components/sections'

const HELP = `The bearminion command line.

Usage
  npx bearminion add <section...> [options]
  npx bearminion add --list
  npx bearminion add site-files [--skip-changed] [--styles]
  npx bearminion add form [<service>] [--host <host>]
  npx bearminion add hosted [--host vercel]
  npx bearminion add redirects [--host vercel]
  npx bearminion add type [<id>] [--kind multi|single] [--field name:kind ...]
  npx bearminion add type --files-only
  npx bearminion add blog
  npx bearminion add locale <code>
  npx bearminion add locale --files-only
  npx bearminion add taxonomy <id> [--hierarchical] [--to <type> ...] [--archive <segment>]
  npx bearminion add taxonomy --files-only
  npx bearminion status [--json]
  npx bearminion check form [--host <host>] [--json]
  npx bearminion sync [options]

Commands
  add               Copy sections into this site, with the files they need
  add site-files    Bring the starter's files that belong to no section up to this release: layouts, header, footer, page
                    routes, src/lib. Files you changed are never replaced, and src/styles/global.css only with --styles.
                    Run it after updating the package
  add hosted        Set the site up for the hosted editor: the starter files it needs, the editor module, and a build for the editor deployment
  add redirects     Have Vercel answer the redirects of the editor itself. Netlify and Cloudflare need nothing
  add type          Declare a content type: posts, projects, an About page. Asks what it is in a terminal, or takes flags.
                    First brings the site's own files up to the ones that publish types (a site made before 1.21 needs that)
  add blog          add type with a ready blog: posts at /blog/<slug> with a date, excerpt, cover and draft switch, newest first
  add locale        Add a language: de, fr, pt-br. Its pages live in content/<code>/ and at /<code>/; the home page starts as a draft.
                    First brings the site's own files up to the ones that publish more than one language (a site made before 1.27 needs that)
  add taxonomy      Add a taxonomy, like categories or tags, and bind it to content types. Editors manage its terms.
                    First brings the site's own files up to the ones that draw archive pages (a site made before 1.28 needs that)
  status            Show which sections are in this site, and which of its files are behind this release
  check form        Look for what keeps the Contact form from working: missing files, wrong names, unset variables
  sync              Rewrite sections/definitions.gen.ts and components.gen.ts from the section directories

Options for add
  --list            List the sections that can be added
  --dry-run         Show what would be written, and write nothing
  -y, --yes         Do not ask before writing
  --overwrite       Replace files you changed (git keeps your version)
  --diff            Show how your changed files differ from this release
  --install         Install the npm packages the sections need
  --json            Print one JSON document instead of text (needs --yes or --dry-run)

Options for add site-files
  --skip-changed    When a file was changed by you and by this release, leave it alone and update the others
  --styles          Take this release's src/styles/global.css too: your site's fonts, colours, corners and spacing
  --dry-run, -y, --overwrite, --diff, --install, --json work as for sections

Options for add form
  --host <host>     Where the site runs (found from the project when omitted). See --list
  --list            List the services and hosts

Options for add hosted
  --host <host>     Where the editor deployment runs. Only vercel so far (the default)
  --dry-run, -y, --overwrite, --install, --json, --diff work as for sections

Options for add type
  --kind <kind>     multi (many entries, the default) or single (one page at a fixed address)
  --path <path>     /news/{slug} for entries, /about for a single. Default: from the id
  --label <text>    The name the editor shows. Default: from the id
  --field <field>   A field, once per field: name:kind, name?:kind when optional, name:choice=a|b|c
                    Kinds: text, long-text, date, number, switch, choice, image, list
  --sort <field>    The order of entries: date:desc, title:asc (the default)
  --listing <n>     Entries on one listing page (default 10), or none for no listing page
  --files-only      Only bring the site's files up to date, and declare nothing: for types you declare by hand
  Without --kind, --path, --label, --field, --sort or --listing, a terminal asks instead

Options for add taxonomy
  --label <text>    The name the editor shows. Default: from the id
  --hierarchical    Terms may have a parent term, like categories. Default: a flat list, like tags
  --to <type>       Bind it to this content type (pages for the built-in pages). Repeat for several types
  --required        Every published entry must have a term
  --multiple        An entry may have several terms
  --archive <seg>   Give each term archive pages: /blog/<seg>/<term>. Needs the type's listing
  --noindex         Keep the archive pages out of search engines and the sitemap
  A second run for the same id only adds the bindings. Without options, a terminal asks instead

Options for add type
  --taxonomy <id>   Bind an existing taxonomy to the new type, once per taxonomy

Options for add type, add blog, add locale and add taxonomy
  --files-only      add type, add locale and add taxonomy: only bring the site's files up to date, and declare nothing
  --force           add locale: take a language code that Node's language data does not know
  --dry-run, -y, --overwrite, --json, --diff work as for sections

Options for check form
  --host <host>     Where the site runs (found from the project when omitted)
  --json            Print one JSON document instead of text

Options for sync
  --check           Write nothing; exit 1 when the generated files are stale
  --sections <dir>  The sections folder (default: ${DEFAULT_SECTIONS_DIR})

Options for both
  --cwd <dir>       Run as if started in this folder
  -h, --help        Show this help
`

/** What the command line needs from its surroundings, so tests can stand in for them. */
export interface Io {
  log: (line: string) => void
  /** Asks for a line of text; Enter gives `initial`, or "". Absent when there is no terminal to ask on. */
  ask?: (question: string, initial?: string) => Promise<string>
  /** Asks a yes or no question. Absent when there is no terminal to ask on. */
  confirm?: (question: string) => Promise<boolean>
  /** Asks the person to pick one of `options`. Absent when there is no terminal to ask on. Undefined when they pick none. */
  choose?: (question: string, options: ReadonlyArray<{ value: string; label: string }>) => Promise<string | undefined>
  /** The folder with `registry.json` and `files/`, next to the installed package. */
  registryDir?: string
  exec: Exec
}

/** Runs the command line and returns the exit code. */
export async function run(argv: readonly string[], io: Partial<Io> = {}): Promise<number> {
  const surroundings: Io = { log: console.log, exec: runInstall, ...io }
  const log = surroundings.log
  let parsed: ReturnType<typeof parse>
  try {
    parsed = parse(argv)
  } catch (error) {
    log(error instanceof Error ? error.message : String(error))
    log('Run `npx bearminion --help` for the options.')
    return 2
  }
  const { values, positionals } = parsed
  const [command, ...rest] = positionals
  if (values.help || command === undefined) {
    log(HELP)
    return command === undefined && !values.help ? 2 : 0
  }
  const root = path.resolve(values.cwd ?? process.cwd())
  if (command === 'sync' && rest.length === 0) return runSync(root, values, log)
  if (command === 'add') return runAdd(root, rest, values, surroundings)
  if (command === 'check' && rest[0] === 'form' && rest.length === 1) return runCheckForm(root, values, surroundings)
  if (command === 'status' && rest.length === 0) return runStatus(root, values, surroundings)
  log(`I do not know "${positionals.join(' ')}". Run \`npx bearminion --help\` for the commands.`)
  return 2
}

function parse(argv: readonly string[]) {
  return parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      check: { type: 'boolean', default: false },
      sections: { type: 'string' },
      cwd: { type: 'string' },
      list: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      yes: { type: 'boolean', short: 'y', default: false },
      overwrite: { type: 'boolean', default: false },
      diff: { type: 'boolean', default: false },
      install: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      host: { type: 'string' },
      kind: { type: 'string' },
      path: { type: 'string' },
      label: { type: 'string' },
      field: { type: 'string', multiple: true },
      sort: { type: 'string' },
      listing: { type: 'string' },
      'files-only': { type: 'boolean', default: false },
      hierarchical: { type: 'boolean', default: false },
      to: { type: 'string', multiple: true },
      required: { type: 'boolean', default: false },
      multiple: { type: 'boolean', default: false },
      archive: { type: 'string' },
      noindex: { type: 'boolean', default: false },
      taxonomy: { type: 'string', multiple: true },
      force: { type: 'boolean', default: false },
      'skip-changed': { type: 'boolean', default: false },
      styles: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
}

type Values = ReturnType<typeof parse>['values']

function runSync(root: string, values: Values, log: (line: string) => void): number {
  const sectionsDir = path.resolve(root, values.sections ?? DEFAULT_SECTIONS_DIR)
  try {
    const { changed, entries } = syncSections(sectionsDir, { check: values.check === true })
    if (values.check) {
      if (changed.length > 0) {
        log(staleSectionsMessage(changed))
        return 1
      }
      log(`${entries.length} sections, generated files up to date.`)
      return 0
    }
    log(
      changed.length > 0 ? `Wrote ${changed.join(' and ')} (${entries.length} sections).` : `Already in sync (${entries.length} sections).`,
    )
    return 0
  } catch (error) {
    if (!(error instanceof SectionsError)) throw error
    log(error.message)
    return 1
  }
}

function loadRegistry(registryDir: string | undefined): { registry: Registry; dir: string } {
  if (registryDir === undefined) throw new Error('This copy of bearminion has no registry. Reinstall the package.')
  const file = path.join(registryDir, 'registry.json')
  if (!fs.existsSync(file)) throw new Error(`No registry at ${registryDir}. Reinstall the package.`)
  const registry = JSON.parse(fs.readFileSync(file, 'utf8')) as Registry
  if (registry.schemaVersion !== REGISTRY_SCHEMA_VERSION) {
    throw new Error(`The registry is version ${registry.schemaVersion}, and this command reads version ${REGISTRY_SCHEMA_VERSION}.`)
  }
  return { registry, dir: registryDir }
}

/** The item for a name given on the command line: the directory (`logo-strip`) or the section type (`logoStrip`). */
function findItem(registry: Registry, name: string): RegistryItem | undefined {
  return registry.items[name] ?? Object.values(registry.items).find((item) => item.type === name)
}

const LABELS: Record<FileAction, string> = {
  create: 'create',
  same: 'same',
  update: 'update',
  conflict: 'conflict',
  overwrite: 'overwrite',
  keep: 'keep',
}

const NOTES: Partial<Record<FileAction, string>> = {
  update: 'an earlier release that you did not change',
  conflict: 'you changed it',
  overwrite: 'you changed it',
  keep: 'yours, left alone',
}

const TAKE_STYLES = 'npx bearminion add site-files --styles'
const COMPARE_SITE_FILES = 'npx bearminion add site-files --diff --dry-run'

/**
 * Why a command left the stylesheet alone, and what to run for this release's. Nothing when the release has no newer
 * one: the owner's edits are then all that sets the two apart.
 */
function lookNote(state: FileState | undefined, skip = ''): string | undefined {
  if (!isBehind(state)) return undefined
  const next =
    state === 'outdated' ? `To take this release's: ${TAKE_STYLES}${skip}` : `To compare it with this release's: ${COMPARE_SITE_FILES}`
  return `${LOOK_FILE} sets your site's look, so it was left as it is. ${next}`
}

/** The sections an update leaves on an earlier release, and the one command that brings them along. */
function olderSectionsNote({ outdated, changed }: OlderSections, adding: readonly string[] = []): string[] {
  if (outdated.length + changed.length === 0) return []
  const lines = [
    `Sections from an earlier release: ${[...outdated, ...changed].join(', ')}. This release's shared files (type, spacing, buttons) go under them, so a page can mix two looks.`,
  ]
  if (outdated.length > 0) lines.push(`Update them together: npx bearminion add ${[...adding, ...outdated].join(' ')}`)
  if (changed.length > 0)
    lines.push(`You changed files of ${changed.join(', ')}. See how first: npx bearminion add ${changed.join(' ')} --diff`)
  return lines
}

function diffAgainstRelease(root: string, registryDir: string, file: string): string {
  const result = spawnSync(
    'git',
    ['diff', '--no-index', '--no-color', '--', path.join(root, file), path.join(registryDir, 'files', file)],
    { encoding: 'utf8' },
  )
  return result.error ? '(git is not available to show the difference)' : result.stdout.trimEnd()
}

async function runAdd(root: string, names: string[], values: Values, io: Io): Promise<number> {
  if (names[0] === 'form') return runAddForm(root, names.slice(1), values, io)
  if (names[0] === 'redirects') return runAddRedirects(root, names.slice(1), values, io)
  if (names[0] === 'site-files') return runAddSiteFiles(root, names.slice(1), values, io)
  if (names[0] === 'hosted') return runAddHosted(root, names.slice(1), values, io)
  const declare = names[0] === undefined || !Object.hasOwn(DECLARATIONS, names[0]) ? undefined : DECLARATIONS[names[0]]
  if (declare?.files && values['files-only']) return runFilesOnly(root, names.slice(1), values, io, declare.files)
  if (declare) return declare.run(root, names.slice(1), values, io)
  const { log } = io
  const json = values.json === true
  const fail = (message: string, code = 1, extra: Record<string, unknown> = {}) => {
    log(json ? JSON.stringify({ ok: false, error: message, ...extra }, null, 2) : message)
    return code
  }
  let loaded: ReturnType<typeof loadRegistry>
  try {
    loaded = loadRegistry(io.registryDir)
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
  const { registry, dir: registryDir } = loaded
  const sectionsDir = path.join(root, SECTIONS_PATH)

  if (values.list) {
    const rows = Object.values(registry.items).map((item) => ({
      name: item.dir,
      type: item.type,
      label: item.label,
      description: item.description,
      added: fs.existsSync(path.join(sectionsDir, item.dir, 'definition.ts')),
    }))
    if (json) log(JSON.stringify({ ok: true, version: registry.version, sections: rows }, null, 2))
    else {
      const width = Math.max(...rows.map((row) => row.name.length))
      for (const row of rows) log(`${row.added ? '*' : ' '} ${row.name.padEnd(width)}  ${row.description}`)
      log('')
      log('* is already in this site. Add one with `npx bearminion add <name>`.')
    }
    return 0
  }
  if (names.length === 0)
    return fail('Name the sections to add, or use --list to see them. For example: npx bearminion add gallery text', 2)

  if (!fs.existsSync(path.join(sectionsDir, 'definitions.gen.ts'))) {
    return fail(
      `This site has no ${SECTIONS_PATH}/definitions.gen.ts, so it lists its sections by hand and \`add\` cannot register a new one. ` +
        'Sites made with bearminion 1.8 and later have it. To move this site over, see "Add a section type" in the template README.',
    )
  }
  const items: RegistryItem[] = []
  for (const name of names) {
    const item = findItem(registry, name)
    if (item === undefined) {
      return fail(`There is no section called "${name}". The sections are: ${Object.keys(registry.items).join(', ')}.`, 1, {
        available: Object.keys(registry.items),
      })
    }
    if (!items.includes(item)) items.push(item)
  }

  const adding = items.map((item) => item.dir)
  let plan: Plan
  let older: OlderSections
  try {
    const lock = readLock(root, registry.template)
    plan = planAdd(root, registry, items, { overwrite: values.overwrite, lock })
    older = leftBehind(root, registry, lock, SECTIONS_PATH, replacedFiles(plan.files), adding)
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
  const conflicts = plan.files.filter((file) => file.action === 'conflict')
  const changes = plan.files.filter((file) => file.action !== 'same')
  const installPlan = Object.keys(plan.npm).length > 0 ? installCommand(detectPackageManager(root), plan.npm) : undefined
  const report = (extra: Record<string, unknown>) =>
    JSON.stringify(
      {
        ok: conflicts.length === 0,
        version: registry.version,
        sections: plan.sections.map((section) => section.dir),
        files: plan.files.map(({ path: file, action }) => ({ path: file, action })),
        olderSections: [...older.outdated, ...older.changed],
        npm: plan.npm,
        dirty: plan.dirty,
        ...extra,
      },
      null,
      2,
    )

  if (!json) {
    log(
      `${values['dry-run'] ? 'Would add' : 'Adding'} ${plan.sections.map((section) => section.dir).join(', ')} (bearminion ${registry.version})`,
    )
    log('')
    for (const file of changes) {
      const note = NOTES[file.action]
      log(`  ${LABELS[file.action].padEnd(9)} ${file.path}${note ? `  (${note})` : ''}`)
    }
    const same = plan.files.length - changes.length
    if (same > 0) log(`  ${same} file${same === 1 ? '' : 's'} already match this release.`)
    log('')
  }

  if (isPresent(plan)) {
    log(
      json
        ? report({ written: [] })
        : `${plan.sections.map((section) => section.dir).join(', ')} already in this site, and every file matches this release.`,
    )
    return 0
  }

  if (conflicts.length > 0) {
    if (values.diff && !json) {
      for (const file of conflicts) {
        log(diffAgainstRelease(root, registryDir, file.path))
        log('')
      }
    }
    if (json) log(report({ error: 'Some files differ from this release and were changed by you.', written: [] }))
    else {
      log(
        `${conflicts.length} file${conflicts.length === 1 ? '' : 's'} differ${conflicts.length === 1 ? 's' : ''} from this release because you changed ${conflicts.length === 1 ? 'it' : 'them'}. Nothing was written.`,
      )
      log('Use --diff to see how, or --overwrite to replace them with this release. Commit first: git keeps your version.')
    }
    return 1
  }

  if (!json && plan.files.some((file) => file.action === 'update')) {
    log('Shared files that you did not change are replaced by this release. Other sections use them: read the diff and run your build.')
  }
  if (!json) for (const line of olderSectionsNote(older, adding)) log(line)
  if (!json && plan.dirty.length > 0) log(`Uncommitted changes in ${plan.dirty.join(', ')} will be overwritten.`)

  if (values['dry-run']) {
    log(json ? report({ dryRun: true, written: [] }) : 'Dry run: nothing was written.')
    return 0
  }

  if (!values.yes) {
    if (json || io.confirm === undefined) {
      return fail('Not asking in here: pass --yes to write, or --dry-run to look first.', 1, { files: plan.files })
    }
    const count = plan.files.filter((file) => writesFile(file.action)).length
    if (!(await io.confirm(`Write ${count} file${count === 1 ? '' : 's'}?`))) {
      log('Nothing was written.')
      return 1
    }
  }

  let written: string[]
  try {
    written = applyPlan(root, registryDir, registry, plan)
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }

  let installed: 'done' | 'failed' | undefined
  if (installPlan && values.install) installed = io.exec(installPlan.command, installPlan.args, root) === 0 ? 'done' : 'failed'

  if (json) log(report({ written, installed: installed ?? null }))
  else {
    log(
      `Wrote ${written.length} file${written.length === 1 ? '' : 's'}, listed them in definitions.gen.ts and components.gen.ts, and noted them in bearminion.lock.json.`,
    )
    if (installPlan && installed === undefined)
      log(`The sections import packages this site does not list. Install them: ${formatCommand(installPlan)}`)
    if (installed === 'failed') log(`Installing failed. Run it yourself: ${formatCommand(installPlan as NonNullable<typeof installPlan>)}`)
  }
  return installed === 'failed' ? 1 : 0
}

const SITE_FILE_NOTES: Partial<Record<SiteFileAction, string>> = {
  create: 'new in this release',
  update: 'an earlier release that you did not change',
}
/** Why a file is not simply updated. Without a lock file nobody knows whether the release changed it too. */
const changedNote = (state: FileState): string =>
  state === 'differs' ? 'not this release’s, and no lock file says who changed it' : 'changed by you and by this release'

/** `add site-files`: the starter's files outside the sections. A file the person changed stops it, or is left alone. */
async function runAddSiteFiles(root: string, names: string[], values: Values, io: Io): Promise<number> {
  const { log } = io
  const json = values.json === true
  const fail = (message: string, code = 1, extra: Record<string, unknown> = {}) => {
    log(json ? JSON.stringify({ ok: false, error: message, ...extra }, null, 2) : message)
    return code
  }
  if (names.length > 0) return fail('`add site-files` takes no names: npx bearminion add site-files', 2)
  if (values.overwrite && values['skip-changed'])
    return fail('--overwrite replaces the files you changed and --skip-changed leaves them. Give one of the two.', 2)
  if (!fs.existsSync(path.join(root, 'package.json'))) return fail("Run this in the site's folder, where its package.json is.")

  let loaded: ReturnType<typeof loadRegistry>
  let lock: ReturnType<typeof readLock>
  let plan: ReturnType<typeof planSiteFiles>
  let older: OlderSections
  try {
    loaded = loadRegistry(io.registryDir)
    lock = readLock(root, loaded.registry.template)
    plan = planSiteFiles(root, loaded.registry, lock, {
      overwrite: values.overwrite,
      skipChanged: values['skip-changed'],
      styles: values.styles,
    })
    older = leftBehind(root, loaded.registry, lock, SECTIONS_PATH, replacedFiles(plan.files))
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
  const { registry, dir: registryDir } = loaded
  const conflicts = plan.files.filter((file) => file.action === 'conflict')
  const writes = plan.files.filter((file) => writesSiteFile(file.action))
  const edited = plan.files.filter((file) => file.action === 'keep' && file.state === 'edited')
  // The stylesheet stays until it is asked for. Asked for and changed, it is a file like any other.
  const look = values.styles
    ? undefined
    : plan.files.find((file) => file.path === LOOK_FILE && file.action === 'keep' && isBehind(file.state))
  const skipped = plan.files.filter((file) => file.action === 'keep' && file.state !== 'edited' && file !== look)
  const dirty = dirtyFiles(root, replacedFiles(plan.files))
  const installPlan = Object.keys(plan.npm).length > 0 ? installCommand(detectPackageManager(root), plan.npm) : undefined
  const olderSections = [...older.outdated, ...older.changed]
  const report = (extra: Record<string, unknown>) =>
    JSON.stringify(
      { ok: conflicts.length === 0, version: registry.version, files: plan.files, olderSections, npm: plan.npm, dirty, ...extra },
      null,
      2,
    )
  const plural = (count: number) => `${count} file${count === 1 ? '' : 's'}`

  if (!json) {
    log(`${values['dry-run'] ? 'Would update' : 'Updating'} the site files (bearminion ${registry.version})`)
    log('')
    for (const file of [...writes, ...conflicts].sort((a, b) => (a.path < b.path ? -1 : 1)))
      log(`  ${file.action.padEnd(9)} ${file.path}  (${SITE_FILE_NOTES[file.action] ?? changedNote(file.state)})`)
    for (const file of skipped) log(`  ${'skip'.padEnd(9)} ${file.path}  (${changedNote(file.state)})`)
    for (const file of edited) log(`  ${'keep'.padEnd(9)} ${file.path}  (changed by you, nothing newer in this release)`)
    if (look) log(`  ${'keep'.padEnd(9)} ${look.path}  (${NOTES.keep})`)
    const same = plan.files.filter((file) => file.action === 'same').length
    if (same > 0) log(`  ${plural(same)} already match${same === 1 ? 'es' : ''} this release.`)
    log('')
  }

  if (values.diff && !json) {
    for (const file of [...conflicts, ...skipped, ...(look ? [look] : [])]) {
      log(diffAgainstRelease(root, registryDir, file.path))
      log('')
    }
  }
  if (conflicts.length > 0) {
    if (json) log(report({ error: 'Some files differ from this release and were changed by you.', written: [] }))
    else {
      log(
        `${plural(conflicts.length)} changed by you ${conflicts.length === 1 ? 'differs' : 'differ'} from this release. Nothing was written.`,
      )
      log('Use --diff to see how, and one of:')
      log('  --skip-changed  update the other files, and merge these by hand')
      log('  --overwrite     take this release’s copies and drop your changes. Commit first: git keeps your version')
    }
    return 1
  }
  // Not to someone who is looking at the difference already.
  const stylesheet =
    values.diff && look?.state !== 'outdated' ? undefined : lookNote(look?.state, skipped.length > 0 ? ' --skip-changed' : '')
  if (!json) for (const line of [...(stylesheet ? [stylesheet] : []), ...olderSectionsNote(older)]) log(line)
  if (writes.length === 0) {
    log(json ? report({ written: [] }) : 'Nothing to write.')
    return 0
  }
  if (!json && dirty.length > 0) log(`Uncommitted changes in ${dirty.join(', ')} will be overwritten.`)
  if (values['dry-run']) {
    log(json ? report({ dryRun: true, written: [] }) : 'Dry run: nothing was written.')
    return 0
  }
  if (!values.yes) {
    if (json || io.confirm === undefined)
      return fail('Not asking in here: pass --yes to write, or --dry-run to look first.', 1, { files: plan.files })
    if (!(await io.confirm(`Write ${plural(writes.length)}?`))) {
      log('Nothing was written.')
      return 1
    }
  }

  let written: string[]
  try {
    const applied = applySiteFiles(root, registryDir, registry, plan, lock)
    writeLock(root, applied.lock)
    written = applied.written
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
  let installed: 'done' | 'failed' | undefined
  if (installPlan && values.install) installed = io.exec(installPlan.command, installPlan.args, root) === 0 ? 'done' : 'failed'
  if (json) {
    log(report({ written, installed: installed ?? null }))
    return installed === 'failed' ? 1 : 0
  }
  log(`Wrote ${plural(written.length)} and noted them in bearminion.lock.json. Read the diff and run your build.`)
  if (skipped.length > 0)
    log(
      `Still to merge by hand: ${skipped.map((file) => file.path).join(', ')}. The updated files may rely on what this release changed there.`,
    )
  if (installPlan && installed === undefined)
    log(`The files import packages this site does not list. Install them: ${formatCommand(installPlan)}`)
  if (installed === 'failed') log(`Installing failed. Run it yourself: ${formatCommand(installPlan as NonNullable<typeof installPlan>)}`)
  return installed === 'failed' ? 1 : 0
}

/** Hosts whose `_redirects` the build writes by itself. */
const REDIRECTS_BUILT_IN = ['netlify', 'cloudflare']

/** `add redirects`: one new file, never over a Vercel config the site has edited, so there is nothing to ask before. */
function runAddRedirects(root: string, names: string[], values: Values, io: Io): number {
  const { log } = io
  const answer = (ok: boolean, message: string, code: number, written: string[] = []) => {
    log(values.json === true ? JSON.stringify({ ok, ...(ok ? { message } : { error: message }), written }, null, 2) : message)
    return code
  }
  if (names.length > 0) return answer(false, '`add redirects` takes no names. For example: npx bearminion add redirects --host vercel', 2)
  const host = values.host ?? 'vercel'
  if (REDIRECTS_BUILT_IN.includes(host)) {
    return answer(true, `Nothing to add: a build on ${host} writes the redirects into _redirects by itself.`, 0)
  }
  if (host !== 'vercel') {
    return answer(false, `There is no host called "${host}". The hosts are: vercel, ${REDIRECTS_BUILT_IN.join(', ')}.`, 1)
  }
  if (!fs.existsSync(path.join(root, 'package.json'))) return answer(false, "Run this in the site's folder, where its package.json is.", 1)
  const existing = vercelConfig(root)
  if (existing?.redirects && !existing.outdated)
    return answer(true, `Nothing to write: ${existing.file} already hands the redirects to Vercel.`, 0)
  if (existing && !existing.outdated) {
    return answer(
      false,
      `This site has its own ${existing.file}, and Vercel reads one config only. Nothing was written. ` +
        `Move its settings into the \`config\` of a ${VERCEL_FILE} with this in it:\n\n${VERCEL_SOURCE}`,
      1,
    )
  }
  if (values['dry-run']) return answer(true, `Would ${existing ? 'update' : 'write'} ${VERCEL_FILE}.`, 0)
  fs.writeFileSync(path.join(root, VERCEL_FILE), VERCEL_SOURCE)
  return answer(
    true,
    `${existing ? 'Updated' : 'Wrote'} ${VERCEL_FILE}. Commit it: from the next deploy Vercel answers old addresses with the type chosen in the editor.`,
    0,
    [VERCEL_FILE],
  )
}

async function runAddHosted(root: string, names: string[], values: Values, io: Io): Promise<number> {
  const { log } = io
  const json = values.json === true
  const fail = (message: string, code = 1, extra: Record<string, unknown> = {}) => {
    log(json ? JSON.stringify({ ok: false, error: message, ...extra }, null, 2) : message)
    return code
  }
  if (names.length > 0) return fail('`add hosted` takes no names. For example: npx bearminion add hosted --host vercel', 2)
  const hostName = values.host ?? 'vercel'
  if (hostName === 'cloudflare') {
    return fail(
      'This command does not set up Cloudflare yet. The recipe for it is in the integration guide: https://docs.bearminion.com/integration/#the-editor-deployment-on-astro',
    )
  }
  const host = HOSTS.find((candidate) => candidate.name === hostName)
  if (host === undefined)
    return fail(`There is no host called "${hostName}". The hosts are: ${HOSTS.map((candidate) => candidate.name).join(', ')}.`)

  let loaded: ReturnType<typeof loadRegistry>
  try {
    loaded = loadRegistry(io.registryDir)
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
  const { registry, dir: registryDir } = loaded
  let plan: ReturnType<typeof planHosted>
  let lock: ReturnType<typeof readLock>
  try {
    lock = readLock(root, registry.template)
    plan = planHosted(root, registry, host, lock, values.overwrite === true)
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
  plan.dirty = dirtyFiles(root, replacedFiles(plan.files))
  const conflicts = plan.files.filter((file) => file.action === 'conflict')
  const changes = plan.files.filter((file) => file.action !== 'same')
  const installPlan = Object.keys(plan.npm).length > 0 ? installCommand(plan.packageManager, plan.npm) : undefined
  const writes = plan.files.filter((file) => writesHosted(file.action)).length + (plan.script === 'add' ? 1 : 0)
  const report = (extra: Record<string, unknown>) =>
    JSON.stringify(
      {
        ok: conflicts.length === 0,
        version: registry.version,
        host: host.name,
        files: plan.files.map(({ path: file, action }) => ({ path: file, action })),
        script: plan.script,
        npm: plan.npm,
        notes: plan.notes,
        dirty: plan.dirty,
        ...extra,
      },
      null,
      2,
    )

  if (!json) {
    log(`${values['dry-run'] ? 'Would set up' : 'Setting up'} the hosted editor for ${host.name} (bearminion ${registry.version})`)
    log('')
    for (const file of changes) {
      const note = NOTES[file.action]
      log(`  ${LABELS[file.action].padEnd(9)} ${file.path}${note ? `  (${note})` : ''}`)
    }
    if (plan.script === 'add') log(`  ${'add'.padEnd(9)} package.json  (script "${BUILD_SCRIPT}": ${plan.scriptCommand})`)
    const same = plan.files.length - changes.length
    if (same > 0) log(`  ${same} file${same === 1 ? '' : 's'} already match.`)
    log('')
  }

  if (conflicts.length > 0) {
    if (values.diff && !json) {
      for (const file of conflicts) {
        log(diffAgainstRelease(root, registryDir, file.path))
        log('')
      }
    }
    if (json) log(report({ error: 'Some files differ from this release and were changed by you.', written: [] }))
    else {
      log(
        `${conflicts.length} file${conflicts.length === 1 ? '' : 's'} differ${conflicts.length === 1 ? 's' : ''} from this release because you changed ${conflicts.length === 1 ? 'it' : 'them'}. Nothing was written.`,
      )
      log(
        'Use --diff to see how, then merge the lines the editor needs by hand, or use --overwrite to replace them. Commit first: git keeps your version.',
      )
    }
    return 1
  }

  if (writes === 0) {
    if (json) log(report({ written: [] }))
    else {
      for (const note of plan.notes) log(note)
      log('Nothing to write: every file is already in place.')
    }
    return 0
  }

  if (!json && plan.files.some((file) => file.action === 'update')) {
    log('Files that you did not change are replaced by this release. Other parts of the site use them: read the diff and run your build.')
  }
  if (!json && plan.dirty.length > 0) log(`Uncommitted changes in ${plan.dirty.join(', ')} will be overwritten.`)

  if (values['dry-run']) {
    if (json) log(report({ dryRun: true, written: [] }))
    else {
      for (const note of plan.notes) log(note)
      log('Dry run: nothing was written.')
    }
    return 0
  }

  if (!values.yes) {
    if (json || io.confirm === undefined) {
      return fail('Not asking in here: pass --yes to write, or --dry-run to look first.', 1, {
        files: plan.files.map(({ path: file, action }) => ({ path: file, action })),
      })
    }
    if (!(await io.confirm(`Write ${writes} file${writes === 1 ? '' : 's'}?`))) {
      log('Nothing was written.')
      return 1
    }
  }

  let written: string[]
  try {
    const applied = applyHosted(root, registryDir, registry, plan, lock)
    writeLock(root, applied.lock)
    written = applied.written
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }

  let installed: 'done' | 'failed' | undefined
  if (installPlan && values.install) installed = io.exec(installPlan.command, installPlan.args, root) === 0 ? 'done' : 'failed'

  if (json) {
    log(report({ written, installed: installed ?? null }))
    return installed === 'failed' ? 1 : 0
  }
  log(`Wrote ${written.length} file${written.length === 1 ? '' : 's'} and noted them in bearminion.lock.json.`)
  for (const note of plan.notes) log(note)
  if (installPlan && installed === undefined)
    log(`The editor build needs ${host.adapterPackage}. Install it: ${formatCommand(installPlan)}`)
  if (installed === 'failed') log(`Installing failed. Run it yourself: ${formatCommand(installPlan as NonNullable<typeof installPlan>)}`)
  log('')
  for (const line of checklist(plan.packageManager, plan.base)) log(line)
  return installed === 'failed' ? 1 : 0
}

/** What a declaring command brings up to date before it declares anything, and how it speaks of it. */
interface Feature {
  /** The registry group of the starter's files that publish it. */
  group: 'types' | 'locales' | 'taxonomies'
  /** What the files alone are for: "content types". */
  label: string
  /** What one declaration is called: "the blog type". */
  name: (id: string) => string
  /** What `--files-only` leaves no room for. */
  leaveOut: string
  /** What to do once the files alone are in place. */
  next: () => string[]
}

const TYPES_FEATURE: Feature = {
  group: 'types',
  label: 'content types',
  name: (id) => `the ${id} type`,
  leaveOut: 'the id and the type options',
  next: nextSteps,
}
const LOCALES_FEATURE: Feature = {
  group: 'locales',
  label: 'locales',
  name: languageLabel,
  leaveOut: 'the language code',
  next: localeFilesNextSteps,
}
const TAXONOMIES_FEATURE: Feature = {
  group: 'taxonomies',
  label: 'taxonomies',
  name: (id) => `the ${id} taxonomy`,
  leaveOut: 'the id and the taxonomy options',
  next: taxonomyFilesNextSteps,
}

type AddCommand = (root: string, names: string[], values: Values, io: Io) => Promise<number>

/** The commands that declare something in the site's content model. With `files`, `--files-only` brings those alone. */
const DECLARATIONS: Record<string, { run: AddCommand; files?: Feature }> = {
  type: { run: runAddType, files: TYPES_FEATURE },
  blog: { run: runAddBlog },
  locale: { run: runAddLocale, files: LOCALES_FEATURE },
  taxonomy: { run: runAddTaxonomy, files: TAXONOMIES_FEATURE },
}

/** The files `add type` (or `add locale`) writes, in the order they are written, what is left to do by hand, and next. */
interface Declaration {
  id: string
  writes: Array<{ path: string; action: 'create' | 'update'; source: string; note: string }>
  manual: string[]
  next: string[]
}

function planDeclaration(root: string, spec: TypeSpec): Declaration | string {
  const typeFile = `${TYPES_DIR}/${spec.id}.ts`
  if (fs.existsSync(path.join(root, typeFile))) return `${typeFile} already exists. Edit it to change that type.`
  const writes: Declaration['writes'] = [{ path: typeFile, action: 'create', source: typeFileSource(spec), note: describeSpec(spec) }]
  const indexFile = path.join(root, TYPES_INDEX)
  let indexAction: 'create' | 'update' | 'present' | 'manual' = 'create'
  if (fs.existsSync(indexFile)) {
    const edit = registerType(fs.readFileSync(indexFile, 'utf8'), spec.id)
    indexAction = edit.action
    if (edit.action === 'update')
      writes.push({ path: TYPES_INDEX, action: 'update', source: edit.source, note: `adds ${spec.id} to siteTypes` })
  } else {
    writes.push({ path: TYPES_INDEX, action: 'create', source: typesIndexSource(spec.id), note: "gathers the site's types in siteTypes" })
  }
  const modelFile = path.join(root, CONTENT_MODEL_PATH)
  const model = fs.existsSync(modelFile) ? linkContentModel(fs.readFileSync(modelFile, 'utf8')) : ({ action: 'manual' } as const)
  if (model.action === 'link') {
    // Last, so the content model never names siteTypes before the files that define it are written.
    writes.push({
      path: CONTENT_MODEL_PATH,
      action: 'update',
      source: model.source,
      note: 'passes siteTypes as types; the rest stays as it is',
    })
  }
  return { id: spec.id, writes, manual: manualSteps(indexAction, model.action, spec.id), next: typeNextSteps(spec) }
}

/** The type `add type` declares: from the flags, from the answers in a terminal, or a reason why not. */
async function resolveSpec(root: string, names: string[], values: Values, io: Io): Promise<TypeSpec | { error: string; code: number }> {
  if (names.length > 1) return { error: '`add type` declares one type at a time: npx bearminion add type news', code: 2 }
  const id = names[0]
  if (id !== undefined) {
    const problem = idProblem(root, id)
    if (problem) return { error: problem, code: 2 }
  }
  const interactive = io.ask !== undefined && io.confirm !== undefined && io.choose !== undefined && values.json !== true
  let spec: TypeSpec | string | undefined
  if (!hasShapeFlags(values) && interactive) {
    spec = await askSpec(io, root, id)
    if (spec === undefined) return { error: 'Nothing was written.', code: 1 }
  } else if (id === undefined) {
    return {
      error: 'Give the type an id, like npx bearminion add type news --field date:date, or run it in a terminal to be asked. See --help.',
      code: 2,
    }
  } else spec = specFromFlags(id, values)
  if (typeof spec === 'string') return { error: spec, code: 2 }
  const problem = specProblem(spec) ?? addressProblem(root, spec)
  return problem ? { error: problem, code: 2 } : spec
}

/** Says why a command stops, as text or JSON, and gives its exit code. */
const failWith =
  (values: Values, io: Io) =>
  (message: string, code = 1, extra: Record<string, unknown> = {}): number => {
    io.log(values.json === true ? JSON.stringify({ ok: false, error: message, ...extra }, null, 2) : message)
    return code
  }

/** `--files-only`: brings the site's own files up to the ones that publish the feature, and declares nothing. */
async function runFilesOnly(root: string, names: string[], values: Values, io: Io, feature: Feature): Promise<number> {
  if (names.length > 0 || hasShapeFlags(values) || hasTaxonomyFlags(values)) {
    return failWith(values, io)(`--files-only updates the files and declares nothing: leave out ${feature.leaveOut}.`, 2)
  }
  return writeDeclaration(root, values, io, feature)
}

/**
 * `add type`: one type, as its file in src/lib/types, a line in the index, and `types: siteTypes` in the content model
 * when that file is shaped like the starter's.
 */
async function runAddType(root: string, names: string[], values: Values, io: Io): Promise<number> {
  const spec = await resolveSpec(root, names, values, io)
  return 'error' in spec ? failWith(values, io)(spec.error, spec.code) : declareType(root, spec, values, io)
}

/** `add blog`: `add type` with the blog preset, and the sections of its template that the site has. */
async function runAddBlog(root: string, names: string[], values: Values, io: Io): Promise<number> {
  const fail = failWith(values, io)
  if (values['files-only']) return fail('`add blog` declares the blog. For the files alone: npx bearminion add type --files-only', 2)
  if (names.length > 0 || hasShapeFlags(values)) {
    return fail('`add blog` takes no names or type options. For a blog of another shape: npx bearminion add type blog', 2)
  }
  const registered = (type: string) =>
    fs.existsSync(path.join(root, SECTIONS_PATH, type.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase(), 'definition.ts'))
  return declareType(root, withSiteSections(PRESETS.blog as TypeSpec, registered), values, io)
}

async function declareType(root: string, spec: TypeSpec, values: Values, io: Io): Promise<number> {
  const fail = failWith(values, io)
  const planned = planDeclaration(root, spec)
  if (typeof planned === 'string') return fail(planned)
  // `--taxonomy categories`: the new type's file binds taxonomies the site already declares, with their defaults.
  for (const taxonomy of values.taxonomy ?? []) {
    if (!fs.existsSync(path.join(root, TAXONOMIES_DIR, `${taxonomy}.ts`))) {
      return fail(`There is no taxonomy "${taxonomy}" in ${TAXONOMIES_DIR}. Add it first: npx bearminion add taxonomy ${taxonomy}`, 2)
    }
    if (spec.kind === 'single')
      return fail('A single is one document, so it has nothing to file under a taxonomy. Leave out --taxonomy.', 2)
    const file = planned.writes[0]
    const bound = file && bindInTypeFile(file.source, taxonomy, { type: spec.id, required: false, multiple: false, noindex: false })
    if (file && bound?.action === 'update') file.source = bound.source
  }
  return writeDeclaration(root, values, io, TYPES_FEATURE, planned)
}

async function runAddLocale(root: string, names: string[], values: Values, io: Io): Promise<number> {
  const fail = failWith(values, io)
  if (names.length !== 1 || hasShapeFlags(values)) return fail('Give one language code and nothing else: npx bearminion add locale de', 2)
  let releaseTexts: string | undefined
  try {
    releaseTexts = fs.readFileSync(path.join(loadRegistry(io.registryDir).dir, 'files', 'src/i18n/en.json'), 'utf8')
  } catch {
    releaseTexts = undefined
  }
  const planned = planLocale(root, names[0] as string, releaseTexts, values.force === true)
  if (typeof planned === 'string') return fail(planned, 2)
  const { code, writes, manual, next } = planned
  return writeDeclaration(root, values, io, LOCALES_FEATURE, { id: code, writes, manual, next })
}

async function runAddTaxonomy(root: string, names: string[], values: Values, io: Io): Promise<number> {
  const fail = failWith(values, io)
  const spec = await resolveTaxonomySpec(root, names, values, io)
  if ('error' in spec) return fail(spec.error, spec.code)
  const planned = planTaxonomy(root, spec)
  if (typeof planned === 'string') return fail(planned, 2)
  const { id, writes, manual, next } = planned
  return writeDeclaration(root, values, io, TAXONOMIES_FEATURE, { id, writes, manual, next })
}

/**
 * The part every declaring command shares: brings the feature's files up to this release, then writes what is declared.
 * It shows the plan, stops on a file the person changed, and asks before writing.
 */
async function writeDeclaration(root: string, values: Values, io: Io, feature: Feature, declaration?: Declaration): Promise<number> {
  const { log } = io
  const json = values.json === true
  const fail = failWith(values, io)

  let loaded: ReturnType<typeof loadRegistry>
  let plan: ReturnType<typeof planTypes>
  let lock: ReturnType<typeof readLock>
  try {
    loaded = loadRegistry(io.registryDir)
    lock = readLock(root, loaded.registry.template)
    plan = planTypes(root, loaded.registry, lock, values.overwrite === true, feature.group)
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
  const { registry, dir: registryDir } = loaded
  plan.dirty = dirtyFiles(root, [
    ...replacedFiles(plan.files),
    ...(declaration?.writes.filter((write) => write.action === 'update').map((write) => write.path) ?? []),
  ])
  const conflicts = plan.files.filter((file) => file.action === 'conflict')
  const changes = plan.files.filter((file) => file.action !== 'same')
  const writes = plan.files.filter((file) => writesTypes(file.action)).length + (declaration?.writes.length ?? 0)
  const declared = declaration
    ? {
        id: declaration.id,
        files: declaration.writes.map(({ path: file, action }) => ({ path: file, action })),
        manual: declaration.manual,
      }
    : undefined
  const report = (extra: Record<string, unknown>) =>
    JSON.stringify(
      {
        ok: conflicts.length === 0,
        version: registry.version,
        files: plan.files,
        ...(declared ? { declared } : {}),
        notes: plan.notes,
        dirty: plan.dirty,
        ...extra,
      },
      null,
      2,
    )
  const after = () => {
    for (const note of plan.notes) log(note)
    log('')
    if (!declaration) {
      for (const line of feature.next()) log(line)
      return
    }
    for (const line of declaration.manual) log(line)
    for (const line of declaration.next) log(line)
  }

  if (!json) {
    const what = declaration ? feature.name(declaration.id) : feature.label
    log(`${values['dry-run'] ? 'Would add' : 'Adding'} ${what} (bearminion ${registry.version})`)
    log('')
    for (const file of changes) {
      const note = NOTES[file.action]
      log(`  ${LABELS[file.action].padEnd(9)} ${file.path}${note ? `  (${note})` : ''}`)
    }
    for (const write of declaration?.writes ?? []) log(`  ${write.action.padEnd(9)} ${write.path}  (${write.note})`)
    const same = plan.files.length - changes.length
    if (same > 0) log(`  ${same} of the starter's file${same === 1 ? '' : 's'} already match.`)
    log('')
  }

  if (conflicts.length > 0) {
    if (values.diff && !json) {
      for (const file of conflicts) {
        log(diffAgainstRelease(root, registryDir, file.path))
        log('')
      }
    }
    if (json) log(report({ error: 'Some files differ from this release and were changed by you.', written: [] }))
    else {
      log(
        `${conflicts.length} file${conflicts.length === 1 ? '' : 's'} differ${conflicts.length === 1 ? 's' : ''} from this release because you changed ${conflicts.length === 1 ? 'it' : 'them'}. Nothing was written.`,
      )
      log('Use --diff to see how, then merge the lines by hand, or use --overwrite to replace them. Commit first: git keeps your version.')
    }
    return 1
  }

  if (writes === 0) {
    if (json) log(report({ written: [] }))
    else {
      log('Nothing to write: every file is already in place.')
      after()
    }
    return 0
  }

  if (!json && plan.files.some((file) => file.action === 'update')) {
    log("The starter's files that you did not change are replaced by this release. Read the diff and run your build.")
  }
  const release = registry.files[LOOK_FILE]
  const keepsLook = plan.files.some((file) => file.path === LOOK_FILE && file.action === 'keep')
  const stylesheet = lookNote(keepsLook && release ? fileState(root, LOOK_FILE, release, lock) : undefined)
  if (!json && stylesheet) log(stylesheet)
  if (!json && plan.dirty.length > 0) log(`Uncommitted changes in ${plan.dirty.join(', ')} will be overwritten.`)

  if (values['dry-run']) {
    if (json) log(report({ dryRun: true, written: [] }))
    else {
      if (declaration) {
        log(`${declaration.writes[0]?.path}:`)
        log('')
        for (const line of (declaration.writes[0]?.source ?? '').trimEnd().split('\n')) log(`  ${line}`)
        log('')
      }
      for (const note of plan.notes) log(note)
      log('Dry run: nothing was written.')
    }
    return 0
  }

  if (!values.yes) {
    if (json || io.confirm === undefined) {
      return fail('Not asking in here: pass --yes to write, or --dry-run to look first.', 1, {
        files: plan.files,
        ...(declared ? { declared } : {}),
      })
    }
    if (!(await io.confirm(`Write ${writes} file${writes === 1 ? '' : 's'}?`))) {
      log('Nothing was written.')
      return 1
    }
  }

  let written: string[]
  try {
    const applied = applyTypes(root, registryDir, registry, plan, lock)
    writeLock(root, applied.lock)
    written = applied.written
    // After the starter's files, so a failure above leaves no type declared that the site cannot yet publish.
    for (const write of declaration?.writes ?? []) {
      const target = path.join(root, write.path)
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, write.source)
      written.push(write.path)
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
  if (json) {
    log(report({ written }))
    return 0
  }
  log(`Wrote ${written.length} file${written.length === 1 ? '' : 's'}.`)
  after()
  return 0
}

const LEVEL_TEXT = { ok: 'ok', problem: 'problem', note: 'note' } as const

function runCheckForm(root: string, values: Values, io: Io): number {
  const { host, findings } = checkForm(root, values.host)
  const problems = findings.filter((finding) => finding.level === 'problem').length
  if (values.json) {
    io.log(JSON.stringify({ ok: problems === 0, host: host ?? null, findings }, null, 2))
    return problems === 0 ? 0 : 1
  }
  io.log(`Checking the Contact form${host === undefined ? '' : ` (host: ${host})`}`)
  io.log('')
  for (const finding of findings) {
    io.log(`  ${LEVEL_TEXT[finding.level].padEnd(8)} ${finding.message}`)
    if (finding.fix !== undefined) io.log(`  ${''.padEnd(8)} fix: ${finding.fix}`)
  }
  io.log('')
  io.log(
    problems === 0
      ? "No problems found in the files. The host's own settings and a real message are still yours to check."
      : `${problems} problem${problems === 1 ? '' : 's'} found.`,
  )
  return problems === 0 ? 0 : 1
}

const STATE_TEXT: Record<FileState, string> = {
  current: 'current',
  outdated: 'outdated (you did not change it; `add` replaces it)',
  edited: 'edited by you (nothing to do)',
  conflict: 'conflict (you and the release both changed it; `add` stops)',
  differs: "differs (not this release's, and no lock says why; `add` stops)",
  missing: 'missing',
}

/** The same for the stylesheet: no command replaces it, or stops on it, until it is asked for. */
const LOOK_TEXT: Partial<Record<FileState, string>> = {
  outdated: "outdated (you did not change it; it sets your site's look, so `add` leaves it alone)",
  conflict: "conflict (you and the release both changed it; it sets your site's look, so `add` leaves it alone)",
  differs: "differs (not this release's, and no lock says why; it sets your site's look, so `add` leaves it alone)",
}

/** "2 outdated, 1 edited", or "current". */
const countsText = (counts: Partial<Record<FileState, number>>): string =>
  Object.entries(counts)
    .filter(([state]) => state !== 'current')
    .map(([state, count]) => `${count} ${state}`)
    .join(', ') || 'current'

function runStatus(root: string, values: Values, io: Io): number {
  const { log } = io
  const json = values.json === true
  const fail = (message: string) => {
    log(json ? JSON.stringify({ ok: false, error: message }, null, 2) : message)
    return 1
  }
  let loaded: ReturnType<typeof loadRegistry>
  try {
    loaded = loadRegistry(io.registryDir)
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
  const { registry } = loaded
  let status: ReturnType<typeof statusOf>
  try {
    status = statusOf(root, registry, readLock(root, registry.template), SECTIONS_PATH)
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
  const languages = declaredLocales(root)
  const declared = declaredTaxonomies(root)
  if (json) {
    log(
      JSON.stringify(
        {
          ok: true,
          ...status,
          ...(languages.length > 0 ? { locales: languages } : {}),
          ...(declared.length > 0 ? { taxonomies: declared } : {}),
        },
        null,
        2,
      ),
    )
    return 0
  }
  if (languages.length > 0) {
    log(`Languages: ${languages.join(', ')} (from src/lib/content-model.ts). Add one: npx bearminion add locale <code>`)
    log('')
  }
  if (declared.length > 0) {
    const list = declared.map((item) => `${item.id} (${item.types.length > 0 ? item.types.join(', ') : 'not bound'})`).join(', ')
    log(`Taxonomies: ${list} (from ${TAXONOMIES_DIR}). Add one: npx bearminion add taxonomy <id> --to <type>`)
    log('')
  }
  log(`This release has ${status.sections.length} sections.`)
  const width = Math.max(...status.sections.map((section) => section.dir.length))
  for (const section of status.sections) {
    const detail = section.added ? countsText(section.counts) : 'not in this site'
    log(`${section.added ? '*' : ' '} ${section.dir.padEnd(width)}  ${detail}`)
  }
  if (status.groups) {
    log('')
    log('Files outside the sections:')
    const nameWidth = Math.max(...status.groups.map((group) => group.label.length))
    // The site's files first, which are all of them; then the ones each feature needs.
    for (const group of [...status.groups].sort((a, b) => Number(b.name === SITE_GROUP) - Number(a.name === SITE_GROUP)))
      log(`  ${group.label.padEnd(nameWidth)}  ${countsText(group.counts)}`)
  }
  if (status.files.length > 0) {
    log('')
    for (const file of status.files) {
      const users = [...file.sections, ...(file.groups?.includes(SITE_GROUP) ? ['site files'] : [])]
      const state = (file.path === LOOK_FILE ? LOOK_TEXT[file.state] : undefined) ?? STATE_TEXT[file.state]
      log(`${file.path}: ${state} (${users.join(', ')})`)
    }
  }
  log('')
  const site = status.siteFiles
  // Without it the command would stop on a file you changed.
  const skip = site && site.blocked.length > 0 ? ' --skip-changed' : ''
  const newLook = site?.styles === 'outdated'
  if (status.updatable.length > 0) log(`Bring up to date: npx bearminion add ${status.updatable.join(' ')}`)
  if (site?.update) log(`Bring the site files up to date: npx bearminion add site-files${skip}`)
  if (site && (site.blocked.length > 0 || (site.styles && !newLook))) {
    log(`Changed by you and different from the release, to merge by hand: ${COMPARE_SITE_FILES}`)
  }
  if (newLook) log(`Take this release's ${LOOK_FILE} too, which can change how the site looks: ${TAKE_STYLES}${skip}`)
  if (status.updatable.length === 0 && !site?.update && !newLook) log('Nothing to update.')
  return 0
}

async function runAddForm(root: string, names: string[], values: Values, io: Io): Promise<number> {
  const { log } = io
  const json = values.json === true
  const fail = (message: string, code = 1, extra: Record<string, unknown> = {}) => {
    log(json ? JSON.stringify({ ok: false, error: message, ...extra }, null, 2) : message)
    return code
  }
  if (values.list) {
    if (json) {
      log(
        JSON.stringify(
          {
            ok: true,
            services: HANDLERS.map(({ name, description, env }) => ({ name, description, env })),
            hosts: GLUE.map(({ name, description, files, verified }) => ({
              name,
              description,
              paths: files.map((file) => file.path),
              verified,
            })),
          },
          null,
          2,
        ),
      )
      return 0
    }
    log(`Services (the handler, written to ${HANDLER_PATH}):`)
    for (const handler of HANDLERS) log(`  ${handler.name.padEnd(10)} ${handler.description}`)
    log('')
    log('Hosts (the glue that hands the request to the handler):')
    for (const glue of GLUE)
      log(
        `  ${glue.name.padEnd(10)} ${glue.description}, ${glue.files.map((file) => file.path).join(' + ')}${glue.verified ? '' : ' (not tried on a real deploy yet)'}`,
      )
    return 0
  }
  if (names.length > 1) return fail('Name one service: npx bearminion add form <service> --host <host>. Use --list to see them.', 2)
  const handler = names[0] === undefined ? undefined : HANDLERS.find((candidate) => candidate.name === names[0])
  if (names[0] !== undefined && handler === undefined) {
    return fail(
      `There is no form service called "${names[0]}". The services are: ${HANDLERS.map((candidate) => candidate.name).join(', ')}.`,
    )
  }
  const detected = values.host === undefined ? detectHost(root) : undefined
  // Nothing in the project names the host (or two do): in a terminal, ask instead of writing the handler alone.
  let chosen: string | undefined
  if (values.host === undefined && detected === undefined && handler !== undefined && !json && io.choose !== undefined) {
    chosen = await io.choose('Where does this site run? The project does not say.', [
      ...GLUE.map((candidate) => ({ value: candidate.name, label: candidate.description })),
      { value: '', label: 'Somewhere else: write the handler only' },
    ])
    if (chosen === '') chosen = undefined
  }
  const hostName = values.host ?? detected ?? chosen
  const glue = hostName === undefined ? undefined : GLUE.find((candidate) => candidate.name === hostName)
  if (values.host !== undefined && glue === undefined) {
    return fail(`There is no host called "${hostName}". The hosts are: ${GLUE.map((candidate) => candidate.name).join(', ')}.`)
  }
  if (handler === undefined && glue === undefined) {
    return fail('Name a service, a host, or both. For example: npx bearminion add form resend --host vercel. Use --list to see them.', 2)
  }

  let loaded: ReturnType<typeof loadRegistry>
  try {
    loaded = loadRegistry(io.registryDir)
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
  const { registry, dir: registryDir } = loaded
  const plan = planForm(root, handler, glue, values.overwrite === true)
  // The starter has no Contact section. The form is that section, so a site without it gets it with the recipe.
  const contact = findItem(registry, 'contact')
  const sectionsDir = path.join(root, SECTIONS_PATH)
  const withSection =
    contact !== undefined &&
    !fs.existsSync(path.join(sectionsDir, contact.dir)) &&
    fs.existsSync(path.join(sectionsDir, 'definitions.gen.ts'))
  let sectionPlan: Plan | undefined
  if (withSection && contact !== undefined) {
    try {
      sectionPlan = planAdd(root, registry, [contact], { overwrite: values.overwrite, lock: readLock(root, registry.template) })
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error))
    }
  }
  const sectionFiles = sectionPlan?.files ?? []
  const conflicts = [...sectionFiles, ...plan.files].filter((file) => file.action === 'conflict')
  const changes = [...sectionFiles.filter((file) => writesFile(file.action)), ...plan.files.filter((file) => file.action !== 'same')]
  const report = (extra: Record<string, unknown>) =>
    JSON.stringify(
      {
        ok: conflicts.length === 0,
        version: registry.version,
        service: handler?.name ?? null,
        host: glue?.name ?? null,
        hostDetected: detected !== undefined,
        files: plan.files.map(({ path: file, action }) => ({ path: file, action })),
        ...(sectionPlan
          ? { section: { name: 'contact', files: sectionFiles.map(({ path: file, action }) => ({ path: file, action })) } }
          : {}),
        env: plan.env,
        ...extra,
      },
      null,
      2,
    )

  if (!json) {
    log(
      `${values['dry-run'] ? 'Would add' : 'Adding'} the form recipe${glue ? ` for ${glue.name}${detected ? ' (found from the project)' : chosen ? ' (your choice)' : ''}` : ''}${handler ? ` with ${handler.name}` : ''}`,
    )
    log('')
    if (sectionPlan) log('  The Contact section, which this site does not have yet:')
    for (const file of changes) log(`  ${LABELS[file.action].padEnd(9)} ${file.path}`)
    const same = plan.files.length - changes.length
    if (same > 0) log(`  ${same} file${same === 1 ? '' : 's'} already match the recipe.`)
    log('')
  }
  if (conflicts.length > 0) {
    if (json) log(report({ error: 'Some files are yours and differ from the recipe.', written: [] }))
    else {
      log(
        `${conflicts.map((file) => file.path).join(', ')} already exist${conflicts.length === 1 ? 's' : ''} and differ${conflicts.length === 1 ? 's' : ''} from the recipe. Nothing was written.`,
      )
      log('Use --overwrite to replace them. Commit first: git keeps your version.')
    }
    return 1
  }
  if (changes.length === 0) {
    log(json ? report({ written: [] }) : 'Already in this site, and every file matches the recipe.')
    return 0
  }
  if (values['dry-run']) {
    log(json ? report({ dryRun: true, written: [] }) : 'Dry run: nothing was written.')
    return 0
  }
  if (!values.yes) {
    if (json || io.confirm === undefined) {
      return fail('Not asking in here: pass --yes to write, or --dry-run to look first.', 1, {
        files: plan.files.map(({ path: file, action }) => ({ path: file, action })),
      })
    }
    if (!(await io.confirm(`Write ${changes.length} file${changes.length === 1 ? '' : 's'}?`))) {
      log('Nothing was written.')
      return 1
    }
  }

  let written: string[]
  try {
    const sectionWritten = sectionPlan ? applyPlan(root, registryDir, registry, sectionPlan) : []
    const applied = applyForm(root, plan, registry.version, readLock(root, registry.template))
    writeLock(root, applied.lock)
    written = [...sectionWritten, ...applied.written]
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }
  if (json) {
    log(report({ written }))
    return 0
  }
  log(`Wrote ${written.length} file${written.length === 1 ? '' : 's'} and noted them in bearminion.lock.json.`)
  if (sectionPlan) log('Add the Contact section to a page in the editor: Add section, Contact.')
  if (plan.env.length > 0) {
    log(`Set ${plan.env.join(', ')} in your host's settings, and in .env for \`astro dev\`.`)
    if (plan.env.includes('CONTACT_FROM'))
      log(
        'CONTACT_FROM has to be an address on a domain you verified with Resend; CONTACT_TO is where the messages arrive. Until both are set the form refuses to send.',
      )
  }
  for (const note of plan.notes) log(note)
  if (plan.needs && Object.keys(missingPackages(root, { [plan.needs]: 'latest' })).length > 0)
    log(
      `The glue imports types from ${plan.needs}. Install it: ${formatCommand(installCommand(detectPackageManager(root), { [plan.needs]: 'latest' }))}`,
    )
  if (glue !== undefined && !glue.verified)
    log(
      `The ${glue.name} glue has not been tried on a real deploy yet. Send one message from the deployed site and tell us how it went: https://github.com/fluffy-corgi-software/bearminion/issues`,
    )
  if (glue === undefined) {
    log(
      detected !== undefined
        ? `This project deploys to ${detected}, and \`add form\` has no glue for it. The glue for each host is in the Forms guide: https://docs.bearminion.com/forms`
        : `No host found in this project, so no glue was written. Add it with: npx bearminion add form --host <${GLUE.map((candidate) => candidate.name).join('|')}>`,
    )
  }
  if (handler === undefined) log(`The glue calls ${HANDLER_PATH}. Add it with: npx bearminion add form <service>`)
  return 0
}

/** "Polski (pl, Polish)" for a language Node knows, "the xx language" for one taken with --force. */
function languageLabel(code: string): string {
  const names = languageNames(code)
  if (!names) return `the ${code} language`
  return names.native === names.english ? `${names.native} (${code})` : `${names.native} (${code}, ${names.english})`
}

/** True when any of `add taxonomy`'s own options is given. */
function hasTaxonomyFlags(values: Values): boolean {
  return (
    values.hierarchical === true ||
    (values.to?.length ?? 0) > 0 ||
    values.required === true ||
    values.multiple === true ||
    values.archive !== undefined ||
    values.noindex === true
  )
}

/** The taxonomy `add taxonomy` declares: from its flags, from answers in a terminal, or a reason why not. */
async function resolveTaxonomySpec(
  root: string,
  names: string[],
  values: Values,
  io: Io,
): Promise<TaxonomySpec | { error: string; code: number }> {
  if (names.length !== 1) return { error: 'Give one taxonomy id: npx bearminion add taxonomy categories --hierarchical --to blog', code: 2 }
  const id = names[0] as string
  const problem = taxonomyIdProblem(id)
  if (problem) return { error: problem, code: 2 }
  if (hasShapeFlags({ ...values, label: undefined }))
    return { error: '`add taxonomy` takes --label and its own options only. See --help.', code: 2 }
  const binding = (type: string): BindingSpec => ({
    type,
    required: values.required === true,
    multiple: values.multiple === true,
    ...(values.archive !== undefined ? { archive: values.archive } : {}),
    noindex: values.noindex === true,
  })
  const interactive = io.ask !== undefined && io.confirm !== undefined && io.choose !== undefined && values.json !== true
  if (!hasTaxonomyFlags(values) && values.label === undefined && interactive) {
    const ask = io.ask as NonNullable<Io['ask']>
    const confirm = io.confirm as NonNullable<Io['confirm']>
    const choose = io.choose as NonNullable<Io['choose']>
    const existing = fs.existsSync(path.join(root, TAXONOMIES_DIR, `${id}.ts`))
    const label = existing ? '' : await ask('Name in the editor:', id.charAt(0).toUpperCase() + id.slice(1).replaceAll('-', ' '))
    const hierarchical = existing ? false : await confirm('Can terms have a parent term, like categories?')
    const typesDir = path.join(root, 'src/lib/types')
    const types = fs.existsSync(typesDir)
      ? fs
          .readdirSync(typesDir)
          .filter((name) => name.endsWith('.ts') && name !== 'index.ts')
          .map((name) => name.slice(0, -3))
      : []
    const type = await choose('Bind it to which content type?', [
      ...types.map((value) => ({ value, label: value })),
      { value: 'pages', label: 'pages (the built-in pages, no archive)' },
      { value: '', label: 'none for now' },
    ])
    const bindings: BindingSpec[] = []
    if (type) {
      const multiple = await confirm('Can an entry have several terms?')
      const required = await confirm('Must every published entry have one?')
      const segment = type === 'pages' ? '' : await ask('Archive pages at /<listing>/<segment>/<term>: the segment, or empty for none:', '')
      bindings.push({ type, required, multiple, ...(segment !== '' ? { archive: segment } : {}), noindex: false })
    }
    return { id, ...(label && label !== id ? { label } : {}), hierarchical, bindings }
  }
  return {
    id,
    ...(values.label !== undefined ? { label: values.label } : {}),
    hierarchical: values.hierarchical === true,
    bindings: (values.to ?? []).map(binding),
  }
}
