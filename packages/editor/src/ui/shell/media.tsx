import { useEffect, useRef, useState } from 'preact/hooks'
import type { UploadedImage } from '../../api-types.js'
import {
  batchesTo,
  filterImages,
  GRID_BATCH,
  keptImagesLine,
  libraryTexts,
  type MediaDeletePlan,
  type MediaLayout,
  mediaDeletePlan,
  mediaUsages,
  readMediaLayout,
  readMediaPlace,
  undescribedUses,
  writeMediaLayout,
  writeMediaPlace,
} from '../../media-ui.js'
import { LISTING_PAGE_SIZE, paginate, relativeTime } from '../../shell.js'
import { formatBytes } from '../../upload-rules.js'
import { getImages, replaceImageEverywhere } from '../api-client.js'
import { ConfirmDialog, NoticeDialog } from '../dialogs/dialog.js'
import { Icon } from '../icons.js'
import { deleteFile, ImagePickerModal, previewSrc, uploadFile } from '../image-field.js'
import { ScrollLock } from '../scroll-lock.js'
import { useEditor } from '../state/editor.js'
import { MediaDetails } from './media-details.js'
import { LoadMore, Pager } from './pager.js'
import { SearchField } from './search-field.js'
import { useSelection } from './use-selection.js'

/** The folder uploads land in, read from where they are: `src/assets/uploads/`. */
function folderOf(images: readonly UploadedImage[]): string {
  const first = images[0]?.path
  return first ? `${first.slice(0, first.lastIndexOf('/') + 1)}` : 'src/assets/uploads/'
}

/** Placeholder cards while the library loads: the grid keeps its shape instead of starting empty. */
const SKELETON_CARDS = 8

function MediaSkeleton() {
  return (
    <>
      <p class="bm-visually-hidden" role="status">
        Loading the image library.
      </p>
      <ul class="bm-media-grid" aria-hidden="true">
        {Array.from({ length: SKELETON_CARDS }, (_, index) => (
          <li key={index} class="bm-media-card bm-media-skeleton">
            <span class="bm-media-thumb bm-skeleton" />
            <span class="bm-skeleton bm-skeleton-line" />
            <span class="bm-skeleton bm-skeleton-line bm-skeleton-short" />
          </li>
        ))}
      </ul>
    </>
  )
}

/** A thumbnail shimmers until its file has loaded (or failed), then fades in. */
function settle(event: Event) {
  const img = event.currentTarget
  if (img instanceof HTMLElement) img.parentElement?.removeAttribute('data-loading')
}

/** A file on its way to the library: shown at once from a local blob URL, replaced by the real card when it lands. */
interface PendingUpload {
  id: number
  name: string
  url: string
  state: 'queued' | 'uploading'
}

let nextPendingId = 0

function PendingCard({ item }: { item: PendingUpload }) {
  return (
    <li class="bm-media-card bm-media-pending" aria-busy="true">
      <span class="bm-media-thumb" data-loading>
        <img src={item.url} alt="" decoding="async" onLoad={settle} />
        <span class="bm-media-progress" aria-hidden="true" />
      </span>
      <span class="bm-media-name" title={item.name}>
        {item.name}
      </span>
      <span class="bm-media-use">{item.state === 'uploading' ? 'Uploading…' : 'Waiting…'}</span>
    </li>
  )
}

/** The browser's own storage, or null where it is blocked. */
function browserStorage(kind: 'localStorage' | 'sessionStorage' = 'localStorage'): Storage | null {
  try {
    return window[kind]
  } catch {
    return null
  }
}

function Thumb({ image }: { image: UploadedImage }) {
  return (
    <span class="bm-media-thumb" data-loading>
      <img src={previewSrc(image.path)} alt="" loading="lazy" decoding="async" onLoad={settle} onError={settle} />
    </span>
  )
}

const usedLine = (usages: readonly string[]): string => (usages.length === 0 ? 'Not used' : `Used on ${usages.join(', ')}`)

/** What a card or a row needs to draw one image and act on it. */
interface ItemProps {
  image: UploadedImage
  usages: string[]
  /** Saved content uses it, so there is something to replace. What only the open draft uses is changed there. */
  replaceable: boolean
  selected: boolean
  onOpen: () => void
  onSelect: () => void
  onReplace: () => void
  onDelete: () => void
}

