import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { type ScrollThumb, scrollThumb } from '../../shell.js'

/**
 * A list that scrolls under a thin bar of its own. The system's bar can take 15px of the list, a quarter of the
 * collapsed navigation; this one is drawn over it, so the list keeps its width. It shows only while there is more than
 * fits. The wheel, touch and the keyboard scroll as ever, and the bar can be dragged.
 */
export function ThinScroll({ children, onScroll }: { children: ComponentChildren; onScroll?: () => void }) {
  const view = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<ScrollThumb | null>(null)

  const measure = () => {
    const node = view.current
    if (!node) return
    const next = scrollThumb({ view: node.clientHeight, content: node.scrollHeight, top: node.scrollTop })
    setThumb((last) => (last?.size === next?.size && last?.offset === next?.offset ? last : next))
  }

  useLayoutEffect(() => {
    measure()
    if (!view.current || !content.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(view.current)
    observer.observe(content.current)
    return () => observer.disconnect()
  }, [])

  function drag(event: PointerEvent & { currentTarget: HTMLElement }) {
    const node = view.current
    if (!node || !thumb || event.button !== 0) return
    event.preventDefault()
    const bar = event.currentTarget
    const from = { y: event.clientY, top: node.scrollTop }
    const ratio = (node.scrollHeight - node.clientHeight) / (node.clientHeight - thumb.size)
    const move = (pointer: PointerEvent) => {
      node.scrollTop = from.top + (pointer.clientY - from.y) * ratio
    }
    const end = () => {
      bar.removeEventListener('pointermove', move)
      bar.removeEventListener('pointerup', end)
      bar.removeEventListener('pointercancel', end)
    }
    bar.setPointerCapture(event.pointerId)
    bar.addEventListener('pointermove', move)
    bar.addEventListener('pointerup', end)
    bar.addEventListener('pointercancel', end)
  }

  return (
    <div class="bm-thin-scroll">
      <div
        class="bm-thin-scroll-view"
        ref={view}
        onScroll={() => {
          measure()
          onScroll?.()
        }}
      >
        <div ref={content}>{children}</div>
      </div>
      {thumb && (
        <div
          class="bm-thin-scroll-thumb"
          aria-hidden="true"
          style={`height:${thumb.size}px;transform:translateY(${thumb.offset}px)`}
          onPointerDown={drag}
        />
      )}
    </div>
  )
}
