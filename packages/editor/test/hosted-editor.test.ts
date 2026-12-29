import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { type Entry, multi, single } from '../src/content-types.js'
import { withDraft } from '../src/draft-status.js'
import { type HostedEditorConfig, AUTH_PREFIX, EDITOR_SCRIPT_PATH, createHostedAuth, createHostedEditor } from '../src/hosted.js'
import { API_PREFIX } from '../src/model.js'
import type { ThemePreviewSource } from '../src/preview.js'
import { siteRoutes } from '../src/routing.js'
import { stableStringify } from '../src/stable-json.js'
import { defineLocales } from '../src/locales.js'
import { defineTaxonomies, taxonomy } from '../src/taxonomies.js'
import { FakeGithub } from './fake-github.js'
import { sectionRegistry, siteDefinition } from './starter.js'

const ORIGIN = 'https://admin.example.com'
const SECRET = 'a-secret-with-at-least-thirty-two-characters'
const site = { name: 'Hosted', url: 'https://hosted.example', seo: {}, header: { links: [] }, footer: { columns: [] } }
const encoder = new TextEncoder()

const b64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

/** GitHub as the sign-in sees it: the authorize redirect, the token endpoint, `/user`, the repo's permissions, and the content API behind them. */
function world(
  options: {
    sessionDays?: number
    allowedLogins?: string[]
    preview?: ThemePreviewSource
    /** More of the content model than sections and site: types, locales, collections. */
    model?: Partial<Omit<HostedEditorConfig, 'repo' | 'auth' | 'store' | 'overlay' | 'githubUrl' | 'apiUrl' | 'fetch' | 'now'>>
    /** Branch, mode (`direct` or `pr`) and the rest of the GitHub store's options. */
    store?: HostedEditorConfig['store']
  } = {},
) {
  const github = new FakeGithub({ files: { 'content/site.json': stableStringify(site) } })
  let clock = Date.parse('2026-11-11T08:00:00Z')
  const users: Record<string, { login: string; id: number; push: boolean }> = {
    'tok-ann': { login: 'ann', id: 1, push: true },
    'tok-ann-2': { login: 'ann', id: 1, push: true },
    'tok-bob': { login: 'bob', id: 2, push: false },
    'tok-cat': { login: 'Cat', id: 3, push: true },
  }
  const codes: Record<string, { token: string; refresh?: string; challenge?: string }> = {}
  const refreshes: Record<string, string> = { 'ref-ann': 'tok-ann-2' }
  const contentTokens: string[] = []
  const tokenCalls: Record<string, string>[] = []
  let expiresIn = 3600
  let refreshWorks = true
  /** What GitHub answers to a request for a token, in place of the fake's own answer. */
  let tokenAnswer: (() => Response) | undefined
  /** Tokens revoked through the app's token endpoint. */
  const revoked: string[] = []
  /** What GitHub does with a revocation, in place of the fake's own answer. */
  let revokeAnswer: (() => Response) | undefined

  const fetchFake: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    const headers = new Headers(init?.headers)
    const token = headers.get('authorization')?.replace('Bearer ', '') ?? ''
    if (url.origin === 'https://github.com' && url.pathname === '/login/oauth/access_token') {
      const body = JSON.parse(String(init?.body)) as Record<string, string>
      tokenCalls.push(body)
      if (tokenAnswer) return tokenAnswer()
      if (body.client_id !== 'client-1' || body.client_secret !== 'secret-1')
        return Response.json({ error: 'incorrect_client_credentials' })
      if (body.grant_type === 'refresh_token') {
        const next = refreshWorks ? refreshes[body.refresh_token ?? ''] : undefined
        return next
          ? Response.json({
              access_token: next,
              expires_in: expiresIn,
              refresh_token: 'ref-ann-next',
              refresh_token_expires_in: 86_400 * 100,
            })
          : Response.json({ error: 'bad_refresh_token' })
      }
      const issued = codes[body.code ?? '']
      if (!issued) return Response.json({ error: 'bad_verification_code' })
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(body.code_verifier ?? ''))))
      if (issued.challenge !== challenge) return Response.json({ error: 'bad_verification_code' })
      return Response.json({
        access_token: issued.token,
        expires_in: expiresIn,
        ...(issued.refresh ? { refresh_token: issued.refresh, refresh_token_expires_in: 86_400 * 100 } : {}),
      })
    }
    if (url.origin === 'https://api.github.com' && url.pathname === '/applications/client-1/token' && init?.method === 'DELETE') {
      if (revokeAnswer) return revokeAnswer()
      if (headers.get('authorization') !== `Basic ${btoa('client-1:secret-1')}`)
        return Response.json({ message: 'Requires authentication' }, { status: 401 })
      const body = JSON.parse(String(init.body)) as { access_token?: string }
      if (!body.access_token || !users[body.access_token]) return Response.json({ message: 'Not Found' }, { status: 404 })
      revoked.push(body.access_token)
      delete users[body.access_token]
      return new Response(null, { status: 204 })
    }
    if (url.origin === 'https://api.github.com' && url.pathname === '/user') {
      const user = users[token]
      return user ? Response.json({ login: user.login, id: user.id }) : Response.json({ message: 'Bad credentials' }, { status: 401 })
    }
    if (url.origin === 'https://api.github.com' && url.pathname === '/repos/acme/site') {
      const user = users[token]
      return user
        ? Response.json({ default_branch: 'main', permissions: { push: user.push, pull: true } })
        : Response.json({ message: 'Not Found' }, { status: 404 })
    }
    if (url.pathname.startsWith('/repos/acme/site/')) contentTokens.push(token)
    return github.fetch(input, init)
  }

  const editor = createHostedEditor({
    sections: sectionRegistry,
    site: siteDefinition,
    ...options.model,
    ...(options.store ? { store: options.store } : {}),
    repo: 'acme/site',
    auth: {
      clientId: 'client-1',
      clientSecret: 'secret-1',
      secret: SECRET,
      origin: ORIGIN,
      ...(options.sessionDays ? { sessionDays: options.sessionDays } : {}),
      ...(options.allowedLogins ? { allowedLogins: options.allowedLogins } : {}),
    },
    overlay: 'window.__overlay = true',
    fetch: fetchFake,
    now: () => clock,
  })

  async function call(
    method: string,
    pathname: string,
    init: { cookie?: string; headers?: Record<string, string>; body?: unknown } = {},
  ): Promise<Response> {
    const response = await editor.handle(
      new Request(`${ORIGIN}${pathname}`, {
        method,
        redirect: 'manual',
        headers: {
          host: 'admin.example.com',
          ...(init.cookie ? { cookie: init.cookie } : {}),
          ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...init.headers,
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      }),
      options.preview ? { preview: options.preview } : undefined,
    )
    if (response === null) throw new Error(`no response for ${pathname}`)
    return response
  }

  const same = { 'sec-fetch-site': 'same-origin', origin: ORIGIN }
  const cookiesOf = (response: Response): string[] => response.headers.getSetCookie().map((line) => line.split(';')[0] ?? '')

  /** A code GitHub would send `token`'s owner back with, for the sign-in that sent `challenge`. */
  function issueCode(token: string, challenge: string, refresh?: string): string {
    const code = `code-${Object.keys(codes).length}`
    codes[code] = { token, ...(refresh ? { refresh } : {}), challenge }
    return code
  }

  /** Walks sign-in as `token`: login, GitHub's redirect back with a code, the callback. */
  async function signIn(token: string, returnTo?: string, refresh?: string) {
    const login = await call('GET', `${AUTH_PREFIX}/login${returnTo ? `?returnTo=${encodeURIComponent(returnTo)}` : ''}`)
    const authorize = new URL(login.headers.get('location') ?? '')
    const stateCookie = cookiesOf(login).join('; ')
    const code = issueCode(token, authorize.searchParams.get('code_challenge') ?? '', refresh)
    const callback = await call('GET', `${AUTH_PREFIX}/callback?code=${code}&state=${authorize.searchParams.get('state')}`, {
      cookie: stateCookie,
    })
    const session = cookiesOf(callback).find((cookie) => cookie.startsWith('__Host-bm-session=') && !cookie.endsWith('='))
    return { login, authorize, stateCookie, callback, session }
  }

  /** What the site's pages are drawn from for this person: `Astro.locals.bearminion.content`. */
  async function content(cookie: string) {
    const scope = await editor.scope(new Request(`${ORIGIN}/`, { headers: { cookie } }))
    if (!scope) throw new Error('not signed in')
    return scope.content
  }

  async function inject(cookie: string | undefined, response: Response, method = 'GET'): Promise<Response> {
    return editor.inject(new Request(`${ORIGIN}/about`, { method, headers: cookie ? { cookie } : {} }), response)
  }

  return {
    github,
    call,
    issueCode,
    signIn,
    content,
    inject,
    same,
    cookiesOf,
    contentTokens,
    tokenCalls,
    revoked,
    answerRevoke: (answer: () => Response) => (revokeAnswer = answer),
    advance: (ms: number) => (clock += ms),
    setExpiresIn: (value: number) => (expiresIn = value),
    answerToken: (answer: () => Response) => (tokenAnswer = answer),
    removePush: (token: string) => {
      const user = users[token]
      if (user) user.push = false
    },
    breakRefresh: () => (refreshWorks = false),
  }
}

