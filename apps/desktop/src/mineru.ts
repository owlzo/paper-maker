import { unzipSync } from 'fflate'

export type BlockKind = 'heading' | 'text' | 'equation' | 'table' | 'image' | 'list'
export type ParseSource = 'mineru-cloud' | 'mineru-local' | 'mineru-zip' | 'markdown'

export interface ParsedBlock {
  id: string
  kind: BlockKind
  level?: number
  page: number
  /** Fraction of the source page, top-left origin. Older caches may only have page numbers. */
  bbox?: [number, number, number, number]
  footnote?: boolean
  sectionId: string
  section: string
  markdown: string
  caption?: string
  imageName?: string
  tableRows?: string[][]
}

export interface ParsedImageAsset {
  name: string
  mime: string
  bytes: Uint8Array
}

export interface ParsedDocument {
  version: 1
  source: ParseSource
  parsedAt: number
  pageCount: number
  markdown: string
  blocks: ParsedBlock[]
}

export interface ParsedSection {
  id: string
  title: string
  level: number
  page: number
  blockIds: string[]
}

export interface ContextChunk {
  docId: string
  docTitle: string
  blockId: string
  page: number
  section: string
  markdown: string
}

const MAX_ZIP_FILES = 300
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024
const MAX_IMAGE_COUNT = 80
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const IMAGE_MIMES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

function safePath(path: string): boolean {
  const norm = path.replaceAll('\\', '/')
  return !!norm && !norm.startsWith('/') && !norm.includes('\0') &&
    !norm.split('/').some(seg => seg === '..')
}

function baseName(path: string): string {
  const clean = path.replaceAll('\\', '/').split('/').pop() || ''
  return clean.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 140)
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
}

