import { pagerNumbers } from '../../shell.js'

/** The page buttons under a list: nothing for one page, and gaps where there are more than fit. */
export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  if (pages <= 1) return null
  return (
    <span class="bm-pager-pages">
      <button type="button" aria-label="Previous page" disabled={page === 1} onClick={() => onPage(page - 1)}>
        ‹
      </button>
      {pagerNumbers(page, pages).map((number, index) =>
        number === null ? (
          <span key={`gap-${index}`} class="bm-pager-gap" aria-hidden="true">
            …
          </span>
        ) : (
          <button
            key={number}
            type="button"
            class={number === page ? 'bm-pager-on' : undefined}
            aria-current={number === page ? 'page' : undefined}
            onClick={() => onPage(number)}
          >
            {number}
          </button>
        ),
      )}
      <button type="button" aria-label="Next page" disabled={page === pages} onClick={() => onPage(page + 1)}>
        ›
      </button>
    </span>
  )
}

/** Under a grid that shows its first images only: adds the next ones, and says how many are left. Nothing when all are there. */
export function LoadMore({ left, onMore }: { left: number; onMore: () => void }) {
  if (left <= 0) return null
  return (
    <button type="button" class="bm-load-more" onClick={onMore}>
      Load more <span>({left} left)</span>
    </button>
  )
}
