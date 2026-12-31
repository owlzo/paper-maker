import type { ParsedBlock } from './mineru.ts'

const comparable = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const sectionHeading = /^(?:\d+(?:\.\d+)*[.\s]|[ivxl]+[. ]|abstract\b|introduction\b|background\b|methods?\b|related work\b|results?\b|references\b|conclusion\b|摘要|引言|导言|参考文献)/i

// MinerU sometimes assigns level 1 to every section. Treat only the paper
// title as h1, retaining the actual headings and original Markdown on disk.
export function paperTitleId(blocks: ParsedBlock[], title: string): string {
  const paper = comparable(title)
  for (const block of blocks.slice(0, 12)) {
    if (block.page > 1) break
    if (block.kind !== 'text' && block.kind !== 'heading') continue
    const text = block.markdown.replace(/^#+\s*/, '').trim()
    if (paper && comparable(text) === paper) return block.id
    if (block.kind === 'heading') {
      return block.level === 1 && !sectionHeading.test(text) ? block.id : ''
    }
  }
  return ''
}

export function pageIndex(blocks: ParsedBlock[]) {
  const pages = new Map<number, ParsedBlock[]>()
  for (const block of blocks) {
    if (!block.page) continue
    let page = pages.get(block.page)
    if (!page) pages.set(block.page, page = [])
    page.push(block)
  }
  return pages
}

// Overlapping labels/figure regions can both contain the pointer.
export function hitBlock(blocks: ParsedBlock[], x: number, y: number) {
  let hit: ParsedBlock | undefined
  let area = Infinity
  for (const block of blocks) {
    if (!block.bbox) continue
    const [l,t,r,b] = block.bbox
    if (x < l || x > r || y < t || y > b) continue
    const size = (r - l) * (b - t)
    if (size < area) { hit = block; area = size }
  }
  return hit
}

export function blockRect(block: ParsedBlock) {
  if (!block.bbox) return
  const [l,t,r,b] = block.bbox
  return { left: l * 100 + '%', top: t * 100 + '%', width: (r-l) * 100 + '%', height: (b-t) * 100 + '%' }
}
