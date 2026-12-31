// Map a ProseMirror selection onto the block/segment/character coordinates
// used by the instant preview, so the right-hand pane can highlight the same
// words with the CSS Custom Highlight API. Pure DOM-free logic is exported for
// unit tests; the caller supplies the preview root element.
export interface PreviewSelection {
  block: number
  seg?: number
  start?: number
  end?: number
  text?: string
}

export interface DraftNodeLike {
  type?: string | { name?: string }
  attrs?: Record<string, any>
  text?: string
  content?: any
  childCount?: number
  child?: (index: number) => DraftNodeLike
  typeName?: string
  nodeSize?: number
}

// Accepts both JSONContent and a live ProseMirror Node. ProseMirror nodes use
// `type.name` and `child(i)` rather than `type` and `content` arrays.
function nodeType(node: DraftNodeLike) {
  if (typeof node.typeName === 'string') return node.typeName
  if (typeof node.type === 'string') return node.type
  return typeof node.type === 'object' && node.type && typeof node.type.name === 'string' ? node.type.name : ''
}
function childrenOf(node: DraftNodeLike): DraftNodeLike[] {
  if (node.childCount != null && typeof node.child === 'function') {
    const list: DraftNodeLike[] = []
    for (let i = 0; i < node.childCount; i++) list.push(node.child(i))
    return list
  }
  return node.content ?? []
}
function textOf(node: DraftNodeLike) {
  return typeof node.text === 'string' ? node.text : ''
}
function isAtomic(node: DraftNodeLike) {
  const type = nodeType(node)
  return type === 'citation' || type === 'crossReference' ||
    type === 'equation' || type === 'inlineEquation' || type === 'figure' || type === 'dataTable'
}

// Produce one selection range per top-level block. Character offsets are in
// ProseMirror positions relative to the inline content (including atom node
// sizes), so atom nodes and hard breaks mark whole segments. The caller
// resolves these against [data-block]/[data-seg].
export function mapSelection(doc: DraftNodeLike, from: number, to: number): PreviewSelection[] {
  if (from === to) return []
  const blocks = childrenOf(doc)
  const result: PreviewSelection[] = []
  let pos = 0
  for (let block = 0; block < blocks.length; block++) {
    const node = blocks[block]
    if (isAtomic(node)) {
      // A block atom is a single leaf position.
      if (from < pos + 1 && to > pos) result.push({ block, seg: 0 })
      pos += 1
      continue
    }
    const contentStart = pos + 1
    const contentEnd = contentStart + contentSizeOf(node)
    const blockEnd = contentEnd + 1
    if (to <= contentStart || from >= blockEnd) { pos = blockEnd; continue }
    const children = childrenOf(node)
    if (!children.length) {
      // Empty paragraph: the caret/selection sits between the two boundaries.
      if (from <= contentStart && to >= contentEnd) result.push({ block })
      pos = blockEnd
      continue
    }
    let seg = 0
    let offset = contentStart
    for (const child of children) {
      const size = nodeSize(child)
      if (to <= offset || from >= offset + size) { offset += size; seg++; continue }
      const start = Math.max(0, from - offset)
      const end = Math.min(size, to - offset)
      if (isAtomic(child) || nodeType(child) === 'hardBreak') result.push({ block, seg })
      else result.push({ block, seg, start, end })
      offset += size
      seg++
    }
    pos = blockEnd
  }
  return result
}

function contentSizeOf(node: DraftNodeLike): number {
  if (typeof node.nodeSize === 'number') return Math.max(0, node.nodeSize - 2)
  let size = 0
  for (const child of childrenOf(node)) size += nodeSize(child)
  return size
}

export function nodeSize(node: DraftNodeLike): number {
  if (typeof node.nodeSize === 'number') return node.nodeSize
  if (nodeType(node) === 'text') return textOf(node).length
  if (isAtomic(node) || nodeType(node) === 'hardBreak') return 1
  return contentSizeOf(node) + 2
}

// Build ranges inside the preview root. Returns [] when the API is missing.
export function previewRanges(root: ParentNode, selection: PreviewSelection[] | undefined, doc: (ctx: Document) => Document = (c) => c): Range[] {
  const ranges: Range[] = []
  if (!selection?.length) return ranges
  const owner = (root as Node).ownerDocument ?? (root as Document)
  for (const item of selection) {
    const block = root.querySelector('.flow [data-block="' + item.block + '"]')
    if (!block) continue
    if (item.seg != null) {
      const seg = block.querySelector('[data-seg="' + item.seg + '"]')
      if (!seg) continue
      if (item.start == null || item.end == null) {
        const range = owner.createRange()
        range.selectNodeContents(seg)
        ranges.push(range)
      } else {
        const range = textRange(owner, seg, item.start, item.end)
        if (range) ranges.push(range)
      }
    } else if (item.text) {
      const needle = item.text.slice(0, 60)
      const walker = owner.createTreeWalker(block, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const data = (n as Text).data
        const at = data.indexOf(needle)
        if (at >= 0) {
          const range = owner.createRange()
          range.setStart(n as Text, at)
          range.setEnd(n as Text, at + needle.length)
          ranges.push(range)
          break
        }
      }
    } else {
      const range = owner.createRange()
      range.selectNodeContents(block)
      ranges.push(range)
    }
  }
  return ranges
}

function textRange(owner: Document, el: Element, start: number, end: number): Range | undefined {
  const walker = owner.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let offset = 0
  let range: Range | undefined
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as Text
    const length = node.data.length
    const a = Math.max(start, offset) - offset
    const b = Math.min(end, offset + length) - offset
    if (a < b) {
      if (!range) { range = owner.createRange(); range.setStart(node, a) }
      range.setEnd(node, b)
    }
    offset += length
  }
  return range
}