export function htmlTableToRows(html: string): string[][] {
  const rows: string[][] = []
  const rowMatches = html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || []
  for (const tr of rowMatches) {
    const cells: string[] = []
    const cellMatches = tr.match(/<t[hd]\b[^>]*>[\s\S]*?<\/t[hd]>/gi) || []
    for (const cell of cellMatches) {
      const span = Number(cell.match(/colspan\s*=\s*["']?(\d+)/i)?.[1] || 1)
      const text = decodeHtmlEntities(
        cell.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      )
      cells.push(text)
      for (let i = 1; i < Math.min(span, 12); i++) cells.push('')
    }
    if (cells.length) rows.push(cells)
  }
  if (!rows.length) return []
  const cols = Math.max(...rows.map(r => r.length))
  return rows.map(r => Array.from({ length: cols }, (_, i) => r[i] ?? ''))
}

export function rowsToMarkdownTable(rows: string[][]): string {
  if (!rows.length) return ''
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim()
  const lines = rows.map(r => '| ' + r.map(esc).join(' | ') + ' |')
  lines.splice(1, 0, '| ' + rows[0].map(() => '---').join(' | ') + ' |')
  return lines.join('\n')
}

function parsePipeTable(lines: string[]): string[][] {
  const rows: string[][] = []
  for (const line of lines) {
    const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
    const cells = trimmed.split('|').map(c => c.trim())
    if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue
    rows.push(cells)
  }
  if (!rows.length) return []
  const cols = Math.max(...rows.map(r => r.length))
  return rows.map(r => Array.from({ length: cols }, (_, i) => r[i] ?? ''))
}

function joinText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) return value.map(joinText).filter(Boolean).join('\n').trim()
  return ''
}

function lookupImage(rawPath: string, imageMap: Map<string, string>): string | undefined {
  if (!rawPath) return undefined
  const clean = rawPath.trim().replace(/^\.\//, '').replaceAll('\\', '/')
  return imageMap.get(clean) || imageMap.get(baseName(clean))
}

function stripFormulaDelimiters(raw: string): string {
  const s = raw.trim()
  if (s.startsWith('$$') && s.endsWith('$$') && s.length > 4) return s.slice(2, -2).trim()
  if (s.startsWith('\\[') && s.endsWith('\\]') && s.length > 4) return s.slice(2, -2).trim()
  return s
}

function pageBounds(input: unknown): ParsedBlock['bbox'] {
  if (!Array.isArray(input) || input.length !== 4 ||
      !input.every(n => Number.isFinite(n) && n >= 0 && n <= 1000)) return
  const [l, t, r, b] = input
  if (l >= r || t >= b) return
  const scale = Math.max(r, b) <= 1 ? 1 : 1000
  return [l / scale, t / scale, r / scale, b / scale]
}

export function blocksFromContentList(
  items: unknown[],
  imageMap: Map<string, string>,
): { blocks: ParsedBlock[]; pageCount: number } {
  const blocks: ParsedBlock[] = []
  let currentSectionId = 'root'
  let currentSection = '开头'
  let maxPage = 0
  let seq = 0

  for (const entry of items) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const rawType = String(item.type || 'text').toLowerCase()
    if (rawType === 'discarded' || rawType === 'header' || rawType === 'footer' || rawType === 'page_number') continue

    const rawPage = typeof item.page_idx === 'number' && Number.isFinite(item.page_idx)
      ? Math.max(0, Math.floor(item.page_idx)) + 1
      : typeof item.page === 'number' && Number.isFinite(item.page)
        ? Math.max(1, Math.floor(item.page))
        : 0
    const bbox = pageBounds(item.bbox)
    const location = bbox && rawPage ? { page: rawPage, bbox } : { page: rawPage }
    if (rawPage > maxPage) maxPage = rawPage

    if (rawType === 'equation' || rawType === 'interline_equation') {
      const expr = stripFormulaDelimiters(joinText(item.text) || joinText(item.latex))
      if (!expr) continue
      const id = 'B' + (++seq)
      blocks.push({
        id, kind: 'equation', ...location,
        sectionId: currentSectionId, section: currentSection,
        markdown: '$$\n' + expr + '\n$$',
      })
      continue
    }

    if (rawType === 'image') {
      const rawPath = String(item.img_path || item.image_path || '')
      const imageName = lookupImage(rawPath, imageMap)
      const caption = [joinText(item.image_caption), joinText(item.image_footnote)].filter(Boolean).join('\n')
      if (!imageName && !caption) continue
      const id = 'B' + (++seq)
      const md = [imageName ? `![${caption || 'Figure'}](images/${imageName})` : '', caption].filter(Boolean).join('\n\n')
      blocks.push({
        id, kind: 'image', ...location,
        sectionId: currentSectionId, section: currentSection,
        markdown: md, caption: caption || undefined, imageName,
      })
      continue
    }

    if (rawType === 'table') {
      const caption = [joinText(item.table_caption), joinText(item.table_footnote)].filter(Boolean).join('\n')
      const body = joinText(item.table_body)
      const rows = body.includes('<tr') ? htmlTableToRows(body) :
        body.includes('|') ? parsePipeTable(body.split(/\r?\n/)) : []
      const tableMd = rows.length ? rowsToMarkdownTable(rows) : body
      const rawPath = String(item.img_path || '')
      const imageName = lookupImage(rawPath, imageMap)
      const md = [caption, tableMd].filter(Boolean).join('\n\n')
      if (!md && !imageName) continue
      const id = 'B' + (++seq)
      blocks.push({
        id, kind: 'table', ...location,
        sectionId: currentSectionId, section: currentSection,
        markdown: md || `![${caption || 'Table'}](images/${imageName})`,
        caption: caption || undefined,
        tableRows: rows.length ? rows : undefined,
        imageName,
      })
      continue
    }

    if (rawType === 'list') {
      const listItems = Array.isArray(item.list_items)
        ? item.list_items.map(x => '- ' + joinText(x)).filter(x => x.length > 2).join('\n')
        : joinText(item.text)
      if (!listItems) continue
      const id = 'B' + (++seq)
      blocks.push({
        id, kind: 'list', ...location,
        sectionId: currentSectionId, section: currentSection,
        markdown: listItems,
      })
      continue
    }

    if (rawType === 'code') {
      const code = joinText(item.code_body) || joinText(item.text)
      if (code) blocks.push({
        id: 'B' + (++seq), kind: 'text', ...location, sectionId: currentSectionId, section: currentSection,
        markdown: '```\n' + code + '\n```',
      })
      continue
    }
    // Default: text or heading
    const text = joinText(item.text)
    if (!text) continue
    const textLevel = typeof item.text_level === 'number' && item.text_level > 0
      ? Math.min(4, Math.floor(item.text_level))
      : rawType === 'title' ? 1 : 0
    const id = 'B' + (++seq)
    if (textLevel > 0) {
      const cleanTitle = text.replace(/^#+\s*/, '').trim()
      currentSectionId = id
      currentSection = cleanTitle.slice(0, 80)
      blocks.push({
        id, kind: 'heading', level: textLevel, ...location,
        sectionId: id, section: currentSection,
        markdown: '#'.repeat(textLevel) + ' ' + cleanTitle,
      })
    } else {
      blocks.push({
        id, kind: 'text', ...location,
        ...(['footnote','page_footnote'].includes(rawType) ? { footnote: true } : {}),
        sectionId: currentSectionId, section: currentSection,
        markdown: text,
      })
    }
  }
  return { blocks, pageCount: maxPage }
}

export function parseMarkdownToBlocks(
  markdown: string,
  imageMap: Map<string, string> = new Map(),
): { blocks: ParsedBlock[]; pageCount: number } {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: ParsedBlock[] = []
  let currentSectionId = 'root'
  let currentSection = '开头'
  let currentPage = 0
  let maxPage = 0
  let seq = 0
  let i = 0

  const push = (kind: BlockKind, md: string, extra: Partial<ParsedBlock> = {}) => {
    const trimmed = md.trim()
    if (!trimmed) return
    const id = 'B' + (++seq)
    if (kind === 'heading') {
      const title = trimmed.replace(/^#+\s*/, '').trim()
      currentSectionId = id
      currentSection = title.slice(0, 80)
    }
    blocks.push({
      id, kind, page: currentPage,
      sectionId: kind === 'heading' ? id : currentSectionId,
      section: currentSection,
      markdown: trimmed,
      ...extra,
    })
  }

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) { i++; continue }

    const pageMark = trimmed.match(/^<!--\s*page[:\s]+(\d+)\s*-->$/i)
    if (pageMark) {
      currentPage = Number(pageMark[1]) || currentPage
      if (currentPage > maxPage) maxPage = currentPage
      i++
      continue
    }

    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (heading) {
      push('heading', `${heading[1]} ${heading[2].trim()}`, { level: heading[1].length })
      i++
      continue
    }

    // Display equation block: $$ ... $$
    if (trimmed.startsWith('$$')) {
      if (trimmed.length > 4 && trimmed.endsWith('$$')) {
        push('equation', '$$\n' + trimmed.slice(2, -2).trim() + '\n$$')
        i++
        continue
      }
      const eqLines = [trimmed.slice(2)]
      i++
      while (i < lines.length) {
        const cur = lines[i].trim()
        if (cur.endsWith('$$')) {
          eqLines.push(cur.slice(0, -2))
          i++
          break
        }
        eqLines.push(lines[i])
        i++
      }
      push('equation', '$$\n' + eqLines.join('\n').trim() + '\n$$')
      continue
    }

    // HTML table block emitted directly inside MinerU full.md
    if (/^<table\b/i.test(trimmed)) {
      const htmlLines = [line]
      i++
      while (i < lines.length && !/<\/table>/i.test(htmlLines[htmlLines.length - 1])) {
        htmlLines.push(lines[i++])
      }
      const html = htmlLines.join('\n')
      const rows = htmlTableToRows(html)
      if (rows.length) {
        push('table', rowsToMarkdownTable(rows), { tableRows: rows })
      } else {
        push('text', decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()))
      }
      continue
    }

    // Standalone image block
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/)
    if (imgMatch) {
      const caption = imgMatch[1].trim()
      const imageName = lookupImage(imgMatch[2], imageMap)
      push('image', trimmed, { caption: caption || undefined, imageName })
      i++
      continue
    }

    // Markdown pipe table
    if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
      const tableLines = [line]
      i++
      while (i < lines.length && lines[i].trim().includes('|')) {
        tableLines.push(lines[i++])
      }
      const rows = parsePipeTable(tableLines)
      if (rows.length) push('table', rowsToMarkdownTable(rows), { tableRows: rows })
      continue
    }

    // Unordered or ordered list block
    if (/^(?:[-*+]|\d+[.)])\s+/.test(trimmed)) {
      const listLines = [line]
      i++
      while (i < lines.length && lines[i].trim() && /^(?:[-*+]|\d+[.)]|\s{2,})/.test(lines[i])) {
        listLines.push(lines[i++])
      }
      push('list', listLines.join('\n'))
      continue
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const fenceLines = [line]
      i++
      while (i < lines.length) {
        fenceLines.push(lines[i])
        if (lines[i].trim().startsWith('```')) { i++; break }
        i++
      }
      push('text', fenceLines.join('\n'))
      continue
    }

    // Paragraph block
    const paraLines = [line]
    i++
    while (i < lines.length) {
      const next = lines[i].trim()
      if (!next || /^#{1,4}\s+/.test(next) || next.startsWith('$$') || next.startsWith('```') ||
        /^<table\b/i.test(next) || /^!\[[^\]]*\]\([^)]+\)$/.test(next) ||
        /^<!--\s*page[:\s]+\d+\s*-->$/i.test(next) || /^(?:[-*+]|\d+[.)])\s+/.test(next)) break
      paraLines.push(lines[i++])
    }
    push('text', paraLines.join('\n'))
  }
  return { blocks, pageCount: maxPage }
}