describe('createHostedAuth options', () => {
  it('validates repo, client and secret', () => {
    const base = { clientId: 'a', clientSecret: 'b', secret: SECRET, repo: 'acme/site' }
    expect(() => createHostedAuth({ ...base, repo: 'nope' })).toThrow(/owner\/name/)
    expect(() => createHostedAuth({ ...base, clientSecret: '' })).toThrow(/clientId and clientSecret/)
    expect(() => createHostedAuth({ ...base, secret: 'short' })).toThrow(/32 characters/)
  })
})

describe('sign-in', () => {
  it('sends the person to GitHub with state and a PKCE challenge, and keeps the secrets in an encrypted cookie', async () => {
    const { call } = world()
    const login = await call('GET', `${AUTH_PREFIX}/login?returnTo=/editor`)
    expect(login.status).toBe(302)
    const authorize = new URL(login.headers.get('location') ?? '')
    expect(authorize.origin + authorize.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(authorize.searchParams.get('client_id')).toBe('client-1')
    expect(authorize.searchParams.get('redirect_uri')).toBe(`${ORIGIN}${AUTH_PREFIX}/callback`)
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256')
    expect(authorize.searchParams.get('state')).toHaveLength(22)
    const cookie = login.headers.get('set-cookie') ?? ''
    expect(cookie).toMatch(/^__Host-bm-state=/)
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/SameSite=Lax/)
    expect(cookie).toMatch(/Secure/)
    expect(cookie).toMatch(/Path=\//)
    expect(cookie).not.toContain(authorize.searchParams.get('state') ?? 'x')
  })

  it('completes the flow: session cookie, return to the page asked for, and the editor API on the person’s own token', async () => {
    const { signIn, call, same, contentTokens, github } = world()
    const { callback, session } = await signIn('tok-ann', '/blog')
    expect(callback.status).toBe(302)
    expect(callback.headers.get('location')).toBe('/blog')
    expect(session).toBeDefined()
    const cookie = callback.headers.getSetCookie().find((line) => line.startsWith('__Host-bm-session=')) ?? ''
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/Secure/)
    expect(cookie).not.toContain('tok-ann')

    const who = await call('GET', `${AUTH_PREFIX}/session`, { cookie: session ?? '' })
    expect(await who.json()).toEqual({ login: 'ann', id: 1 })

    const read = await call('GET', `${API_PREFIX}/site`, { cookie: session ?? '', headers: same })
    expect(read.status).toBe(200)
    expect(((await read.json()) as { name: string }).name).toBe('Hosted')
    const created = await call('POST', `${API_PREFIX}/pages`, {
      cookie: session ?? '',
      headers: same,
      body: { slug: 'about', title: 'About' },
    })
    expect(created.status).toBe(201)
    expect(github.text('content/pages/about.json')).toContain('"About"')
    expect(new Set(contentTokens)).toEqual(new Set(['tok-ann']))
  })

  it('does not follow a returnTo that leaves the site', async () => {
    const { signIn } = world()
    for (const target of ['//evil.example', 'https://evil.example', '/\\evil.example', 'javascript:alert(1)']) {
      expect((await signIn('tok-ann', target)).callback.headers.get('location'), target).toBe('/')
    }
  })

  it('refuses a callback with the wrong state, no state cookie, or a replayed code', async () => {
    const { call, signIn } = world()
    const first = await signIn('tok-ann')
    const state = first.authorize.searchParams.get('state') ?? ''
    expect((await call('GET', `${AUTH_PREFIX}/callback?code=code-0&state=${state}x`, { cookie: first.stateCookie })).status).toBe(400)
    expect((await call('GET', `${AUTH_PREFIX}/callback?code=code-0&state=${state}`)).status).toBe(400)
    // Another person's state cookie from a different attempt does not match this state either.
    const second = await call('GET', `${AUTH_PREFIX}/login`)
    const otherCookie = (second.headers.get('set-cookie') ?? '').split(';')[0] ?? ''
    expect((await call('GET', `${AUTH_PREFIX}/callback?code=code-0&state=${state}`, { cookie: otherCookie })).status).toBe(400)
  })

  it('rejects a real code that was issued to another sign-in, by its PKCE challenge', async () => {
    const { call, issueCode, tokenCalls, cookiesOf } = world()
    const start = async () => {
      const login = await call('GET', `${AUTH_PREFIX}/login`)
      return { query: new URL(login.headers.get('location') ?? '').searchParams, cookie: cookiesOf(login).join('; ') }
    }
    const finish = (code: string, by: Awaited<ReturnType<typeof start>>) =>
      call('GET', `${AUTH_PREFIX}/callback?code=${code}&state=${by.query.get('state')}`, { cookie: by.cookie })
    const [mine, theirs] = [await start(), await start()]
    const code = issueCode('tok-ann', theirs.query.get('code_challenge') ?? '')

    const stolen = await finish(code, mine)
    expect(stolen.status).toBe(502)
    expect(cookiesOf(stolen).filter((cookie) => cookie.startsWith('__Host-bm-session='))).toEqual([])
    expect(tokenCalls[0]?.code_verifier).toHaveLength(43)
    // The same code works for the sign-in it was issued to.
    expect((await finish(code, theirs)).status).toBe(302)
  })

  it.each([
    [
      'the app is refused',
      () => Response.json({ error: 'incorrect_client_credentials', error_description: 'secret-1 is wrong' }),
      /refused the app/,
      'GitHub refused a sign-in token: incorrect_client_credentials',
    ],
    [
      'the client id is unknown',
      () => Response.json({ error: 'Not Found' }, { status: 404 }),
      /refused the app/,
      'refused a sign-in token: status 404',
    ],
    [
      'the code has expired',
      () => Response.json({ error: 'bad_verification_code' }),
      /expired or was already used/,
      'GitHub refused a sign-in token: bad_verification_code',
    ],
    [
      'GitHub does not answer',
      () => {
        throw new TypeError('fetch failed')
      },
      /could not be reached/,
      'GitHub could not be reached for a sign-in token: fetch failed',
    ],
    ['GitHub is down', () => Response.json({}, { status: 503 }), /could not be reached/, 'refused a sign-in token: status 503'],
  ])('says why the sign-in failed when %s, and logs GitHub’s code without the secret', async (_name, answer, shown, logged) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { signIn, answerToken } = world()
      answerToken(answer)
      const { callback, session } = await signIn('tok-ann')
      expect(callback.status).toBe(502)
      expect(await callback.text()).toMatch(shown)
      expect(session).toBeUndefined()
      const lines = log.mock.calls.flat().map(String)
      expect(lines).toEqual([expect.stringContaining(logged)])
      expect(lines.join()).not.toContain('secret-1')
    } finally {
      log.mockRestore()
    }
  })

  it('refuses a person without push access and sets no session', async () => {
    const { signIn } = world()
    const { callback, session } = await signIn('tok-bob')
    expect(callback.status).toBe(403)
    expect(await callback.text()).toContain('bob cannot write to acme/site')
    expect(session).toBeUndefined()
  })

  it('lets only the listed logins in, whatever the case', async () => {
    const { signIn, github } = world({ allowedLogins: ['ANN', ' cat '] })
    const ann = await signIn('tok-ann')
    expect(ann.callback.status).toBe(302)
    expect(ann.session).toBeDefined()
    expect((await signIn('tok-cat')).callback.status).toBe(302)
    expect(github.requests).toHaveLength(0)
  })

  it('refuses a person with push access who is not on the list, and sets no session', async () => {
    const { signIn } = world({ allowedLogins: ['ann'] })
    const { callback, session } = await signIn('tok-cat')
    expect(callback.status).toBe(403)
    expect(await callback.text()).toContain('Cat is not on the list')
    expect(session).toBeUndefined()
  })

  it('signs a person out on the next request once the login leaves the list', async () => {
    const before = world({ allowedLogins: ['ann', 'cat'] })
    const { session } = await before.signIn('tok-cat')
    expect(session).toBeDefined()
    const after = world({ allowedLogins: ['ann'] })
    const response = await after.call('GET', `${API_PREFIX}/site`, { cookie: session ?? '', headers: after.same })
    expect(response.status).toBe(401)
    const still = await before.call('GET', `${API_PREFIX}/site`, { cookie: session ?? '', headers: before.same })
    expect(still.status).toBe(200)
  })

  it('refuses an empty list instead of locking everyone out', () => {
    expect(() => world({ allowedLogins: [] })).toThrow(/allowedLogins is empty/)
  })
})

