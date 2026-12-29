import { isForeignSave, savedNoticeFor } from '../../draft-store.js'
import type { Editor } from '../state/editor.js'
import { tabId } from '../state/local-drafts.js'
import type { Dispose } from './reactions.js'

/** What `vite:beforeFullReload` hands its listeners: the message itself, which Vite's client reads once they have run. */
export interface FullReload {
  /** The one page to reload, when it ends in `.html`; every page otherwise. */
  path?: string
}
type HotListener = (payload: FullReload) => void
type HotContext = { on: (event: string, callback: HotListener) => void; off?: (event: string, callback: HotListener) => void }

const CONTENT_RELOAD_EVENT = 'bearminion:content-reload'
const FULL_RELOAD_EVENT = 'vite:beforeFullReload'
/** No page has this address, so a reload meant for it leaves every page alone. */
const NO_PAGE = '/__bearminion/held.html'

/**
 * Turns Vite's reload of this page into the editor's own, which waits for a running save and asks before it drops
 * unsaved edits. `location.reload` cannot be replaced, as browsers keep it read-only, so without this the browser asked
 * "Reload site?" itself, also after an action in a list that keeps the edits.
 */
export function holdFullReload(payload: FullReload, reload: () => void): void {
  if (payload.path?.endsWith('.html')) return
  payload.path = NO_PAGE
  reload()
}

/** Same-page links (hash jumps, the current URL) never leave, so they never ask. */
function leavingLink(event: MouseEvent): URL | null {
  if (event.defaultPrevented || event.button !== 0) return null
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null
  if (!(event.target instanceof Element)) return null
  const anchor = event.target.closest('a[href]')
  if (!(anchor instanceof HTMLAnchorElement)) return null
  if (anchor.target === '_blank' || anchor.hasAttribute('download')) return null
  const url = new URL(anchor.href, location.href)
  if (url.origin === location.origin && url.pathname === location.pathname && url.search === location.search) return null
  return url
}

/**
 * Nothing unsaved is lost on the way out of the page: Astro's content reloads, Vite's full reloads, link clicks and
 * closing the tab all go through the save-or-discard prompt while the draft is dirty.
 */
export function attachReloadGuard({ doc, ui, session }: Editor): Dispose {
  const onContentReload = () => session.onContentReload()
  const hot = (import.meta as ImportMeta & { hot?: HotContext }).hot
  hot?.on(CONTENT_RELOAD_EVENT, onContentReload)

  const onFullReload = (payload: FullReload) => holdFullReload(payload, onContentReload)
  hot?.on(FULL_RELOAD_EVENT, onFullReload)

  const onClick = (event: MouseEvent) => {
    const url = leavingLink(event)
    if (!url || !(doc.dirty.peek() || ui.screenSave.peek()?.dirty)) return
    event.preventDefault()
    event.stopPropagation()
    session.requestLeave(url.href)
  }
  const onStorage = (event: StorageEvent) => {
    const id = doc.projectId.peek()
    if (!id || !event.key) return
    if (!savedNoticeFor(event.key, id, doc.draftId.peek())) return
    if (isForeignSave(event.newValue, tabId(), Date.now())) ui.toasts.warning('Another tab saved this page.', { key: 'foreign-save' })
  }
  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (!(doc.dirty.peek() || ui.screenSave.peek()?.dirty) || session.isLeaving()) return
    event.preventDefault()
    event.returnValue = ''
  }

  document.addEventListener('click', onClick, true)
  window.addEventListener('storage', onStorage)
  window.addEventListener('beforeunload', onBeforeUnload)
  return () => {
    hot?.off?.(CONTENT_RELOAD_EVENT, onContentReload)
    hot?.off?.(FULL_RELOAD_EVENT, onFullReload)
    document.removeEventListener('click', onClick, true)
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('beforeunload', onBeforeUnload)
  }
}