function buildMarkdownFromBlocks(blocks: ParsedBlock[]): string {
  return blocks.map(b => b.markdown).join('\n\n')
}

function parseDataUrlImage(name: string, value: string): ParsedImageAsset | null {
  const match = value.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i)
  const mime = match ? match[1].toLowerCase() : IMAGE_MIMES[name.split('.').pop()?.toLowerCase() || '']
  const b64 = match ? match[2] : value
  if (!mime || !b64) return null
  try {
    const bin = atob(b64.replace(/\s+/g, ''))
    if (!bin.length || bin.length > MAX_IMAGE_BYTES) return null
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return { name: baseName(name), mime, bytes }
  } catch {
    return null
  }
}

export function parseMinerUZip(
  zipBytes: Uint8Array,
  source: ParseSource = 'mineru-zip',
): { doc: ParsedDocument; images: ParsedImageAsset[] } {
  let files: Record<string, Uint8Array>
  try {
    let count = 0
    let size = 0
    files = unzipSync(zipBytes, { filter: entry => {
      if (!safePath(entry.name)) throw Error('压缩包包含不安全的路径。')
      if (!/\.(?:md|png|jpe?g|gif|webp)$|content_list\.json$/i.test(entry.name)) return false
      size += entry.originalSize
      if (++count > MAX_ZIP_FILES || size > MAX_UNPACKED_BYTES) throw Error('压缩包中的文档和图片超过安全上限。')
      return true
    } })
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('压缩包')) throw error
    throw Error('压缩包无法解压，请确认这是有效的 MinerU 结果 ZIP。')
  }
  const entries = Object.entries(files).filter(([path, data]) =>
    !path.endsWith('/') && !path.startsWith('__MACOSX/') && !path.includes('/__MACOSX/') && data.byteLength > 0)
  if (!entries.length || entries.length > MAX_ZIP_FILES) {
    throw Error('MinerU 压缩包为空或文件数过多。')
  }
  let totalBytes = 0
  const images: ParsedImageAsset[] = []
  const imageMap = new Map<string, string>()
  let contentListBytes: Uint8Array | undefined
  let mdBytes: Uint8Array | undefined
  let mdScore = -1

  for (const [rawPath, data] of entries) {
    if (!safePath(rawPath)) throw Error('压缩包包含不安全的路径。')
    totalBytes += data.byteLength
    if (totalBytes > MAX_UNPACKED_BYTES) throw Error('解压后的内容超过 64 MB 上限。')
    const norm = rawPath.replaceAll('\\', '/')
    const lower = norm.toLowerCase()
    const ext = lower.split('.').pop() || ''

    if (Object.hasOwn(IMAGE_MIMES, ext)) {
      if (images.length < MAX_IMAGE_COUNT && data.byteLength <= MAX_IMAGE_BYTES) {
        const cleanName = baseName(norm)
        if (!imageMap.has(cleanName)) {
          images.push({ name: cleanName, mime: IMAGE_MIMES[ext], bytes: data })
        }
        imageMap.set(norm, cleanName)
        imageMap.set(cleanName, cleanName)
        const idx = norm.indexOf('/images/')
        if (idx >= 0) imageMap.set(norm.slice(idx + 1), cleanName)
      }
      continue
    }

    if (lower.endsWith('content_list.json') || lower.endsWith('_content_list.json')) {
      if (!contentListBytes || data.byteLength > contentListBytes.byteLength) {
        contentListBytes = data
      }
      continue
    }

    if (lower.endsWith('.md')) {
      const score = (lower.endsWith('/full.md') || lower === 'full.md' ? 1e9 : 0) + data.byteLength
      if (score > mdScore) {
        mdScore = score
        mdBytes = data
      }
    }
  }

  const decoder = new TextDecoder('utf-8')
  const mdText = mdBytes ? decoder.decode(mdBytes) : ''
  let blocks: ParsedBlock[] = []
  let pageCount = 0

  if (contentListBytes) {
    try {
      const parsed = JSON.parse(decoder.decode(contentListBytes))
      if (Array.isArray(parsed)) {
        const res = blocksFromContentList(parsed, imageMap)
        blocks = res.blocks
        pageCount = res.pageCount
      }
    } catch { /* Fall back to full.md below. */ }
  }
  if (!blocks.length && mdText.trim()) {
    const res = parseMarkdownToBlocks(mdText, imageMap)
    blocks = res.blocks
    pageCount = res.pageCount
  }
  if (!blocks.length) {
    throw Error('压缩包中未找到可识别的 Markdown 或 content_list.json。')
  }
  return {
    doc: {
      version: 1,
      source,
      parsedAt: Date.now(),
      pageCount,
      markdown: mdText.trim() || buildMarkdownFromBlocks(blocks),
      blocks,
    },
    images,
  }
}

