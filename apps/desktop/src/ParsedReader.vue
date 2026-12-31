<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  BookmarkPlus, Check, CheckSquare, ChevronDown, Copy, Download, Ellipsis, Eye, EyeOff, FileJson2,
  Languages, ListTree, LoaderCircle, LocateFixed, Minus, Plus, RefreshCw,
  Sparkles, Square, SquareMinus, SquareStop, Type, X,
} from 'lucide-vue-next'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import { paperTitleId } from './readingLayout'
import type { Entry } from './types'
import { sectionsOf, translatableText, type ParsedBlock } from './mineru'
import { saveBlockTranslations, type LoadedParsed } from './parsedStore'
import { messagesForBlockTranslate, parseTranslatedBlocks } from './preferences'
import { activeModel, preferences } from './settings'
import MarkdownBlock from './MarkdownBlock.vue'

const props = defineProps<{
  item: Entry
  blobId: string
  parsed: LoadedParsed
  compare: boolean
  pdfPage: number
  linked: boolean
  pointing?: string
  selectedIds: string[]
  highlightedId?: string
}>()

const emit = defineEmits<{
  'update:selectedIds': [ids: string[]]
  ask: []
  locate: [block: ParsedBlock]
  hover: [id: string]
  page: [page: number]
  excerpt: [text: string]
  export: [format: 'md' | 'json']
  settings: []
  notify: [message: string]
}>()

const native = isTauri()
const showOutline = ref(false)
const scroller = ref<HTMLElement>()
const article = ref<HTMLElement>()
const menu = ref<InstanceType<typeof ContextMenu>>()
const moreButton = ref<HTMLButtonElement>()
const dataDialog = ref<HTMLDialogElement>()
const jsonText = ref('')
const copyStatus = ref('')
const showTranslations = ref(preferences.value.showTranslations)
const fontSize = ref(0)
const hiddenTranslations = ref(new Set<string>())
watch(() => preferences.value.showTranslations, enabled => {
  showTranslations.value = enabled
  hiddenTranslations.value.clear()
})
const lastClickedId = ref('')
const flashId = ref('')
let flashTimer: number | undefined

const blocks = computed(() => props.parsed.doc.blocks)
const sections = computed(() => sectionsOf(blocks.value))
const selectedSet = computed(() => new Set(props.selectedIds))
const selectedCount = computed(() => props.selectedIds.length)
const lang = computed(() => preferences.value.translation)
const translations = computed(() => props.parsed.translations[lang.value] || {})

const translatableBlocks = computed(() => blocks.value.filter(b => !!translatableText(b)))
const hasTranslations = computed(() => Object.keys(translations.value).length > 0)
const anyVisible = computed(() => showTranslations.value &&
  Object.keys(translations.value).some(id => !hiddenTranslations.value.has(id)))
function toggleTranslations() {
  showTranslations.value = !anyVisible.value
  hiddenTranslations.value.clear()
}
function revealTranslations(blocks: ParsedBlock[]) {
  // If the reader hid everything, reveal just the requested passages.
  if (!showTranslations.value) {
    hiddenTranslations.value = new Set(Object.keys(translations.value))
    showTranslations.value = true
  }
  for (const block of blocks) hiddenTranslations.value.delete(block.id)
}

const activeSectionId = ref(sections.value[0]?.id || '')
const titleId = computed(() => paperTitleId(blocks.value, props.item.title))
const byPage = computed(() => {
  const result = new Map<number, string>()
  for (const b of blocks.value) if (b.page && !result.has(b.page)) result.set(b.page, b.id)
  return result
})
function blockElement(id: string) {
  return article.value?.querySelector<HTMLElement>('[data-block-id="' + CSS.escape(id) + '"]')
}
function point(id: string) {
  emit('hover', id)
}
function locate(block: ParsedBlock, event?: MouseEvent) {
  if (!props.compare || !block.page || (event && (event.detail !== 1 || !window.getSelection()?.isCollapsed ||
      (event.target as HTMLElement).closest('button, a, input, pre')))) return
  emit('locate', block)
}
function displayLevel(b: ParsedBlock) {
  return b.id === titleId.value ? 1 : Math.max(2, b.level || 2)
}

