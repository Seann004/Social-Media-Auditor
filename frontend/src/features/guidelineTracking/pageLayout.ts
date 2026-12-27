// Where each page of a document sits in a scrolling pane. A "place" is the page (from 0) plus how far down it,
// so it means the same at any zoom: 1.5 is halfway down page 2.

/** The space around and between pages on screen, in pixels. */
export const GAP = 12
/** The line on screen where the reader is looking, as a fraction of the pane's height: matching text meets here. */
export const READING_LINE = 0.3

export interface PageSize {
  width: number
  height: number
}

export interface PageBox extends PageSize {
  top: number
}

export interface Layout {
  pages: readonly PageBox[]
  height: number
}

/** The last bit of a page: a place at exactly 1.0 would belong to the next one. */
const PAGE_END = 0.9999

export function layoutPages(sizes: readonly PageSize[], width: number, gap: number): Layout {
  let top = gap
  const pages = sizes.map((size) => {
    const box = { top, width, height: (width * size.height) / size.width }
    top += box.height + gap
    return box
  })
  return { pages, height: top }
}

/** Of `count` things in order, the last whose start is at or above `y`, or the first when none is. */
export function lastStartingBy(count: number, startOf: (index: number) => number, y: number): number {
  let low = 0
  let high = count - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (startOf(middle) <= y) low = middle
    else high = middle - 1
  }
  return low
}

/** The last page that starts at or above `y`. */
const pageAt = (layout: Layout, y: number): number => lastStartingBy(layout.pages.length, (i) => layout.pages[i].top, y)

export function placeAt(layout: Layout, y: number): number {
  if (layout.pages.length === 0) return 0
  const index = pageAt(layout, y)
  const page = layout.pages[index]
  return index + Math.min(PAGE_END, Math.max(0, (y - page.top) / page.height))
}

export function yOf(layout: Layout, place: number): number {
  const { pages } = layout
  if (pages.length === 0) return 0
  if (place >= pages.length) return pages[pages.length - 1].top + pages[pages.length - 1].height
  const index = Math.max(0, Math.floor(place))
  return pages[index].top + Math.max(0, place - index) * pages[index].height
}

/** The pages to draw: those on screen and one on each side, ready for the next scroll. */
export function pagesInView(layout: Layout, scrollTop: number, viewHeight: number): { first: number; last: number } {
  if (layout.pages.length === 0) return { first: 0, last: -1 }
  return {
    first: Math.max(0, pageAt(layout, scrollTop) - 1),
    last: Math.min(layout.pages.length - 1, pageAt(layout, scrollTop + viewHeight) + 1),
  }
}
