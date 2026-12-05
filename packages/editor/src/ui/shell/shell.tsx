import { isSideView, NAV_OPEN_WIDTH, NAV_RAIL_WIDTH, showsPage } from '../../shell.js'
import { useEditor } from '../state/editor.js'
import type { Catalog } from '../types.js'
import { DeviceFrame } from './device-frame.js'
import { Inspector } from './inspector.js'
import { navGroups } from './nav-items.js'
import { NavSidebar } from './nav-sidebar.js'
import { TopBar } from './top-bar.js'
import { FullView, SettingsSidebar } from './views.js'

/**
 * The editor around the page: navigation on the left, the top bar, the inspector (or a settings sidebar) on the
 * right, and the full-screen views that cover the canvas. The page itself is the canvas (see `page-frame.ts`), so nothing here draws it.
 */
export function Shell({ catalog }: { catalog: Catalog | null }) {
  const { doc, ui } = useEditor()
  const previewing = ui.previewing.value
  const view = ui.view.value
  const groups = navGroups(doc.types.value, doc.pages.value, true, doc.taxonomies.value, doc.terms.value)
  const navWidth = previewing ? 0 : ui.navOpen.value ? NAV_OPEN_WIDTH : NAV_RAIL_WIDTH
  const inspector = Boolean(catalog) && !previewing && view === 'canvas' && ui.open.value
  const side = Boolean(catalog) && !previewing && isSideView(view)
  const viewport = ui.viewport.value
  return (
    <div class="bm-shell" style={`--bm-nav-w:${navWidth}px;--bm-insp-w:${inspector || side ? ui.inspectorWidth.value : 0}px;`}>
      {!previewing && <NavSidebar groups={groups} />}
      <TopBar groups={groups} />
      {!previewing && showsPage(view) && viewport !== 'desktop' && <DeviceFrame key={viewport} viewport={viewport} />}
      {catalog && inspector && <Inspector catalog={catalog} />}
      {catalog && side && isSideView(view) && <SettingsSidebar key={view} view={view} catalog={catalog} />}
      {catalog && !previewing && view !== 'canvas' && !isSideView(view) && <FullView view={view} catalog={catalog} />}
    </div>
  )
}