describe('the editor API behind sign-in', () => {
  it('answers 401 with a login link when nobody is signed in, and touches nothing', async () => {
    const { call, same, github } = world()
    const response = await call('GET', `${API_PREFIX}/site`, { headers: same })
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ error: 'unauthenticated', login: `${AUTH_PREFIX}/login` })
    expect(github.requests).toHaveLength(0)
  })

  it('answers 401 for a tampered, truncated or foreign cookie, and for a state cookie used as a session', async () => {
    const { call, same, signIn } = world()
    const { session, stateCookie } = await signIn('tok-ann')
    const value = (session ?? '').split('=')[1] ?? ''
    const flipped = `${value.slice(0, -2)}${value.endsWith('AA') ? 'BB' : 'AA'}`
    for (const cookie of [
      `__Host-bm-session=${flipped}`,
      `__Host-bm-session=${value.slice(0, 10)}`,
      '__Host-bm-session=',
      `__Host-bm-session=${stateCookie.split('=')[1]}`,
    ]) {
      expect((await call('GET', `${API_PREFIX}/site`, { cookie, headers: same })).status, cookie.slice(0, 40)).toBe(401)
    }
  })

  it('refuses cross-site requests even with a valid session', async () => {
    const { call, signIn, github } = world()
    const { session } = await signIn('tok-ann')
    const before = github.requests.length
    const forged = await call('POST', `${API_PREFIX}/pages`, {
      cookie: session ?? '',
      headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
      body: { slug: 'x', title: 'X' },
    })
    expect(forged.status).toBe(403)
    expect(github.requests.length).toBe(before)
  })

  it('ends a session after sessionDays', async () => {
    const { call, signIn, same, advance } = world({ sessionDays: 1 })
    const { session } = await signIn('tok-ann')
    expect((await call('GET', `${API_PREFIX}/site`, { cookie: session ?? '', headers: same })).status).toBe(200)
    advance(25 * 3600 * 1000)
    expect((await call('GET', `${API_PREFIX}/site`, { cookie: session ?? '', headers: same })).status).toBe(401)
  })

  it('renews an expiring token with the refresh token and sets the new cookie on the answer', async () => {
    const { call, signIn, same, advance, contentTokens, cookiesOf } = world()
    const { session } = await signIn('tok-ann', undefined, 'ref-ann')
    advance(3550 * 1000)
    const response = await call('GET', `${API_PREFIX}/site`, { cookie: session ?? '', headers: same })
    expect(response.status).toBe(200)
    expect(contentTokens.at(-1)).toBe('tok-ann-2')
    const renewed = cookiesOf(response).find((cookie) => cookie.startsWith('__Host-bm-session='))
    expect(renewed).toBeDefined()
    expect(renewed).not.toBe(session)
    // The renewed cookie works on its own.
    expect((await call('GET', `${API_PREFIX}/site`, { cookie: renewed ?? '', headers: same })).status).toBe(200)
  })

  it('signs out a person whose push access was taken away, when the token is renewed', async () => {
    const { call, signIn, same, advance, removePush, contentTokens, cookiesOf } = world()
    const { session } = await signIn('tok-ann', undefined, 'ref-ann')
    removePush('tok-ann-2')
    const before = contentTokens.length
    advance(3550 * 1000)
    const response = await call('GET', `${API_PREFIX}/site`, { cookie: session ?? '', headers: same })
    expect(response.status).toBe(401)
    expect(cookiesOf(response).find((cookie) => cookie.startsWith('__Host-bm-session='))).toBeUndefined()
    expect(contentTokens).toHaveLength(before)
  })

  it('shares one renewal between requests that arrive together, since a refresh token works once', async () => {
    const { call, signIn, same, advance, tokenCalls, contentTokens, cookiesOf } = world()
    const { session } = await signIn('tok-ann', undefined, 'ref-ann')
    advance(3550 * 1000)
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => call('GET', `${API_PREFIX}/site`, { cookie: session ?? '', headers: same })),
    )
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200, 200])
    expect(tokenCalls.filter((body) => body.grant_type === 'refresh_token')).toHaveLength(1)
    expect(new Set(contentTokens.slice(-5))).toEqual(new Set(['tok-ann-2']))
    const cookies = answers.map((answer) => cookiesOf(answer).find((cookie) => cookie.startsWith('__Host-bm-session=')))
    expect(new Set(cookies).size).toBe(1)
  })

  it('lets a request that lost the race to renew carry on with the token while it still works', async () => {
    const { call, signIn, same, advance, breakRefresh, cookiesOf } = world()
    const { session } = await signIn('tok-ann', undefined, 'ref-ann')
    breakRefresh()
    advance(3550 * 1000)
    const answer = await call('GET', `${API_PREFIX}/site`, { cookie: session ?? '', headers: same })
    expect(answer.status).toBe(200)
    expect(cookiesOf(answer).find((cookie) => cookie.startsWith('__Host-bm-session='))).toBeUndefined()
    // Once the token has expired, there is nothing left to carry on with.
    advance(60 * 1000)
    expect((await call('GET', `${API_PREFIX}/site`, { cookie: session ?? '', headers: same })).status).toBe(401)
  })

  it('signs the person out when the token cannot be renewed', async () => {
    const { call, signIn, same, advance, breakRefresh } = world()
    const { session } = await signIn('tok-ann', undefined, 'ref-ann')
    breakRefresh()
    advance(3601 * 1000)
    expect((await call('GET', `${API_PREFIX}/site`, { cookie: session ?? '', headers: same })).status).toBe(401)
    // No refresh token at all: the session ends with the token.
    const bare = await signIn('tok-ann')
    advance(3600 * 1000)
    expect((await call('GET', `${API_PREFIX}/site`, { cookie: bare.session ?? '', headers: same })).status).toBe(401)
  })

  it('logs out by POST from the same site only', async () => {
    const { call, signIn, same, cookiesOf } = world()
    const { session } = await signIn('tok-ann')
    expect((await call('GET', `${AUTH_PREFIX}/logout`, { cookie: session ?? '' })).status).toBe(405)
    expect(
      (await call('POST', `${AUTH_PREFIX}/logout`, { cookie: session ?? '', headers: { origin: 'https://evil.example' } })).status,
    ).toBe(403)
    const out = await call('POST', `${AUTH_PREFIX}/logout`, { cookie: session ?? '', headers: same })
    expect(out.status).toBe(204)
    expect(out.headers.get('set-cookie')).toMatch(/Max-Age=0/)
    expect(cookiesOf(out)).toEqual(['__Host-bm-session='])
  })

  it('has a signed-out page with a way back through sign-in, to a path on the site only', async () => {
    const { call } = world()
    const page = await call('GET', `${AUTH_PREFIX}/signed-out?returnTo=${encodeURIComponent('/blog?page=2')}`)
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html).toContain('Signed out')
    // Signing out of the editor leaves github.com signed in: on a shared computer the next person could sign in as you.
    expect(html).toContain('not of GitHub')
    expect(html).toMatch(/<a class="button danger" href="https:\/\/github\.com\/logout">.*Sign out of GitHub too<\/a>/)
    expect(html).toMatch(/<a class="button quiet" href="[^"]+">Sign in again<\/a>/)
    // The editor's typeface comes from the package, not from the site.
    expect(html).toContain(`url(${AUTH_PREFIX}/font.woff2)`)
    const font = await call('GET', `${AUTH_PREFIX}/font.woff2`)
    expect(font.headers.get('content-type')).toBe('font/woff2')
    expect(new TextDecoder().decode((await font.arrayBuffer()).slice(0, 4))).toBe('wOF2')
    expect(html).toContain(`href="${AUTH_PREFIX}/login?prompt=select_account&amp;returnTo=%2Fblog%3Fpage%3D2"`)
    const away = await (await call('GET', `${AUTH_PREFIX}/signed-out?returnTo=${encodeURIComponent('//evil.example')}`)).text()
    expect(away).toContain(`href="${AUTH_PREFIX}/login?prompt=select_account&amp;returnTo=%2F"`)
    // Signing in from there makes GitHub show its account picker; an ordinary sign-in does not ask for it.
    const again = new URL((await call('GET', `${AUTH_PREFIX}/login?prompt=select_account&returnTo=%2F`)).headers.get('location') ?? '')
    expect(again.searchParams.get('prompt')).toBe('select_account')
    const plain = new URL((await call('GET', `${AUTH_PREFIX}/login?prompt=none`)).headers.get('location') ?? '')
    expect(plain.searchParams.has('prompt')).toBe(false)
    expect((await call('POST', `${AUTH_PREFIX}/signed-out`)).status).toBe(405)
  })

  it('revokes the GitHub token on sign-out, so a copied cookie stops working on GitHub too', async () => {
    const { call, signIn, same, revoked } = world()
    const { session } = await signIn('tok-ann')
    const out = await call('POST', `${AUTH_PREFIX}/logout`, { cookie: session ?? '', headers: same })
    expect(out.status).toBe(204)
    expect(revoked).toEqual(['tok-ann'])
    // The old cookie still opens, but every call on its token is refused by GitHub now.
    expect((await call('GET', `${API_PREFIX}/site`, { cookie: session ?? '', headers: same })).status).not.toBe(200)
    // Without a session there is nothing to revoke.
    expect((await call('POST', `${AUTH_PREFIX}/logout`, { headers: same })).status).toBe(204)
    expect(revoked).toEqual(['tok-ann'])
  })

  it('signs out even when GitHub refuses or cannot be reached, and logs no secret', async () => {
    const { call, signIn, same, answerRevoke, revoked } = world()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (const answer of [
        () => Response.json({ message: 'Server Error' }, { status: 500 }),
        () => {
          throw new TypeError('fetch failed: api.github.com')
        },
      ]) {
        answerRevoke(answer)
        const { session } = await signIn('tok-ann')
        const out = await call('POST', `${AUTH_PREFIX}/logout`, { cookie: session ?? '', headers: same })
        expect(out.status).toBe(204)
        expect(out.headers.get('set-cookie')).toMatch(/Max-Age=0/)
      }
      expect(revoked).toEqual([])
      const logged = errors.mock.calls.flat().join(' ')
      expect(logged).toContain('revoke')
      expect(logged).not.toMatch(/tok-ann|secret-1/)
    } finally {
      errors.mockRestore()
    }
  })

  it('leaves other paths to the site', async () => {
    const { call } = world()
    await expect(call('GET', '/about')).rejects.toThrow('no response')
  })
})

