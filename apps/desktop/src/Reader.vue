<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  ArrowLeft, BookOpen, Link2, Unlink2, Scan, ChevronDown, ChevronLeft, ChevronRight, Columns2, Download, Expand,
  FileCode2, FileText, ArrowLeftRight, LoaderCircle, MessageSquareText, Minus, Plus, Quote,
  RefreshCw, Settings2, SkipBack, SkipForward, Sparkles, SquareStop, Trash2, Upload, Languages, X,
} from 'lucide-vue-next'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { Entry } from './types'
import type { SettingsPage } from './preferences'
import { activeMinerU, preferences } from './settings'
import { assembleContext, parseMinerUPayload, type ParsedBlock } from './mineru'
import { blockRect, hitBlock, pageIndex } from './readingLayout'
import { getParsed, loadParsed, removeParsed, parsedCommit, storeParsed } from './parsedStore'
import { useParseQueue } from './useParseQueue'
import PdfPage from './PdfPage.vue'
import { layoutPages, pageTop, positionAt, restorePosition, visibleRange, type ReadingPosition, type Size } from './continuous'
const ParsedReader = defineAsyncComponent(() => import('./ParsedReader.vue'))

const props = defineProps<{ item: Entry; note: string }>()
const emit = defineEmits<{
  close: []
  cite: []
  ask: [forceOpen?: boolean]
  note: [text: string]
  translate: [text: string]
  settings: [page?: SettingsPage]
  notify: [message: string]
}>()

const native = isTauri()
const blobId = computed(() => props.item.blobId || props.item.id)
const parsed = computed(() => isPdf.value ? (getParsed(blobId.value) ?? null) : null)
type Mode = 'pdf' | 'compare' | 'markdown'
const viewMode = ref<Mode>('pdf')
const chosenMode = ref<Exclude<Mode,'pdf'>>()
const body = ref<HTMLElement>()
const available = ref(0)
const preferredParsedMode = computed(() => chosenMode.value || (available.value >= 760 ? 'compare' : 'markdown'))
const pdfShare = ref(48)
const dragging = ref(false)
const linked = ref(true)
const showBoxes = ref(false)
const pdfHover = ref('')
const mdHover = ref('')
const sourceBlocks = computed(() => pageIndex(parsed.value?.doc.blocks || []))
const hasBoxes = computed(() => !!parsed.value?.doc.blocks.some(b => b.bbox))
const comparing = computed(() => showingParsed.value && viewMode.value === 'compare' && available.value >= 620)
const showPdf = computed(() => !showingParsed.value || comparing.value)
const focusBox = ref('')
let clearBox: number | undefined

const selectedByBlob = reactive<Record<string, string[]>>({})
const selectedIds = computed<string[]>({
  get: () => selectedByBlob[blobId.value] || [],
  set: ids => { selectedByBlob[blobId.value] = ids },
})
const selectedChunks = computed(() => {
  if (!parsed.value || !selectedIds.value.length) return []
  return assembleContext(props.item.id, props.item.title || props.item.name, parsed.value.doc.blocks, new Set(selectedIds.value))
})
const hasParsed = computed(() => !!parsed.value)
const showingParsed = computed(() => isPdf.value && !!parsed.value && viewMode.value !== 'pdf')
const highlightedBlock = ref('')
const mineruMenuOpen = ref(false)
const mineruPicker = ref<HTMLInputElement>()
type Replacement = 'clear' | 'parse' | File
const replaceDialog = ref<HTMLDialogElement>()
const replacement = shallowRef<Replacement>()
const translationCount = computed(() => Object.values(parsed.value?.translations ?? {})
  .reduce((n, entries) => n + Object.keys(entries).length, 0))
const queue = useParseQueue()
const currentJob = computed(() => queue.jobs.get(blobId.value))
const parsing = computed(() => currentJob.value?.state === 'running' || currentJob.value?.state === 'waiting')
const readerParsing = computed(() => parsing.value && !!currentJob.value?.fromReader)
const parseProgress = computed(() => currentJob.value?.state === 'running' ? queue.progress?.message :
  queue.running ? '已加入队列，等待本篇开始…' : queue.queueLabel)
const parseError = ref('')
watch(() => queue.requestedResult, result => {
  if (result?.id === blobId.value && parsed.value) setMode(preferredParsedMode.value)
})
watch(currentJob, job => {
  if (job?.state === 'failed' && job.fromReader) parseError.value = job.error || '解析失败'
  else if (job?.state === 'running') parseError.value = ''
})
watch(parsedCommit, async commit => {
  if (!commit || commit.id !== blobId.value) return
  const loaded = await loadParsed(commit.id)
  if (commit.id !== blobId.value || !loaded) return
  selectedIds.value = []
  if (commit.fromReader) setMode(preferredParsedMode.value)
})

const pdf = shallowRef<PDFDocumentProxy | null>(null)
const pageNumber = ref(1)
const pageCount = computed(() => pdf.value?.numPages ?? 0)
const selectedText = ref('')
const pageText = ref('')
const isPdf = computed(() => props.item.kind === 'pdf')
const rows = shallowRef<string[][]>([])
const truncated = ref(false)
const loading = ref(false)
const issue = ref('')
const notesOpen = ref(false)
const fitPage = ref(preferences.value.fitPage)
const zoom = ref(1)
watch(() => preferences.value.fitPage, fit => {
  fitPage.value = fit
  zoom.value = 1
})
const stage = ref<HTMLElement>()
const sizes = shallowRef<Size[]>([])
const offset = ref(0)
const textByPage = new Map<number, string>()
const selectionPages = ref<number[]>([])
const film = ref<HTMLElement>()
const noteBox = ref<HTMLTextAreaElement>()
const area = shallowRef({ width: 0, height: 0 })
const capacity = ref(8)
const filmStart = ref(1)
const thumbs = new Map<number, HTMLCanvasElement>()
const positions = new Map<string, ReadingPosition>()
const layout = computed(() => layoutPages(sizes.value, area.value, zoom.value, fitPage.value))
const renderRange = computed((previous?: { first: number; last: number }) => {
  const range = visibleRange(layout.value, offset.value)
  return previous?.first === range.first && previous.last === range.last ? previous : range
})
const renderedPages = computed(() => {
  const { first, last } = renderRange.value
  return first ? layout.value.pages.slice(first - 1, last) : []
})
const visiblePages = computed(() => {
  if (!preferences.value.thumbnails || showingParsed.value) return []
  const count = Math.min(capacity.value, pageCount.value)
  return Array.from({ length: count }, (_, idx) => filmStart.value + idx)
})

