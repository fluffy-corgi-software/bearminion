import { z } from 'zod'
import { projectId } from '../draft-store.js'
import type { EditorContext } from '../editor-context.js'
import { type ContentIssue, ContentReadError, ContentValidationError } from '../errors.js'
import type { FieldChoices, FieldIcons, ShowWhen } from '../field-rules.js'
import { LocalesError, localizeSite, splitSiteOverlay } from '../locales.js'
import { SCHEMA_VERSION_KEY } from '../migrate.js'
import { currentSlashPolicy } from '../public-path.js'
import { altRequiredFields, imageFields } from '../section-fields.js'
import type { OptionalContent } from '../section-optional.js'
import type { CountRule, Option } from '../section-options.js'
import type { Site } from '../site.js'
import { SITE_KEY } from '../store-core.js'
import { type FieldIssue, fieldIssues, validateSite } from '../validate.js'
import type { Wireframe } from '../wireframe.js'
import { contentFailure, json, readJsonBody, validation } from './body.js'
import { rootOf } from './context.js'
import { missingAssets, withoutKey, writeDocuments } from './documents.js'

/*
 * `/schema`, `/site` and `/forms`: what the editor builds its forms from, the site's settings, and its form handlers.
 */

/**
 * Which form handlers the sections post to, and whether their files exist right now. Read on every call, so a handler
 * created while `astro dev` runs shows up at once.
 */
export async function getForms(context: EditorContext): Promise<Response> {
  const handlers: Record<string, { file: string | null }> = {}
  for (const definition of Object.values(context.sections)) {
    const name = definition.form
    if (!name || handlers[name]) continue
    const file = context.formFile?.(name) ?? null
    handlers[name] = { file: file ? relativeTo(context.root, file) : null }
  }
  return json(200, { enabled: context.formsDir != null, handlers })
}

function relativeTo(root: string, file: string): string {
  const prefix = root.endsWith('/') || root.endsWith('\\') ? root : `${root}/`
  return file.startsWith(prefix) ? file.slice(prefix.length).replaceAll('\\', '/') : file
}

export async function getSchema(context: EditorContext): Promise<Response> {
  const sectionDefaults: Record<string, unknown> = {}
  const sectionLabels: Record<string, string> = {}
  const sectionDescriptions: Record<string, string> = {}
  const sectionWireframes: Record<string, Wireframe> = {}
  const sectionOptions: Record<string, readonly Option[]> = {}
  const optionalContent: Record<string, OptionalContent> = {}
  const contentCounts: Record<string, Record<string, CountRule>> = { ...context.site.counts }
  const fieldChoices: Record<string, FieldChoices> = {}
  const fieldIcons: Record<string, FieldIcons> = {}
  const showWhen: Record<string, ShowWhen> = {}
  const fieldImages: Record<string, string[]> = {}
  const altRequired: Record<string, string[]> = {}
  const sectionForms: Record<string, string> = {}
  for (const definition of Object.values(context.sections)) {
    const type = definition.type
    if (definition.form) sectionForms[type] = definition.form
    sectionDefaults[type] = definition.defaults
    sectionLabels[type] = definition.label
    sectionDescriptions[type] = definition.description
    sectionWireframes[type] = definition.wireframe
    sectionOptions[type] = definition.options
    optionalContent[type] = definition.optional
    if (Object.keys(definition.counts).length > 0) contentCounts[type] = { ...definition.counts }
    if (Object.keys(definition.choices).length > 0) fieldChoices[type] = definition.choices
    if (Object.keys(definition.icons).length > 0) fieldIcons[type] = definition.icons
    if (Object.keys(definition.showWhen).length > 0) showWhen[type] = definition.showWhen
    const images = imageFields(definition.schema)
    if (images.length > 0) fieldImages[type] = images
    const described = altRequiredFields(definition.schema)
    if (described.length > 0) altRequired[type] = described
  }
  const locales = context.locales ?? null
  // With locales, `lang` is the default locale's and fixed; the switcher is one switch for the whole site. In another
  // locale every site control is a setting all languages share, so none is shown there.
  const siteOptions: readonly Option[] =
    context.locale !== undefined
      ? []
      : locales
        ? [
            ...context.site.options.filter((option) => option.name !== 'lang'),
            ...(locales.others.length > 0
              ? [{ name: 'languageSwitcher', label: 'Language switcher', type: 'boolean', default: false } as const]
              : []),
          ]
        : context.site.options
  return json(200, {
    sectionOptions,
    siteOptions,
    ...(locales ? { locales: { default: locales.default, list: locales.list, current: context.locale ?? locales.default } } : {}),
    siteLimits: context.site.limits,
    theme: context.theme,
    contentCounts,
    optionalContent,
    fieldChoices,
    fieldIcons,
    fieldImages,
    altRequired,
    showWhen,
    sectionForms,
    pageRules: context.pageRules,
    slashPolicy: currentSlashPolicy(),
    ...(context.store.scoped ? { separateDrafts: true } : {}),
    sectionDefaults,
    sectionLabels,
    sectionDescriptions,
    sectionWireframes,
    projectId: projectId(context.root, await siteName(context)),
  })
}