describe('the content model', () => {
  it('gives the editor API the types and locales of the model (#103)', async () => {
    const { signIn, call, same } = world({
      model: {
        types: { blog: multi({ path: '/blog/{slug}', fields: z.object({ date: z.iso.date() }) }) },
        locales: defineLocales({ default: 'en', list: ['en', 'de'] }),
      },
    })
    const { session } = await signIn('tok-ann')
    const cookie = session ?? ''

    const types = await call('GET', `${API_PREFIX}/types`, { cookie, headers: same })
    expect(types.status).toBe(200)
    const ids = ((await types.json()) as { types: { id: string }[] }).types.map((type) => type.id)
    expect(ids).toEqual(expect.arrayContaining(['home', 'not-found', 'pages', 'blog']))

    const schema = await call('GET', `${API_PREFIX}/schema`, { cookie, headers: same })
    expect(schema.status).toBe(200)
    expect(((await schema.json()) as { locales?: unknown }).locales).toEqual({ default: 'en', list: ['en', 'de'], current: 'en' })
  })
})

describe('taxonomies', () => {
  const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })
  const model = {
    types: {
      blog: multi({
        path: '/blog/{slug}',
        listing: {},
        taxonomies: { categories: { required: true, archive: 'category' }, tags: { multiple: true } },
      }),
    },
    taxonomies: defineTaxonomies({ categories: taxonomy({ hierarchical: true }), tags: taxonomy() }),
    locales: defineLocales({ default: 'en', list: ['en', 'de'] }),
  }
  const files = {
    'content/taxonomies/categories/culture.json': stableStringify({ slug: 'culture', title: 'Culture', schemaVersion: 1 }),
    'content/taxonomies/tags/premiere.json': stableStringify({ slug: 'premiere', title: 'Premiere', schemaVersion: 1 }),
    'content/blog/opening.json': stableStringify({
      slug: 'opening',
      title: 'Opening',
      seo: seo('Opening'),
      sections: [],
      terms: { categories: ['culture'], tags: ['premiere'] },
      schemaVersion: 1,
    }),
  }

  async function signedIn(store?: HostedEditorConfig['store']) {
    const setup = world({ model, ...(store ? { store } : {}) })
    setup.github.push(files)
    const { session } = await setup.signIn('tok-ann')
    const cookie = session ?? ''
    const api = async (method: string, route: string, body?: unknown) => {
      const response = await setup.call(method, `${API_PREFIX}${route}`, {
        cookie,
        headers: setup.same,
        ...(body === undefined ? {} : { body }),
      })
      return { status: response.status, body: (await response.json()) as Record<string, unknown> }
    }
    return { ...setup, api }
  }

  it('lists, creates, edits, re-keys and deletes terms on the person’s token, in direct mode', async () => {
    const { api, github, contentTokens } = await signedIn()
    expect((await api('GET', '/taxonomies')).body.taxonomies).toHaveLength(2)
    expect((await api('GET', '/taxonomies/tags/terms')).body).toEqual({
      terms: [{ slug: 'premiere', title: 'Premiere', used: 1, translations: { de: null } }],
    })

    expect((await api('POST', '/taxonomies/categories/terms', { slug: 'theatre', title: 'Theatre', parent: 'culture' })).status).toBe(201)
    expect(JSON.parse(github.text('content/taxonomies/categories/theatre.json') ?? '{}')).toMatchObject({
      title: 'Theatre',
      parent: 'culture',
    })
    expect((await api('PUT', '/taxonomies/categories/terms/theatre', { slug: 'theatre', title: 'Stage', parent: 'culture' })).status).toBe(
      200,
    )
    expect((await api('POST', '/taxonomies/categories/terms/theatre/rename', { slug: 'stage' })).status).toBe(200)
    expect(github.text('content/taxonomies/categories/theatre.json')).toBeUndefined()
    expect((await api('DELETE', '/taxonomies/categories/terms/stage')).status).toBe(200)
    expect(github.text('content/taxonomies/categories/stage.json')).toBeUndefined()
    expect(new Set(contentTokens)).toEqual(new Set(['tok-ann']))
  })

  it.each([['direct'], ['pr']] as const)('refuses to re-key a category to "page" in %s mode, writing nothing', async (mode) => {
    const { api, github } = await signedIn({ mode })
    github.push({ 'content/taxonomies/categories/dance.json': stableStringify({ slug: 'dance', title: 'Dance', schemaVersion: 1 }) })
    const head = github.head
    const renamed = await api('POST', '/taxonomies/categories/terms/dance/rename', { slug: 'page' })
    expect(renamed.status).toBe(400)
    expect(github.head).toBe(head)
    expect(github.pulls).toEqual([])
    expect((await api('GET', '/taxonomies/categories/terms')).status).toBe(200)
  })

  it('refuses to delete a term in use, and to give an entry a term that does not exist', async () => {
    const { api } = await signedIn()
    const deleted = await api('DELETE', '/taxonomies/tags/terms/premiere')
    expect(deleted.status).toBe(409)
    expect(deleted.body).toMatchObject({ error: 'term_in_use', count: 1, usedBy: [{ type: 'blog', slug: 'opening', title: 'Opening' }] })
    expect(deleted.body.pendingNotCounted).toBeUndefined()
    const saved = await api('PUT', '/types/blog/entries/opening', {
      slug: 'opening',
      title: 'Opening',
      seo: seo('Opening'),
      sections: [],
      terms: { categories: ['culture'], tags: ['gone'] },
    })
    expect(saved.status).toBe(400)
  })

  it('keeps each language’s terms in its own folder', async () => {
    const { api, github } = await signedIn()
    expect(
      (await api('POST', '/taxonomies/tags/terms?locale=de', { slug: 'premiere', title: 'Premiere', translation: 'premiere' })).status,
    ).toBe(201)
    expect(github.text('content/de/taxonomies/tags/premiere.json')).toBeDefined()
  })

  it('opens one pull request per term in PR mode, and says the count leaves open pull requests out', async () => {
    const { api, github } = await signedIn({ mode: 'pr' })
    expect((await api('POST', '/taxonomies/tags/terms', { slug: 'family', title: 'Family' })).status).toBe(201)
    expect(github.text('content/taxonomies/tags/family.json')).toBeUndefined()
    expect(github.text('content/taxonomies/tags/family.json', 'bearminion/term/tags/family')).toBeDefined()
    expect((await api('POST', '/taxonomies/tags/terms?locale=de', { slug: 'familie', title: 'Familie' })).status).toBe(201)
    expect(github.text('content/de/taxonomies/tags/familie.json', 'bearminion/term/de/tags/familie')).toBeDefined()
    expect(github.pulls.map((pull) => [pull.head, pull.title])).toEqual([
      ['bearminion/term/tags/family', 'Edit term: tags/family'],
      ['bearminion/term/de/tags/familie', 'Edit term: tags/familie (de)'],
    ])
    expect((await api('GET', '/taxonomies/tags/terms')).body.pendingNotCounted).toBe(true)
    const deleted = await api('DELETE', '/taxonomies/tags/terms/premiere')
    expect(deleted.body).toMatchObject({ error: 'term_in_use', count: 1, pendingNotCounted: true })
  })

  it('deletes an entry with its redirect in one commit, and in PR mode in the entry’s own pull request', async () => {
    const redirects = { redirects: [{ from: '/blog/opening', to: '/blog', createdAt: expect.any(String) }] }
    const direct = await signedIn()
    expect((await direct.api('DELETE', '/types/blog/entries/opening?redirect=%2Fblog')).status).toBe(200)
    expect(direct.github.text('content/blog/opening.json')).toBeUndefined()
    expect(JSON.parse(direct.github.text('content/redirects.json') ?? '{}')).toEqual(redirects)

    const { api, github } = await signedIn({ mode: 'pr' })
    expect((await api('DELETE', '/types/blog/entries/opening?redirect=%2Fblog')).status).toBe(200)
    expect(github.text('content/blog/opening.json')).toBeDefined()
    expect(github.text('content/redirects.json')).toBeUndefined()
    expect(JSON.parse(github.text('content/redirects.json', 'bearminion/blog-opening') ?? '{}')).toEqual(redirects)
    expect((await api('POST', '/redirects?locale=de', { from: '/old', to: '/blog' })).status).toBe(201)
    expect(github.pulls.map((pull) => [pull.head, pull.title])).toEqual([
      ['bearminion/blog-opening', 'Edit blog: opening'],
      ['bearminion/redirects', 'Edit redirects'],
    ])
  })

  it('writes a tag typed in an entry’s picker with the entry: one commit, one pull request', async () => {
    const { api, github } = await signedIn({ mode: 'pr' })
    const opening = JSON.parse(github.text('content/blog/opening.json') ?? '{}') as Record<string, unknown>
    const { schemaVersion: _version, ...document } = opening
    const saved = await api('POST', '/save', {
      page: {
        type: 'blog',
        from: 'opening',
        document: { ...document, terms: { categories: ['culture'], tags: ['premiere', 'open-air'] } },
        newTerms: [{ taxonomy: 'tags', slug: 'open-air', title: 'Open air' }],
      },
    })
    expect(saved.status).toBe(200)
    expect(github.text('content/taxonomies/tags/open-air.json')).toBeUndefined()
    expect(github.text('content/taxonomies/tags/open-air.json', 'bearminion/blog-opening')).toBeDefined()
    expect(JSON.parse(github.text('content/blog/opening.json', 'bearminion/blog-opening') ?? '{}').terms.tags).toEqual([
      'premiere',
      'open-air',
    ])
    expect(github.pulls.map((pull) => [pull.head, pull.title])).toEqual([['bearminion/blog-opening', 'Edit blog: opening']])
  })

  it('opens and saves a taxonomy’s archive template from a term’s archive address, direct and in PR mode', async () => {
    const template = {
      title: 'Categories archive',
      description: 'All of them.',
      seo: { title: 'C', description: '', noindex: false, nofollow: false },
      sections: [],
    }
    const direct = await signedIn()
    const opened = await direct.api('GET', `/document?path=${encodeURIComponent('/blog/category/culture')}`)
    expect(opened.body).toMatchObject({ kind: 'archive', taxonomy: 'categories', slug: 'culture' })
    expect((await direct.api('POST', '/save', { page: { archive: 'categories', document: template } })).status).toBe(200)
    expect(JSON.parse(direct.github.text('content/taxonomies/categories/_archive.json') ?? '{}')).toMatchObject({
      description: 'All of them.',
    })
    expect((await direct.api('GET', '/taxonomies/categories/terms')).body.terms).toHaveLength(1)
    const pr = await signedIn({ mode: 'pr' })
    expect((await pr.api('POST', '/save', { page: { archive: 'categories', document: template } })).status).toBe(200)
    expect(pr.github.text('content/taxonomies/categories/_archive.json')).toBeUndefined()
    expect(pr.github.text('content/taxonomies/categories/_archive.json', 'bearminion/archive-categories')).toBeDefined()
    expect(pr.github.pulls.map((pull) => pull.title)).toEqual(['Edit archive: categories'])
    const again = await pr.api('GET', `/document?path=${encodeURIComponent('/blog/category/culture')}`)
    expect(again.body.document).toMatchObject({ description: 'All of them.' })
  })
})