async function copyText(block?: ParsedBlock) {
  try {
    await navigator.clipboard.writeText(block ? block.markdown : props.parsed.doc.markdown)
    emit('notify', block ? '已复制此段' : '已复制全文')
  } catch { emit('notify', '复制失败，请检查剪贴板权限') }
}
function showData() {
  // Only allocate a formatted copy on demand. The reading surface remains
  // mounted underneath the dialog with its scroll position and selection.
  jsonText.value = JSON.stringify(props.parsed.doc, null, 2)
  copyStatus.value = ''
  dataDialog.value?.showModal()
}
async function copyData() {
  try {
    await navigator.clipboard.writeText(jsonText.value)
    copyStatus.value = '已复制'
  } catch { copyStatus.value = '复制失败，请选中后手动复制' }
}
function moreMenu(event: MouseEvent) {
  showOutline.value = false
  menu.value?.open(event, [
    { label: '复制全文', icon: Copy, run: () => void copyText() },
    { label: '导出 Markdown', icon: Download, run: () => emit('export', 'md') },
    { label: '导出 JSON', icon: Download, run: () => emit('export', 'json') },
    { label: '查看解析数据', icon: FileJson2, divider: true, run: showData },
  ])
}
function blockMenu(block: ParsedBlock, e: MouseEvent) {
  const items: MenuItem[] = [
    { label: '复制此段', icon: Copy, run: () => void copyText(block) },
    { label: '摘录到批注', icon: BookmarkPlus, run: () => addExcerpt(block) },
    { label: '就此段问 AI', icon: Sparkles, run: () => askSingle(block) },
  ]
  if (block.kind === 'heading') items.push({label: '选择或取消整节', icon: CheckSquare, run: () => toggleSection(block.id)})
  if (props.compare && block.page) items.push({ label: '定位到 PDF 原文', icon: LocateFixed, run: () => locate(block) })
  if (translations.value[block.id]) items.push({label: '重新翻译此段', icon: RefreshCw,
    disabled: translating.value, run: () => void runTranslate([block], true) })
  menu.value?.open(e, items)
}

function translateMenu(event: MouseEvent) {
  showOutline.value = false
  menu.value?.open(event, [
    {label: '翻译所选段落', icon: Languages, disabled: !selectedCount.value, run: () => translateSelected() },
    {label: '翻译当前章节', icon: Languages, run: translateCurrentSection},
    {label: '翻译全文', icon: Languages, run: translateAll},
  ])
}

function fontMenu(event: MouseEvent) {
  showOutline.value = false
  menu.value?.open(event, [
    {label: '放大字号', icon: Plus, disabled: fontSize.value >= 6, run: () => { fontSize.value++ }},
    {label: '缩小字号', icon: Minus, disabled: fontSize.value <= -2, run: () => { fontSize.value-- }},
    {label: '恢复默认字号', icon: Type, run: () => { fontSize.value = 0 }},
  ])
}
const activeTranslation = (id: string) => showTranslations.value && translations.value[id] && !hiddenTranslations.value.has(id)
async function translateBlock(block: ParsedBlock) {
  if (activeTranslation(block.id)) { hiddenTranslations.value.add(block.id); return }
  const el = scroller.value
  const top = el?.scrollTop
  if (!translations.value[block.id]) await runTranslate([block])
  else revealTranslations([block])
  await nextTick()
  // Reveal the result of a click, but never pull the reader back after
  // they have continued scrolling during a slow request.
  if (!el || top === undefined || Math.abs(el.scrollTop - top) > 12) return
  const root = el.getBoundingClientRect()
  const translation = blockElement(block.id)?.querySelector('.pmp-tr')?.getBoundingClientRect()
  if (translation && translation.bottom > root.bottom) {
    el.scrollTop += Math.max(0, Math.min(translation.bottom - root.bottom + 24, translation.top - root.top - 65))
  }
}

const translating = ref(false)
const translatingIds = ref(new Set<string>())
const translateProgress = ref({ done: 0, total: 0 })
const translateError = ref('')
let cancelTranslate = false

onBeforeUnmount(() => {
  cancelTranslate = true
  clearTimeout(flashTimer)
  cancelAnimationFrame(scrollFrame)
  emit('hover', '')
})

watch([() => props.blobId, lang], () => {
  cancelTranslate = true
  translateError.value = ''
  hiddenTranslations.value = new Set()
  activeSectionId.value = sections.value[0]?.id || ''
})

