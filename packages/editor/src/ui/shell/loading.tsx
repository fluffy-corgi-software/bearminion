import { useEffect, useState } from 'preact/hooks'
import { listingType, taxonomyOf, type View } from '../../shell.js'
import { useEditor } from '../state/editor.js'

const SKELETON_ROWS = 6

/** Grey lines where the rows of a table will be, in the table's own columns. The tick column stays empty. */
export function SkeletonRows({ columns, label }: { columns: number; label: string }) {
  return (
    <>
      {Array.from({ length: SKELETON_ROWS }, (_, row) => (
        <tr key={row} class="bm-tr bm-tr-skeleton" aria-hidden={row === 0 ? undefined : true}>
          {Array.from({ length: columns }, (_, column) => (
            <td key={column} class="bm-td">
              {row === 0 && column === 0 && (
                <span class="bm-visually-hidden" role="status">
                  {label}
                </span>
              )}
              {column > 0 && <SkeletonLine width={column === 1 ? 45 + ((row * 17) % 35) : 60} />}
            </td>
          ))}
        </tr>
      ))}
    </>
  )
}

export function SkeletonLine({ width }: { width: number }) {
  return <span class="bm-skeleton bm-skeleton-line" style={`width:${width}%`} aria-hidden="true" />
}

const titleCase = (id: string) => `${id.charAt(0).toUpperCase()}${id.slice(1)}`

/** A screen opened before the site has loaded: its title where it will be, and grey lines for the rest. */
export function LoadingView({ view }: { view: Exclude<View, 'canvas'> }) {
  const { doc, ui } = useEditor()
  const type = listingType(view)
  const taxonomy = taxonomyOf(view)
  // The last load in this tab left the types and taxonomies here, so their names are often known already.
  const label =
    type !== null
      ? type === 'pages'
        ? 'Pages'
        : (doc.types.value.find((item) => item.id === type)?.label ?? titleCase(type))
      : taxonomy !== null
        ? (doc.taxonomies.value.find((item) => item.id === taxonomy)?.label ?? titleCase(taxonomy))
        : view === 'status'
          ? 'Site status'
          : view === 'seo'
            ? 'SEO'
            : titleCase(view)
  const failed = ui.loaded.value
  const table = type !== null || taxonomy !== null
  return (
    <main class="bm-view bm-panel bm-chrome" aria-label={label} aria-busy={!failed}>
      <div class={table ? 'bm-listing' : 'bm-screen'}>
        <h1 class="bm-screen-title">{label}</h1>
        {failed ? (
          <p class="bm-note">The site could not be loaded. Reload the page to try again.</p>
        ) : table ? (
          <div class="bm-table-wrap bm-loading-block">
            <table class="bm-table">
              <colgroup>
                <col class="bm-col-check" />
              </colgroup>
              <tbody>
                <SkeletonRows columns={5} label={`Loading ${label}.`} />
              </tbody>
            </table>
          </div>
        ) : (
          <SkeletonLines label={`Loading ${label}.`} />
        )}
      </div>
    </main>
  )
}

export function SkeletonLines({ label }: { label: string }) {
  return (
    <div class="bm-loading-block">
      <p class="bm-visually-hidden" role="status">
        {label}
      </p>
      {[40, 90, 75, 60, 85, 50].map((width) => (
        <SkeletonLine key={width} width={width} />
      ))}
    </div>
  )
}

/** How long a write may take before the dialog says more than "Saving…". */
const SLOW_MS = 1500

/** True once `busy` has lasted long enough to make someone wonder. */
export function useSlow(busy: boolean): boolean {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!busy) {
      setSlow(false)
      return
    }
    const timer = window.setTimeout(() => setSlow(true), SLOW_MS)
    return () => window.clearTimeout(timer)
  }, [busy])
  return slow
}