describe('a save in pull request mode', () => {
  const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })
  const document = (slug: string, title: string, extra: Record<string, unknown> = {}) => ({
    slug,
    title,
    seo: seo(title),
    sections: [],
    ...extra,
  })
  const stored = (value: object) => stableStringify({ ...value, schemaVersion: 1 })
  const model = {
    types: { blog: multi({ path: '/blog/{slug}', listing: {} }), company: single({ path: '/company' }) },
    locales: defineLocales({ default: 'en', list: ['en', 'de'] }),
  }

  async function signedIn() {
    const setup = world({ model, store: { mode: 'pr' } })
    setup.github.push({
      'content/pages/index.json': stored(document('index', 'Home')),
      'content/pages/about.json': stored(document('about', 'About')),
      'content/pages/404.json': stored(document('404', 'Not found')),
      'content/de/pages/kontakt.json': stored(document('kontakt', 'Kontakt')),
      'content/blog/opening.json': stored(document('opening', 'Opening')),
    })
    const { session } = await setup.signIn('tok-ann')
    const api = async (method: string, route: string, body?: unknown) => {
      const response = await setup.call(method, `${API_PREFIX}${route}`, {
        cookie: session ?? '',
        headers: setup.same,
        ...(body === undefined ? {} : { body }),
      })
      return { status: response.status, body: (await response.json()) as Record<string, unknown> }
    }
    const opened = async (path: string, locale = '') =>
      ((await api('GET', `/document?path=${encodeURIComponent(path)}${locale}`)).body.document ?? {}) as Record<string, unknown>
    const pulls = () => setup.github.pulls.map((pull) => pull.head)
    /** The title of the page the server draws at an address, for each request anew. */
    const drawn = async (path: string) => {
      const route = await (await setup.content(session ?? '')).getRoute(path)
      return route?.page?.title
    }
    const drawnSite = async (locale?: string) => (await (await setup.content(session ?? '')).getSite(locale)) as { name: string }
    return { ...setup, api, opened, drawn, drawnSite, pulls }
  }

  it('is what the editor reads after a reload, and a second save keeps the first', async () => {
    const { api, opened, pulls, github } = await signedIn()
    const main = github.head
    expect((await api('POST', '/save', { page: { from: 'about', document: document('about', 'First') } })).status).toBe(200)
    expect((await api('GET', '/pages/about')).body.title).toBe('First')
    const reloaded = await opened('/about')
    expect(reloaded.title).toBe('First')
    const second = { ...reloaded, seo: seo('Second') }
    expect((await api('POST', '/save', { page: { from: 'about', document: second } })).status).toBe(200)
    expect(await opened('/about')).toMatchObject({ title: 'First', seo: { title: 'Second' } })
    expect(pulls()).toEqual(['bearminion/page-about'])
    expect(github.head).toBe(main)
  })

  it.each([
    ['the home page', '/', '', { from: 'index', document: document('index', 'Saved') }, 'bearminion/page-index'],
    ['an entry', '/blog/opening', '', { type: 'blog', from: 'opening', document: document('opening', 'Saved') }, 'bearminion/blog-opening'],
    ['a single', '/company', '', { type: 'company', document: document('company', 'Saved') }, 'bearminion/company'],
    [
      'a listing',
      '/blog',
      '',
      { type: 'blog', listing: true, document: { title: 'Saved', seo: seo('x'), sections: [] } },
      'bearminion/blog-listing',
    ],
    [
      'another language',
      '/de/kontakt',
      '&locale=de',
      { from: 'kontakt', document: document('kontakt', 'Saved') },
      'bearminion/page/de/kontakt',
    ],
  ])('of %s has a pull request of its own, which is read back and drawn', async (_what, path, locale, page, branch) => {
    const { api, opened, drawn, pulls } = await signedIn()
    expect((await api('POST', `/save${locale.replace('&', '?')}`, { page })).status).toBe(200)
    expect((await opened(path, locale)).title).toBe('Saved')
    // The page under the editor, or typing in it would write the published text over the save.
    expect(await drawn(path)).toBe('Saved')
    expect(pulls()).toEqual([branch])
  })

  it('of the 404 page and of the site settings is drawn, in each language', async () => {
    const { api, content, drawnSite, signIn } = await signedIn()
    const { session } = await signIn('tok-ann')
    expect((await api('PUT', '/pages/404', document('404', 'Lost'))).status).toBe(200)
    expect((await (await content(session ?? '')).getPage('404'))?.title).toBe('Lost')
    const site = (await api('GET', '/site')).body
    expect((await api('PUT', '/site', { ...site, name: 'New' })).status).toBe(200)
    expect((await drawnSite()).name).toBe('New')
    const german = (await api('GET', '/site?locale=de')).body
    expect((await api('PUT', '/site?locale=de', { ...german, name: 'Neu' })).status).toBe(200)
    expect((await drawnSite('de')).name).toBe('Neu')
    expect((await drawnSite()).name).toBe('New')
  })

  it('works while GitHub does not answer for the branch it has just created', async () => {
    const { api, opened, drawn, pulls, github } = await signedIn()
    github.newBranchLag = 20
    expect((await api('POST', '/save', { page: { from: 'about', document: document('about', 'First') } })).status).toBe(200)
    expect((await opened('/about')).title).toBe('First')
    expect(await drawn('/about')).toBe('First')
    const second = { ...(await opened('/about')), seo: seo('Second') }
    expect((await api('POST', '/save', { page: { from: 'about', document: second } })).status).toBe(200)
    expect(await opened('/about')).toMatchObject({ title: 'First', seo: { title: 'Second' } })
    expect(pulls()).toEqual(['bearminion/page-about'])
  })

  it('of a page and the site is two commits and two pull requests, checked before either is written', async () => {
    const { api, pulls, github } = await signedIn()
    const site = (await api('GET', '/site')).body
    const page = { from: 'about', document: document('about', 'Saved') }
    const before = github.commits.length
    const refused = await api('POST', '/save', { page, site: { ...site, name: '' } })
    expect(refused.status).toBe(400)
    expect(
      (await api('POST', '/save', { page: { ...page, document: document('about', '') }, site: { ...site, name: 'New' } })).status,
    ).toBe(400)
    expect(github.commits.length).toBe(before)

    expect((await api('POST', '/save', { page, site: { ...site, name: 'New' } })).status).toBe(200)
    expect(github.commits.slice(before).map((commit) => commit.message)).toEqual([
      'Update content/pages/about.json',
      'Update content/site.json',
    ])
    expect(pulls()).toEqual(['bearminion/page-about', 'bearminion/site'])
    expect((await api('GET', '/site')).body.name).toBe('New')
    expect((await api('GET', '/pages/about')).body.title).toBe('Saved')
  })

  it('says so when the page is saved and the site then is not', async () => {
    const { api, github } = await signedIn()
    const site = (await api('GET', '/site')).body
    let updates = 0
    github.beforeRefUpdate = () => {
      updates += 1
      if (updates > 1) github.push({ 'content/site.json': `{"n":${updates}}` }, 'Someone else', 'bearminion/site')
    }
    const answer = await api('POST', '/save', {
      page: { from: 'about', document: document('about', 'Saved') },
      site: { ...site, name: 'New' },
    })
    expect(answer.status).toBe(409)
    expect(answer.body.error).toBe('branch_moved')
    expect(answer.body.message).toMatch(/^The page is saved, but the site settings are not\./)
    expect((await api('GET', '/pages/about')).body.title).toBe('Saved')
  })

  it('finds a page that exists only in its own pull request', async () => {
    const { api, opened, drawn, pulls } = await signedIn()
    expect((await api('POST', '/pages', { slug: 'news', title: 'News' })).status).toBe(201)
    expect(await drawn('/news')).toBe('News')
    expect((await api('POST', '/save', { page: { from: 'news', document: document('news', 'Newer') } })).status).toBe(200)
    expect((await opened('/news')).title).toBe('Newer')
    expect(pulls()).toEqual(['bearminion/page-news'])
  })

  it('that changes the address is read at the new one, with what was pending at the old', async () => {
    const { api, opened, pulls, github } = await signedIn()
    github.push({ 'content/redirects.json': stableStringify({ redirects: [{ from: '/old', to: '/about' }] }) })
    await api('POST', '/pages', { slug: 'news', title: 'News' })
    const moved = await api('POST', '/save', { page: { from: 'news', document: document('latest', 'Latest') } })
    expect(moved.status).toBe(200)
    expect((await opened('/latest')).title).toBe('Latest')
    expect((await api('POST', '/save', { page: { from: 'latest', document: document('latest', 'Again') } })).status).toBe(200)
    expect(pulls()).toEqual(['bearminion/page-news', 'bearminion/page-latest'])
    // The new page's branch holds one page: the one made at the old address went with it.
    expect(github.text('content/pages/news.json', 'bearminion/page-latest')).toBeUndefined()
    expect(github.pulls[1]?.body).toContain('everything in `bearminion/page-news` is in here too')
    // The commits both branches have are listed once.
    const versions = (await api('GET', '/versions')).body as { commits: { sha: string; branch?: string }[] }
    const pending = versions.commits.filter((commit) => commit.branch)
    expect(new Set(pending.map((commit) => commit.sha)).size).toBe(pending.length)

    // A published page: its redirect and the rows that led to it are in the same pull request.
    const about = await api('POST', '/save', { page: { from: 'about', redirect: true, document: document('team', 'Team') } })
    expect(about.status).toBe(200)
    expect(JSON.parse(github.text('content/redirects.json', 'bearminion/page-team') ?? '{}').redirects).toMatchObject([
      { from: '/old', to: '/team' },
      { from: '/about', to: '/team' },
    ])
    expect(github.pulls[2]?.body).not.toContain('The address changed')
  })
})