watch(() => props.highlightedId, async id => {
  if (!id) return
  await nextTick()
  const el = scroller.value?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(id)}"]`)
  if (!el) return
  el.scrollIntoView({ block: 'center' })
  flashId.value = id
  clearTimeout(flashTimer)
  flashTimer = window.setTimeout(() => { if (flashId.value === id) flashId.value = '' }, 2200)
})

function updateSelection(next: Set<string>) {
  // Always keep block order consistent with document reading order.
  const ordered = blocks.value.filter(b => next.has(b.id)).map(b => b.id)
  emit('update:selectedIds', ordered)
}

function toggleBlock(block: ParsedBlock, event?: MouseEvent) {
  const next = new Set(props.selectedIds)
  if (event?.shiftKey && lastClickedId.value) {
    const a = blocks.value.findIndex(b => b.id === lastClickedId.value)
    const b = blocks.value.findIndex(b => b.id === block.id)
    if (a >= 0 && b >= 0) {
      const check = !next.has(block.id)
      const [start, end] = a < b ? [a, b] : [b, a]
      for (let i = start; i <= end; i++) {
        if (check) next.add(blocks.value[i].id)
        else next.delete(blocks.value[i].id)
      }
      lastClickedId.value = block.id
      updateSelection(next)
      return
    }
  }
  if (next.has(block.id)) next.delete(block.id)
  else next.add(block.id)
  lastClickedId.value = block.id
  updateSelection(next)
}

function sectionState(sectionId: string): 'none' | 'partial' | 'all' {
  const sec = sections.value.find(s => s.id === sectionId)
  if (!sec?.blockIds.length) return 'none'
  let count = 0
  for (const id of sec.blockIds) if (selectedSet.value.has(id)) count++
  if (count === 0) return 'none'
  return count === sec.blockIds.length ? 'all' : 'partial'
}

function toggleSection(sectionId: string) {
  const sec = sections.value.find(s => s.id === sectionId)
  if (!sec) return
  const next = new Set(props.selectedIds)
  const shouldSelect = sectionState(sectionId) !== 'all'
  for (const id of sec.blockIds) {
    if (shouldSelect) next.add(id)
    else next.delete(id)
  }
  updateSelection(next)
}

function selectAll() {
  emit('update:selectedIds', blocks.value.map(b => b.id))
}

function clearSelection() {
  emit('update:selectedIds', [])
}

function jumpToSection(sectionId: string) {
  showOutline.value = false
  activeSectionId.value = sectionId
  const targetId = sections.value.find(s => s.id === sectionId)?.blockIds[0] || sectionId
  const el = scroller.value?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(targetId)}"]`)
  el?.scrollIntoView({ block: 'start' })
}

function askSingle(block: ParsedBlock) {
  emit('update:selectedIds', [block.id])
  emit('ask')
}

