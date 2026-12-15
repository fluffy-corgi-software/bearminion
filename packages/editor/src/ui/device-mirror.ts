import { getAt, type PageDraft } from '../draft.js'
import { themeCss } from '../theme-colors.js'
import { previewPage, previewSite } from './api-client.js'
import { announcePreview, swapOrganism } from './dom.js'
import { replaceSections, runNewScripts, scriptsOnPage } from './state/live-preview.js'
import { themeColorsOf } from './site-draft.js'
import type { SiteDraft } from './types.js'

/** On the `<iframe>` of a tablet or mobile frame. The editor script inside it mirrors the draft instead of mounting. */
export const DEVICE_FRAME_ATTR = 'data-bearminion-device'

/** What the editor sends to a device frame: the drafts, as the canvas shows them. */
export interface DeviceDraft {
  type: 'bearminion:device-draft'
  page: PageDraft | null
  site: SiteDraft | null
  /** The content type the page is checked as; absent for a listing page. */
  docType?: string
  /** Which drafts equal what the site itself drew in the frame, so there is nothing to draw again. */
  served: { page: boolean; site: boolean }
}

export const DEVICE_READY = 'bearminion:device-ready'
/** The frame shows the draft: the first one it was sent has been drawn. */
export const DEVICE_SHOWN = 'bearminion:device-shown'

/** True inside a device frame of the editor. The frame is same-origin, so its element can be read. */
export function inDeviceFrame(): boolean {
  try {
    return window.frameElement?.hasAttribute(DEVICE_FRAME_ATTR) === true
  } catch {
    return false
  }
}

/**
 * The page inside a device frame: no editor, just the unsaved draft rendered the way the live preview renders it, so
 * the frame shows what the canvas shows at a tablet or phone width with the site's own media queries. Links do not
 * navigate: the frame follows the document open in the editor.
 */
export function mountDeviceMirror(): void {
  document.documentElement.setAttribute('data-bearminion-device-frame', '')
  document.addEventListener(
    'click',
    (event) => {
      if (event.target instanceof Element && event.target.closest('a[href]')) event.preventDefault()
    },
    true,
  )
  let seq = 0
  let first = true
  let lastPage = ''
  let lastSite = ''
  window.addEventListener('message', (event: MessageEvent<DeviceDraft>) => {
    if (event.origin !== location.origin || event.source !== window.parent || event.data?.type !== 'bearminion:device-draft') return
    const { page, site, docType, served } = event.data
    const drawing: Promise<void>[] = []
    const run = ++seq
    const pageJson = JSON.stringify(page)
    const siteJson = JSON.stringify(site)
    if (page && served.page && lastPage === '') lastPage = pageJson
    if (site && served.site && lastSite === '') lastSite = siteJson
    if (site && siteJson !== lastSite) {
      lastSite = siteJson
      const mode = getAt(site, 'theme.mode')
      if (mode === 'light' || mode === 'dark') document.documentElement.setAttribute('data-theme', mode)
      let style = document.getElementById('bm-theme')
      if (!style) {
        style = document.createElement('style')
        style.id = 'bm-theme'
        document.head.append(style)
      }
      style.textContent = themeCss(themeColorsOf(site))
      const drawn = previewSite(site, location.pathname).then((result) => {
        if (run !== seq || !result.ok) return
        if (typeof result.value.header === 'string') swapOrganism('header', result.value.header)
        if (typeof result.value.footer === 'string') swapOrganism('footer', result.value.footer)
        announcePreview()
      })
      drawing.push(drawn)
    }
    if (page && pageJson !== lastPage) {
      lastPage = pageJson
      const motion = site ? getAt(site, 'theme.motion') !== false : true
      const drawn = previewPage(page, motion, docType).then((result) => {
        if (run !== seq || !result.ok || typeof result.value.html !== 'string') return
        const main = document.querySelector('main#content')
        if (!main) return
        const ran = scriptsOnPage()
        // A listing or an archive is sent without a type: its list of entries stays.
        replaceSections(main, result.value.html, docType === undefined)
        runNewScripts(main, ran)
        announcePreview()
      })
      drawing.push(drawn)
    }
    if (!first) return
    first = false
    void Promise.allSettled(drawing).then(() => window.parent.postMessage({ type: DEVICE_SHOWN }, location.origin))
  })
  window.parent.postMessage({ type: DEVICE_READY }, location.origin)
}
