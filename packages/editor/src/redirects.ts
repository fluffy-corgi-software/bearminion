import { z } from 'zod'
import { currentSlashPolicy, publicPath, type SlashPolicy } from './public-path.js'
import { normalizePath, siteRoutes, type RoutesModel, type SiteContent } from './routing.js'
import { slugifyAnchor } from './slugify.js'
import type { FieldIssue } from './validate.js'

/*
 * Redirects: old addresses of the site and where each goes now, in `content/redirects.json`. One list for the whole
 * site, whatever its languages. Pure: no Node, Astro or Vite imports, so the build, the editor API and the editor
 * itself share the same rules.
 */

/** The store key of the list. */
export const REDIRECTS_KEY = 'redirects.json'

/** `301` and `308` are permanent, `302` and `307` temporary; `307` and `308` also keep the method of a form that is sent. */
export const REDIRECT_STATUSES = [301, 302, 307, 308] as const
export type RedirectStatus = (typeof REDIRECT_STATUSES)[number]
/** What a row without a status is: a page that is gone or renamed does not come back. */
export const DEFAULT_REDIRECT_STATUS = 301 satisfies RedirectStatus

export const isTemporary = (status: RedirectStatus): boolean => status === 302 || status === 307

/** One row of `redirects.json`. */
export interface Redirect {
  /** An address on this site, without a trailing slash: `/old-page`. */
  from: string
  /** Where it goes: an address on this site (`/new-page`, `/new-page#team`) or a whole URL. */
  to: string
  /** Absent means `301`. */
  status?: RedirectStatus
  /** When the row was added (ISO 8601). The editor writes both dates; a row written by hand may have neither. */
  createdAt?: string
  /** When it last changed. Absent while it is as it was added. */
  updatedAt?: string
}

