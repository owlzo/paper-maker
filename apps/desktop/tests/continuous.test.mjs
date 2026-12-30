import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  currentPage, layoutPages, pageTop, positionAt, restorePosition, scrollAtProgress, visibleRange,
} from '../src/continuous.ts'

const area = { width: 800, height: 600 }
const portrait = { width: 600, height: 900 }
const landscape = { width: 1600, height: 600 }
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} ≈ ${expected}`)

test('editor progress spans the scrollable distance, including short and hidden proofs', () => {
  const layout = layoutPages(Array(5).fill(portrait), area, 1, false)
  near(scrollAtProgress(layout, -0.1), 0)
  near(scrollAtProgress(layout, 0.5), (layout.height - area.height) / 2)
  near(scrollAtProgress(layout, 1.1), layout.height - area.height)
  near(scrollAtProgress(layoutPages([landscape], area, 1, false), 1), 0)
  near(scrollAtProgress(layoutPages([], area, 1, false), 1), 0)
})

test('a new proof preserves page and relative position, falling back to the last remaining page', () => {
  const previous = layoutPages(Array(8).fill(portrait), area, 1.3, false)
  const position = positionAt(previous, pageTop(previous, 5) + 123)
  const next = layoutPages(Array(7).fill(portrait), { width: 420, height: 560 }, 1.3, false)
  const restored = positionAt(next, restorePosition(next, position))
  assert.equal(restored.page, 5)
  near(restored.fraction, position.fraction)
  const shorter = layoutPages(Array(2).fill(portrait), area, 1.3, false)
  assert.equal(currentPage(shorter, restorePosition(shorter, position)), 2)
})

test('scrolling through a page break changes the active page in both directions', () => {
  const layout = layoutPages(Array(5).fill(portrait), area, 1, false)
  const [first, second] = layout.pages
  near(first.height, 1200)
  near(second.top - first.height, 12)
  // Both pages are visible throughout the transition. The center picks the active one.
  const before = first.height - area.height / 2 - 40
  const after = second.top - area.height / 2 + 40
  assert.deepEqual([before, after, before].map(y => currentPage(layout, y)), [1, 2, 1])
  assert.deepEqual(visibleRange(layout, before), { first: 1, last: 3 })
  assert.deepEqual(visibleRange(layout, after), { first: 1, last: 3 })
})

test('jumping around 86 pages mounts only the viewport and its neighbors', () => {
  const layout = layoutPages(Array(86).fill(portrait), area, 1, false)
  for (const number of [1, 44, 86, 85, 2, 1]) {
    const y = pageTop(layout, number)
    assert.equal(currentPage(layout, y), number)
    assert.deepEqual(visibleRange(layout, y), {
      first: Math.max(1, number - 1), last: Math.min(86, number + 1),
    })
  }
  const end = layout.height - layout.viewport
  assert.equal(currentPage(layout, end), 86)
  assert.deepEqual(visibleRange(layout, end), { first: 85, last: 86 })
})

test('whole-page fit respects different aspect ratios and centers short end pages', () => {
  const layout = layoutPages([landscape, portrait, landscape], area, 1, true)
  const [first, middle, last] = layout.pages
  near(first.width, 800)
  near(first.height, 300)
  near(middle.width, 400)
  near(middle.height, 600)
  near(first.top, 150)
  near(layout.height - last.top - last.height, 150)
  for (const page of layout.pages) {
    const y = pageTop(layout, page.number)
    near(y + area.height / 2, page.top + page.height / 2)
    assert.equal(currentPage(layout, y), page.number)
  }
})

test('minimum zoom covers every visible page and maximum zoom preserves the reading point', () => {
  const small = layoutPages(Array(9).fill(landscape), area, 0.5, true)
  const top = pageTop(small, 5)
  // Five short pages intersect the viewport, with one preloaded on each side.
  assert.deepEqual(visibleRange(small, top), { first: 2, last: 8 })
  const large = layoutPages([portrait, ...Array(8).fill(landscape)], area, 3, true)
  const jump = restorePosition(large, positionAt(small, top))
  near(jump, large.pages[4].top)
  const offset = restorePosition(large, positionAt(small, top + 30))
  near(offset + large.viewport / 2, large.pages[4].top + large.pages[4].height * 0.7)
  assert.equal(currentPage(large, offset), 5)
})

test('single-page and hidden views never reference adjacent documents', () => {
  const single = layoutPages([landscape], area, 1, false)
  assert.deepEqual(visibleRange(single, 0), { first: 1, last: 1 })
  near(single.height, area.height)
  const hidden = layoutPages([portrait], { width: 0, height: 0 }, 1, false)
  assert.deepEqual(visibleRange(hidden, 0), { first: 0, last: 0 })
  assert.equal(currentPage(hidden, 0), 0)
})
