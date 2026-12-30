<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  ArrowLeft, ChevronLeft, ChevronRight, Expand, FileText, ArrowLeftRight, MessageSquareText,
  Minus, Plus, Quote, SkipBack, SkipForward, Sparkles, Languages, X,
} from 'lucide-vue-next'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { Entry } from './types'
import { preferences } from './settings'
import PdfPage from './PdfPage.vue'
import { layoutPages, pageTop, positionAt, restorePosition, visibleRange, type ReadingPosition, type Size } from './continuous'

const props = defineProps<{ item: Entry; note: string }>()
const emit = defineEmits<{
  close: []
  cite: []
  ask: []
  note: [text: string]
  translate: [text: string]
}>()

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
  if (!preferences.value.thumbnails) return []
  const count = Math.min(capacity.value, pageCount.value)
  return Array.from({ length: count }, (_, idx) => filmStart.value + idx)
})

const contextPage = computed(() => selectionPages.value[0] ?? pageNumber.value)
defineExpose({ pageNumber: contextPage, pageText, selectedText })

// The scroller's content box excludes the gutters around the page.
let observer: ResizeObserver
onMounted(() => {
  observer = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      const width = Math.floor(contentRect.width)
      const height = Math.floor(contentRect.height)
      if (target === stage.value && (area.value.width !== width || area.value.height !== height)) {
        area.value = { width, height }
      } else if (target === film.value && width && height) {
        capacity.value = Math.max(1, Math.min(14, Math.floor(width / Math.max(68, height * 0.8))))
      }
    }
  })
  observer.observe(stage.value!)
  observer.observe(film.value!)
  document.addEventListener('selectionchange', trackSelection)
})
onBeforeUnmount(() => {
  observer.disconnect()
  document.removeEventListener('selectionchange', trackSelection)
})

function trackSelection() {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !stage.value?.contains(selection.anchorNode)
    || !stage.value.contains(selection.focusNode)) {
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
  if (!isPdf.value || event.ctrlKey || event.metaKey || event.altKey) return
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
    <header class="pmr-bar">
      <div class="pmr-document">
        <template v-if="pageCount">
          <button title="上一页" aria-label="上一页" :disabled="pageNumber <= 1" @click="go(pageNumber - 1)"><ChevronLeft /></button>
          <button title="下一页" aria-label="下一页" :disabled="pageNumber >= pageCount" @click="go(pageNumber + 1)"><ChevronRight /></button>
        </template>
        <button v-else title="返回文献库" aria-label="返回文献库" @click="emit('close')"><ArrowLeft /></button>
        <button class="pmr-filename" :title="item.name + ' · 返回文献库'" @click="emit('close')"><span>{{ item.name }}</span></button>
        <label v-if="pageCount" class="pmr-page">
          <span aria-hidden="true">/</span>
          <input :value="pageNumber" aria-label="当前页码" inputmode="numeric" :style="{ width: String(pageNumber).length + 0.6 + 'ch' }"
            @focus="($event.target as HTMLInputElement).select()" @change="jump" @keydown.enter="($event.target as HTMLInputElement).blur()">
          of {{ pageCount }}
        </label>
      </div>
      <div v-if="pageCount" class="pmr-zoom">
        <button title="缩小" aria-label="缩小" :disabled="zoom <= 0.5" @click="changeZoom(-0.1)"><Minus /></button>
        <button class="pmr-percent" title="重置缩放" @click="zoom = 1">{{ Math.round(zoom * 100) }}%</button>
        <button title="放大" aria-label="放大" :disabled="zoom >= 3" @click="changeZoom(0.1)"><Plus /></button>
        <button :title="fitPage ? '适应页宽' : '显示整页'" :aria-label="fitPage ? '适应页宽' : '显示整页'" @click="fitPage = !fitPage; zoom = 1">
          <ArrowLeftRight v-if="fitPage" /><Expand v-else />
        </button>
      </div>
      <div class="pmr-actions">
        <button :title="selectedText ? '摘录选中文本到批注' : '批注'" aria-label="批注" :aria-expanded="notesOpen"
          @mousedown.prevent @click="toggleNotes"><MessageSquareText /><span>批注</span></button>
        <button :title="selectedText ? '翻译选中文本' : '翻译'" aria-label="翻译" @mousedown.prevent
          @click="emit('translate', selectedText || pageText || item.summary || item.title)"><Languages /><span>翻译</span></button>
        <button title="引用到论文" aria-label="引用" @click="emit('cite')"><Quote /><span>引用</span></button>
        <button title="AI 助手" aria-label="AI 助手" @mousedown.prevent @click="emit('ask')"><Sparkles /><span>AI 助手</span></button>
      </div>
    </header>

    <div class="pmr-body">
      <div ref="stage" class="pmr-stage" :aria-busy="loading" tabindex="0" @scroll.passive="onScroll">
        <div v-if="issue" class="pmr-message" role="alert">{{ issue }}</div>
        <div v-else-if="loading && !pageText" class="pmr-message" role="status">正在打开…</div>
        <div v-if="pdf && !issue" class="pmr-spread" :style="{ width: layout.width+'px', height: layout.height+'px' }">
          <div v-for="box in renderedPages" :key="box.number" class="pmr-slot"
            :aria-label="'第 ' + box.number + ' 页'"
            :style="{top:box.top+'px', width:box.width+'px', height:box.height+'px'}">
            <PdfPage :doc="pdf" :page-number="box.number" :width="box.width" :height="box.height"
              @size="measured" @text="rememberText" />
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

    <nav v-show="pageCount && preferences.thumbnails" class="pmr-filmstrip" aria-label="页面缩略图">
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
  padding-left: clamp(8px, 2.1cqw, 28px);
  gap: clamp(5px, 2.8cqw, 45px);
}
.pmr-actions button svg { width: 19px; height: 19px }
.pmr-body { display: flex; position: relative; flex: 1; min-height: 0; min-width: 0 }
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