function SelectBox({ image, selected, onSelect }: Pick<ItemProps, 'image' | 'selected' | 'onSelect'>) {
  return <input type="checkbox" aria-label={`Select ${image.filename}`} checked={selected} onChange={onSelect} />
}

function MediaCard({ image, usages, replaceable, selected, onOpen, onSelect, onReplace, onDelete }: ItemProps) {
  return (
    <li class={selected ? 'bm-media-card bm-media-card-on' : 'bm-media-card'} data-image={image.filename}>
      <span class="bm-media-check">
        <SelectBox image={image} selected={selected} onSelect={onSelect} />
      </span>
      <button type="button" class="bm-media-open" aria-label={`Details of ${image.filename}`} onClick={onOpen}>
        <Thumb image={image} />
        <span class="bm-media-name" title={image.path}>
          {image.filename}
        </span>
        <span class="bm-media-use" title={usages.join('\n')}>
          {usedLine(usages)}
        </span>
      </button>
      {replaceable && (
        <button
          type="button"
          class="bm-icon-btn bm-media-action"
          aria-label={`Replace ${image.filename} everywhere`}
          title="Replace everywhere"
          onClick={onReplace}
        >
          <Icon name="replace" size={14} />
        </button>
      )}
      {usages.length === 0 && (
        <button
          type="button"
          class="bm-icon-btn bm-danger bm-media-action"
          aria-label={`Delete ${image.filename}`}
          title="Delete image"
          onClick={onDelete}
        >
          <Icon name="trash" size={14} />
        </button>
      )}
    </li>
  )
}

function MediaRow({ image, usages, replaceable, selected, onOpen, onSelect, onReplace, onDelete, sizes, dates }: ItemProps & Columns) {
  return (
    <tr class={selected ? 'bm-tr bm-tr-on' : 'bm-tr'} data-image={image.filename}>
      <td class="bm-td bm-td-check">
        <SelectBox image={image} selected={selected} onSelect={onSelect} />
      </td>
      <td class="bm-td bm-td-thumb">
        {/* The name beside it is the same button, for the keyboard. */}
        <button type="button" class="bm-media-open" tabIndex={-1} aria-hidden="true" onClick={onOpen}>
          <Thumb image={image} />
        </button>
      </td>
      <td class="bm-td bm-td-title">
        <button type="button" class="bm-media-open" aria-label={`Details of ${image.filename}`} onClick={onOpen}>
          <span class="bm-media-name" title={image.path}>
            {image.filename}
          </span>
        </button>
        <span class="bm-row-actions">
          {replaceable && (
            <button type="button" aria-label={`Replace ${image.filename} everywhere`} onClick={onReplace}>
              Replace everywhere
            </button>
          )}
          {usages.length === 0 && (
            <button type="button" class="bm-row-delete" aria-label={`Delete ${image.filename}`} onClick={onDelete}>
              Delete
            </button>
          )}
        </span>
      </td>
      <td class="bm-td bm-td-usage" title={usages.join('\n')}>
        {usages.length === 0 ? <span class="bm-mono-muted">Not used</span> : usages.join(', ')}
      </td>
      {sizes && <td class="bm-td bm-td-size">{image.bytes === undefined ? '—' : formatBytes(image.bytes)}</td>}
      {dates && (
        <td class="bm-td bm-td-time" title={image.updatedAt ? new Date(image.updatedAt).toLocaleString() : undefined}>
          {relativeTime(image.updatedAt) || '—'}
        </td>
      )}
    </tr>
  )
}

/** Columns the store has something to put in: online nobody says when a file changed. */
interface Columns {
  sizes: boolean
  dates: boolean
}

const LAYOUTS: { id: MediaLayout; label: string; icon: 'grid' | 'list' }[] = [
  { id: 'grid', label: 'Grid', icon: 'grid' },
  { id: 'list', label: 'List', icon: 'list' },
]

function LayoutSwitch({ layout, onChange }: { layout: MediaLayout; onChange: (layout: MediaLayout) => void }) {
  return (
    <div class="bm-segmented bm-media-layout" role="radiogroup" aria-label="View">
      {LAYOUTS.map(({ id, label, icon }) => (
        <button key={id} type="button" role="radio" aria-checked={layout === id} onClick={() => onChange(id)}>
          <Icon name={icon} size={14} />
          {label}
        </button>
      ))}
    </div>
  )
}