const contextPage = computed(() => selectionPages.value[0] ?? pageNumber.value)
function setMode(mode: Mode) {
  viewMode.value = mode
  if (mode !== 'pdf') chosenMode.value = mode
  pdfHover.value = mdHover.value = ''
}
function resizeSplit(percent: number) {
  const min = Math.min(48, Math.max(30, 30000 / available.value))
  pdfShare.value = Math.round(Math.min(100-min, Math.max(min, percent)))
}
function startSplit(e: PointerEvent) {
  if (e.button !== 0) return
  dragging.value = true
  const divider = e.currentTarget as HTMLElement
  divider.setPointerCapture(e.pointerId)
}
function moveSplit(e: PointerEvent) {
  if (!dragging.value || !body.value) return
  const box = body.value.getBoundingClientRect()
  resizeSplit((e.clientX - box.left) / box.width * 100)
}
function pdfBlockAt(e: MouseEvent) {
  if (!comparing.value || !hasBoxes.value) return
  const slot = (e.target as Element).closest<HTMLElement>('.pmr-slot')
  if (!slot) return
  const rect = slot.getBoundingClientRect()
  return hitBlock(sourceBlocks.value.get(Number(slot.dataset.pdfPage)) || [],
    (e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height)
}
function selectSource(e: MouseEvent) {
  if (e.detail !== 1 || !window.getSelection()?.isCollapsed) return
  const block = pdfBlockAt(e)
  if (block) jumpToBlock(block.id)
}
function locateBlock(block: ParsedBlock) {
  const el = stage.value
  const page = layout.value.pages[block.page-1]
  if (!page || !el || !comparing.value) return
  if (block.bbox) {
    const [l,t,r,b] = block.bbox
    const top = page.top + page.height*t
    const bottom = page.top + page.height*b
    const inset = Math.max(20, (layout.value.viewport - (bottom-top))/2)
    if (top < el.scrollTop || bottom > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, top - inset)
      syncPosition(el.scrollTop)
    }
    if (el.scrollWidth > el.clientWidth) el.scrollLeft =
      (layout.value.width - page.width)/2 + (l+r)/2 * page.width - el.clientWidth/2
    focusBox.value = block.id
    clearTimeout(clearBox)
    clearBox = window.setTimeout(() => { focusBox.value = '' }, 1700)
  } else if (pageNumber.value !== block.page) go(block.page)
}
function uncheckBlock(id: string) {
  selectedIds.value = selectedIds.value.filter(x => x !== id)
}
function clearChecked() {
  selectedIds.value = []
}
function jumpToBlock(id: string) {
  if (parsed.value && viewMode.value === 'pdf') viewMode.value = preferredParsedMode.value
  const block = parsed.value?.doc.blocks.find(b => b.id === id)
  if (block && comparing.value) locateBlock(block)
  highlightedBlock.value = ''
  void nextTick(() => { highlightedBlock.value = id })
}
function appendExcerpt(text: string) {
  const prefix = props.note ? props.note.trimEnd() + '\n\n' : ''
  emit('note', prefix + text.trim() + '\n')
  emit('notify', '已存入文献批注')
}
function cancelMinerU() {
  queue.remove([blobId.value])
}
function askToReplace(action: Replacement) {
  mineruMenuOpen.value = false
  replacement.value = action
  replaceDialog.value?.showModal()
}
function confirmReplacement() {
  const action = replacement.value
  replaceDialog.value?.close()
  if (!action || parsing.value) return
  if (action === 'clear') void clearParsedCache()
  else if (action === 'parse') runMinerUParse(true)
  else void importResult(action, true)
}
function runMinerUParse(confirmed = false) {
  mineruMenuOpen.value = false
  parseError.value = ''
  if (!native) {
    parseError.value = '浏览器预览支持导入 MinerU 结果，在线解析请使用桌面版。'
    return
  }
  if (!activeMinerU.value) { emit('settings', 'mineru'); return }
  if (parsing.value) { queue.panel = 'queue'; return }
  if (parsed.value && !confirmed) { askToReplace('parse'); return }
  if (!queue.enqueue([blobId.value], true, !!parsed.value)) {
    parseError.value = queue.error || '解析队列尚未就绪，请稍后再试。'
  }
}
function triggerImportMinerU() {
  mineruMenuOpen.value = false
  mineruPicker.value?.click()
}
async function importedMinerU() {
  const file = mineruPicker.value?.files?.[0]
  if (mineruPicker.value) mineruPicker.value.value = ''
  if (!file || parsing.value) return
  const target = blobId.value
  parseError.value = ''
  if (file.size > 64 * 1024 * 1024) {
    parseError.value = '文件超过 64 MB 上限，请选择更小的 MinerU 解析包。'
    return
  }
  const existing = await loadParsed(target)
  if (target !== blobId.value || parsing.value) return
  if (existing) { askToReplace(file); return }
  await importResult(file)
}
async function importResult(file: File, replace = false) {
  const target = blobId.value
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const isZip = /\.zip$/i.test(file.name)
    const { doc, images } = parseMinerUPayload(bytes, isZip ? 'mineru-zip' : 'markdown')
    if (target !== blobId.value || parsing.value) return
    await storeParsed(target, doc, images, replace)
    if (queue.jobs.has(target)) queue.remove([target])
    if (target !== blobId.value) return
    selectedIds.value = []
    viewMode.value = preferredParsedMode.value
    emit('notify', `已导入解析结果，共 ${doc.blocks.length} 个块`)
  } catch (e) {
    if (target === blobId.value) parseError.value = e instanceof Error ? e.message : '无法读取该 MinerU 文件'
  }
}
async function exportParsed(format: 'md' | 'json') {
  mineruMenuOpen.value = false
  const doc = parsed.value?.doc
  if (!doc) return
  const name = (props.item.name.replace(/\.pdf$/i, '') || 'paper') + '.' + format
  const label = format === 'json' ? 'JSON' : 'Markdown'
  try {
    const text = format === 'json' ? JSON.stringify(doc, null, 2) : doc.markdown
    if (native) {
      const saved = await invoke<boolean>('export_text', { name, text })
      if (saved) emit('notify', '已导出 ' + label)
      return
    }
    const type = format === 'json' ? 'application/json' : 'text/markdown;charset=utf-8'
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([text], {type}))
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  } catch {
    emit('notify', label + ' 导出失败，请检查保存位置和文件权限')
  }
}
async function clearParsedCache() {
  mineruMenuOpen.value = false
  if (parsing.value) return
  const target = blobId.value
  try { await removeParsed(target) }
  catch { parseError.value = '未能清除本篇解析缓存，请稍后再试。'; return }
  if (queue.jobs.has(target)) queue.remove([target])
  if (target !== blobId.value) return
  selectedIds.value = []
  viewMode.value = 'pdf'
  emit('notify', '已清除本篇的 MinerU 解析缓存')
}

watch([blobId, isPdf], async ([id, pdfKind]) => {
  mineruMenuOpen.value = false
  replaceDialog.value?.close()
  parseError.value = ''
  if (!pdfKind) {
    viewMode.value = 'pdf'
    return
  }
  viewMode.value = 'pdf'
  highlightedBlock.value = pdfHover.value = mdHover.value = focusBox.value = ''
  const existing = await loadParsed(id)
  if (blobId.value !== id) return
  viewMode.value = existing ? preferredParsedMode.value : 'pdf'
}, { immediate: true })

defineExpose({
  pageNumber: contextPage, pageText, selectedText,
  hasParsed, viewMode, selectedChunks,
  uncheckBlock, clearChecked, jumpToBlock,
})