function addExcerpt(block: ParsedBlock) {
  const label = block.page > 0 ? `第 ${block.page} 页 · ${block.id}` : block.id
  const text = block.caption || block.markdown.replace(/^#+\s*/, '')
  emit('excerpt', `「${text.trim()}」 — ${label}`)
}

async function runTranslate(targets: ParsedBlock[], force = false) {
  if (translating.value) return
  translateError.value = ''
  const relevant = targets.filter(b => translatableText(b))
  if (!relevant.length) { emit('notify', '所选内容没有可翻译的文字'); return }
  revealTranslations(relevant)
  const queue = relevant.filter(b => force || !translations.value[b.id])
  if (!queue.length) return
  if (!native) {
    translateError.value = '浏览器预览不连接模型接口，请在桌面版配置模型后使用翻译。'
    return
  }
  if (!activeModel.value) {
    translateError.value = '尚未配置 AI 模型，请先在设置中填写接口和密钥。'
    emit('settings')
    return
  }
  translating.value = true
  cancelTranslate = false
  translateProgress.value = { done: 0, total: queue.length }
  const model = activeModel.value
  const prefs = preferences.value
  const targetLang = lang.value
  const blobId = props.blobId

  // Build batches of up to 5 blocks / ~3200 chars so models preserve delimiters reliably.
  const batches: ParsedBlock[][] = []
  let current: ParsedBlock[] = []
  let chars = 0
  for (const block of queue) {
    const len = translatableText(block).length
    if (current.length && (current.length >= 5 || chars + len > 3200)) {
      batches.push(current)
      current = []
      chars = 0
    }
    current.push(block)
    chars += len
  }
  if (current.length) batches.push(current)

  let failures = 0
  try {
    for (const batch of batches) {
      if (cancelTranslate) break
      translatingIds.value = new Set(batch.map(b => b.id))
      const payload = batch.map(b => ({ id: b.id, text: translatableText(b) }))
      try {
        const messages = messagesForBlockTranslate(prefs, payload)
        const raw = await invoke<string>('chat', { ...model, messages })
        if (cancelTranslate) break
        const parsedMap = parseTranslatedBlocks(raw, payload.map(p => p.id))
        const pairs: [string, string][] = []
        const missed: ParsedBlock[] = []
        for (const block of batch) {
          const translated = parsedMap.get(block.id)
          if (translated) {
            pairs.push([block.id, translated])
            hiddenTranslations.value.delete(block.id)
          } else {
            missed.push(block)
          }
        }
        if (pairs.length) {
          await saveBlockTranslations(blobId, targetLang, pairs)
          translateProgress.value = { ...translateProgress.value, done: translateProgress.value.done + pairs.length }
        }
        // Fallback single-block retry for any missed ID in a multi-block batch.
        for (const block of missed) {
          if (cancelTranslate) break
          try {
            const singleMessages = messagesForBlockTranslate(prefs, [{ id: block.id, text: translatableText(block) }])
            const singleRaw = await invoke<string>('chat', { ...model, messages: singleMessages })
            if (cancelTranslate) break
            const clean = parseTranslatedBlocks(singleRaw, [block.id]).get(block.id)
            if (clean) {
              await saveBlockTranslations(blobId, targetLang, [[block.id, clean]])
              hiddenTranslations.value.delete(block.id)
              translateProgress.value = { ...translateProgress.value, done: translateProgress.value.done + 1 }
            } else {
              failures++
            }
          } catch {
            failures++
          }
        }
      } catch (e) {
        failures += batch.length
        translateError.value = typeof e === 'string' ? e : '翻译请求失败，请检查模型配置或网络。'
        break
      }
    }
  } finally {
    translating.value = false
    translatingIds.value = new Set()
    if (!cancelTranslate && failures && !translateError.value) translateError.value = '部分段落未能翻译，已保留成功的译文。'
  }
}

function stopTranslate() {
  cancelTranslate = true
}

function translateSelected(force = false) {
  const chosen = blocks.value.filter(b => selectedSet.value.has(b.id))
  void runTranslate(chosen, force)
}

function translateCurrentSection() {
  const currentSecId = activeSectionId.value || sections.value[0]?.id
  const sec = sections.value.find(s => s.id === currentSecId) || sections.value[0]
  if (!sec) return
  const idSet = new Set(sec.blockIds)
  void runTranslate(blocks.value.filter(b => idSet.has(b.id)))
}

function translateAll() {
  void runTranslate(translatableBlocks.value)
}

// Each side owns its own scroll position. Synchronize only on page changes,
// and never snap either reader back in response to its own scroll event.
let currentPage = 0
let scrollFrame = 0
let programmaticTop: number | undefined
function followPdf() {
  if (!props.compare || !props.linked || !props.pdfPage || currentPage === props.pdfPage) return
  const target = blockElement(byPage.value.get(props.pdfPage) || '')
  const el = scroller.value
  if (!el || !target) return
  currentPage = props.pdfPage
  el.scrollTop = props.pdfPage === 1 ? 0 : target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 20
  programmaticTop = el.scrollTop
}
watch([() => props.pdfPage, () => props.compare, () => props.linked, article], followPdf, {flush: 'post'})
function onScroll() {
  if (scrollFrame) return
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0
    const root = scroller.value
    const rows = article.value?.children
    if (!root || !rows || !rows.length) return
    const threshold = root.getBoundingClientRect().top + 64
    let lo = 0
    let hi = rows.length - 1
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (rows[mid].getBoundingClientRect().bottom < threshold) lo = mid + 1
      else hi = mid
    }
    const block = blocks.value[lo]
    if (!block) return
    activeSectionId.value = block.sectionId
    if (programmaticTop !== undefined && Math.abs(root.scrollTop - programmaticTop) < 1) return
    programmaticTop = undefined
    if (block.page && currentPage !== block.page) {
      currentPage = block.page
      if (props.compare && props.linked && props.pdfPage !== currentPage) emit('page', currentPage)
    }
  })
}
</script>
<template>
  <div class="pm-parsed" aria-label="解析结果">
    <div class="pmp-subbar" role="group" aria-label="正文工具栏">
      <strong>正文</strong>
      <button type="button" class="pmp-directory" :aria-expanded="showOutline" aria-label="章节目录" title="章节目录"
        @click="showOutline = !showOutline" @keydown.esc.stop="showOutline = false">
        <ListTree />目录
      </button>
      <span class="pmp-flex" />
      <button type="button" class="pmp-font" aria-label="调节正文字号" title="调节正文字号" aria-haspopup="menu" @click="fontMenu">Aa</button>
      <button v-if="hasTranslations" type="button" class="pmp-visible" aria-label="译文" :aria-pressed="anyVisible"
        :title="anyVisible ? '隐藏全部译文' : '显示已有译文'" @click="toggleTranslations">
        <Eye v-if="anyVisible"/><EyeOff v-else/>译文
      </button>
      <button v-if="!translating" type="button" class="pmp-translate" aria-haspopup="menu" title="选择翻译范围" @click="translateMenu">
        翻译<ChevronDown />
      </button>
      <button v-else type="button" class="pmp-stop" title="停止后续翻译" aria-label="停止后续翻译" @click="stopTranslate">
        <SquareStop /><span>{{ translateProgress.done }}/{{ translateProgress.total }}</span>
      </button>
      <button ref="moreButton" type="button" aria-label="更多阅读操作" title="更多阅读操作" aria-haspopup="menu" @click="moreMenu">
        <Ellipsis />
      </button>
    </div>

    <div v-if="translateError" class="pmp-error" role="alert">
      <span>{{ translateError }}</span>
      <button type="button" aria-label="关闭翻译提示" @click="translateError = ''"><X /></button>
    </div>

    <div class="pmp-workspace">
      <button v-if="showOutline" class="pmp-scrim" aria-label="关闭目录" @click="showOutline = false"></button>
      <aside v-if="showOutline" class="pmp-outline" aria-label="论文章节大纲" @keydown.esc.stop="showOutline=false">
        <div class="pmp-outline-head">
          <button type="button" title="全选或取消全选" @click="selectedCount === blocks.length ? clearSelection() : selectAll()">
            <CheckSquare v-if="selectedCount === blocks.length"/><SquareMinus v-else-if="selectedCount"/><Square v-else/>
          </button>
          <strong>章节目录</strong><span class="pmp-flex"/>
          <button aria-label="关闭章节目录" @click="showOutline=false"><X /></button>
        </div>
        <div class="pmp-outline-list">
          <div v-for="sec in sections" :key="sec.id" class="pmp-outline-item"
            :class="{ current: activeSectionId === sec.id }" :style="{paddingLeft: Math.max(0,sec.level-1)*10+'px'}">
            <button type="button" :title="'选择整节 · ' + sec.title" @click.stop="toggleSection(sec.id)">
              <CheckSquare v-if="sectionState(sec.id) === 'all'" />
              <SquareMinus v-else-if="sectionState(sec.id) === 'partial'" />
              <Square v-else />
            </button>
            <button type="button" class="pmp-sec-title" :title="sec.title" @click="jumpToSection(sec.id)">
              <span>{{ sec.title }}</span><small v-if="sec.page">{{ sec.page }}</small>
            </button>
          </div>
        </div>
      </aside>
      <div ref="scroller" class="pmp-scroll" tabindex="0" aria-label="论文正文" @scroll.passive="onScroll"
        @mouseleave="point('')" @keydown.esc.stop="showOutline = false">
        <div class="pmp-paper" :style="{ '--font-step': fontSize + 'px' }">
          <h1 v-if="!titleId && item.title && !item.inferredTitle && item.title !== item.name" class="pmp-title">{{ item.title }}</h1>
          <article ref="article" class="pmp-doc">
            <section v-for="(block, index) in blocks" :key="block.id" :data-block-id="block.id" :data-page-number="block.page || undefined"
              class="pmp-row" :class="{
                selected: selectedSet.has(block.id), flash: flashId === block.id || pointing === block.id,
                heading: block.kind === 'heading' || block.id === titleId,
                title: block.id === titleId, metadata: /^arXiv\s*:/i.test(block.markdown), footnote: block.footnote,
              }" @mouseenter="point(block.id)" @mouseleave="point('')">
              <div class="pmp-block">
                <button type="button" class="pmp-check" :aria-pressed="selectedSet.has(block.id)"
                  :aria-label="'选择段落 ' + block.id" title="选择段落，按住 Shift 连选" @click="toggleBlock(block, $event)">
                  <CheckSquare v-if="selectedSet.has(block.id)"/><Square v-else/>
                </button>
                <div class="pmp-content" @click="locate(block, $event)">
                  <MarkdownBlock
                    :markdown="block.markdown"
                    :kind="block.id === titleId ? 'heading' : block.kind"
                    :level="displayLevel(block)"
                    :table-rows="block.tableRows"
                    :image-url="block.imageName ? parsed.imageUrls[block.imageName] : undefined"
                    :caption="block.caption"
                  />
                </div>
                <div class="pmp-tools">
                  <button v-if="translatableText(block)" type="button"
                    :title="activeTranslation(block.id) ? '收起此段译文' : translations[block.id] ? '显示此段译文' : '翻译此段'"
                    :disabled="translating && !translations[block.id]" @click="translateBlock(block)">
                    <EyeOff v-if="activeTranslation(block.id)" /><Eye v-else-if="translations[block.id]"/><Languages v-else/>
                  </button>
                  <button type="button" title="更多段落操作" aria-haspopup="menu" @click="blockMenu(block, $event)"><Ellipsis /></button>
                </div>
                <div v-if="translatingIds.has(block.id)" class="pmp-tr loading" role="status">
                  <LoaderCircle class="spin" />正在翻译为{{ lang }}…
                </div>
                <div v-else-if="activeTranslation(block.id)" class="pmp-tr" aria-label="段落译文">
                  <MarkdownBlock :markdown="translations[block.id].replace(/^#+\s*/, '')" />
                </div>
              </div>
              <div v-if="block.page && blocks[index+1] && block.page !== blocks[index+1].page" class="pmp-break">
                <button type="button" v-if="compare" :title="'定位到 PDF 第 ' + block.page + ' 页'" @click="emit('page', block.page)">第 {{ block.page }} 页</button>
                <span v-else>第 {{ block.page }} 页</span>
              </div>
            </section>
          </article>
        </div>
      </div>
      <div v-if="selectedCount" class="pmp-selection" role="group" aria-label="已选段落操作">
        <button type="button" title="清空所选段落" @click="clearSelection"><X/>已选 {{ selectedCount }} 段</button>
        <button type="button" :disabled="translating" @click="translateSelected()"><Languages/>翻译所选</button>
        <button type="button" class="ask" @click="emit('ask')"><Sparkles/>问 AI</button>
      </div>
    </div>
    <ContextMenu ref="menu" label="阅读操作" light />
    <dialog ref="dataDialog" class="pmp-data" aria-labelledby="pmp-data-title" @keydown.stop
      @click.self="dataDialog?.close()" @close="jsonText = ''; moreButton?.focus({preventScroll:true})">
      <div class="pmp-data-head">
        <strong id="pmp-data-title">解析数据 · JSON</strong>
        <span class="pmp-flex" :title="item.name">{{ item.name }}</span>
        <button type="button" aria-label="关闭解析数据" title="关闭" autofocus @click="dataDialog?.close()"><X /></button>
      </div>
      <pre v-if="jsonText" class="pmp-json" tabindex="0" aria-label="结构化解析数据">{{ jsonText }}</pre>
      <div class="pmp-data-actions">
        <span role="status">{{ copyStatus }}</span>
        <button type="button" @click="copyData"><Check v-if="copyStatus === '已复制'"/><Copy v-else/>复制 JSON</button>
      </div>
    </dialog>
  </div>
