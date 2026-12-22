import { slugSchema } from './page.js'
import { DEFAULT_IMAGE_BYTE_LIMIT } from './upload-rules.js'

/*
 * Request limits and the "is this the local machine" checks of the dev editor API. Pure: no Node imports.
 */

export const JSON_BODY_LIMIT = 1_048_576
export const IMAGE_BYTE_LIMIT = DEFAULT_IMAGE_BYTE_LIMIT

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1'])

export function hostnameFromHostHeader(host: string | null): string | null {
  if (host === null) return null
  const trimmed = host.trim().toLowerCase()
  if (trimmed === '') return null
  if (trimmed.startsWith('[')) {
    const end = trimmed.indexOf(']')
    if (end <= 1) return null
    return trimmed.slice(1, end)
  }
  const colon = trimmed.lastIndexOf(':')
  if (colon === -1) return trimmed
  const maybePort = trimmed.slice(colon + 1)
  if (/^\d+$/.test(maybePort)) return trimmed.slice(0, colon)
  return trimmed
}

export function isLocalHostname(hostname: string | null): boolean {
  return hostname !== null && LOCAL_HOSTS.has(hostname)
}

export function isLocalAddress(address: string | null | undefined): boolean {
  if (!address) return false
  const normalized = address.toLowerCase().replace(/^::ffff:/, '')
  return normalized === '127.0.0.1' || normalized === '::1'
}

/**
 * Allow the request when Host is local and, if Origin is present, its host is local. When the browser sends
 * `Sec-Fetch-Site`, it must be `same-origin` or `none` (typed in, or a tool such as curl), so a page on another
 * site cannot even read-probe the API with a no-cors GET, which carries no Origin.
 * When `remoteAddress` is provided it must be a loopback address. Omit it only in tests
 * that do not model a socket; the dev middleware always passes it.
 */
export function isLocalRequest(headers: Headers, remoteAddress?: string | null): boolean {
  if (!isLocalHostname(hostnameFromHostHeader(headers.get('host')))) return false
  const site = headers.get('sec-fetch-site')
  if (site !== null && site !== 'same-origin' && site !== 'none') return false
  const origin = headers.get('origin')
  if (origin !== null) {
    let hostname: string
    try {
      hostname = new URL(origin).hostname.toLowerCase()
    } catch {
      return false
    }
    if (!isLocalHostname(hostname)) return false
  }
  if (remoteAddress !== undefined && !isLocalAddress(remoteAddress)) return false
  return true
}

/**
 * The check for a hosted editor, where the caller has already signed the person in: the request must come from this
 * site's own pages. The browser's `Sec-Fetch-Site` must be `same-origin` or `none`, and an `Origin`, when sent, must
 * name the host the request went to (its URL, or the Host header). That refuses a form or script on another site that rides on the person's cookie.
 */
export function isSameOriginRequest(headers: Headers, url: string): boolean {
  const site = headers.get('sec-fetch-site')
  if (site !== null && site !== 'same-origin' && site !== 'none') return false
  const origin = headers.get('origin')
  if (origin === null) return true
  try {
    // The address the request was made to, and the Host header where a runtime passes one: either one may name the site.
    const hosts = new Set([new URL(url).host.toLowerCase()])
    const header = headers.get('host')
    if (header !== null) hosts.add(header.trim().toLowerCase())
    return hosts.has(new URL(origin).host.toLowerCase())
  } catch {
    return false
  }
}

/** Decode one URL segment and accept it only when it is a content slug. */
export function readSlug(segment: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(segment)
  } catch {
    return null
  }
  if (decoded.includes('\0') || decoded.includes('/') || decoded.includes('\\') || decoded.includes('..')) {
    return null
  }
  const parsed = slugSchema.safeParse(decoded)
  return parsed.success ? parsed.data : null
}