// The scroller's content box excludes the gutters around the page.
let observer: ResizeObserver
onMounted(() => {
  observer = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      const width = Math.floor(contentRect.width)
      const height = Math.floor(contentRect.height)
      if (target === body.value && width) {
        available.value = width
        resizeSplit(pdfShare.value)
      } else if (target === stage.value && width && height && (area.value.width !== width || area.value.height !== height)) {
        area.value = { width, height }
      } else if (target === film.value && width && height) {
        capacity.value = Math.max(1, Math.min(14, Math.floor(width / Math.max(68, height * 0.8))))
      }
    }
  })
  available.value = body.value!.clientWidth
  observer.observe(body.value!)
  observer.observe(stage.value!)
  observer.observe(film.value!)
  document.addEventListener('selectionchange', trackSelection)
})
onBeforeUnmount(() => {
  clearTimeout(clearBox)
  observer.disconnect()
  document.removeEventListener('selectionchange', trackSelection)
})

function trackSelection() {
  const selection = window.getSelection()
  const parent = selection?.anchorNode?.parentElement?.closest('.pmp-scroll') || stage.value
  if (!selection || selection.isCollapsed || !parent?.contains(selection.anchorNode)
    || !parent.contains(selection.focusNode)) {
    selectedText.value = ''
    selectionPages.value = []
    return
  }
  selectedText.value = selection.toString().trim()
  const range = selection.getRangeAt(0)
  selectionPages.value = [range.startContainer, range.endContainer].map(node => {
    const el = node instanceof Element ? node : node.parentElement
    return Number(el?.closest<HTMLElement>('[data-page-number]')?.dataset.pageNumber) || pageNumber.value
  })
}

function toggleNotes() {
  const excerpt = selectedText.value
  if (excerpt) {
    const label = isPdf.value ? '第 ' + [...new Set(selectionPages.value)].join('–') + ' 页' : props.item.name
    const prefix = props.note ? props.note.trimEnd() + '\n\n' : ''
    emit('note', prefix + '「' + excerpt + '」 — ' + label + '\n')
    window.getSelection()?.removeAllRanges()
  }
  notesOpen.value = !!excerpt || !notesOpen.value
  if (notesOpen.value) nextTick(() => noteBox.value?.focus())
}

// CSV preview handles escaped quotes, embedded line breaks, and Excel's UTF-8 BOM.
function parseCsv(text: string) {
  const data: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const separator = text.split(/\r?\n/, 1)[0]?.includes('\t') ? '\t' : ','
  function endField() {
    if (row.length < 80) row.push(field)
    else truncated.value = true
    field = ''
  }
  for (let i = 0; i <= text.length; i++) {
    const c = text[i]
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"'
        i++
      } else quoted = !quoted
    } else if (i === text.length || (!quoted && (c === '\r' || c === '\n'))) {
      endField()
      if (row.length > 1 || row[0]) data.push(row)
      row = []
      if (c === '\r' && text[i + 1] === '\n') i++
      if (data.length >= 501 && i < text.length - 1) {
        truncated.value = true
        break
      }
    } else if (c === separator && !quoted) endField()
    else field += c
  }
  return data
}

watch(() => [props.item.id, props.item.url, props.item.kind] as const, async ([id, url, kind], _, cleanup) => {
  const controller = new AbortController()
  let task: PDFDocumentLoadingTask | undefined
  cleanup(() => {
    controller.abort()
    void task?.destroy().catch(() => {})
  })
  pdf.value = null
  pageNumber.value = 1
  filmStart.value = 1
  zoom.value = 1
  fitPage.value = preferences.value.fitPage
  notesOpen.value = false
  issue.value = ''
  pageText.value = ''
  selectedText.value = ''
  truncated.value = false
  rows.value = []
  thumbs.clear()
  sizes.value = []
  offset.value = 0
  textByPage.clear()
  selectionPages.value = []
  if (stage.value) stage.value.scrollTop = stage.value.scrollLeft = 0
  loading.value = false
  if (kind === 'record') {
    pageText.value = props.item.summary || props.item.title
    return
  }
  if (!url) {
    issue.value = '尚未找到此条目的本地文件。'
    return
  }
  loading.value = true
  try {
    if (kind === 'csv') {
      const response = await fetch(url, { signal: controller.signal })
      if (!response.ok) throw new Error()
      const bytes = await (await response.blob()).slice(0, 4 * 1024 * 1024 + 1).arrayBuffer()
      if (controller.signal.aborted) return
      truncated.value = bytes.byteLength > 4 * 1024 * 1024
      let text: string
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
      catch { text = new TextDecoder('gb18030').decode(bytes) }
      if (truncated.value) text = text.slice(0, Math.max(0, text.lastIndexOf('\n')))
      rows.value = parseCsv(text)
      pageText.value = rows.value.map(row => row.join('\t')).join('\n')
      if (!rows.value.length) issue.value = '未找到可预览的数据行。'
      loading.value = false
      return
    }
    const api = await import('pdfjs-dist/legacy/build/pdf.mjs')
    if (controller.signal.aborted) return
    api.GlobalWorkerOptions.workerSrc = pdfWorker
    const base = new URL(import.meta.env.BASE_URL + 'pdfjs/', document.baseURI).href
    const href = new URL(url, document.baseURI)
    // Only HTTP(S) supports range loading. Pass local files directly to the worker.
    const source = /^https?:$/.test(href.protocol)
      ? { url: href.href }
      : { data: await (await fetch(href, { signal: controller.signal })).arrayBuffer() }
    if (controller.signal.aborted) return
    task = api.getDocument({
      ...source,
      cMapUrl: base + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/',
      wasmUrl: base + 'wasm/',
      iccUrl: base + 'iccs/',
    })
    const doc = await task.promise
    if (controller.signal.aborted) return
    const first = await doc.getPage(1)
    if (controller.signal.aborted) return
    const { width, height } = first.getViewport({ scale: 1 })
    // Estimate offscreen dimensions without fetching all pages of a long paper.
    sizes.value = Array<Size>(doc.numPages).fill({width, height})
    pageNumber.value = Math.min(positions.get(id)?.page ?? 1, doc.numPages)
    pdf.value = doc
    loading.value = false
  } catch (error) {
    if (controller.signal.aborted) return
    loading.value = false
    issue.value = (error as Error).name === 'PasswordException'
      ? '此 PDF 已加密，请导入解密后的副本。'
      : '文件无法打开，请检查文件是否完整。'
  }
}, { immediate: true })

function measured(number: number, width: number, height: number) {
  const old = sizes.value[number - 1]
  if (!old || (old.width === width && old.height === height)) return
  const next = sizes.value.slice()
  next[number - 1] = {width, height}
  sizes.value = next
}

function rememberText(number: number, text: string) {
  textByPage.set(number, text)
  if (pageNumber.value === number) pageText.value = text
}

watch(renderRange, ({first, last}) => {
  for (const n of textByPage.keys()) {
    if (n < first || n > last) textByPage.delete(n)
  }
})

function syncPosition(y: number) {
  const stack = layout.value
  if (!stack.pages.length) return
  offset.value = Math.max(0, Math.min(stack.height - stack.viewport, y))
  const position = positionAt(stack, offset.value)
  positions.set(props.item.id, position)
  if (pageNumber.value !== position.page) {
    pageNumber.value = position.page
    pageText.value = textByPage.get(position.page) ?? ''
  }
}

function onScroll() {
  const el = stage.value
  if (el?.clientHeight && pdf.value) syncPosition(el.scrollTop)
}