// Only characters that mean the same to every host. `:`, `*` and `(` start a pattern in `_redirects` and `vercel.json`.
const FROM = /^(?:\/[A-Za-z0-9._~-]+)+$/
// Quotes, backslashes, braces, `$` and `;` would end or change a line of an nginx file, whitespace one of `_redirects`.
// A control character, which a paste can bring along unseen, stops either.
const UNSAFE_TO = /[\s\p{Cc}"'`\\$;{}<>]/u
const FILE = /\.[a-z0-9]+$/i

const isFile = (path: string): boolean => FILE.test(path.slice(path.lastIndexOf('/')))
const hasDots = (path: string): boolean => path.split('/').some((part) => part === '.' || part === '..')
/** True for an address on this site, false for a whole URL. */
const isInternal = (to: string): boolean => to.startsWith('/')

/** The page an internal `to` opens, without its query, anchor and trailing slash. */
export function targetPath(to: string): string {
  return normalizePath(to.replace(/[?#].*$/, ''))
}

/** What a person typed as an address: trimmed, and without the site's own domain when they pasted a whole link to it. */
export function cleanAddress(value: string, siteUrl = ''): string {
  const typed = value.trim()
  try {
    const url = new URL(typed)
    if (siteUrl !== '' && url.origin === new URL(siteUrl).origin) return `${url.pathname}${url.search}${url.hash}`
  } catch {
    // Not a whole link: the address as typed.
  }
  return typed
}

/**
 * An address on this site in the letters its pages use: slugs and anchors are plain a to z, so `/pocałunek-łez#zespół`
 * can only mean `/pocalunek-lez#zespol`. A file keeps its name, a query its text, and letters with no plain form stay.
 */
function plainAddress(to: string): string {
  const [, path = '', query = '', anchor = ''] = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(to) ?? []
  const typed = decoded(path)
  const plain = isFile(typed) || isAscii(typed) ? path : typed.split('/').map(plainPart).join('/')
  const hash = decoded(anchor.slice(1))
  return `${normalizePath(plain)}${query}${isAscii(hash) ? anchor : `#${plainPart(hash)}`}`
}

const isAscii = (value: string): boolean => !/[^\p{ASCII}]/u.test(value)
const plainPart = (part: string): string => (isAscii(part) ? part : slugifyAnchor(part) || part)

/** A link copied from the address bar has `%C5%82` for `ł`. */
function decoded(value: string): string {
  try {
    return decodeURI(value)
  } catch {
    return value
  }
}

const fromSchema = z
  .string()
  .trim()
  .transform(normalizePath)
  .refine((from) => FROM.test(from) && !hasDots(from), {
    message: 'Use an address on this site, such as /old-page: letters, digits, dots, hyphens and slashes.',
  })

/** Where a redirect leads, as a person typed it. Gives it back as it is stored. */
export const toSchema = z
  .string()
  .trim()
  .refine(
    (to) => {
      if (UNSAFE_TO.test(to)) return false
      if (isInternal(to)) return !to.startsWith('//') && !hasDots(targetPath(to))
      return /^https?:\/\//i.test(to) && URL.canParse(to)
    },
    { message: 'Use an address on this site, such as /new-page, or a whole link starting with https://.' },
  )
  // A link elsewhere stays as typed: other letters there are another address.
  .transform((to) => (isInternal(to) ? plainAddress(to) : to))

const statusSchema = z.union(REDIRECT_STATUSES.map((status) => z.literal(status)))
const dateSchema = z.iso.datetime({ offset: true }).optional()

/** The status as a row stores it: not at all when it is the default. */
export const storedStatus = (status: RedirectStatus | undefined): { status?: RedirectStatus } =>
  status === undefined || status === DEFAULT_REDIRECT_STATUS ? {} : { status }

const redirectSchema = z
  .object({
    from: fromSchema,
    to: toSchema,
    status: statusSchema.optional(),
    createdAt: dateSchema,
    updatedAt: dateSchema,
  })
  .strict()
  .transform(
    ({ from, to, status, createdAt, updatedAt }): Redirect => ({
      from,
      to,
      ...storedStatus(status),
      ...(createdAt ? { createdAt } : {}),
      ...(updatedAt ? { updatedAt } : {}),
    }),
  )

/** What a person fills in for a row. Without a status, a stored row keeps the one it has. */
export const redirectInputSchema = z.object({ from: fromSchema, to: toSchema, status: statusSchema.optional() }).strict()

/** `redirects.json`: every row well formed, and one row per old address. Whether the addresses exist is {@link redirectIssues}. */
export const redirectsSchema = z
  .object({ redirects: z.array(redirectSchema) })
  .strict()
  .superRefine(({ redirects }, context) => {
    const seen = new Set<string>()
    for (const [index, { from }] of redirects.entries()) {
      if (seen.has(from))
        context.addIssue({ code: 'custom', path: ['redirects', index, 'from'], message: `${from} is already in the list.` })
      seen.add(from)
    }
  })

type Problem = 'live' | 'loop' | 'missing'

interface Checked {
  redirect: Redirect
  problem?: Problem
}

/**
 * Follows each row to where it finally ends (`/a` to `/b` to `/c` becomes `/a` to `/c`) and says why a row cannot
 * work: a published page has the old address, the rows go round in a circle, or the last one ends at no page.
 */
function checkRedirects(list: readonly Redirect[], live: ReadonlySet<string>): Checked[] {
  const bySource = new Map(list.map((item) => [item.from, item] as const))
  return list.map((item) => {
    if (live.has(item.from)) return { redirect: item, problem: 'live' }
    const seen = new Set([item.from])
    let { to } = item
    let status = item.status ?? DEFAULT_REDIRECT_STATUS
    while (isInternal(to)) {
      const path = targetPath(to)
      if (live.has(path)) break
      if (seen.has(path)) return { redirect: item, problem: 'loop' }
      const next = bySource.get(path)
      // A file (`/menu.pdf`) is not a page, so nothing here knows whether it exists.
      if (!next) return isFile(path) ? { redirect: flat(item, to, status) } : { redirect: item, problem: 'missing' }
      seen.add(path)
      to = next.to
      // One temporary step makes the whole way temporary.
      if (!isTemporary(status) && next.status && isTemporary(next.status)) status = next.status
    }
    return { redirect: flat(item, to, status) }
  })
}

function flat({ status: _status, ...row }: Redirect, to: string, status: RedirectStatus): Redirect {
  return { ...row, to, ...storedStatus(status) }
}

function explain({ redirect: { from, to }, problem }: Checked): { field: 'from' | 'to'; message: string } | null {
  if (problem === 'live') return { field: 'from', message: `${from} is a published page, so it cannot redirect.` }
  if (problem === 'loop') return { field: 'to', message: `${from} ends up back at itself.` }
  if (problem === 'missing') return { field: 'to', message: `There is no published page at ${targetPath(to)}.` }
  return null
}

/** What is wrong with the rows, given the addresses of the published pages, as field issues (`redirects.0.to`). */
export function redirectIssues(list: readonly Redirect[], live: ReadonlySet<string>): FieldIssue[] {
  return checkRedirects(list, live).flatMap((item, index) => {
    const found = explain(item)
    return found ? [{ path: `redirects.${index}.${found.field}`, message: found.message }] : []
  })
}

/** The rows with chains shortened. A row that cannot work stays as it is. */
export function flattenRedirects(list: readonly Redirect[], live: ReadonlySet<string>): Redirect[] {
  return checkRedirects(list, live).map((item) => item.redirect)
}

/** The list after the page at `from` is gone for good: rows that led to it go with it. */
export function withoutTarget(list: readonly Redirect[], from: string): Redirect[] {
  return list.filter((item) => !isInternal(item.to) || targetPath(item.to) !== from)
}

/** The list after `from` moved to `to`: rows that led to `from` lead to `to`, and none starts where the page now is. */
export function retarget(list: readonly Redirect[], from: string, to: string): Redirect[] {
  return list
    .filter((item) => !isInternal(to) || item.from !== targetPath(to))
    .map((item) => (isInternal(item.to) && targetPath(item.to) === from ? { ...item, to } : item))
}

/** {@link retarget}, with a row for `from` itself. */
export function addRedirect(list: readonly Redirect[], from: string, to: string): Redirect[] {
  return [...retarget(list, from, to).filter((item) => item.from !== from), { from, to }]
}

/**
 * `after` with its dates, given the list it came from: a row that was not there is created `now`, one that leads
 * somewhere else is updated `now`, any other keeps what it had. A row given a new old address brings its `createdAt`.
 */
export function stampRedirects(before: readonly Redirect[], after: readonly Redirect[], now: string): Redirect[] {
  const known = new Map(before.map((item) => [item.from, item] as const))
  return after.map((item) => {
    const old = known.get(item.from)
    const { createdAt: _createdAt, updatedAt: _updatedAt, ...row } = item
    if (!old) return item.createdAt ? { ...row, createdAt: item.createdAt, updatedAt: now } : { ...row, createdAt: now }
    if (old.to === item.to && old.status === item.status) return old
    return { ...row, ...(old.createdAt ? { createdAt: old.createdAt } : {}), updatedAt: now }
  })
}

/** One redirect as a host needs it: {@link siteRedirects}. */
export interface SiteRedirect {
  /** The old address in the form the site publishes its pages: `/old-page/`, or `/old-page`. */
  from: string
  /** The old address with and without a trailing slash, for a host that compares addresses exactly. */
  sources: string[]
  /** Where it goes, in the form the site publishes its pages, or a whole URL. */
  to: string
  status: RedirectStatus
}

/** {@link siteRedirects}, and a line for the build log for each row it leaves out. */
export function resolveRedirects(
  model: RoutesModel,
  content: SiteContent & { redirects?: readonly Redirect[] },
  options: { drafts?: boolean; slash?: SlashPolicy } = {},
): { redirects: SiteRedirect[]; skipped: string[] } {
  const list = content.redirects ?? []
  if (list.length === 0) return { redirects: [], skipped: [] }
  const slash = options.slash ?? currentSlashPolicy()
  const live = new Set(siteRoutes(model, content, options.drafts ? { drafts: true } : {}).map((route) => route.path))
  const redirects: SiteRedirect[] = []
  const skipped: string[] = []
  for (const item of checkRedirects(list, live)) {
    const found = explain(item)
    if (found) {
      skipped.push(`${item.redirect.from} to ${item.redirect.to}: ${found.message}`)
      continue
    }
    const { from, to, status } = item.redirect
    const published = publicPath(from, slash)
    redirects.push({
      from: published,
      sources: [...new Set([published, from, ...(isFile(from) ? [] : [`${from}/`])])],
      to: publicPath(to, slash),
      status: status ?? DEFAULT_REDIRECT_STATUS,
    })
  }
  return { redirects, skipped }
}

/**
 * The redirects of the site, checked against its published pages and with chains shortened, for writing the file your
 * host reads (nginx, `_redirects`). `content` is what `loadContent()` returned. A row that cannot work is left out: a
 * published page always wins over a redirect from its address, and nothing is sent to a page that is gone.
 */
export function siteRedirects(model: RoutesModel, content: SiteContent & { redirects?: readonly Redirect[] }): SiteRedirect[] {
  return resolveRedirects(model, content).redirects
}
