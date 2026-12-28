import { type Entry, entryPath, type MultiType } from '../content-types.js'
import type { EditorContext } from '../editor-context.js'
import {
  addRedirect,
  flattenRedirects,
  type Redirect,
  redirectInputSchema,
  redirectIssues,
  REDIRECTS_KEY,
  redirectsSchema,
  retarget,
  stampRedirects,
  storedStatus,
} from '../redirects.js'
import { isDraft, localeRoutes, type SiteContent } from '../routing.js'
import { builtRedirectDelivery } from '../site-status.js'
import { stableStringify } from '../stable-json.js'
import { StoreError } from '../store-error.js'
import type { Term } from '../taxonomies.js'
import { fieldIssues } from '../validate.js'
import { json, problem, readJsonBody, validation } from './body.js'
import { at, contextIn, taxonomiesOf, typesOf } from './context.js'
import { loadStoredPages, readStoredJson, writeDocuments } from './documents.js'
import { readTerms } from './taxonomies.js'

/*
 * Redirects: `GET /redirects`, `POST` to add a row, `PUT` and `DELETE` with `?from=` to change and remove. Deleting and
 * renaming an entry change the list too, in their own write, so no redirect is ever committed without the change that
 * needs it.
 */

/** The rows of `redirects.json`, none while there is no such file, or why they cannot be read. */
export async function readRedirects(context: EditorContext): Promise<Redirect[] | Response> {
  let raw: unknown
  try {
    const text = await context.store.read(REDIRECTS_KEY)
    if (text === undefined) return []
    raw = JSON.parse(text)
  } catch (error) {
    if (error instanceof StoreError) throw error
    return problem(422, 'invalid_json', `${REDIRECTS_KEY} is not valid JSON.`)
  }
  const parsed = redirectsSchema.safeParse(raw)
  if (parsed.success) return parsed.data.redirects
  return json(422, { error: 'validation', message: `Invalid content in ${REDIRECTS_KEY}.`, issues: fieldIssues(parsed.error) })
}

/** The write that turns the stored rows into `next`, dated now where they changed. None when nothing did. */
export function redirectWrites(stored: readonly Redirect[], next: readonly Redirect[]): [string, unknown][] {
  const dated = stampRedirects(stored, next, new Date().toISOString())
  return stableStringify(stored) === stableStringify(dated) ? [] : [[REDIRECTS_KEY, { redirects: dated }]]
}

/** An entry about to be deleted, or stored under another slug as `added`. */
interface EntryChange {
  type: MultiType
  removed: string
  added?: Entry
}

/**
 * The address of every published page in every language, by the rules the build uses. With `change`, as they are once
 * the entry the request deletes or renames is.
 */
export async function publishedAddresses(context: EditorContext, change?: EntryChange): Promise<Set<string> | Response> {
  const locales = context.locales ?? null
  const here = context.locale ?? locales?.default
  const live = new Set<string>()
  for (const code of locales?.list ?? [undefined]) {
    const scope = code === here || code === undefined ? context : contextIn(context, code)
    const types = typesOf(scope)
    const entriesOf = async (type: MultiType): Promise<Entry[] | Response> => {
      const loaded = await loadStoredPages(scope, { allowMissing: true }, type)
      if (loaded.response) return loaded.response
      const entries = loaded.pages.map((stored) => stored.page)
      if (scope !== context || change?.type.id !== type.id) return entries
      return [...entries.filter((entry) => entry.slug !== change.removed), ...(change.added ? [change.added] : [])]
    }
    const pages = await entriesOf(types.pages)
    if (pages instanceof Response) return pages
    const entries: Record<string, Entry[]> = {}
    for (const type of types.multi) {
      if (type === types.pages) continue
      const found = await entriesOf(type)
      if (found instanceof Response) return found
      entries[type.id] = found
    }
    const singles: Record<string, Entry> = {}
    for (const type of types.singles) {
      if (type.builtIn) continue
      const stored = await readStoredJson(scope, type.key, 'page')
      if (stored !== undefined) singles[type.id] = stored as Entry
    }
    const terms: Record<string, Term[]> = {}
    for (const taxonomy of taxonomiesOf(scope).list) {
      const found = await readTerms(scope, taxonomy)
      if (found instanceof Response) return found
      terms[taxonomy.id] = found.map(({ term }) => term)
    }
    const content: SiteContent = { pages, entries, singles, terms }
    const other = locales && code !== undefined && code !== locales.default ? { locales, code } : null
    for (const route of localeRoutes(types, content, {}, other)) live.add(route.path)
  }
  return live
}

