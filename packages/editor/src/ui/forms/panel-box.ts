import { useLayoutEffect, useState } from 'preact/hooks'

/** The space a dropdown wants under its field before it opens upwards instead. */
const ROOM = 280

/**
 * Where a dropdown panel goes, as a style: under its field and as wide, or above it when the window's edge is too
 * close. It floats over the page (`position: fixed`), so no sidebar or dialog clips it, and follows the field when
 * something scrolls. Null while closed.
 */
export function usePanelBox(open: boolean, anchor: () => Element | null | undefined): string | null {
  const [box, setBox] = useState<string | null>(null)
  useLayoutEffect(() => {
    if (!open) {
      setBox(null)
      return
    }
    const place = () => {
      const rect = anchor()?.getBoundingClientRect()
      if (!rect) return
      const room = window.innerHeight - rect.bottom
      const side = room < ROOM && rect.top > room ? `bottom:${window.innerHeight - rect.top + 4}px` : `top:${rect.bottom + 4}px`
      setBox(`left:${rect.left}px;width:${rect.width}px;${side}`)
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])
  return box
}
