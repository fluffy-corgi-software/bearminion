import { effect } from '@preact/signals'
import { useEffect, useRef, useState } from 'preact/hooks'
import { DEVICE_WIDTHS, type Viewport } from '../../shell.js'
import { DEVICE_FRAME_ATTR, DEVICE_READY, DEVICE_SHOWN, type DeviceDraft } from '../device-mirror.js'
import { pruneDraft } from '../state/document.js'
import { useEditor } from '../state/editor.js'

const SEND_DEBOUNCE_MS = 200
/** A frame that never answers (a page without the editor's script) is shown as it is. */
const GIVE_UP_MS = 5000

/**
 * The page at a tablet or phone width: the same address in an `<iframe>`, so the site's media queries apply, showing
 * the unsaved draft. Editing happens on the desktop canvas; this frame is for looking. It is covered until the draft is
 * in it, so the page never shows once as it was and again as it is. Tablet and mobile share the frame: going from one to
 * the other only changes its width.
 */
export function DeviceFrame({ viewport }: { viewport: Exclude<Viewport, 'desktop'> }) {
  const { doc, ui } = useEditor()
  const previewing = ui.previewing.value
  const frame = useRef<HTMLIFrameElement>(null)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    let timer: number | null = null
    const send = () => {
      const target = frame.current?.contentWindow
      if (!target) return
      const page = doc.page.peek()
      const { type, kind } = doc.ref.peek()
      const message: DeviceDraft = {
        type: 'bearminion:device-draft',
        page: page ? pruneDraft(page, doc.catalog.peek()?.optionalContent) : null,
        site: doc.site.peek(),
        ...(kind === 'listing' || kind === 'archive' ? {} : { docType: type }),
        // With a pull request per entry the draft starts from its branch, which is not what the site drew.
        served:
          doc.catalog.peek()?.separateDrafts === true
            ? { page: false, site: false }
            : { page: !doc.pageDirty.peek(), site: !doc.siteDirty.peek() },
      }
      target.postMessage(message, location.origin)
    }
    const onMessage = (event: MessageEvent<{ type?: string }>) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow) return
      if (event.data?.type === DEVICE_READY) send()
      if (event.data?.type === DEVICE_SHOWN) setShown(true)
    }
    window.addEventListener('message', onMessage)
    const stop = effect(() => {
      doc.page.value
      doc.site.value
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(send, SEND_DEBOUNCE_MS)
    })
    return () => {
      stop()
      if (timer !== null) window.clearTimeout(timer)
      window.removeEventListener('message', onMessage)
    }
  }, [])

  const giveUp = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(giveUp.current), [])

  const width = DEVICE_WIDTHS[viewport]
  return (
    <section
      class={previewing ? 'bm-device bm-device-preview bm-chrome' : 'bm-device bm-chrome'}
      aria-label={`${viewport === 'tablet' ? 'Tablet' : 'Mobile'} preview`}
    >
      <div class="bm-device-stage" style={`width:${width}px;`} aria-busy={!shown}>
        <iframe
          ref={frame}
          class="bm-device-frame"
          title={`This page at ${width}px`}
          src={location.href}
          onLoad={() => {
            giveUp.current = window.setTimeout(() => setShown(true), GIVE_UP_MS)
          }}
          {...{ [DEVICE_FRAME_ATTR]: '' }}
        />
        {!shown && (
          <p class="bm-device-loading" role="status">
            <span class="bm-spin" aria-hidden="true" />
            Loading the {viewport} view…
          </p>
        )}
      </div>
      {!previewing && <p class="bm-device-note">{width}px preview of the unsaved draft. Switch to Desktop to edit on the page.</p>}
    </section>
  )
}