export function parseMinerUPayload(
  bytes: Uint8Array,
  source: ParseSource,
): { doc: ParsedDocument; images: ParsedImageAsset[] } {
  if (bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    return parseMinerUZip(bytes, source)
  }
  const text = new TextDecoder('utf-8').decode(bytes).trim()
  if (!text) throw Error('MinerU 未返回任何可解析内容。')
  if (/^(?:<!doctype\s+html|<html\b)/i.test(text)) throw Error('服务返回了网页，请检查 MinerU 服务地址。')
  if (text.startsWith('{') || text.startsWith('[')) {
    let decoded = false
    try {
      const json = JSON.parse(text) as Record<string, unknown>
      decoded = true
      const record = json.results && typeof json.results === 'object'
        ? Object.values(json.results as Record<string, unknown>)[0] as Record<string, unknown>
        : json
      const images: ParsedImageAsset[] = []
      const imageMap = new Map<string, string>()
      if (record?.images && typeof record.images === 'object') {
        for (const [imgKey, imgVal] of Object.entries(record.images as Record<string, unknown>)) {
          if (typeof imgVal !== 'string' || images.length >= MAX_IMAGE_COUNT) continue
          const asset = parseDataUrlImage(imgKey, imgVal)
          if (asset) {
            images.push(asset)
            imageMap.set(imgKey, asset.name)
            imageMap.set(asset.name, asset.name)
            imageMap.set('images/' + asset.name, asset.name)
          }
        }
      }
      const rawList = typeof record?.content_list === 'string'
        ? JSON.parse(record.content_list)
        : record?.content_list
      const mdText = typeof record?.md_content === 'string'
        ? record.md_content
        : typeof record?.markdown === 'string' ? record.markdown : ''
      let blocks: ParsedBlock[] = []
      let pageCount = 0
      if (Array.isArray(rawList)) {
        const res = blocksFromContentList(rawList, imageMap)
        blocks = res.blocks
        pageCount = res.pageCount
      } else if (Array.isArray(json)) {
        const res = blocksFromContentList(json, imageMap)
        blocks = res.blocks
        pageCount = res.pageCount
      }
      if (!blocks.length && mdText.trim()) {
        const res = parseMarkdownToBlocks(mdText, imageMap)
        blocks = res.blocks
        pageCount = res.pageCount
      }
      if (blocks.length) {
        return {
          doc: {
            version: 1,
            source,
            parsedAt: Date.now(),
            pageCount,
            markdown: mdText.trim() || buildMarkdownFromBlocks(blocks),
            blocks,
          },
          images,
        }
      }
    } catch { /* Plain Markdown can itself begin with a reference or bracket. */ }
    if (decoded) throw Error('JSON 中没有可识别的 MinerU 正文。')
  }
  const { blocks, pageCount } = parseMarkdownToBlocks(text)
  if (!blocks.length) throw Error('未能从内容中识别出有效段落。')
  return {
    doc: {
      version: 1,
      source: source === 'mineru-zip' ? 'markdown' : source,
      parsedAt: Date.now(),
      pageCount,
      markdown: text,
      blocks,
    },
    images: [],
  }
}