describe('drafts', () => {
  const seo = (title: string) => ({ title, description: '', noindex: false, nofollow: false })
  const document = (slug: string, extra: Record<string, unknown> = {}) => ({ slug, title: slug, seo: seo(slug), sections: [], ...extra })
  const model = {
    types: {
      blog: multi({ path: '/blog/{slug}', fields: z.object({ date: z.iso.date(), draft: z.boolean().default(false) }) }),
      company: single({ path: '/company' }),
    },
    locales: defineLocales({ default: 'en', list: ['en', 'de'] }),
  }

  it.each(['direct', 'pr'] as const)(
    'a published translation of the home page, a single and a post is in the build of its language, in %s mode',
    async (mode) => {
      const { github, signIn, call, same } = world({ model, store: { mode } })
      github.push({
        'content/pages/index.json': stableStringify(document('index')),
        'content/pages/404.json': stableStringify(document('404')),
        'content/singles/company.json': stableStringify(document('company')),
        'content/blog/opening.json': stableStringify(document('opening', { fields: { date: '2026-12-01', draft: false } })),
      })
      const { session } = await signIn('tok-ann')
      const api = async (method: string, route: string, body?: unknown) => {
        const init = { cookie: session ?? '', headers: same, ...(body === undefined ? {} : { body }) }
        const response = await call(method, `${API_PREFIX}${route}`, init)
        return { status: response.status, body: (await response.json()) as Record<string, unknown> }
      }
      /** Merges what waits on a pull request, and says on which branch it was. In direct mode there is nothing. */
      const merged = () => {
        const open = github.pulls.filter((pull) => pull.state === 'open')
        for (const pull of open) github.merge(pull.number, { deleteBranch: true })
        return open.map((pull) => pull.head)
      }
      /** The German addresses a build of the default branch has. */
      const built = () => {
        const read = (file: string) => {
          const text = github.text(`content/${file}`)
          return text === undefined ? [] : [JSON.parse(text) as Entry]
        }
        const [company] = read('de/singles/company.json')
        const german = {
          pages: read('de/pages/index.json'),
          entries: { blog: read('de/blog/eroeffnung.json') },
          ...(company ? { singles: { company } } : {}),
        }
        const routes = siteRoutes(model, { pages: read('pages/index.json'), localized: { de: german } })
        return routes.filter((route) => route.locale === 'de').map((route) => route.path)
      }

      for (const body of [{ slug: 'index' }, { type: 'company' }, { type: 'blog', slug: 'opening', newSlug: 'eroeffnung' }]) {
        expect((await api('POST', '/translations', { ...body, locale: 'de' })).status).toBe(201)
        expect(merged()).toHaveLength(mode === 'pr' ? 1 : 0)
      }
      expect(built()).toEqual([])
      const lists = async () => ({
        ...(await api('GET', '/pages?locale=de')).body,
        ...(await api('GET', '/types/blog/entries?locale=de')).body,
      })
      expect(await lists()).toMatchObject({
        pages: [{ slug: 'index', draft: true }],
        singles: { company: { draft: true, translations: { en: 'company' } } },
        entries: [{ slug: 'eroeffnung', draft: true }],
      })

      // What Publish in a list does: the document as it is stored, its status changed the way its type keeps it.
      for (const [route, ownField, branch] of [
        ['/pages/index', false, 'bearminion/page/de/index'],
        ['/types/company/document', false, 'bearminion/company-de'],
        ['/types/blog/entries/eroeffnung', true, 'bearminion/blog/de/eroeffnung'],
      ] as const) {
        const opened = (await api('GET', `${route}?locale=de`)).body as unknown as Entry
        expect((await api('PUT', `${route}?locale=de`, withDraft(opened, false, ownField))).status).toBe(200)
        expect(merged()).toEqual(mode === 'pr' ? [branch] : [])
      }
      expect(built()).toEqual(['/de', '/de/company', '/de/blog/eroeffnung'])
      const published = await lists()
      expect(published).toMatchObject({ pages: [{ slug: 'index' }], entries: [{ slug: 'eroeffnung' }] })
      expect(JSON.stringify(published)).not.toMatch(/"draft":true|"missing"/)
      expect((await api('GET', '/pages')).body).toMatchObject({ singles: { company: { translations: { de: 'company' } } } })
    },
  )

  it.each(['direct', 'pr'] as const)('a copy of a published post is a draft, in %s mode', async (mode) => {
    const { github, signIn, call, same } = world({ model, store: { mode } })
    const post = document('opening', { fields: { date: '2026-12-01', draft: false } })
    github.push({ 'content/blog/opening.json': stableStringify(post) })
    const { session } = await signIn('tok-ann')
    const body = { slug: 'opening-copy', title: 'Opening (copy)', template: 'opening', status: 'draft' }
    const response = await call('POST', `${API_PREFIX}/types/blog/entries`, { cookie: session ?? '', headers: same, body })
    expect(response.status).toBe(201)
    const branch = mode === 'pr' ? 'bearminion/blog-opening-copy' : undefined
    const copy = JSON.parse(github.text('content/blog/opening-copy.json', branch) ?? '{}') as Entry
    expect([copy.status, copy.fields]).toEqual([undefined, { date: '2026-12-01', draft: true }])
  })
})