/** What a rename writes to the redirects: rows that led to the old address follow the entry, and with `wanted` a row for it. */
export async function movedRedirects(
  context: EditorContext,
  type: MultiType,
  before: Entry,
  after: Entry,
  wanted: boolean,
): Promise<[string, unknown][] | Response> {
  const from = at(context, entryPath(type, before.slug))
  const to = at(context, entryPath(type, after.slug))
  const stored = await readRedirects(context)
  // A draft has no public address: nobody has the old one, and the new one is not there yet.
  const add = wanted && !isDraft(before) && !isDraft(after)
  if (stored instanceof Response) return add ? stored : []
  if (!add) return redirectWrites(stored, retarget(stored, from, to))
  const live = await publishedAddresses(context, { type, removed: before.slug, added: after })
  if (live instanceof Response) return live
  return redirectWrites(stored, flattenRedirects(addRedirect(stored, from, to), live))
}

/** The rows, and what stops any of them from working. */
export async function getRedirects(context: EditorContext, status = 200): Promise<Response> {
  const redirects = await readRedirects(context)
  if (redirects instanceof Response) return redirects
  const delivery = context.redirectDelivery?.() ?? builtRedirectDelivery()
  const extra = delivery === undefined ? {} : { delivery }
  if (redirects.length === 0) return json(status, { redirects, issues: [], ...extra })
  const live = await publishedAddresses(context)
  if (live instanceof Response) return live
  return json(status, { redirects, issues: redirectIssues(redirects, live), ...extra })
}

/**
 * Adds a row (`editing` null), or changes the one whose old address is `editing`. Answers the whole list. Only this row
 * is checked: another that no longer works does not stop the save.
 */
export async function saveRedirect(request: Request, context: EditorContext, editing: string | null): Promise<Response> {
  const body = await readJsonBody(request)
  if (body.response) return body.response
  const parsed = redirectInputSchema.safeParse(body.value)
  if (!parsed.success) return validation(fieldIssues(parsed.error))
  const stored = await readRedirects(context)
  if (stored instanceof Response) return stored
  const { from, to, status } = parsed.data
  const at = editing === null ? stored.length : stored.findIndex((item) => item.from === editing)
  if (at === -1) return problem(404, 'not_found', `There is no redirect from "${editing}".`)
  if (stored.some((item, index) => index !== at && item.from === from)) {
    return validation([{ path: 'from', message: `${from} already has a redirect.` }])
  }
  const next = [...stored]
  const { status: before, ...old } = stored[at] ?? {}
  next[at] = { ...old, from, to, ...storedStatus(status ?? before) }
  const live = await publishedAddresses(context)
  if (live instanceof Response) return live
  const issue = redirectIssues(next, live).find((item) => item.path.startsWith(`redirects.${at}.`))
  if (issue) return validation([{ path: issue.path.slice(issue.path.lastIndexOf('.') + 1), message: issue.message }])
  await saveRedirects(context, stored, flattenRedirects(next, live))
  return getRedirects(context, editing === null ? 201 : 200)
}

export async function removeRedirects(context: EditorContext, from: readonly string[]): Promise<Response> {
  const stored = await readRedirects(context)
  if (stored instanceof Response) return stored
  const missing = from.find((address) => !stored.some((item) => item.from === address))
  if (from.length === 0 || missing !== undefined) return problem(404, 'not_found', `There is no redirect from "${missing ?? ''}".`)
  await saveRedirects(
    context,
    stored,
    stored.filter((item) => !from.includes(item.from)),
  )
  return getRedirects(context)
}

async function saveRedirects(context: EditorContext, stored: readonly Redirect[], next: readonly Redirect[]): Promise<void> {
  const writes = redirectWrites(stored, next)
  if (writes.length > 0) await writeDocuments(context, writes)
}