export function sectionsOf(blocks: ParsedBlock[]): ParsedSection[] {
  const list: ParsedSection[] = []
  const byId = new Map<string, ParsedSection>()
  for (const block of blocks) {
    if (block.kind === 'heading') {
      const section: ParsedSection = {
        id: block.id,
        title: block.markdown.replace(/^#+\s*/, '').trim() || block.section,
        level: block.level || 1,
        page: block.page,
        blockIds: [block.id],
      }
      list.push(section)
      byId.set(block.id, section)
    } else {
      let group = byId.get(block.sectionId)
      if (!group) {
        group = {
          id: block.sectionId || 'root',
          title: block.section || '开头',
          level: 1,
          page: block.page,
          blockIds: [],
        }
        list.push(group)
        byId.set(group.id, group)
      }
      group.blockIds.push(block.id)
    }
  }
  return list
}

export function translatableText(block: ParsedBlock): string {
  if (block.kind === 'equation' || block.markdown.trimStart().startsWith('```')) return ''
  if (block.kind === 'image') return block.caption?.trim() || ''
  if (block.kind === 'table') return block.markdown.trim()
  return block.markdown.trim()
}

export function assembleContext(
  docId: string,
  docTitle: string,
  blocks: ParsedBlock[],
  selectedIds: Set<string>,
): ContextChunk[] {
  const chunks: ContextChunk[] = []
  for (const block of blocks) {
    if (!selectedIds.has(block.id)) continue
    chunks.push({
      docId,
      docTitle,
      blockId: block.id,
      page: block.page,
      section: block.section,
      markdown: block.markdown,
    })
  }
  return chunks
}