describe('live preview', () => {
  const page = { slug: 'index', title: 'Home', seo: { title: 'Home', description: '', noindex: false, nofollow: false }, sections: [] }

  it('answers 501 when the caller passes no theme preview', async () => {
    const { call, signIn, same } = world()
    const { session } = await signIn('tok-ann')
    const response = await call('POST', `${API_PREFIX}/preview`, { cookie: session, headers: same, body: { page } })
    expect(response.status).toBe(501)
    expect(await response.json()).toMatchObject({ error: 'preview_unavailable' })
  })

  it('draws a draft page and the header and footer with the theme preview, loading it once', async () => {
    let loads = 0
    const seen: unknown[] = []
    const { call, signIn, same } = world({
      preview: async () => {
        loads += 1
        return {
          async page(input) {
            seen.push(input)
            return '<section>draft</section>'
          },
          async site({ pathname }) {
            return { header: `<header>${pathname}</header>`, footer: '<footer></footer>' }
          },
        }
      },
    })
    const { session } = await signIn('tok-ann')
    const drawn = await call('POST', `${API_PREFIX}/preview`, { cookie: session, headers: same, body: { page, motion: false } })
    expect(drawn.status).toBe(200)
    expect(await drawn.json()).toEqual({ html: '<section>draft</section>' })
    expect(seen).toEqual([{ sections: [], motion: false }])
    const chrome = await call('POST', `${API_PREFIX}/preview/site`, { cookie: session, headers: same, body: { site, pathname: '/about' } })
    expect(chrome.status).toBe(200)
    expect(await chrome.json()).toEqual({ header: '<header>/about</header>', footer: '<footer></footer>' })
    expect(loads).toBe(1)
  })

  it('is closed to a visitor, and a preview module that fails to load is tried again', async () => {
    let loads = 0
    const { call, signIn, same } = world({
      preview: async () => {
        loads += 1
        if (loads === 1) throw new Error('boom')
        return { page: async () => '<section>ok</section>' }
      },
    })
    expect((await call('POST', `${API_PREFIX}/preview`, { headers: same, body: { page } })).status).toBe(401)
    expect(loads).toBe(0)
    const { session } = await signIn('tok-ann')
    expect((await call('POST', `${API_PREFIX}/preview`, { cookie: session, headers: same, body: { page } })).status).toBe(500)
    expect((await call('POST', `${API_PREFIX}/preview`, { cookie: session, headers: same, body: { page } })).status).toBe(200)
    const chrome = await call('POST', `${API_PREFIX}/preview/site`, { cookie: session, headers: same, body: { site, pathname: '/' } })
    expect(chrome.status).toBe(501)
  })
})

describe('images from the repository', () => {
  it('serves an image to a signed-in person on their token, and to nobody else', async () => {
    const { call, signIn, github, contentTokens } = world()
    github.push({ 'src/assets/uploads/a.png': 'not-really-a-png' })
    const route = '/__bearminion/assets?src=src%2Fassets%2Fuploads%2Fa.png'
    expect((await call('GET', route)).status).toBe(401)
    const { session } = await signIn('tok-ann')
    const image = await call('GET', route, { cookie: session ?? '' })
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')
    expect(await image.text()).toBe('not-really-a-png')
    expect(contentTokens.at(-1)).toBe('tok-ann')
    expect((await call('GET', '/__bearminion/assets?src=content%2Fsite.json', { cookie: session ?? '' })).status).toBe(404)
  })
})

