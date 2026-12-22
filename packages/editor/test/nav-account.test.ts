// @vitest-environment happy-dom
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NavSidebar } from '../src/ui/shell/nav-sidebar.js'
import { createEditor, EditorContext, type Editor } from '../src/ui/state/editor.js'

describe('the account in the navigation', () => {
  let editor: Editor
  let container: HTMLElement

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 503 })),
    )
    editor = createEditor({ devServer: false })
    editor.doc.markSaved({ slug: 'index', title: 'Home', seo: {}, sections: [] }, { name: 'Site', header: { links: [] } })
    container = document.createElement('div')
    document.body.append(container)
  })

  afterEach(() => {
    render(null, container)
    container.remove()
    editor.dispose()
    vi.unstubAllGlobals()
  })

  const draw = () => act(() => render(h(EditorContext.Provider, { value: editor }, h(NavSidebar, { groups: [] })), container))
  const button = (label: string) =>
    [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (node) => node.getAttribute('aria-label') === label || node.textContent?.trim() === label,
    )

  it('is not there without a signed-in person, as on the dev server', () => {
    draw()
    expect(container.querySelector('.bm-nav-account')).toBeNull()
  })

  it('shows the login, opens a menu with Sign out, and signs out at once when nothing is unsaved', () => {
    editor.ui.account.value = { login: 'ann', id: 1 }
    const signOut = vi.spyOn(editor.session, 'signOut').mockResolvedValue()
    draw()
    const account = button('Account: ann')
    expect(account?.textContent).toContain('ann')
    act(() => account?.click())
    expect(container.querySelector('[role="menu"]')?.textContent).toContain('Signed in as ann')
    act(() => button('Sign out')?.click())
    expect(signOut).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[role="alertdialog"]')).toBeNull()
  })

  it('asks first when there are unsaved changes', () => {
    editor.ui.account.value = { login: 'ann', id: 1 }
    const signOut = vi.spyOn(editor.session, 'signOut').mockResolvedValue()
    editor.edits.updatePage({ slug: 'index', title: 'Changed', seo: {}, sections: [] })
    draw()
    act(() => button('Account: ann')?.click())
    act(() => button('Sign out')?.click())
    const dialog = container.querySelector('[role="alertdialog"]')
    expect(dialog?.textContent).toContain('Signing out discards them')
    expect(signOut).not.toHaveBeenCalled()
    act(() =>
      [...(dialog?.querySelectorAll<HTMLButtonElement>('.bm-actions button') ?? [])]
        .find((node) => node.textContent?.includes('Sign out'))
        ?.click(),
    )
    expect(signOut).toHaveBeenCalledTimes(1)
  })
})
