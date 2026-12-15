import { useState } from 'preact/hooks'
import { BearMark } from '../bear-mark.js'
import { Icon } from '../icons.js'
import { useEditor } from '../state/editor.js'
import { isCurrentItem, type NavGroup } from './nav-items.js'
import { ThinScroll } from './thin-scroll.js'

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
        {open && (
          <span class="bm-nav-brand-text">
            <span class="bm-nav-name">BearMinion</span>
            <span class="bm-nav-slogan">Git-based CMS</span>
          </span>
        )}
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
                  {open && item.count !== undefined && <span class="bm-nav-count">{item.count}</span>}
                </button>
              )
            })}
          </div>
        ))}
      </ThinScroll>
      <div class="bm-nav-foot">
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