// Update the scroll offset only for navigation and layout changes. Normal wheel,
// touchpad and keyboard scrolling must never snap back to the start of a page.
watch([layout, fitPage], ([stack, fit], [previous, wasFit]) => {
  const el = stage.value
  if (!el || !stack.pages.length) return
  const position = previous.pages.length
    ? positionAt(previous, offset.value)
    : positions.get(props.item.id) ?? {page: 1}
  const y = fit && !wasFit ? pageTop(stack, position.page) : restorePosition(stack, position)
  const oldCenter = previous.pages.length ? (el.scrollLeft + previous.viewportWidth / 2) / previous.width : 0.5
  syncPosition(y)
  nextTick(() => {
    if (layout.value !== stack || !el.clientHeight) return
    el.scrollTop = y
    el.scrollLeft = Math.max(0, stack.width * oldCenter - stack.viewportWidth / 2)
  })
})

function go(number: number) {
  const el = stage.value
  if (!el || !pageCount.value || !Number.isInteger(number)) return
  if (selectedText.value) window.getSelection()?.removeAllRanges()
  el.scrollTop = pageTop(layout.value, number)
  syncPosition(el.scrollTop)
}

function jump(event: Event) {
  const el = event.target as HTMLInputElement
  go(Number(el.value) || pageNumber.value)
  el.value = String(pageNumber.value)
}

function changeZoom(step: number) {
  zoom.value = Math.max(0.5, Math.min(3, +(zoom.value + step).toFixed(2)))
}

function handleKey(event: KeyboardEvent) {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
  if (!isPdf.value || !showPdf.value || event.ctrlKey || event.metaKey || event.altKey ||
    (event.target as Element)?.closest('.pm-parsed,.pmr-divider')) return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    go(pageNumber.value + (event.key === 'ArrowLeft' ? -1 : 1))
  }
}

watch([pageNumber, capacity, pageCount], ([n, count, total]) => {
  const previous = filmStart.value
  const first = n < previous ? n : Math.max(previous, n - count + 1)
  filmStart.value = Math.max(1, Math.min(first, total - count + 1))
})

// Only visible thumbnails are rendered. Reuse a small bounded set while paging.
watch([pdf, visiblePages], async ([doc, numbers], _, cleanup) => {
  if (!doc) return
  let stale = false
  let paint: RenderTask | undefined
  cleanup(() => { stale = true; paint?.cancel() })
  await nextTick()
  for (const num of numbers) {
    if (stale) return
    const node = film.value?.querySelector<HTMLElement>('[data-page="' + num + '"]')
    if (!node) continue
    let canvas = thumbs.get(num)
    if (!canvas) {
      try {
        const page = await doc.getPage(num)
        if (stale) return
        const size = page.getViewport({ scale: 1 })
        const viewport = page.getViewport({ scale: 240 / Math.max(size.height, size.width) })
        canvas = document.createElement('canvas')
        canvas.width = Math.ceil(viewport.width)
        canvas.height = Math.ceil(viewport.height)
        paint = page.render({ canvas, viewport })
        await paint.promise
        if (stale) return
        thumbs.set(num, canvas)
        if (thumbs.size > 24) thumbs.delete(thumbs.keys().next().value!)
        const {first,last} = renderRange.value
        if (num < first || num > last) page.cleanup()
      } catch { continue }
    }
    node.replaceChildren(canvas)
  }
}, { flush: 'post' })
</script>