/**
 * The image library as a full-screen grid or list: what is there, where the content uses it, upload, delete one or
 * several, and replace an image everywhere it is used.
 */
export function MediaView() {
  const { doc, ui, session, edits } = useEditor()
  const [images, setImages] = useState<UploadedImage[] | null>(null)
  const [pending, setPending] = useState<PendingUpload[]>([])
  const busy = pending.length > 0
  const [dragging, setDragging] = useState(false)
  /** The image Delete was pressed on: it goes only once the dialog is confirmed. */
  const [deleting, setDeleting] = useState<UploadedImage | null>(null)
  const [layout, setLayout] = useState<MediaLayout>(() => readMediaLayout(browserStorage()))
  /** The page of the list, and how many images the grid shows: each view has its own place in the library. */
  const [page, setPage] = useState(1)
  const [count, setCount] = useState(GRID_BATCH)
  const grid = useRef<HTMLUListElement>(null)
  const { selected, allOf, toggle, toggleAll, clear } = useSelection()
  const [bulk, setBulk] = useState<MediaDeletePlan | null>(null)
  /** Replace everywhere: the image chosen to go, then the one picked in its place, which waits for the confirmation. */
  const [replacing, setReplacing] = useState<{ image: UploadedImage; with?: string } | null>(null)
  /** The path of the image whose window is open. */
  const [open, setOpen] = useState<string | null>(() => readMediaPlace(browserStorage('sessionStorage'), 'open'))
  const openImage = (path: string | null) => {
    setOpen(path)
    writeMediaPlace(browserStorage('sessionStorage'), 'open', path)
  }
  const [query, setQuery] = useState(() => readMediaPlace(browserStorage('sessionStorage'), 'search') ?? '')
  /** What the search holds by the time an upload has landed. */
  const queryRef = useRef(query)
  queryRef.current = query
  /** Another search starts at its first image, with none ticked: Delete selected never takes one that is out of sight. */
  function search(next: string) {
    setQuery(next)
    writeMediaPlace(browserStorage('sessionStorage'), 'search', next)
    setPage(1)
    setCount(GRID_BATCH)
    clear()
  }
  /** A delete or a replace is running: its dialog shows a spinner and takes no second click. */
  const [working, setWorking] = useState(false)
  /** Enter and leave fire for every child the pointer crosses: count them, so the highlight does not flicker. */
  const depth = useRef(0)
  /** Only a drag that carries files is an upload: text or a link dragged from the page is left alone. */
  const carriesFiles = (event: DragEvent) => [...(event.dataTransfer?.types ?? [])].includes('Files')
  const input = useRef<HTMLInputElement>(null)

  /** Brings the images from `first` to `last`, by their place among the ones listed, on screen in either view. */
  function reveal(first: number, last = first) {
    if (first < 0) return
    setPage(Math.floor(first / LISTING_PAGE_SIZE) + 1)
    setCount((current) => Math.max(current, batchesTo(last, GRID_BATCH)))
  }

  function loadMore() {
    const from = count
    setCount(from + GRID_BATCH)
    // The keyboard goes on with the first image that was added, not below the last.
    requestAnimationFrame(() => grid.current?.children[from]?.querySelector<HTMLElement>('.bm-media-open')?.focus({ preventScroll: true }))
  }

  async function refresh(): Promise<UploadedImage[] | undefined> {
    const result = await getImages(true)
    if (result.ok) {
      setImages(result.value.images)
      // What the image fields offer, with the alt texts they bring along.
      doc.images.value = result.value.images
      return result.value.images
    }
    ui.toasts.error('Could not load the image library.', { key: 'media-load', lines: [result.message] })
    // The toast says why. The grid stops loading and still offers the upload slot.
    setImages((current) => current ?? [])
    return undefined
  }

  useEffect(() => {
    void refresh()
    // The search is kept across a reload, not for the next visit: leaving the screen ends it.
    return () => writeMediaPlace(browserStorage('sessionStorage'), 'search', null)
  }, [])

  /** What is listed: the images the search finds, or the whole library. */
  const found = filterImages(images ?? [], query, open)
  // The window goes through what is listed, and closes on an image that is there behind it.
  const at = open === null ? -1 : found.findIndex((image) => image.path === open)
  useEffect(() => reveal(at), [at])

  // Blob URLs of uploads still in flight when the view closes.
  const pendingRef = useRef(pending)
  pendingRef.current = pending
  useEffect(
    () => () => {
      for (const item of pendingRef.current) URL.revokeObjectURL(item.url)
    },
    [],
  )

  function settlePending(id: number) {
    setPending((current) => {
      const item = current.find((entry) => entry.id === id)
      if (item) URL.revokeObjectURL(item.url)
      return current.filter((entry) => entry.id !== id)
    })
  }

  async function upload(files: FileList | null | undefined) {
    const list = [...(files ?? [])].filter((file) => file.type.startsWith('image/'))
    if (list.length === 0) return
    // The new images may be none of what the search finds, and they are what there is to see now.
    if (query !== '') search('')
    const queued = list.map((file) => ({
      file,
      item: { id: nextPendingId++, name: file.name, url: URL.createObjectURL(file), state: 'queued' as const },
    }))
    setPending((current) => [...current, ...queued.map(({ item }) => item)])
    const failed: string[] = []
    const added = new Set<string>()
    // One at a time: each upload is a write to the repo, and the cards fill in in order.
    for (const { file, item } of queued) {
      setPending((current) => current.map((entry) => (entry.id === item.id ? { ...entry, state: 'uploading' } : entry)))
      const result = await uploadFile(file)
      if ('error' in result) failed.push(`${file.name}: ${result.error}`)
      else {
        const image = result.image
        added.add(image.path)
        doc.addImage(image)
        // Land the real card now, in sorted place; the refresh below fills in its usages.
        setImages((current) =>
          [...(current ?? []).filter((entry) => entry.path !== image.path), image].sort((a, b) => a.filename.localeCompare(b.filename)),
        )
      }
      settlePending(item.id)
    }
    if (failed.length > 0)
      ui.toasts.error(failed.length === 1 ? 'An upload failed.' : `${failed.length} uploads failed.`, { lines: failed })
    // The library is in order of name, so what was added may belong beyond what is shown.
    const places = ((await refresh()) ?? []).flatMap((image, index) => (added.has(image.path) ? [index] : []))
    if (queryRef.current === '') reveal(places[0] ?? -1, places.at(-1))
  }

  const drafts = { page: doc.page.value, site: doc.site.value }
  const labels = doc.catalog.value?.sectionLabels ?? {}
  const usagesOf = (image: UploadedImage) => mediaUsages(image, drafts, labels)

  /** Deletes the images one by one: each is a write of its own, and one that is refused does not stop the others. */
  async function remove(list: readonly UploadedImage[]) {
    if (working) return
    setWorking(true)
    const failed: string[] = []
    for (const image of list) {
      const message = await deleteFile(image)
      if (message) failed.push(list.length === 1 ? message : `${image.filename}: ${message}`)
      else doc.dropImage(image)
    }
    await refresh()
    setWorking(false)
    setDeleting(null)
    setBulk(null)
    clear()
    if (failed.length > 0)
      ui.toasts.error(list.length === 1 ? 'Could not delete the image.' : `Could not delete ${failed.length} of ${list.length} images.`, {
        lines: failed,
      })
  }

  const locales = doc.catalog.value?.locales
  const codes = locales && locales.list.length > 1 ? locales.list : null
  /** The places Replace everywhere would leave without an alt text. An image just uploaded in the picker has none yet. */
  const undescribedBy = (from: UploadedImage, to: string) => {
    const next = images?.find((image) => image.path === to)
    return undescribedUses(from.uses ?? [], libraryTexts(from, codes), next ? libraryTexts(next, codes) : {}).length
  }

  /** In pull request mode the change waits in a pull request, so nothing the editor shows has moved yet. */
  const pullRequests = doc.catalog.value?.separateDrafts === true

  async function replace(from: UploadedImage, to: string) {
    if (working) return
    setWorking(true)
    // The write makes the dev server reload the page: held until it is done, and skipped while edits are unsaved.
    await session.writeLists(async () => {
      const result = await replaceImageEverywhere(from.path, to)
      setWorking(false)
      setReplacing(null)
      if (!result.ok) {
        ui.toasts.error('Could not replace the image.', { lines: [result.message] })
        return
      }
      const count = result.value.files.length
      const where = `${count} ${count === 1 ? 'file' : 'files'}`
      if (pullRequests) ui.toasts.info(`The new image is in a pull request, in ${where}.`, { lines: ['Merge it to publish the change.'] })
      else {
        edits.followReplacedImage(from.path, to)
        ui.toasts.info(`Replaced ${from.filename} in ${where}.`)
      }
      const stale = result.value.staleAlts
      if (stale.length > 0)
        ui.toasts.warning(`${stale.length === 1 ? 'One place needs' : `${stale.length} places need`} a new alt text.`, {
          lines: ['It still describes the old image, and cannot be left empty there:', ...stale],
        })
      await refresh()
    })
  }

  const paths = found.map((image) => image.path)
  // A file deleted elsewhere can still be ticked: only what is listed counts, on any page.
  const chosen = paths.filter((path) => selected.has(path))
  const current = paginate(found, page)
  const shown = layout === 'list' ? current.rows : found.slice(0, count)
  /** What Select all ticks. Never more than can be seen, as the next step may be Delete. */
  const shownPaths = shown.map((image) => image.path)
  const columns: Columns = {
    sizes: (images ?? []).some((image) => image.bytes !== undefined),
    dates: (images ?? []).some((image) => image.updatedAt !== undefined),
  }
  const itemProps = (image: UploadedImage): ItemProps => ({
    image,
    usages: usagesOf(image),
    replaceable: (image.usages ?? []).length > 0,
    selected: selected.has(image.path),
    onOpen: () => openImage(image.path),
    onSelect: () => toggle(image.path),
    onReplace: () => setReplacing({ image }),
    onDelete: () => setDeleting(image),
  })
  const closeDialogs = () => {
    if (working) return
    setDeleting(null)
    setBulk(null)
    setReplacing(null)
  }

  const detailed = found[at]

  return (
    <div
      class={dragging ? 'bm-listing bm-media bm-media-dropping' : 'bm-listing bm-media'}
      onDragEnter={(event) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        depth.current += 1
        setDragging(true)
      }}
      onDragOver={(event) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={(event) => {
        if (!carriesFiles(event)) return
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setDragging(false)
      }}
      onDrop={(event) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        depth.current = 0
        setDragging(false)
        if (!busy) void upload(event.dataTransfer?.files)
      }}
    >
      <header class="bm-listing-head">
        <div class="bm-listing-heading">
          <div class="bm-listing-title-row">
            <h1 class="bm-screen-title">Media</h1>
            <button type="button" class="bm-primary bm-listing-new" disabled={busy} onClick={() => input.current?.click()}>
              <Icon name="upload" size={16} />
              Upload
            </button>
            <input
              ref={input}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(event) => {
                void upload(event.currentTarget.files)
                event.currentTarget.value = ''
              }}
            />
          </div>
          <p class="bm-screen-file">{folderOf(images ?? [])}</p>
        </div>
        <p class="bm-listing-hint">
          <Icon name="image" size={14} />
          Drag images anywhere here to upload them.
        </p>
      </header>
      {dragging && (
        <div class="bm-media-drop-note" aria-hidden="true">
          <span>
            <Icon name="upload" size={20} />
            Drop to upload
          </span>
        </div>
      )}
      {images !== null && images.length > 0 && (
        <div class="bm-listing-toolbar">
          {chosen.length > 0 ? (
            <div class="bm-bulk" role="region" aria-label="Selection">
              <span>{chosen.length} selected</span>
              <button type="button" class="bm-bulk-clear" onClick={clear}>
                Clear
              </button>
              <button type="button" class="bm-bulk-delete" onClick={() => setBulk(mediaDeletePlan(found, selected, usagesOf))}>
                <Icon name="trash" size={14} />
                Delete selected
              </button>
            </div>
          ) : (
            <label class="bm-checkbox bm-media-all">
              <input type="checkbox" checked={allOf(shownPaths)} disabled={shown.length === 0} onChange={() => toggleAll(shownPaths)} />
              {shown.length === images.length || shown.length === 0 ? 'Select all' : `Select the ${shown.length} shown`}
            </label>
          )}
          <div class="bm-media-tools">
            <SearchField label="Search images" value={query} onSearch={search} />
            <LayoutSwitch
              layout={layout}
              onChange={(next) => {
                setLayout(next)
                writeMediaLayout(browserStorage(), next)
              }}
            />
          </div>
        </div>
      )}
      {images === null ? (
        <MediaSkeleton />
      ) : images.length === 0 && pending.length === 0 ? (
        <p class="bm-note">No images yet. Drag some here, or use Upload.</p>
      ) : found.length === 0 && pending.length === 0 ? (
        <p class="bm-note" role="status">
          Nothing matches “{query}”.
        </p>
      ) : layout === 'list' ? (
        <>
          {pending.length > 0 && (
            <ul class="bm-media-grid">
              {pending.map((item) => (
                <PendingCard key={item.id} item={item} />
              ))}
            </ul>
          )}
          <div class="bm-table-wrap">
            <table class="bm-table bm-table-media" aria-label="Images">
              <colgroup>
                <col class="bm-col-check" />
                <col class="bm-col-thumb" />
                <col />
                <col />
                {columns.sizes && <col class="bm-col-size" />}
                {columns.dates && <col class="bm-col-time" />}
              </colgroup>
              <thead>
                <tr class="bm-tr bm-thead">
                  <th scope="col" class="bm-td bm-td-check">
                    <input
                      type="checkbox"
                      aria-label="Select every image on this page"
                      checked={allOf(shownPaths)}
                      onChange={() => toggleAll(shownPaths)}
                    />
                  </th>
                  <th scope="col" class="bm-td">
                    <span class="bm-visually-hidden">Preview</span>
                  </th>
                  {['Name', 'Used on', ...(columns.sizes ? ['Size'] : []), ...(columns.dates ? ['Changed'] : [])].map((name) => (
                    <th key={name} scope="col" class="bm-td">
                      <span class="bm-th">{name}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((image) => (
                  <MediaRow key={image.path} {...itemProps(image)} {...columns} />
                ))}
              </tbody>
            </table>
          </div>
          <footer class="bm-pager">
            <span>
              {current.range} {paths.length === 1 ? 'image' : 'images'}
            </span>
            <Pager page={current.page} pages={current.pages} onPage={setPage} />
          </footer>
        </>
      ) : (
        <>
          <ul class={chosen.length > 0 ? 'bm-media-grid bm-media-selecting' : 'bm-media-grid'} ref={grid}>
            {shown.map((image) => (
              <MediaCard key={image.path} {...itemProps(image)} />
            ))}
            {pending.map((item) => (
              <PendingCard key={item.id} item={item} />
            ))}
          </ul>
          <LoadMore left={paths.length - shown.length} onMore={loadMore} />
        </>
      )}
      {detailed && (
        <MediaDetails
          image={detailed}
          usages={usagesOf(detailed)}
          position={at + 1}
          total={paths.length}
          covered={deleting !== null || replacing !== null}
          onStep={(by) => openImage(paths[(at + by + paths.length) % paths.length] ?? null)}
          onOpen={(path) => {
            openImage(null)
            // Back to the page first: the view is kept across a reload, and the document should open on the page.
            ui.openView('canvas')
            if (new URL(path, location.href).pathname !== location.pathname) session.requestLeave(path)
          }}
          onSaved={refresh}
          onReplace={(detailed.usages ?? []).length > 0 ? () => setReplacing({ image: detailed }) : undefined}
          onDelete={usagesOf(detailed).length === 0 ? () => setDeleting(detailed) : undefined}
          onClose={() => openImage(null)}
        />
      )}
      {replacing && replacing.with === undefined && (
        <ImagePickerModal
          title={`Replace ${replacing.image.filename}`}
          src=""
          images={doc.images.value.filter((image) => image.path !== replacing.image.path)}
          onPick={(path) => setReplacing({ image: replacing.image, with: path })}
          onUploaded={doc.addImage}
          // Picking closes the picker too, after the choice is made: only a close without one gives up.
          onClose={() => setReplacing((current) => (current?.with === undefined ? null : current))}
        />
      )}
      {(deleting || bulk || replacing?.with !== undefined) && (
        <div
          class="bm-media-asking"
          onKeyDown={(event) => {
            if (event.key === 'Escape') closeDialogs()
          }}
        >
          <ScrollLock />
          {deleting && (
            <ConfirmDialog
              label="Delete image"
              tone="danger"
              icon="trash"
              danger
              body={
                <>
                  Delete <strong>{deleting.filename}</strong>?
                </>
              }
              note="The file is removed now, not on the next save. Nothing uses it."
              confirmLabel="Delete"
              busy={working}
              onConfirm={() => void remove([deleting])}
              onCancel={closeDialogs}
            />
          )}
          {bulk && <BulkDeleteDialog plan={bulk} busy={working} onDelete={() => void remove(bulk.delete)} onClose={closeDialogs} />}
          {replacing?.with !== undefined && (
            <ReplaceDialog
              image={replacing.image}
              to={replacing.with}
              undescribed={undescribedBy(replacing.image, replacing.with)}
              pullRequests={pullRequests}
              busy={working}
              onReplace={() => void replace(replacing.image, replacing.with ?? '')}
              onClose={closeDialogs}
            />
          )}
        </div>
      )}
    </div>
  )
}

