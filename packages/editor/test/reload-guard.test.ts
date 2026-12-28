import { describe, expect, it, vi } from 'vitest'
import { type FullReload, holdFullReload } from '../src/ui/controllers/reload-guard.js'

/*
 * Vite's client reloads the page itself, and `location.reload` cannot be replaced. What it does with the message once
 * the listeners of `vite:beforeFullReload` have run is copied from its `client.mjs`; the browser side is in
 * tests/e2e/media-editor-ui.test.ts.
 */
function viteReloads(payload: FullReload, page: string): boolean {
  if (!payload.path?.endsWith('.html')) return true
  return page === payload.path || payload.path === '/index.html' || (page.endsWith('/') && `${page}index.html` === payload.path)
}

describe('a full reload from Vite', () => {
  it.each([{}, { path: '*' }, { path: '/src/pages/index.astro' }])('is left to the editor: %o', (payload: FullReload) => {
    const reload = vi.fn()
    holdFullReload(payload, reload)
    expect(reload).toHaveBeenCalledOnce()
    expect(['/', '/about/', '/index.html'].some((page) => viteReloads(payload, page))).toBe(false)
  })

  it('of one HTML file stays Vite’s', () => {
    const reload = vi.fn()
    const payload = { path: '/about.html' }
    holdFullReload(payload, reload)
    expect(reload).not.toHaveBeenCalled()
    expect(payload.path).toBe('/about.html')
  })
})
