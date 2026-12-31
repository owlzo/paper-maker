<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import PreviewZoom from './PreviewZoom.vue'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import PdfPage from './PdfPage.vue'
import { discardProof } from './renderPaper'
import {
  currentPage, layoutPages, positionAt, restorePosition, scrollAtProgress, visibleRange, type Layout, type Size,
} from './continuous'

const props = defineProps<{ bytes: Uint8Array; follow?: number }>()
const emit = defineEmits<{ error: [message: string]; ready: [] }>()

type Proof = { task: PDFDocumentLoadingTask; doc: PDFDocumentProxy; sizes: Size[] }
const current = shallowRef<Proof>()
const pending = shallowRef<Proof>()
const stage = ref<HTMLElement>()
const issue = ref('')
const area = shallowRef<Size>({ width: 0, height: 0 })
const offset = ref(0)
const percent = ref(100)

function stackFor(proof?: Proof) {
  const fit = Math.min(1, 880 / Math.max(area.value.width, 1))
  return layoutPages(proof?.sizes ?? [], area.value, fit * percent.value / 100, false)
}
const layout = computed(() => stackFor(current.value))
const nextLayout = computed(() => stackFor(pending.value))
const page = computed(() => currentPage(layout.value, offset.value))

function targetOffset(stack: Layout, previous: Layout) {
  return previous.pages.length
    ? restorePosition(stack, positionAt(previous, offset.value))
    : scrollAtProgress(stack, props.follow ?? 0)
}

function layerFor(proof: Proof, stack: Layout, top: number, staging: boolean) {
  const { first, last } = visibleRange(stack, top)
  const pages = stack.pages.slice(first - 1, last)
  // Preload neighbours only for the displayed version.
  const visible = staging ? pages.filter(box => box.top < top + stack.viewport && box.top + box.height > top) : pages
  return { proof, stack, pages: visible, staging }
}
const staged = computed(() => pending.value &&
  layerFor(pending.value, nextLayout.value, targetOffset(nextLayout.value, layout.value), true))
const layers = computed(() => {
  const result = current.value ? [layerFor(current.value, layout.value, offset.value, false)] : []
  if (staged.value) result.push(staged.value)
  return result
})

const observer = new ResizeObserver(([entry]) => {
  const { width, height } = entry.contentRect
  if (width && height) area.value = { width: Math.floor(width), height: Math.floor(height) }
})
onMounted(() => observer.observe(stage.value!))
onBeforeUnmount(() => {
  observer.disconnect()
  retire(current.value?.task)
})

function retire(task?: PDFDocumentLoadingTask) {
  // Unmount the page components and cancel their render tasks before destroying the worker.
  if (task) void nextTick(() => task.destroy().catch(() => {}))
}

function discardPending() {
  const task = pending.value?.task
  pending.value = undefined
  retire(task)
}

function reportError() {
  discardProof(props.bytes)
  discardPending()
  issue.value = current.value ? '预览更新失败，已保留上一版。' : '无法预览排版结果，请重新生成 PDF。'
  emit('error', issue.value)
}

watch(() => props.bytes, async (bytes, _, cleanup) => {
  let disposed = false
  let task: PDFDocumentLoadingTask | undefined
  cleanup(() => {
    disposed = true
    retire(task)
    discardPending()
  })
  issue.value = ''
  try {
    const api = await import('pdfjs-dist/legacy/build/pdf.mjs')
    if (disposed) return
    api.GlobalWorkerOptions.workerSrc = pdfWorker
    const base = new URL(import.meta.env.BASE_URL + 'pdfjs/', document.baseURI).href
    task = api.getDocument({
      // PDF.js transfers the buffer to its worker. Keep the original for saving.
      data: new Uint8Array(bytes),
      cMapUrl: base + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/',
      wasmUrl: base + 'wasm/',
      iccUrl: base + 'iccs/',
    })
    const doc = await task.promise
    if (disposed) return
    const first = await doc.getPage(1)
    if (disposed) return
    const { width, height } = first.getViewport({ scale: 1 })
    pending.value = { task, doc, sizes: Array<Size>(doc.numPages).fill({ width, height }) }
    task = undefined // The pending proof now owns the worker.
  } catch {
    if (disposed) return
    retire(task)
    task = undefined
    reportError()
  }
}, { immediate: true })

