<script setup lang="ts">
import { computed, defineAsyncComponent, ref, shallowRef, watch } from 'vue'
import { previewSetting } from './settings'
import { isTauri } from '@tauri-apps/api/core'
import { Link2, Unlink2, Maximize2, LoaderCircle, RotateCw } from 'lucide-vue-next'
import type { formatCitations, Source } from './citations'
import type { CrossTarget } from './crossReferences'
import { paperTex, layouts, type Draft } from './paper'
import { renderPaper } from './renderPaper'
import { pdfSetup, preparingPdf, SetupDeferred } from './pdfSetup'
import InstantPaper from './InstantPaper.vue'
import type { PreviewSelection } from './selectionSync'

const ProofView = defineAsyncComponent(() => import('./ProofView.vue'))
const props = defineProps<{
  draft: Draft
  sources: Source[]
  references: ReturnType<typeof formatCitations>
  targets: Map<string, CrossTarget>
  broken: boolean
  chinese: boolean
  progress: number
  paused: boolean
  selection?: PreviewSelection[]
}>()
defineEmits<{ expand: [] }>()
const native = isTauri()
const pdfMode = native ? previewSetting('pdfPreview') : ref(false)
const sync = previewSetting('follow')
const follow = computed(() => sync.value ? props.progress : undefined)
const bytes = shallowRef<Uint8Array>()
const ready = ref(false)
const pending = ref(false)
const retry = ref(0)
const issue = ref('')
const layout = computed(() => layouts[props.draft.template])

function fallback(error: unknown) {
  bytes.value = undefined
  ready.value = false
  pending.value = false
  // Native compilation rejects with a user-facing string. Image and
  // reference validation throw Error objects before the compiler starts.
  const reason = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  issue.value = reason.trim().replace(/。$/, '') || 'PDF 排版失败'
}

// The previous image remains visible during typesetting. A late result must
// never replace an edit that arrived during the debounce or the native call.
watch([pdfMode, () => props.draft, () => props.references, () => props.paused, () => props.broken, retry], (_, __, cleanup) => {
  if (!pdfMode.value || props.paused || props.broken) {
    pending.value = false
    if (!pdfMode.value || props.broken) {
      bytes.value = undefined
      ready.value = false
      issue.value = ''
    }
    return
  }
  pending.value = true
  issue.value = ''
  let cancelled = false
  const timer = window.setTimeout(async () => {
    try {
      const source = paperTex(props.draft, props.sources, props.references)
      const pdf = await renderPaper(source, props.draft.doc, () => !cancelled, 'preview')
      if (cancelled || !pdf) return
      bytes.value = pdf
      pending.value = false
    } catch (error) {
      if (cancelled) return
      if (error instanceof SetupDeferred) pdfMode.value = false
      else fallback(error)
    }
  }, bytes.value ? 550 : 240)
  cleanup(() => { cancelled = true; window.clearTimeout(timer) })
}, { immediate: true })
</script>

<template>
  <aside class="live-preview" aria-label="实时预览">
    <header>
      <div v-if="native" class="mode" aria-label="预览模式">
        <button :aria-pressed="!pdfMode" title="输入时立即更新，分页以 PDF 为准" @click="pdfMode = false">即时</button>
        <button :aria-pressed="pdfMode" title="按模板生成 PDF，首次使用需准备本机排版组件" @click="pdfMode = true">PDF</button>
      </div>
      <span v-else>即时排版</span>
      <span class="view-name">{{ pdfMode && broken ? '修复引用后恢复 PDF 预览' : layout.name + ' · ' + (layout.columns === 1 ? '单栏' : '双栏') }}</span>
      <span v-if="pending || (bytes && !ready)" class="refreshing" role="status">
        <LoaderCircle v-if="!pdfSetup || preparingPdf"/><span>{{ preparingPdf ? '准备中' : pdfSetup ? '等待确认' : '排版中' }}</span>
      </span>
      <button :title="sync ? '关闭跟随滚动' : '跟随编辑区滚动'" aria-label="跟随编辑区滚动" :aria-pressed="sync" @click="sync = !sync">
        <component :is="sync ? Link2 : Unlink2"/>
      </button>
      <button v-if="native" title="预览 PDF" aria-label="预览 PDF" @click="$emit('expand')"><Maximize2/></button>
    </header>
    <div v-if="issue" class="note" role="status">
      <span>{{ issue }}。当前显示即时排版。</span>
      <button type="button" @click="retry++"><RotateCw/>重试</button>
    </div>
    <div class="surface">
      <InstantPaper v-if="!ready" :draft="draft" :references="references" :chinese="chinese" :targets="targets" :follow="follow" :selection="selection"/>
      <ProofView v-if="bytes" :class="{ warming: !ready }" :bytes="bytes" :follow="follow" @ready="ready = true"
        @error="fallback('PDF 已生成，但预览加载失败')"/>
    </div>
  </aside>
</template>

<style scoped>
.live-preview, .surface { position: relative; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.live-preview { background: #202224; container-type: inline-size; }
.surface { flex: 1; }
.surface .proof { background: transparent; }
.surface .warming { position: absolute; inset: 0; visibility: hidden; }
header, .mode, .note, .refreshing { display: flex; align-items: center; }
header { height: 42px; flex: none; gap: 5px; padding: 0 12px; font-size: 12px; color: #b8bcbf; background: #191b1c; }
button { display: inline-flex; align-items: center; justify-content: center; white-space: nowrap; height: 26px; min-width: 28px; padding: 0 5px; border-radius: 4px; }
button:hover { background: #ffffff0f; color: white; }
svg { width: 16px; height: 16px; }
header > button[aria-pressed=true] { color: var(--accent); }
.mode { border-radius: 6px; padding: 2px; background: #0e1011; }
.mode button { height: 22px; min-width: 43px; padding: 0 8px; }
.mode button[aria-pressed=true] { background: #383c3e; color: white; }
.view-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin: 0 auto 0 7px; }
.refreshing { gap: 5px; white-space: nowrap; font-size: 11px; }
.refreshing svg { width: 14px; color: var(--accent); animation: turn .85s linear infinite; }
@keyframes turn { to { transform: rotate(360deg) } }
.note { font-size: 12px; justify-content: space-between; gap: 6px; padding: 3px 10px; background: #432f25; color: #ffdebd; }
.note span { overflow-wrap: anywhere; line-height: 1.5; }
.note button { gap: 5px; flex: none; }
.note svg { width: 13px; }
@container (width < 380px) {
  header { padding: 0 6px; gap: 3px; }
  .view-name { margin-left: 2px; }
  .refreshing span { display: none; }
}
@container (width < 280px) {
  .view-name { visibility: hidden; }
}
</style>
