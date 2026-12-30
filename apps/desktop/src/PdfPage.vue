<script setup lang="ts">
import { ref, watch } from 'vue'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask, TextLayer } from 'pdfjs-dist'

const props = defineProps<{
  doc: PDFDocumentProxy
  pageNumber: number
  width: number
  height: number
}>()
const emit = defineEmits<{
  text: [pageNumber: number, text: string]
  size: [pageNumber: number, width: number, height: number]
  painted: [pageNumber: number]
  failed: [pageNumber: number]
}>()
const host = ref<HTMLDivElement>()
const loading = ref(true)
const failed = ref(false)

function release(canvas?: HTMLCanvasElement) {
  if (!canvas) return
  canvas.remove()
  canvas.width = canvas.height = 0
}

// A zoom or sidebar resize invalidates the bitmap, but not the page or its text.
watch([host, () => props.doc, () => props.pageNumber], async ([el, doc, number], _, cleanup) => {
  if (!el) return
  let stale = false
  let page: PDFPageProxy | undefined
  let displayed: HTMLCanvasElement | undefined
  let layer: TextLayer | undefined
  let stopPaint: (() => void) | undefined
  loading.value = true
  failed.value = false
  cleanup(() => {
    stale = true
    stopPaint?.()
    layer?.cancel()
    release(displayed)
    el.replaceChildren()
    page?.cleanup()
  })

  try {
    page = await doc.getPage(number)
  } catch {
    if (stale) return
    failed.value = true
    loading.value = false
    emit('failed', number)
    emit('text', number, '')
    return
  }
  if (stale) {
    page.cleanup()
    return
  }

  const source = page
  const natural = source.getViewport({ scale: 1 })
  emit('size', number, natural.width, natural.height)
  stopPaint = watch([() => props.width, () => props.height], async ([width, height], _, cancel) => {
    if (!(width > 0 && height > 0)) return
    const scale = width / natural.width
    const viewport = source.getViewport({ scale })
    el.style.setProperty('--total-scale-factor', String(scale * source.userUnit))
    const { width: w, height: h } = viewport
    const pixelScale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(12e6 / (w * h)), 8192 / Math.max(w, h))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(viewport.width * pixelScale))
    canvas.height = Math.max(1, Math.floor(viewport.height * pixelScale))
    let task: RenderTask | undefined
    let cancelled = false
    cancel(() => {
      cancelled = true
      task?.cancel()
    })
    failed.value = false
    loading.value = !displayed
    try {
      task = source.render({ canvas, viewport, transform: [pixelScale, 0, 0, pixelScale, 0, 0] })
      await task.promise
      if (cancelled || stale) return
      // Retain the previous raster until the replacement can be displayed.
      el.prepend(canvas)
      release(displayed)
      displayed = canvas
      emit('painted', number)
    } catch {
      if (!cancelled && !stale && !displayed) {
        failed.value = true
        emit('failed', number)
      }
    } finally {
      task = undefined
      if (displayed !== canvas) release(canvas)
      if (!cancelled && !stale) loading.value = false
    }
  }, { immediate: true })

  const content = await source.getTextContent().catch(() => null)
  if (stale) return
  const text = content?.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim() ?? ''
  emit('text', number, text)
  if (!content || !text) return

  // Text positions are percentages. PDF.js sizes the layer via --total-scale-factor,
  // so changing the scale keeps the same DOM ranges and preserves selections.
  const container = document.createElement('div')
  container.className = 'pmr-text'
  try {
    const { TextLayer: Layer } = await import('pdfjs-dist/legacy/build/pdf.mjs')
    if (stale) return
    el.append(container)
    layer = new Layer({ container, textContentSource: content, viewport: natural })
    await layer.render()
  } catch (error) {
    container.remove()
    if (!stale) console.warn('PDF text layer failed', error)
  }
}, { flush: 'post' })
</script>

<template>
  <div class="pmr-page-surface" :data-page-number="pageNumber" :aria-busy="loading">
    <div ref="host" class="pmr-paper" />
    <span v-if="failed" role="alert">第 {{ pageNumber }} 页无法显示</span>
    <span v-else-if="loading" role="status">正在加载第 {{ pageNumber }} 页…</span>
  </div>
</template>

<style scoped>
.pmr-page-surface { position: relative; width: 100%; height: 100%; background: #fff }
.pmr-paper { width: 100%; height: 100% }
.pmr-page-surface > span {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: #626466;
  background: #fff;
  font-size: 14px;
  pointer-events: none;
  user-select: none;
}
</style>
