import { useEffect, useRef, useState } from 'preact/hooks'
import { BearMark } from '../bear-mark.js'
import { ConfirmDialog } from '../dialogs/dialog.js'
import { Icon } from '../icons.js'
import { useEditor } from '../state/editor.js'
import { isCurrentItem, type NavGroup } from './nav-items.js'
import { ThinScroll } from './thin-scroll.js'

/**
 * Who is signed in to the hosted editor, above Collapse: the login (its first letter in the rail). A click opens a menu
 * with Sign out, which asks first when there are unsaved changes.
 */
function AccountItem({ login, open, tip }: { login: string; open: boolean; tip: Record<string, unknown> }) {
  const { doc, ui, session } = useEditor()
  const [menu, setMenu] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    root.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return
      if (event instanceof PointerEvent && root.current?.contains(event.composedPath()[0] as Node)) return
      setMenu(false)
    }
    const host = root.current?.getRootNode() ?? document
    host.addEventListener('keydown', close as EventListener)
    host.addEventListener('pointerdown', close as EventListener)
    return () => {
      host.removeEventListener('keydown', close as EventListener)
      host.removeEventListener('pointerdown', close as EventListener)
    }
  }, [menu])
  const leave = async () => {
    setBusy(true)
    await session.signOut()
    setBusy(false)
    setConfirm(false)
  }
  return (
    <div class="bm-nav-account" ref={root}>
      {menu && (
        <div class="bm-nav-menu" role="menu" aria-label={`Signed in as ${login}`}>
          <p class="bm-nav-menu-who">Signed in as {login}</p>
          <button
            type="button"
            role="menuitem"
            class="bm-nav-menu-item"
            onClick={() => {
              setMenu(false)
              if (doc.dirty.peek() || ui.screenSave.peek()?.dirty) setConfirm(true)
              else void leave()
            }}
          >
            <Icon name="log-out" size={16} />
            Sign out
          </button>
        </div>
      )}
      <button
        type="button"
        class="bm-nav-item"
        aria-label={`Account: ${login}`}
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu(!menu)}
        {...tip}
      >
        <span class="bm-nav-avatar" aria-hidden="true">
          {login.slice(0, 1).toUpperCase()}
        </span>
        {open && <span class="bm-nav-label-text">{login}</span>}
      </button>
      {confirm && (
        <ConfirmDialog
          label="Sign out"
          tone="warn"
          icon="log-out"
          body="You have unsaved changes. Signing out discards them."
          confirmLabel="Sign out"
          danger
          busy={busy}
          onConfirm={() => void leave()}
          onCancel={() => setConfirm(false)}
        />
      )}
    </div>
  )
}

/** The left navigation: content, layout and settings. Collapses to an icon rail with ⌘\. */
export function NavSidebar({ groups }: { groups: NavGroup[] }) {
  const { doc, ui, chrome } = useEditor()
  const open = ui.navOpen.value
  const view = ui.view.value
  const ref = doc.ref.value
  /** The rail's tooltip: level with its icon wherever the list is scrolled to, and outside the list, which would cut it. */
  const [tip, setTip] = useState<{ label: string; top: number; item: HTMLElement } | null>(null)
  const tipAt = (label: string, item: HTMLElement) => {
    const box = item.getBoundingClientRect()
    setTip({ label, item, top: box.top + box.height / 2 })
  }
  const tipFor = (label: string) => {
    const show = (event: { currentTarget: HTMLElement }) => tipAt(label, event.currentTarget)
    const hide = () => setTip(null)
    return {
      onMouseEnter: show,
      onMouseLeave: hide,
      onFocus: (event: { currentTarget: HTMLElement }) => {
        if (event.currentTarget.matches(':focus-visible')) show(event)
      },
      onBlur: hide,
    }
  }
  return (
    <nav class={open ? 'bm-nav bm-chrome' : 'bm-nav bm-nav-rail bm-chrome'} aria-label="Editor">
      <div class="bm-nav-brand">
        <BearMark class="bm-nav-mark" />
        {open && <span class="bm-nav-name">BearMinion CMS</span>}
      </div>
      <ThinScroll onScroll={() => tip && tipAt(tip.label, tip.item)}>
        {groups.map((group) => (
          <div class="bm-nav-group" key={group.label} role="group" aria-label={group.label}>
            {open && <p class="bm-nav-group-label">{group.label}</p>}
            {group.items.map((item) => {
              const current = isCurrentItem(item, view, ref)
              return (
                <button
                  key={item.view}
                  type="button"
                  class={current ? 'bm-nav-item bm-nav-item-on' : 'bm-nav-item'}
                  aria-current={current ? 'page' : undefined}
                  aria-label={item.label}
                  onClick={() => ui.openView(item.view)}
                  {...(open ? {} : tipFor(item.label))}
                >
                  <Icon name={item.icon} size={18} />
                  {open && <span class="bm-nav-label-text">{item.label}</span>}
                  {open && ui.loaded.value && item.count !== undefined && <span class="bm-nav-count">{item.count}</span>}
                </button>
              )
            })}
          </div>
        ))}
      </ThinScroll>
      <div class="bm-nav-foot">
        {ui.account.value && <AccountItem login={ui.account.value.login} open={open} tip={open ? {} : tipFor(ui.account.value.login)} />}
        <button
          type="button"
          class="bm-nav-item bm-nav-collapse"
          aria-label={open ? 'Collapse sidebar' : 'Expand sidebar'}
          aria-expanded={open}
          aria-keyshortcuts="Control+Backslash Meta+Backslash"
          onClick={() => {
            setTip(null)
            chrome.toggleNav()
          }}
          {...(open ? {} : tipFor('Expand sidebar · ⌘\\'))}
        >
          <Icon name="panel-left" size={18} />
          {open && (
            <>
              <span class="bm-nav-label-text">Collapse</span>
              <kbd class="bm-kbd">⌘\</kbd>
            </>
          )}
        </button>
      </div>
      {!open && tip && (
        <span class="bm-nav-tip" aria-hidden="true" style={`top:${tip.top}px`}>
          {tip.label}
        </span>
      )}
    </nav>
  )
}