/** One question for the whole selection. Images in use are never deleted: it says which they are, and where. */
function BulkDeleteDialog({
  plan,
  busy,
  onDelete,
  onClose,
}: {
  plan: MediaDeletePlan
  busy: boolean
  onDelete: () => void
  onClose: () => void
}) {
  const kept = plan.keep.length > 0 && (
    <ul class="bm-term-uses">
      {plan.keep.map(({ image, usages }) => (
        <li key={image.path}>
          {image.filename} <span class="bm-mono-muted">{usages.join(', ')}</span>
        </li>
      ))}
    </ul>
  )
  if (plan.delete.length === 0)
    return (
      <NoticeDialog
        label="Nothing to delete"
        tone="warn"
        icon="alert"
        body="Every selected image is used:"
        extra={kept}
        note="Replace an image everywhere first, then delete it."
        onClose={onClose}
      />
    )
  const count = plan.delete.length
  return (
    <ConfirmDialog
      label={count === 1 ? 'Delete image' : `Delete ${count} images`}
      tone="danger"
      icon="trash"
      danger
      body={<>Delete {plan.delete.map((image) => image.filename).join(', ')}?</>}
      note={`${keptImagesLine(plan)} The ${count === 1 ? 'file is' : 'files are'} removed now, not on the next save.`.trim()}
      confirmLabel={busy ? 'Deleting…' : 'Delete'}
      busy={busy}
      onConfirm={onDelete}
      onCancel={onClose}
    />
  )
}