</template>
<style scoped>
.pm-parsed {
  container: parsed / inline-size;
  flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column;
  background: white; color: #202630; color-scheme: light;
  --blue: #245bba; --hairline: #e6e9ee;
}
.pmp-subbar,.pmp-outline-head,.pmp-outline-item,.pmp-error,.pmp-selection,.pmp-break { display: flex; align-items: center }
.pmp-flex { flex: 1 }
.pmp-subbar {
  flex: none; height: 44px; background: #fff; border-bottom: 1px solid var(--hairline);
  padding: 0 10px 0 15px; gap: 4px; color: #495566; font-size: 13px;
}
.pmp-subbar strong { flex:none; color:#202735; font-weight:520; margin-right:5px }
.pm-parsed button { min-width: 28px; height: 29px; padding: 0 6px; border-radius: 5px; gap: 5px; font-size: inherit; color: inherit }
.pm-parsed button:active:enabled { transform: scale(.97) }
.pm-parsed button:focus-visible { outline: 2px solid #76a5fa; outline-offset: -1px }
.pm-parsed button svg { width: 16px; height: 16px; stroke-width: 1.8 }
.pm-parsed button:hover:enabled,.pm-parsed button[aria-expanded=true],.pmp-subbar button[data-menu-open],
.pmp-subbar button[aria-pressed=true] { color: #194eab; background: #eef4ff }
.pmp-subbar .pmp-font { font-size:15px; letter-spacing:-.4px; font-weight:500 }
.pmp-subbar .pmp-translate svg { width:13px; height:13px }
.pmp-subbar .pmp-stop { color:#b24c35; font-variant-numeric:tabular-nums }
.pmp-workspace { display: flex; position: relative; flex: 1; min-height: 0; min-width: 0; overflow: hidden }
.pmp-scroll,.pmp-json { flex: 1; min-width: 0; min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: #b4bfcd72 transparent }
.pmp-scroll:focus-visible,.pmp-json:focus-visible { outline: 1px solid #87b5f1; outline-offset: -1px }
.pmp-data {
  width:min(760px,90vw); height:min(680px,80vh); padding:0; overflow:hidden; color:#283344; background:white;
  border:1px solid var(--hairline); border-radius:12px; box-shadow:0 18px 68px #06132740; font-size:13px;
}
.pmp-data[open] { display:flex; flex-direction:column }
.pmp-data::backdrop { background:#121b2b66 }
.pmp-data-head,.pmp-data-actions { display:flex; flex:none; align-items:center; padding:10px 14px 10px 19px; gap:12px }
.pmp-data-head strong { font-size:15px; font-weight:600 }
.pmp-data-head span { min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; color:#728097 }
.pmp-data-actions { justify-content:flex-end; color:var(--blue) }
.pmp-data-actions button { padding-inline:10px; background:#eef4ff }
.pmp-json {
  margin:0; padding:16px 20px; background:#f7f9fc; border-block:1px solid var(--hairline); color:#2d4159;
  font:13px/1.65 ui-monospace,Menlo,Consolas,monospace; white-space:pre-wrap; overflow-wrap:anywhere;
}
.pmp-json,.pmp-content,.pmp-title,.pmp-tr { user-select: text; -webkit-user-select: text }
.pmp-paper {
  --inset: clamp(34px, 6.5cqw, 70px);
  max-width: calc(76ch + 2 * var(--inset)); padding: clamp(22px,4.9cqw,46px) var(--inset) 100px;
  margin-inline: auto; font-size: calc(clamp(15px, 1.92cqw, 17px) + var(--font-step)); letter-spacing: .002em;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
}
.pmp-paper ::selection { background: #cfe2ff; color: #11264a }
.pmp-title { margin: 0 0 .65em; font-size: 1.75em; line-height: 1.24; letter-spacing: -.035em; text-wrap: balance; overflow-wrap: anywhere }
.pmp-row { position: relative; scroll-margin-top: 18px; padding: 0 33px 1.02em; margin-inline:-33px }
.pmp-row.heading { padding-bottom: .78em }
.pmp-row.heading:not(:first-child) { padding-top: .89em }
.pmp-row.title { padding-bottom: 1em }
.pmp-row.metadata { font-size: .85em; color: #8491a2; padding-bottom: .62em }
.pmp-row.footnote { font-size: .86em; color: #667384 }
.pmp-row:not(.footnote) + .pmp-row.footnote .pmp-block { border-top: 1px solid #e3e8ef; padding-top: .9em }
.pmp-block { position: relative; min-width: 0; border-radius: 3px; line-height: 1.73 }
.pmp-block::before {
  position: absolute; inset: -4px -7px; pointer-events: none; border-radius: 5px; content: '';
  transition: background-color 120ms ease, box-shadow 120ms ease;
}
.pmp-row.flash .pmp-block::before,.pmp-row.selected .pmp-block::before { background: #2865f10d; box-shadow: -2px 0 #5a89ea }
.pmp-row.selected .pmp-block::before { background: #2966ec12 }
.pmp-check,.pmp-tools { position: absolute; top: 0; z-index: 1; color: #637892; opacity: 0; pointer-events:none }
.pm-parsed .pmp-check { right: calc(100% + 6px); color: #6982a3; height: 26px; padding: 0; min-width: 26px }
.pmp-tools { left: calc(100% + 6px); display: flex; flex-direction: column; padding-left: 1px; border-radius: 6px; background: white }
.pmp-tools::before { content: ''; position: absolute; top: 0; left: -8px; bottom: 0; width: 8px }
.pmp-tools button { width: 26px; min-width: 26px; height: 26px; padding: 0 }
.pmp-row:focus-within :is(.pmp-tools,.pmp-check),.pm-parsed .pmp-check[aria-pressed=true] { opacity: 1; color: var(--blue); pointer-events:auto }
@media (hover:hover) and (pointer:fine) {
  .pmp-row:hover :is(.pmp-tools,.pmp-check) { opacity: 1; pointer-events:auto }
  .pmp-row:hover { z-index: 1 }
  .pmp-row:not(.selected,.flash):hover .pmp-block::before { background: #63799d08 }
}
@media (hover:none) { .pmp-check,.pmp-tools { opacity: 1; pointer-events:auto } }
.pmp-tr { position: relative; margin-top: .46em; padding-left: .88em; border-left: 2px solid #c4d9ed; color: #405b77; font-size: .96em; line-height: 1.82; letter-spacing: .016em }
.heading .pmp-tr { font-size: 1em; font-weight: 550 }
.title .pmp-tr { font-size: 1.14em }
.pmp-tr.loading { display:flex; align-items:center; gap:6px; font-size: 13px; color:#758598 }
.pmp-tr.loading svg { width: 14px; height: 14px }
.pmp-break { gap: 12px; color: #919ba9; font-size: 11px; padding-top: 1.55em; font-variant-numeric: tabular-nums }
.pmp-break::before,.pmp-break::after { content: ''; height: 1px; background: var(--hairline); flex: 1 }
.pmp-break button { height: 22px }
.pmp-error { color:#862f24; background: #fff3ee; padding: 5px 12px; font-size: 13px; gap: 5px; justify-content: space-between }
.pm-parsed button.pmp-scrim { position: absolute; inset: 0; width: 100%; height: 100%; background: #14203212; z-index: 3; border-radius:0; transform:none }
.pmp-outline { position: absolute; left: 8px; top: 6px; padding: 5px; z-index: 4; width: min(325px,95%); max-height: 90%; display:flex; flex-direction:column; border-radius: 10px; background: white; box-shadow: 0 5px 20px #0a1b3621, 0 0 0 1px #0f1d3514; font-size: 13px }
.pmp-outline-head { padding-bottom: 4px; gap: 4px; border-bottom: 1px solid var(--hairline) }
.pmp-outline-list { overflow-y: auto; padding-block: 4px }
.pmp-outline-item { border-radius: 5px; color: #515d6c }
.pmp-outline-item.current { color: var(--blue); background: #f0f5fd }
.pmp-outline-item .pmp-sec-title { justify-content: space-between; flex:1; min-width: 0; height: 34px }
.pmp-sec-title span { text-overflow: ellipsis; white-space: nowrap; overflow: hidden }
.pmp-sec-title small { font-size: 11px; font-variant-numeric: tabular-nums }
.pmp-selection { position:absolute; z-index:2; bottom:16px; left:50%; transform:translateX(-50%); padding:5px; gap:3px; color:#eef2f5; background:#1c2229; font-size:13px; border-radius:10px; box-shadow:0 3px 14px #131b2833 }
.pmp-selection button { padding-inline: 10px }
.pmp-selection button.ask { background:var(--lime); color:#1d260f; font-weight:550 }
@container parsed (width < 430px) {
  .pmp-subbar { padding-inline:10px 6px; gap:1px }
  .pmp-subbar button { padding-inline:5px; gap:4px }
  .pmp-subbar strong { margin-right:2px }
  .pmp-paper { font-size:calc(14px + var(--font-step)) }
  .pmp-selection button { padding-inline:6px }
}
@container parsed (width < 350px) {
  .pmp-subbar .pmp-directory svg,.pmp-selection button svg { display:none }
  .pmp-subbar .pmp-stop span { display:none }
}
@container parsed (width < 275px) {
  .pmp-subbar strong,.pmp-subbar .pmp-visible svg { display:none }
  .pmp-subbar { padding-inline:4px; gap:0 }
  .pmp-subbar button { padding-inline:4px }
}
@media (prefers-reduced-motion: reduce) { .pmp-block::before { transition:none } }
</style>