function measured(proof: Proof, number: number, width: number, height: number) {
  const owner = pending.value?.doc === proof.doc ? pending : current
  const data = owner.value
  if (!data || data.doc !== proof.doc) return
  const old = data.sizes[number - 1]
  if (old && (old.width !== width || old.height !== height)) {
    owner.value = { ...data, sizes: data.sizes.with(number - 1, { width, height }) }
  }
}

// Keying layers by PDF.js document ID promotes the already painted canvases in place.
const painted = new Set<number>()
function revealWhenReady() {
  const layer = staged.value
  if (!layer?.pages.length || !layer.pages.every(box => painted.has(box.number))) return
  const previous = current.value?.task
  current.value = layer.proof
  pending.value = undefined
  retire(previous)
  nextTick(() => {
    if (stage.value && current.value?.doc === layer.proof.doc) emit('ready')
  })
}

function onPaint(proof: Proof, number: number) {
  if (pending.value?.doc !== proof.doc) return
  painted.add(number)
  revealWhenReady()
}

watch(staged, (layer, previous) => {
  if (layer?.proof.doc !== previous?.proof.doc) painted.clear()
  // The reader may scroll while a replacement is being drawn.
  for (const number of painted) {
    if (!layer?.pages.some(box => box.number === number)) painted.delete(number)
  }
  revealWhenReady()
})

watch(layout, (stack, previous) => {
  const el = stage.value
  if (!el || !stack.pages.length) return
  const center = previous.pages.length ? (el.scrollLeft + previous.viewportWidth / 2) / previous.width : 0.5
  offset.value = targetOffset(stack, previous)
  nextTick(() => {
    if (stack !== layout.value) return
    el.scrollTop = offset.value
    el.scrollLeft = Math.max(0, stack.width * center - stack.viewportWidth / 2)
  })
})

// Follow changes from the editor, but leave the preview independently scrollable.
watch(() => props.follow, progress => {
  if (progress == null || !stage.value || !layout.value.pages.length) return
  offset.value = scrollAtProgress(layout.value, progress)
  stage.value.scrollTop = offset.value
}, { flush: 'post' })
</script>

<template>
  <section class="proof" aria-label="排版预览">
    <div ref="stage" class="proof-stage" tabindex="0" @scroll.passive="offset = ($event.target as HTMLElement).scrollTop">
      <p v-if="issue && !current" role="alert">{{ issue }}</p>
      <p v-else-if="!current" role="status">正在打开 PDF…</p>
      <div v-for="layer in layers" :key="layer.proof.task.docId" class="pmr-spread"
        :class="{ staging: layer.staging }" :aria-hidden="layer.staging"
        :style="{ width: layer.stack.width + 'px', height: layer.stack.height + 'px' }">
        <div v-for="box in layer.pages" :key="box.number" class="pmr-slot" :aria-label="'第 ' + box.number + ' 页'"
          :style="{ top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' }">
          <PdfPage :doc="layer.proof.doc" :page-number="box.number" :width="box.width" :height="box.height"
            @size="(num, width, height) => measured(layer.proof, num, width, height)"
            @painted="onPaint(layer.proof, $event)" @failed="pending?.doc === layer.proof.doc && reportError()" />
        </div>
      </div>
    </div>
    <PreviewZoom v-if="current && page" v-model="percent" class="proof-zoom">
      {{ page }} / {{ current.doc.numPages }}
    </PreviewZoom>
  </section>
</template>

<style scoped>
.proof { position: relative; display: flex; flex: 1; min-height: 0; min-width: 0; background: #17191a; container-type: inline-size; }
.proof-stage {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  padding: 14px 3% 62px;
  scrollbar-width: thin;
  scrollbar-color: #535657 transparent;
  overscroll-behavior: contain;
  overflow-anchor: none;
  user-select: text;
  -webkit-user-select: text;
}
.pmr-spread.staging {
  position: absolute;
  inset: 0;
  max-width: 0;
  max-height: 0;
  overflow: hidden;
  visibility: hidden;
}
.proof-stage p { text-align: center; color: var(--dim); margin-top: 20vh; }
</style>