function ReplaceDialog({
  image,
  to,
  undescribed,
  pullRequests,
  busy,
  onReplace,
  onClose,
}: {
  image: UploadedImage
  to: string
  /** How many places lose the library's words about the old image, as it has none for the new one. */
  undescribed: number
  pullRequests: boolean
  busy: boolean
  onReplace: () => void
  onClose: () => void
}) {
  const usages = image.usages ?? []
  return (
    <ConfirmDialog
      label="Replace everywhere"
      tone="neutral"
      icon="replace"
      wide
      body={
        <>
          Show <strong>{to.split('/').pop()}</strong> in every place that uses <strong>{image.filename}</strong>?
        </>
      }
      extra={
        <div class="bm-media-replace">
          <div class="bm-media-swap" aria-hidden="true">
            <img src={previewSrc(image.path)} alt="" />
            <Icon name="chevron-right" size={16} />
            <img src={previewSrc(to)} alt="" />
          </div>
          <ul class="bm-term-uses" aria-label="Used on">
            {/* One image can be used twice in the same words, such as in two places of a section. */}
            {usages.map((usage, index) => (
              <li key={index}>{usage}</li>
            ))}
          </ul>
        </div>
      }
      note={[
        pullRequests
          ? 'Opens one pull request. Pages that are only in another open pull request are not changed.'
          : 'Saved now, not on the next save.',
        ...(undescribed > 0
          ? [
              `The library has no alt text for the new image, so ${undescribed === 1 ? 'one place loses' : `${undescribed} places lose`} the old image's.`,
              "Write one in the new image's window to fill it in there.",
            ]
          : []),
        'Alt texts written for a place stay, so check that they fit the new image. The old file stays in the library.',
      ].join(' ')}
      confirmLabel={busy ? 'Replacing…' : 'Replace'}
      busy={busy}
      onConfirm={onReplace}
      onCancel={onClose}
    />
  )
}