async function siteName(context: EditorContext): Promise<string> {
  try {
    return (await readSite(context)).name
  } catch {
    return ''
  }
}

export async function getSite(context: EditorContext): Promise<Response> {
  try {
    return json(200, await readSite(context))
  } catch (error) {
    return contentFailure(error)
  }
}

export async function putSite(request: Request, context: EditorContext): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = validateSite(body.value, context.site)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const missing = await missingAssets(context, parsed.data)
  if (missing.length > 0) return validation(missing)
  const planned = await planSiteSave(context, parsed.data)
  if (planned.issues.length > 0) return validation(planned.issues)
  await writeDocuments(context, planned.writes, planned.removals)
  return json(200, planned.site)
}

/**
 * Where a validated site goes. In the default locale: `site.json`, with `lang` held to the default locale when the site
 * has locales. In another: only the texts and links that differ from the default's, to `site.<code>.json`; a change
 * to a setting every language shares is refused, and the answer is the merged site the editor shows.
 */
export async function planSiteSave(
  context: EditorContext,
  site: Site,
): Promise<{ writes: [string, unknown][]; removals: string[]; issues: FieldIssue[]; site: Site }> {
  const locales = context.locales ?? null
  // Off is the default: only `true` is stored.
  const tidy = (site as { languageSwitcher?: boolean }).languageSwitcher === false ? withoutKey(site, 'languageSwitcher') : site
  if (context.locale === undefined || !locales) {
    const lang = ((tidy as { lang?: string }).lang ?? 'en').toLowerCase()
    if (locales && lang !== locales.default) {
      return {
        writes: [],
        removals: [],
        issues: [{ path: 'lang', message: `The site's language is its default locale, "${locales.default}", set in the content model.` }],
        site: tidy,
      }
    }
    return { writes: [[SITE_KEY, tidy]], removals: [], issues: [], site: tidy }
  }
  const base = await readSite(rootOf(context))
  const split = splitSiteOverlay(base, tidy)
  const other = locales.default
  const issues: FieldIssue[] = [
    ...split.shared.map((path) => ({
      path,
      message: `${path} is the same in every language. Change it in the ${other} version of the site.`,
    })),
    ...split.removed.map((path) => ({ path, message: `A language can change ${path} but not remove it. Write the text instead.` })),
  ]
  const key = `site.${context.locale}.json`
  const empty = Object.keys(split.overlay).length === 0
  const exists = empty ? await context.store.exists(key) : false
  return {
    writes: empty ? [] : [[key, split.overlay]],
    removals: exists ? [key] : [],
    issues,
    site: localizeSite(context.site, base, split.overlay, context.locale),
  }
}

/** The language strings are ordered in: the site's own (`site.json` `lang`), so a listing reads right to its visitors. */
export async function siteLang(context: EditorContext): Promise<string> {
  try {
    const lang = ((await readSite(context)) as { lang?: unknown }).lang
    return typeof lang === 'string' && lang !== '' ? lang : 'en'
  } catch {
    return 'en'
  }
}

export async function readSite(context: EditorContext): Promise<Site> {
  if (context.locale !== undefined && context.defaultContext) return readLocaleSite(context, context.locale)
  const raw = await context.store.read(SITE_KEY)
  if (raw === undefined) {
    throw new ContentReadError(SITE_KEY, `Content file not found: ${SITE_KEY}`, { missing: true })
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new ContentReadError(SITE_KEY, `Invalid JSON in ${SITE_KEY}: ${message}`)
  }
  const upgraded = context.migrator.upgrade(parsed, 'site')
  if (!upgraded.ok) {
    throw new ContentValidationError(SITE_KEY, [{ path: [SCHEMA_VERSION_KEY], message: upgraded.message }])
  }
  const result = validateSite(upgraded.value, context.site)
  if (!result.success) {
    const issues: ContentIssue[] = result.error.issues.map((issue) => ({
      path: [...issue.path],
      message: issue.message,
    }))
    throw new ContentValidationError(SITE_KEY, issues)
  }
  return result.data
}

/** Another locale's site: the default's settings with `site.<code>.json` laid over them. */
async function readLocaleSite(context: EditorContext, code: string): Promise<Site> {
  const base = await readSite(rootOf(context))
  const key = `site.${code}.json`
  const raw = await context.store.read(key)
  let overlay: unknown = {}
  if (raw !== undefined) {
    try {
      overlay = JSON.parse(raw) as unknown
    } catch (error) {
      throw new ContentReadError(key, `Invalid JSON in ${key}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  try {
    return localizeSite(context.site, base, overlay, code)
  } catch (error) {
    if (error instanceof LocalesError) throw new ContentValidationError(key, [{ path: [], message: error.message }])
    if (error instanceof z.ZodError) {
      throw new ContentValidationError(
        key,
        error.issues.map((issue) => ({ path: [...issue.path], message: issue.message })),
      )
    }
    throw error
  }
}