describe('the overlay', () => {
  /** The tag the editor adds; its `v` names the overlay the tests use. */
  const SCRIPT = `<script type="module" blocking="render" src="${EDITOR_SCRIPT_PATH}?v=bj94cmn"></script>`

  it('lets the browser keep the script under its own name, and only there', async () => {
    const { call, signIn } = world()
    const { session } = await signIn('tok-ann')
    const cacheOf = async (query: string) =>
      (await call('GET', `${EDITOR_SCRIPT_PATH}${query}`, { cookie: session ?? '' })).headers.get('cache-control')
    expect(await cacheOf('?v=bj94cmn')).toBe('private, max-age=31536000, immutable')
    // A page drawn by the deployment before this one asks by the old name: it gets this script, but does not keep it.
    expect(await cacheOf('?v=older')).toBe('private, no-cache')
    expect((await call('GET', `${EDITOR_SCRIPT_PATH}?v=bj94cmn`)).status).toBe(401)
  })

  it('goes in the head, where it can hold back drawing, and on the 404 page too', async () => {
    const { signIn, inject } = world()
    const { session } = await signIn('tok-ann')
    const page = '<html><head><title>Not found</title></head><body><h1>404</h1></body></html>'
    const out = await inject(session, new Response(page, { status: 404, headers: { 'content-type': 'text/html' } }))
    expect(out.status).toBe(404)
    expect(await out.text()).toBe(page.replace('</head>', `${SCRIPT}</head>`))
  })

  const page = () =>
    new Response('<!doctype html><html><body><h1>About</h1></body></html>', {
      headers: { 'content-type': 'text/html; charset=utf-8', etag: '"abc"', 'content-length': '57' },
    })

  it('serves the script to a signed-in person only', async () => {
    const { call, signIn } = world()
    expect((await call('GET', EDITOR_SCRIPT_PATH)).status).toBe(401)
    const { session } = await signIn('tok-ann')
    const script = await call('GET', EDITOR_SCRIPT_PATH, { cookie: session ?? '' })
    expect(script.status).toBe(200)
    expect(script.headers.get('content-type')).toContain('text/javascript')
    expect(script.headers.get('cache-control')).toBe('private, no-cache')
    expect(await script.text()).toBe('window.__overlay = true')
    expect((await call('POST', EDITOR_SCRIPT_PATH, { cookie: session ?? '' })).status).toBe(405)
  })

  it('adds the script to a page for a signed-in person, and marks the page so no cache keeps it', async () => {
    const { signIn, inject } = world()
    const { session } = await signIn('tok-ann')
    const out = await inject(session, page())
    expect(await out.text()).toBe(`<!doctype html><html><body><h1>About</h1>${SCRIPT}</body></html>`)
    expect(out.headers.get('cache-control')).toBe('private, no-store')
    expect(out.headers.get('vary')).toBe('Cookie')
    expect(out.headers.get('content-length')).toBeNull()
    expect(out.headers.get('etag')).toBeNull()
  })

  it('leaves the page alone for a visitor, a tampered cookie, a non-page, a failed page and a non-GET', async () => {
    const { signIn, inject } = world()
    const { session } = await signIn('tok-ann')
    const original = '<html><body>x</body></html>'
    const html = () => new Response(original, { headers: { 'content-type': 'text/html' } })
    for (const out of [
      await inject(undefined, html()),
      await inject('__Host-bm-session=nope', html()),
      await inject(session, new Response('{}', { headers: { 'content-type': 'application/json' } })),
      await inject(session, new Response(original, { status: 500, headers: { 'content-type': 'text/html' } })),
      await inject(session, html(), 'POST'),
    ]) {
      expect(await out.text()).not.toContain(EDITOR_SCRIPT_PATH)
    }
    const visitor = await inject(undefined, html())
    expect(visitor.headers.get('cache-control')).toBeNull()
  })

  it('adds the script once, and at the end when there is no body tag', async () => {
    const { signIn, inject } = world()
    const { session } = await signIn('tok-ann')
    const again = await (await inject(session, await inject(session, page()))).text()
    expect(again.split(EDITOR_SCRIPT_PATH)).toHaveLength(2)
    const bare = await inject(session, new Response('<p>fragment</p>', { headers: { 'content-type': 'text/html' } }))
    expect(await bare.text()).toBe(`<p>fragment</p>${SCRIPT}`)
  })

  it('is not served when no overlay is configured', async () => {
    const editor = createHostedEditor({
      sections: sectionRegistry,
      site: siteDefinition,
      repo: 'acme/site',
      auth: { clientId: 'c', clientSecret: 's', secret: SECRET, origin: ORIGIN },
    })
    expect(await editor.handle(new Request(`${ORIGIN}${EDITOR_SCRIPT_PATH}`))).toBeNull()
    const html = new Response('<body></body>', { headers: { 'content-type': 'text/html' } })
    expect(await (await editor.inject(new Request(`${ORIGIN}/`), html)).text()).toBe('<body></body>')
  })
})

describe('a content type with a template', () => {
  it.each([['direct'], ['pr']] as const)('starts a new entry with its sections in %s mode', async (mode) => {
    const { call, signIn, github, same } = world({
      model: { types: { blog: multi({ template: ['hero', 'text'] }) } },
      store: { mode },
    })
    const { session } = await signIn('tok-ann')
    const created = await call('POST', `${API_PREFIX}/types/blog/entries`, {
      cookie: session ?? '',
      headers: same,
      body: { slug: 'opening', title: 'Opening' },
    })
    expect(created.status).toBe(201)
    const file = github.text('content/blog/opening.json', mode === 'pr' ? 'bearminion/blog-opening' : undefined)
    const types = (JSON.parse(file ?? '{}') as { sections: { type: string }[] }).sections.map((section) => section.type)
    expect(types).toEqual(['hero', 'text'])
  })
})

describe('replacing an image everywhere', () => {
  const from = 'src/assets/uploads/old-1a2b3c4d.png'
  const to = 'src/assets/uploads/new-1a2b3c4d.png'
  const pageWith = (slug: string) =>
    JSON.stringify({
      slug,
      title: slug,
      seo: { title: slug, description: '', noindex: false, nofollow: false, ogImage: from },
      sections: [],
    })

  async function replace(mode: 'direct' | 'pr') {
    const setup = world({ store: { mode }, model: { locales: defineLocales({ default: 'en', list: ['en', 'de'] }) } })
    setup.github.push({
      [from]: 'old',
      [to]: 'new',
      'content/pages/about.json': pageWith('about'),
      'content/de/pages/kontakt.json': pageWith('kontakt'),
    })
    const { session } = await setup.signIn('tok-ann')
    const call = async (method: string, route: string, body?: unknown) =>
      setup.call(method, `${API_PREFIX}${route}`, { cookie: session ?? '', headers: setup.same, ...(body ? { body } : {}) })
    const commits = setup.github.commits.length
    const response = await call('POST', '/images/replace', { from, to })
    expect(response.status, await response.clone().text()).toBe(200)
    expect(((await response.json()) as { files: string[] }).files).toEqual(['de/pages/kontakt.json', 'pages/about.json'])
    return { ...setup, api: call, made: setup.github.commits.length - commits }
  }
  const swapped = (slug: string) => pageWith(slug).replace(from, to)

  it('is one commit in direct mode', async () => {
    const { github, made } = await replace('direct')
    expect(made).toBe(1)
    expect(github.text('content/pages/about.json')).toBe(swapped('about'))
    expect(github.text('content/de/pages/kontakt.json')).toBe(swapped('kontakt'))
  })

  it('is one pull request in pr mode, which a second replace adds to', async () => {
    const { github, made, api } = await replace('pr')
    expect(made).toBe(1)
    expect(github.text('content/pages/about.json')).toBe(pageWith('about'))
    expect(github.text('content/pages/about.json', 'bearminion/media')).toBe(swapped('about'))
    expect(github.text('content/de/pages/kontakt.json', 'bearminion/media')).toBe(swapped('kontakt'))
    expect(github.pulls.map((pull) => [pull.head, pull.title])).toEqual([['bearminion/media', 'Edit images']])
    // The branch already shows the new image, so the way back reads from there and lands in the same pull request.
    expect((await api('POST', '/images/replace', { from: to, to: from })).status).toBe(200)
    expect(github.pulls).toHaveLength(1)
    expect(github.text('content/pages/about.json', 'bearminion/media')).toBe(pageWith('about'))
  })
})

describe('the image library’s alt texts', () => {
  const src = 'src/assets/uploads/bear-1a2b3c4d.png'
  const page = JSON.stringify({
    slug: 'about',
    title: 'About',
    seo: { title: 'About', description: '', noindex: false, nofollow: false },
    sections: [{ id: 'hero', type: 'hero', variant: 'split', props: { heading: 'Hello', image: { src, alt: '' } } }],
  })

  it.each([['direct'], ['pr']] as const)('are saved with the pages that use them, in one commit in %s mode', async (mode) => {
    const { call, signIn, github, same } = world({ store: { mode } })
    github.push({ [src]: 'bear', 'content/pages/about.json': page })
    const { session } = await signIn('tok-ann')
    const options = { cookie: session ?? '', headers: same }
    const commits = github.commits.length
    const saved = await call('PUT', `${API_PREFIX}/images/bear-1a2b3c4d.png`, { ...options, body: { alt: 'A bear', apply: true } })
    expect(saved.status, await saved.clone().text()).toBe(200)
    expect(github.commits.length - commits).toBe(1)
    const branch = mode === 'pr' ? 'bearminion/media' : undefined
    expect(JSON.parse(github.text('content/media.json', branch) ?? '')).toEqual({ images: { [src]: { alt: 'A bear' } } })
    expect(github.text('content/pages/about.json', branch)).toContain('"alt": "A bear"')
    if (mode === 'pr') {
      expect(github.text('content/pages/about.json')).toBe(page)
      expect(github.pulls.map((pull) => [pull.head, pull.title])).toEqual([['bearminion/media', 'Edit images']])
    }
    // The library shows its own text at once, before a pull request is merged too.
    const listed = (await (await call('GET', `${API_PREFIX}/images`, options)).json()) as { images: { path: string; alt?: string }[] }
    expect(listed.images.find((image) => image.path === src)?.alt).toBe('A bear')
  })
})