<template>
  <section class="pm-reader" :aria-label="item.name" @keydown="handleKey">
    <header class="pmr-bar" :class="{parsed: !!parsed}">
      <div class="pmr-document">
        <template v-if="pageCount && !showingParsed">
          <button title="上一页" aria-label="上一页" :disabled="pageNumber <= 1" @click="go(pageNumber - 1)"><ChevronLeft /></button>
          <button title="下一页" aria-label="下一页" :disabled="pageNumber >= pageCount" @click="go(pageNumber + 1)"><ChevronRight /></button>
        </template>
        <button v-else title="返回文献库" aria-label="返回文献库" @click="emit('close')"><ArrowLeft /></button>
        <button class="pmr-filename" :title="item.name + ' · 返回文献库'" @click="emit('close')"><span>{{ item.name }}</span></button>
        <label v-if="pageCount && !showingParsed" class="pmr-page">
          <span aria-hidden="true">/</span>
          <input :value="pageNumber" aria-label="当前页码" inputmode="numeric" :style="{ width: String(pageNumber).length + 0.6 + 'ch' }"
            @focus="($event.target as HTMLInputElement).select()" @change="jump" @keydown.enter="($event.target as HTMLInputElement).blur()">
          of {{ pageCount }}
        </label>
      </div>

      <div v-if="isPdf && parsed" class="pmr-mode-group" role="group" aria-label="阅读模式">
        <button type="button" aria-label="PDF" :aria-pressed="!showingParsed" title="单独查看原版 PDF" @click="setMode('pdf')">
          <FileText /><span>PDF</span>
        </button>
        <button type="button" aria-label="对照" :aria-pressed="comparing" :disabled="available < 620"
          :title="available < 620 ? '收起侧栏或放宽窗口后对照阅读' : '左侧 PDF，右侧正文'" @click="setMode('compare')">
          <Columns2 /><span>对照</span>
        </button>
        <button type="button" aria-label="正文" :aria-pressed="showingParsed && !comparing" title="单独阅读正文" @click="setMode('markdown')">
          <BookOpen /><span>正文</span>
        </button>
      </div>

      <div v-if="pageCount && !showingParsed" class="pmr-zoom">
        <button title="缩小" aria-label="缩小" :disabled="zoom <= 0.5" @click="changeZoom(-0.1)"><Minus /></button>
        <button class="pmr-percent" title="重置缩放" @click="zoom = 1">{{ Math.round(zoom * 100) }}%</button>
        <button title="放大" aria-label="放大" :disabled="zoom >= 3" @click="changeZoom(0.1)"><Plus /></button>
        <button :title="fitPage ? '适应页宽' : '显示整页'" :aria-label="fitPage ? '适应页宽' : '显示整页'" @click="fitPage = !fitPage; zoom = 1">
          <ArrowLeftRight v-if="fitPage" /><Expand v-else />
        </button>
      </div>

      <div class="pmr-actions">
        <div v-if="isPdf" class="pmr-mineru-wrap">
          <button v-if="!parsed" type="button" class="pmr-mineru-cta"
            :title="parsing ? '查看解析队列' : activeMinerU ? '使用 MinerU 提取正文' : '配置 MinerU 或导入解析结果'"
            @click="parsing ? queue.panel = 'queue' : mineruMenuOpen = !mineruMenuOpen">
            <LoaderCircle v-if="parsing" class="spin" /><FileCode2 v-else />
            <span>{{ parsing ? currentJob?.state === 'running' ? '解析中…' : '已排队' : 'MinerU 解析' }}</span>
            <ChevronDown class="caret" />
          </button>
          <button v-else type="button" class="pmr-mineru-menu-btn" title="MinerU 解析管理"
            :aria-expanded="mineruMenuOpen" @click="mineruMenuOpen = !mineruMenuOpen">
            <FileCode2 /><ChevronDown class="caret" />
          </button>
          <div v-if="mineruMenuOpen" class="pmr-mineru-popover" role="menu">
            <button type="button" role="menuitem" :disabled="parsing" @click="runMinerUParse()">
              <RefreshCw v-if="parsed" /><FileCode2 v-else />
              <span>{{ parsed ? '重新用 MinerU 解析' : activeMinerU ? '使用 MinerU 解析此 PDF' : '配置并启动 MinerU 解析' }}</span>
            </button>
            <button type="button" role="menuitem" :disabled="parsing" @click="triggerImportMinerU">
              <Upload /><span>导入解析结果（ZIP / MD / JSON）</span>
            </button>
            <button v-if="parsed && !showingParsed" type="button" role="menuitem" @click="exportParsed('md')">
              <Download /><span>导出 Markdown</span>
            </button>
            <button type="button" role="menuitem" @click="mineruMenuOpen = false; emit('settings', 'mineru')">
              <Settings2 /><span>MinerU 服务设置</span>
            </button>
            <button v-if="parsed" type="button" role="menuitem" class="danger" :disabled="parsing" @click="askToReplace('clear')">
              <Trash2 /><span>清除解析缓存</span>
            </button>
          </div>
          <input ref="mineruPicker" type="file" accept=".zip,.md,.markdown,.json" hidden @change="importedMinerU">
        </div>

        <button :title="selectedText ? '摘录选中文本到批注' : '批注'" aria-label="批注" :aria-expanded="notesOpen"
          @mousedown.prevent @click="toggleNotes"><MessageSquareText /><span>批注</span></button>
        <button v-if="!showingParsed" :title="selectedText ? '翻译选中文本' : '翻译'" aria-label="翻译" @mousedown.prevent
          @click="emit('translate', selectedText || pageText || item.summary || item.title)"><Languages /><span>翻译</span></button>
        <button title="引用到论文" aria-label="引用" @click="emit('cite')"><Quote /><span>引用</span></button>
        <button v-if="selectedText" title="就选中文字提问" aria-label="就选中文字提问" @mousedown.prevent @click="emit('ask', true)"><Sparkles /><span>问 AI</span></button>
      </div>
    </header>

    <div v-if="readerParsing || parseError" class="pmr-parse-banner" :class="{ error: !!parseError }" role="status">
      <template v-if="readerParsing">
        <LoaderCircle class="spin" />
        <span>{{ parseProgress || '正在使用 MinerU 解析论文…' }}</span>
        <button type="button" class="pmr-banner-btn" @click="queue.panel = 'queue'">查看队列</button>
        <button type="button" class="pmr-banner-btn" :disabled="queue.progress?.stage === 'saving'" @click="cancelMinerU"><SquareStop />取消</button>
      </template>
      <template v-else>
        <span>{{ parseError }}</span>
        <button type="button" class="pmr-banner-btn" @click="emit('settings', 'mineru')">MinerU 设置</button>
        <button type="button" class="pmr-banner-btn" @click="triggerImportMinerU">导入 ZIP / MD</button>
        <button type="button" class="pmr-banner-close" aria-label="关闭提示" @click="parseError = ''"><X /></button>
      </template>
    </div>

    <div ref="body" class="pmr-body" :class="{ comparing, dragging }" @click="mineruMenuOpen = false">
      <div v-show="showPdf" class="pmr-original" :style="comparing ? {flex: '0 0 ' + pdfShare + '%'} : {}">
        <div v-if="comparing" class="pmr-source-bar">
          <strong>原文件</strong>
          <button title="上一页" aria-label="上一页" :disabled="pageNumber <= 1" @click="go(pageNumber - 1)"><ChevronLeft /></button>
          <label><input :value="pageNumber" aria-label="当前页码" inputmode="numeric" @focus="($event.target as HTMLInputElement).select()"
            @change="jump" @keydown.enter="($event.target as HTMLInputElement).blur()"> / {{ pageCount }}</label>
          <button title="下一页" aria-label="下一页" :disabled="pageNumber >= pageCount" @click="go(pageNumber + 1)"><ChevronRight /></button>
          <i/>
          <button title="缩小" :disabled="zoom <= 0.5" @click="changeZoom(-.1)"><Minus /></button>
          <button title="恢复页宽" @click="fitPage=false; zoom=1">{{ Math.round(zoom*100) }}%</button>
          <button title="放大" :disabled="zoom >= 3" @click="changeZoom(.1)"><Plus /></button>
          <span/>
          <button v-if="hasBoxes" title="显示识别框" :aria-pressed="showBoxes" @click="showBoxes = !showBoxes"><Scan /></button>
          <button v-if="sourceBlocks.size" title="联动翻页" :aria-pressed="linked" @click="linked=!linked">
            <Link2 v-if="linked"/><Unlink2 v-else/>
          </button>
        </div>
      <div ref="stage" class="pmr-stage" @mousemove="pdfHover = pdfBlockAt($event)?.id || ''"
        @mouseleave="pdfHover=''" @click="selectSource" :aria-busy="loading" tabindex="0" @scroll.passive="onScroll">
        <div v-if="issue" class="pmr-message" role="alert">{{ issue }}</div>
        <div v-else-if="loading && !pageText" class="pmr-message" role="status">正在打开…</div>
        <div v-if="pdf && !issue" class="pmr-spread" :style="{ width: layout.width+'px', height: layout.height+'px' }">
          <div v-for="box in renderedPages" :key="box.number" class="pmr-slot" :data-pdf-page="box.number"
            :aria-label="'第 ' + box.number + ' 页'"
            :style="{top:box.top+'px', width:box.width+'px', height:box.height+'px'}">
            <PdfPage :doc="pdf" :page-number="box.number" :width="box.width" :height="box.height"
              @size="measured" @text="rememberText" />
            <template v-if="comparing && hasBoxes">
              <template v-for="block in sourceBlocks.get(box.number)" :key="block.id">
                <span v-if="block.bbox && (showBoxes || block.id===pdfHover || block.id===mdHover || block.id===focusBox)"
                  class="pmr-boundary" :class="{ active: block.id===pdfHover || block.id===mdHover || block.id===focusBox }"
                  :style="blockRect(block)" aria-hidden="true"/>
              </template>
            </template>
          </div>
        </div>
        <div v-if="item.kind === 'csv' && rows.length" class="pmr-csv">
          <p>{{ item.name }}　·　{{ truncated ? '部分预览' : '共 ' + (rows.length - 1) + ' 条数据' }}</p>
          <table>
            <thead><tr><th v-for="(cell, i) in rows[0]" :key="i">{{ cell }}</th></tr></thead>
            <tbody>
              <tr v-for="(row, n) in rows.slice(1)" :key="n">
                <td v-for="(cell, i) in row" :key="i">{{ cell }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="truncated">预览最多显示前 500 行、80 列和 4 MB 数据。</p>
        </div>
        <article v-if="item.kind === 'record'" class="pmr-record">
          <small><FileText :size="18" /> {{ item.project }}　/　仅题录</small>
          <h1>{{ item.title || item.name }}</h1>
          <p>{{ [item.author, item.year].filter(Boolean).join(' · ') }}</p>
          <h3>摘要</h3>
          <p>{{ item.summary || '暂无摘要' }}</p>
        </article>
      </div>

      </div>
      <div v-if="comparing" class="pmr-divider" role="separator" aria-label="调整 PDF 与正文的宽度" tabindex="0"
        aria-orientation="vertical" :aria-valuenow="pdfShare" title="拖动调整宽度，双击恢复"
        @pointerdown.prevent="startSplit" @pointermove="moveSplit" @lostpointercapture="dragging = false"
        @keydown.left.prevent.stop="resizeSplit(pdfShare-3)" @keydown.right.prevent.stop="resizeSplit(pdfShare+3)"
        @dblclick="resizeSplit(48)" />
      <ParsedReader
        v-if="parsed" v-show="showingParsed" :key="blobId + ':' + parsed.doc.parsedAt"
        :item="item" :blob-id="blobId" :parsed="parsed" :compare="comparing"
        :pdf-page="pageNumber" :linked="linked" :pointing="pdfHover"
        v-model:selected-ids="selectedIds" :highlighted-id="highlightedBlock"
        @locate="locateBlock" @hover="mdHover = $event" @page="go"
        @ask="emit('ask', true)" @excerpt="appendExcerpt" @export="exportParsed"
        @settings="emit('settings', 'ai')" @notify="emit('notify', $event)"
      />
      <aside v-if="notesOpen" class="pmr-notes" aria-label="文献批注">
        <div><strong>批注</strong><button title="关闭批注" aria-label="关闭批注" @click="notesOpen = false"><X /></button></div>
        <h3>{{ item.title || item.name }}</h3>
        <small>{{ [item.author, item.year].filter(Boolean).join(' · ') }}</small>
        <p v-if="item.summary">{{ item.summary }}</p>
        <textarea ref="noteBox" aria-label="文献笔记" :value="note" placeholder="写下笔记，或选中文本后点击「批注」摘录。"
          @input="emit('note', ($event.target as HTMLTextAreaElement).value)" />
        <section class="import-note" v-for="(extract,i) of item.extracts" :key="i">
          <strong>{{extract.origin}} <template v-if="extract.page">· 第 {{extract.page}} 页</template></strong>
          <p>{{extract.text}}</p>
        </section>
      </aside>
    </div>

    <dialog ref="replaceDialog" class="pmr-replace" aria-labelledby="pmr-replace-title"
      @close="replacement = undefined" @keydown.stop>
      <h2 id="pmr-replace-title">{{ replacement === 'clear' ? '清除本篇的解析缓存？' : '替换本篇的解析结果？' }}</h2>
      <p v-if="replacement === 'parse'">将重新提交《{{ item.title || item.name }}》，解析成功后替换原结果。</p>
      <p v-else-if="replacement && replacement !== 'clear'">将用 {{ replacement.name }} 替换《{{ item.title || item.name }}》的解析结果。</p>
      <p>现有的解析正文、插图{{ translationCount ? '和 ' + translationCount + ' 条缓存译文' : '' }}将被清除。PDF 原件和批注会保留。</p>
      <footer>
        <button class="outlined" autofocus @click="replaceDialog?.close()">取消</button>
        <button class="outlined" :disabled="parsing" @click="confirmReplacement">
          {{ replacement === 'clear' ? '确认清除' : replacement === 'parse' ? '重新解析' : '确认替换' }}
        </button>
      </footer>
    </dialog>
    <nav v-show="pageCount && preferences.thumbnails && !showingParsed" class="pmr-filmstrip" aria-label="页面缩略图">
      <button title="第一页" aria-label="第一页" :disabled="pageNumber <= 1" @click="go(1)"><SkipBack /></button>
      <button title="上一页" aria-label="上一页" :disabled="pageNumber <= 1" @click="go(pageNumber - 1)"><ChevronLeft /></button>
      <div ref="film" class="pmr-film">
        <button v-for="num in visiblePages" :key="num" class="pmr-thumb" :aria-current="pageNumber === num ? 'page' : undefined"
          :aria-label="'第 ' + num + ' 页'" @click="go(num)">
          <span :data-page="num" />
          {{ num }}
        </button>
      </div>
      <button title="下一页" aria-label="下一页" :disabled="pageNumber >= pageCount" @click="go(pageNumber + 1)"><ChevronRight /></button>
      <button title="最后一页" aria-label="最后一页" :disabled="pageNumber >= pageCount" @click="go(pageCount)"><SkipForward /></button>
    </nav>
  </section>
</template>

<style>
.pm-reader {
  --pmr-lime: #c2ee32;
  --pmr-border: #414345;
  --pmr-dark: #141617;
  container: reader / size;
  display: flex;
  flex-direction: column;
  flex: 1;
  height: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  background: #1a1c1d;
  color: #f2f3f2;
  color-scheme: dark;
  user-select: none;
  -webkit-user-select: none;
}
.pm-reader button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  min-width: 30px;
  height: 32px;
  padding: 0 6px;
  gap: 9px;
  background: transparent;
  border: 0;
  border-radius: 4px;
  color: inherit;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
.pm-reader button:hover:not(:disabled) { background: #ffffff0f; color: white }
.pm-reader button:disabled { cursor: default; opacity: .32 }
.pm-reader button:focus-visible, .pm-reader input:focus-visible { outline: 1px solid var(--pmr-lime) }
.pm-reader button[aria-expanded="true"] { color: var(--pmr-lime) }
.pm-reader button svg { width: 18px; height: 18px; flex: none; stroke-width: 1.8 }
.pmr-bar, .pmr-filmstrip {
  display: flex;
  flex: none;
  align-items: center;
  background: var(--pmr-dark);
  padding: 0 clamp(6px, 1.4cqw, 22px);
  font-size: clamp(14px, 1.45cqw, 17px);
  font-variant-numeric: tabular-nums;
}
.pmr-bar {
  height: 51px;
  border-bottom: 1px solid var(--pmr-border);
  gap: clamp(8px, 1.5cqw, 24px);
}
.pmr-bar > div, .pmr-page { display: flex; align-items: center; white-space: nowrap }
.pmr-document { flex: 1; min-width: 0; gap: clamp(1px, .72cqw, 14px) }
.pmr-document > button svg, .pmr-filmstrip > button svg { width: 22px; height: 22px }
.pmr-document .pmr-filename { flex: 0 1 auto; min-width: 0 }
.pmr-filename span { overflow: hidden; text-overflow: ellipsis }
.pmr-page { gap: .3em }
.pmr-page span { margin-right: .4em; color: #bcbebe }
.pmr-page input {
  padding: 0;
  text-align: center;
  border: 0;
  border-radius: 2px;
  background: transparent;
  font: inherit;
  color: inherit;
}
.pmr-page input:hover, .pmr-page input:focus { background: #303234 }
.pmr-zoom { font-size: 13px; color: #b9bdbc }
.pmr-zoom .pmr-percent { width: 46px; padding: 0 }
.pmr-zoom button svg { width: 16px; height: 16px }
.pmr-actions {
  border-left: 1px solid #55595a;
  height: 23px;
  padding-left: clamp(8px, 1.5cqw, 20px);
  gap: clamp(4px, 1.4cqw, 20px);
}
.pmr-actions button svg { width: 18px; height: 18px }
.pmr-mode-group {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 7px;
  background: #1f2224;
  border: 1px solid #3a3e41;
  gap: 2px;
  font-size: 13px;
}
.pmr-mode-group button {
  height: 27px;
  padding: 0 10px;
  gap: 6px;
  border-radius: 5px;
  color: #b7bdbb;
  font-size: 13px;
}
.pmr-mode-group button svg { width: 15px; height: 15px }
.pm-reader .pmr-mode-group button[aria-pressed=true] { background: #2c331d; color: var(--pmr-lime); font-weight: 560 }

.pmr-mineru-wrap { position: relative; display: flex; align-items: center }
.pmr-mineru-cta {
  height: 30px !important;
  padding: 0 10px !important;
  gap: 6px !important;
  border: 1px solid #5d6e2e !important;
  background: #c2ee3215 !important;
  color: #d6f57c !important;
  font-size: 13px !important;
}
.pmr-mineru-cta:hover:not(:disabled) { background: #c2ee3228 !important }
.pmr-mineru-menu-btn { height: 28px !important; padding: 0 6px !important; gap: 3px !important; color: #b7bdbb !important }
.pmr-mineru-wrap .caret { width: 14px !important; height: 14px !important; opacity: .8 }
.pmr-mineru-popover {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 30;
  min-width: 230px;
  padding: 5px;
  border-radius: 8px;
  background: #202325;
  border: 1px solid #44484b;
  box-shadow: 0 14px 36px #0008;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.pmr-mineru-popover button {
  width: 100%;
  justify-content: flex-start;
  height: 34px;
  padding: 0 10px;
  gap: 9px;
  font-size: 13px;
  color: #e4e7e6;
}
.pmr-mineru-popover button svg { width: 15px; height: 15px; color: #aeb4b6 }
.pmr-mineru-popover button:hover:not(:disabled) { background: #ffffff10 }
.pmr-mineru-popover button.danger { color: #f6aca0; border-top: 1px solid #34383b; margin-top: 2px; border-radius: 0 0 5px 5px }
.pmr-mineru-popover button.danger svg { color: #f6aca0 }
.pmr-replace { width:min(406px,92vw); padding:21px 24px; background:#202326; color:#edf0f1; border:1px solid #444a4d; border-radius:12px; box-shadow:0 20px 52px #0007; white-space:normal }
.pmr-replace::backdrop { background:#06080886 }
.pmr-replace h2 { margin:0 0 12px; font-size:17px }
.pmr-replace p { margin:6px 0; line-height:1.6; color:#c3c9cc; font-size:13px; overflow-wrap:anywhere }
.pmr-replace footer { margin-top:19px; display:flex; justify-content:flex-end; gap:10px }
.pmr-replace button:last-child { color:#ffc1b7; background:#ff95731a; border-color:#a65b53 }
.pmr-parse-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 16px;
  background: #1d2316;
  border-bottom: 1px solid #465726;
  color: #d6f57c;
  font-size: 13px;
}
.pmr-parse-banner.error { background: #3e1e18; border-color: #70352a; color: #ffc5b7 }
.pmr-parse-banner svg { width: 15px; height: 15px; flex: none }
.pmr-parse-banner > span { flex: 1; min-width: 0 }
.pmr-banner-btn {
  height: 26px !important;
  padding: 0 10px !important;
  gap: 5px !important;
  font-size: 12px !important;
  border: 1px solid #ffffff28 !important;
  background: #ffffff10 !important;
}
.pmr-banner-close { width: 24px !important; height: 24px !important; padding: 0 !important }
.pm-reader .spin { animation: pmr-spin .9s linear infinite }
@keyframes pmr-spin { to { transform: rotate(360deg) } }
.pmr-body { display: flex; position: relative; flex: 1; min-height: 0; min-width: 0 }
.pmr-original { container: pdfsource / inline-size; display:flex; flex-direction:column; flex:1; min-width:0; min-height:0 }
.pmr-source-bar {
  display:flex; flex:none; align-items:center; height:44px; padding:0 9px; gap:2px;
  background:white; color:#495566; border-bottom:1px solid #e6e9ee; font-size:13px;
  font-variant-numeric:tabular-nums; color-scheme:light;
}
.pmr-source-bar strong { font-weight:520; color:#202735; margin-right:auto; padding-left:6px }
.pmr-source-bar i { height:14px; width:1px; background:#e1e4e9; margin:0 5px }
.pmr-source-bar span { flex: 1 }
.pmr-source-bar label { white-space:nowrap; font-size:12.5px }
.pmr-source-bar input { color:#181f2a; background:transparent; text-align:center; width:3.4ch; border:none; padding:3px 0; border-radius:3px }
.pmr-source-bar input:hover { background:#f2f4f7 }
.pmr-source-bar button { height:29px; min-width:28px; padding:0 5px; font-size:12.5px }
.pmr-source-bar button svg { width:16px; height:16px }
.pm-reader .pmr-source-bar button:hover:enabled,.pmr-source-bar button[aria-pressed=true] { color:#245bba; background:#eef4ff }
.pmr-source-bar :is(button,input):focus-visible { outline:2px solid #76a5fa }
.comparing .pmr-stage { background:#f0f2f5; padding:10px }
.comparing .pmr-paper > canvas { box-shadow:0 1px 4px #162c4615 }
.pmr-boundary { position:absolute; z-index:1; pointer-events:none; outline:1px solid #588afa91; border-radius:1px }
.pmr-boundary.active { outline:1.5px solid #4779df; background:#527def12 }
.pmr-divider { width:1px; flex:none; position:relative; z-index:2; background:#d8dde5; cursor:col-resize; touch-action:none }
.pmr-divider::before { content:""; position:absolute; inset:0 -5px }
.pmr-divider::after { content:""; position:absolute; top:50%; left:-2px; width:5px; height:32px; border-radius:4px; background:#aeb8c4; transform:translateY(-50%) }
.pmr-divider:is(:hover,:focus-visible)::after,.dragging .pmr-divider::after { background:#5381de }
.dragging { cursor:col-resize }
.dragging :is(.pmr-original,.pm-parsed) { pointer-events:none }
.comparing .pmr-notes { position:absolute; inset:0 0 0 auto; z-index:5; width:min(320px,90cqw); box-shadow:-10px 0 18px #0003 }
@container pdfsource (width < 405px) {
  .pmr-source-bar strong { display:none }
  .pmr-source-bar { padding-inline:5px; gap:0 }
}
@container pdfsource (width < 335px) {
  .pmr-source-bar i { margin-inline:2px }
  .pmr-source-bar button { min-width:24px; padding:0 3px }
}
.pmr-stage {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: 4px 4cqw;
  outline: none;
  overscroll-behavior: contain;
  overflow-anchor: none;
  scrollbar-width: none;
  scrollbar-color: #686d6c transparent;
  user-select: text;
  -webkit-user-select: text;
}
.pmr-stage::-webkit-scrollbar { display:none }
.pmr-message {
  position: absolute;
  top: 45%;
  left: 50%;
  transform: translateX(-50%);
  color: #bfc3c2;
  text-align: center;
}
.pmr-spread { position: relative; margin-inline: auto }
.pmr-slot { position: absolute; left: 50%; transform: translateX(-50%); background: #fff }
.pmr-paper { position: relative; width: 100%; height: 100% }
.pmr-paper > canvas { display: block; width: 100%; height: 100%; background: white; box-shadow: 0 2px 10px #0004 }

/* PDF.js positions each selectable text run using the viewport scale and glyph transform. */
.pmr-text {
  position: absolute;
  inset: 0;
  line-height: 1;
  letter-spacing: normal;
  word-spacing: normal;
  overflow: clip;
  color-scheme: only light;
  -webkit-text-size-adjust: none;
  text-size-adjust: none;
  transform-origin: 0 0;
  --scale-round-x: 1px;
  --scale-round-y: 1px;
  --min-font-size: 1;
  --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
}
.pmr-text :is(span, br) {
  position: absolute;
  color: transparent;
  white-space: pre;
  cursor: text;
  transform-origin: 0 0;
  font-size: calc(var(--text-scale-factor) * var(--font-height, 0px));
  transform: rotate(var(--rotate, 0deg)) scaleX(var(--scale-x, 1)) scale(calc(1 / var(--min-font-size)));
  user-select: text;
  -webkit-user-select: text;
}
.pmr-text .markedContent { display: contents }
.pmr-text ::selection { background: #c2ee3288; color: transparent }
.pmr-text br::selection { background: transparent }
.pmr-text[data-main-rotation="90"] { transform: rotate(90deg) translateY(-100%) }
.pmr-text[data-main-rotation="180"] { transform: rotate(180deg) translate(-100%, -100%) }
.pmr-text[data-main-rotation="270"] { transform: rotate(270deg) translateX(-100%) }

.pmr-filmstrip {
  border-top: 1px solid var(--pmr-border);
  height: clamp(90px, 16.4cqh, 155px);
  padding-block: clamp(7px, 1.28cqh, 13px) 5px;
  gap: min(1cqw, 12px);
}
.pmr-filmstrip > button { margin-bottom: 15px }
.pmr-film {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  height: 100%;
  min-width: 0;
  gap: min(2.3cqw, 30px);
}
.pmr-film .pmr-thumb {
  flex: 0 1 auto;
  height: 100%;
  min-width: 0;
  padding: 0;
  flex-direction: column;
  gap: 6px;
  font-size: clamp(12px, 1.25cqw, 15px);
  line-height: 1.2;
}
.pmr-thumb span { flex: 1; min-height: 0; max-width: 100%; aspect-ratio: .72; background: #272a2b }
.pmr-thumb canvas { display: block; object-fit: contain; width: 100%; height: 100% }
.pmr-thumb:hover span { outline: 1px solid #ddd; outline-offset: 2px }
.pmr-thumb[aria-current] span { outline: 2px solid var(--pmr-lime); outline-offset: 2px }
.pmr-notes {
  display: flex;
  flex-direction: column;
  gap: 14px;
  flex: none;
  width: min(330px, 35cqw);
  padding: 18px;
  border-left: 1px solid var(--pmr-border);
  background: var(--pmr-dark);
  overflow-y: auto;
  overflow-wrap: anywhere;
}
.pmr-notes > div { display: flex; align-items: center; justify-content: space-between }
.pmr-notes :is(h3, p) { margin: 0 }
.pmr-notes h3 { font-size: 17px }
.pmr-notes small, .pmr-notes p { color: #b7bcba; line-height: 1.8; font-size: 13px }
.pmr-notes .import-note{font-size:13px;border-top:1px solid #45494c;padding-top:10px}
.pmr-notes .import-note p{white-space:pre-line;margin-top:6px}
.pmr-notes textarea {
  width: 100%;
  min-height: 140px;
  flex: 1;
  font: inherit;
  font-size: 14px;
  line-height: 1.8;
  resize: none;
  padding: 12px;
  color: inherit;
  background: #222526;
  border: 1px solid var(--pmr-border);
  border-radius: 4px;
  outline-color: var(--pmr-lime);
}
.pmr-record {
  max-width: 740px;
  margin: 5cqh auto;
  padding: clamp(20px, 5cqw, 60px);
  background: #fff;
  color: #191c1d;
  line-height: 1.8;
  overflow-wrap: anywhere;
}
.pmr-record small { display: flex; align-items: center; gap: 8px; color: #595d5f }
.pmr-record h1 { font: 600 clamp(24px, 3.5cqw, 38px)/1.25 Georgia, serif }
.pmr-record h3 { border-top: 1px solid #ccc; padding-top: 22px; font-size: 16px }
.pmr-csv { width: max-content; min-width: 100%; font-size: 14px; padding: 16px 0 }
.pmr-csv table { border-spacing: 0; width: 100%; line-height: 1.7; text-align: left; font-variant-numeric: tabular-nums }
.pmr-csv th { position: sticky; top: -4px; color: var(--pmr-lime); background: #272b2b }
.pmr-csv :is(td, th) { max-width: 400px; padding: 10px 16px; border-bottom: 1px solid var(--pmr-border); white-space: pre-wrap; overflow-wrap: anywhere }
.pmr-csv tr:hover td { background: #ffffff06 }

@container reader (max-width: 910px) {
  .pmr-actions { gap: .7cqw }
  .pmr-bar button { gap: 6px }
}
@container reader (max-width: 1150px) {
  .pmr-bar.parsed .pmr-actions > button span { display:none }
  .pmr-bar.parsed .pmr-actions { gap:5px }
  .pmr-bar.parsed { gap:10px; padding-inline:10px }
}
@container reader (max-width: 860px) {
  .pmr-bar.parsed .pmr-mode-group button svg { display:none }
  .pmr-bar.parsed .pmr-mode-group button { padding-inline:7px }
  .pmr-bar.parsed .pmr-actions { padding-left:6px; gap:1px }
  .pmr-bar.parsed .pmr-zoom { gap:1px }
  .pmr-bar.parsed .pmr-zoom button { padding-inline:3px }
}
@container reader (max-width: 675px) {
  .pmr-bar.parsed .pmr-zoom .pmr-percent { display:none }
  .pmr-bar.parsed .pmr-filename { display:none }
  .pmr-bar.parsed .pmr-document { flex:0 0 auto }
  .pmr-bar.parsed .pmr-actions { margin-left:auto }
}
@container reader (max-width: 610px) {
  .pmr-bar.parsed .pmr-mode-group button span { display:none }
  .pmr-bar.parsed .pmr-mode-group button svg { display:block }
  .pmr-bar.parsed { gap:5px; padding-inline:5px }
}
@container reader (max-width: 770px) {
  .pmr-actions span { display: none }
  .pmr-notes { position: absolute; inset: 0 0 0 auto; width: min(300px, 90cqw); box-shadow: -10px 0 18px #0003 }
}
@container reader (max-width: 570px) {
  .pmr-document .pmr-filename, .pmr-page span { display: none }
  .pmr-bar button { min-width: 26px; padding-inline: 3px }
  .pmr-bar { gap: 5px; height: 42px }
  .pmr-filmstrip { gap: 1px; padding-inline: 3px }
  .pmr-actions { padding-left: 6px; gap: 0 }
}
@container reader (max-width: 410px) {
  .pmr-zoom .pmr-percent { display: none }
  .pmr-bar { overflow-x: auto; scrollbar-width:none }
  .pmr-document { flex:none }
  .pmr-actions { margin-left: auto }
}
@container reader (max-width: 345px) {
  .pmr-zoom { display:none }
  .pmr-actions { padding-left: 4px }
}
</style>
