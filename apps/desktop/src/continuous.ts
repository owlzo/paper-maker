export type Size = { width: number; height: number }
export type PageBox = Size & { number: number; top: number }
export type Layout = Size & { pages: PageBox[]; viewport: number; viewportWidth: number }
export type ReadingPosition = { page: number; fraction?: number }

const gap = 12

// Reserve space for the whole document, but only mount pages near the viewport.
export function layoutPages(sizes: Size[], area: Size, zoom: number, fitPage: boolean): Layout {
  const viewport = area.height
  const layout: Layout = { pages: [], width: area.width, height: 0, viewport, viewportWidth: area.width }
  if (!area.width || !viewport || !sizes.length) return layout
  for (const size of sizes) {
    const fitWidth = area.width / size.width
    const scale = zoom * (fitPage ? Math.min(fitWidth, viewport / size.height) : fitWidth)
    const width = size.width * scale
    const height = size.height * scale
    const top = layout.pages.length ? layout.height + gap : Math.max(0, (viewport - height) / 2)
    layout.pages.push({ number: layout.pages.length + 1, top, width, height })
    layout.width = Math.max(layout.width, width)
    layout.height = top + height
  }
  layout.height += Math.max(0, (viewport - layout.pages.at(-1)!.height) / 2)
  return layout
}

function pageAt(layout: Layout, y: number): number {
  const pages = layout.pages
  if (!pages.length) return 0
  let lo = 0
  let hi = pages.length - 1
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (y < pages[mid + 1].top - gap / 2) hi = mid
    else lo = mid + 1
  }
  return lo + 1
}

export function currentPage(layout: Layout, scrollTop: number): number {
  return pageAt(layout, scrollTop + layout.viewport / 2)
}

export function scrollAtProgress(layout: Layout, progress: number): number {
  const ratio = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0
  return Math.max(0, layout.height - layout.viewport) * ratio
}

export function pageTop(layout: Layout, pageNumber: number): number {
  const page = layout.pages[Math.min(layout.pages.length, Math.max(1, pageNumber)) - 1]
  return page ? Math.max(0, page.top - Math.max(0, (layout.viewport - page.height) / 2)) : 0
}

export function visibleRange(layout: Layout, scrollTop: number) {
  if (!layout.pages.length) return { first: 0, last: 0 }
  return {
    first: Math.max(1, pageAt(layout, scrollTop) - 1),
    last: Math.min(layout.pages.length, pageAt(layout, scrollTop + layout.viewport) + 1),
  }
}

// Keep the same text near the center when zooming, resizing or measuring new pages.
// A page reached by an explicit jump stays aligned to its top edge.
export function positionAt(layout: Layout, scrollTop: number): ReadingPosition {
  const page = currentPage(layout, scrollTop)
  const box = layout.pages[page - 1]
  if (!box || Math.abs(scrollTop - pageTop(layout, page)) < 1) return { page }
  const fraction = (scrollTop + layout.viewport / 2 - box.top) / box.height
  return { page, fraction: Math.max(0, Math.min(1, fraction)) }
}

export function restorePosition(layout: Layout, position: ReadingPosition) {
  const box = layout.pages[position.page - 1]
  if (!box || position.fraction == null) return pageTop(layout, position.page)
  const top = box.top + box.height * position.fraction - layout.viewport / 2
  return Math.max(0, Math.min(layout.height - layout.viewport, top))
}
