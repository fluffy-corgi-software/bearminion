import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'

/** Marks the buttons that open a top-bar popover, so pressing one toggles it rather than closing and reopening it. */
export const POPOVER_TRIGGER = 'data-bm-popover-trigger'

/**
 * A popover under the top bar: right-aligned, or from the left edge of the part of the bar that `under` selects. A
 * press anywhere outside it closes it; Escape is the shortcuts' job.
 */
export function TopBarPopover({ children, under, onClose }: { children: ComponentChildren; under?: string; onClose: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = root.current
    const scope = node?.getRootNode()
    if (!node || !under || !(scope instanceof ShadowRoot || scope instanceof Document)) return
    const bar = scope.querySelector('.bm-topbar')
    const place = () => {
      const left = scope.querySelector(under)?.getBoundingClientRect().left
      if (left === undefined) return
      node.style.left = `${Math.max(12, Math.min(left, window.innerWidth - node.offsetWidth - 12))}px`
      node.style.right = 'auto'
    }
    place()
    // The bar moves when the navigation opens or collapses, and with the window.
    if (!bar || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(place)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [under])
  useEffect(() => {
    const away = (event: Event) => {
      const path = event.composedPath()
      if (root.current && path.includes(root.current)) return
      if (path.some((node) => node instanceof Element && node.hasAttribute(POPOVER_TRIGGER))) return
      onClose()
    }
    document.addEventListener('pointerdown', away, true)
    return () => document.removeEventListener('pointerdown', away, true)
  }, [onClose])
  return (
    <div class="bm-topbar-pop" ref={root}>
      {children}
    </div>
  )
}
