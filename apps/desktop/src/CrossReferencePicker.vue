<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type ObjectDirective } from 'vue'
import { Check, Image, Link2, Locate, Plus, Radical, Search, Table2, Trash2, X } from 'lucide-vue-next'
import EquationView from './EquationView.vue'
import type { CrossTarget } from './crossReferences'
import { readFigure } from './figures'
import { names, type InsertKind } from './paperElements'

const props = defineProps<{ targets: CrossTarget[]; current?: string }>()
const emit = defineEmits<{ choose: [id: string]; cancel: []; remove: []; locate: [] }>()
const dialog = ref<HTMLDialogElement>()
const search = ref<HTMLInputElement>()
const results = ref<HTMLElement>()
const query = ref('')
const filter = ref<InsertKind | 'all'>('all')
const filters = ['all', 'equation', 'figure', 'dataTable'] as const
const icons = { equation: Radical, figure: Image, dataTable: Table2 }
const editing = computed(() => props.current !== undefined)
const heading = computed(() => editing.value ? '编辑交叉引用' : '插入交叉引用')
const currentTarget = computed(() => props.targets.find(t => t.id === props.current))
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\s.()]/g, '')
const matches = computed(() => {
  const order = { equation: 0, figure: 0, dataTable: 0 }
  const terms = query.value.trim().split(/\s+/).map(normalize)
  return props.targets.filter(t => {
    if (filter.value !== 'all' && t.kind !== filter.value) return false
    const n = ++order[t.kind]
    const alias = t.kind === 'figure' ? '图' + n + ' figure' + n + ' fig' + n
      : t.kind === 'dataTable' ? '表' + n + ' table' + n : '式' + n + ' equation' + n + ' eq' + n
    const text = normalize([t.label, names[t.kind] + n, alias, t.description, t.data.cells?.[0]?.join(' ')].join(' '))
    return terms.every(word => text.includes(word))
  })
})
watch([query, filter], () => { if (results.value) results.value.scrollTop = 0 })

function navigate(event: KeyboardEvent) {
  if (event.isComposing || !results.value) return
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('cancel')
    return
  }
  if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return
  const buttons = [...results.value.querySelectorAll('button')]
  if (!buttons.length) return
  const index = buttons.indexOf(event.target as HTMLButtonElement)
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (event.key === 'ArrowDown') buttons[(index + 1) % buttons.length].focus()
    else if (index === 0) search.value?.focus()
    else buttons[index < 0 ? buttons.length - 1 : index - 1].focus()
  } else if (event.key === 'Enter' && event.target === search.value) {
    event.preventDefault()
    const selected = !query.value.trim() && matches.value.find(t => t.id === props.current)
    emit('choose', selected ? selected.id : matches.value[0].id)
  }
}

// Read only visible thumbnails. Filtering the list can remove an image mid-read.
const observer = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!(target instanceof HTMLImageElement) || !isIntersecting) continue
    observer.unobserve(target)
    readFigure(target.dataset.asset!).then(file => {
      if (!target.isConnected) return
      // A quick choice may close the dialog before WebKit starts the request.
      // Release the temporary URL when the image load settles, even if detached.
      const url = URL.createObjectURL(file)
      target.onload = target.onerror = () => URL.revokeObjectURL(url)
      target.src = url
    }).catch(() => { target.alt = '缺图' })
  }
})
const vThumbnail: ObjectDirective<HTMLImageElement> = {
  mounted: el => observer.observe(el),
  beforeUnmount: el => observer.unobserve(el),
}
onMounted(() => {
  dialog.value!.showModal()
  search.value?.focus()
  results.value?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
})
onBeforeUnmount(() => { observer.disconnect(); dialog.value?.close() })
</script>

<template>
  <dialog ref="dialog" class="cross-picker" :aria-label="heading" @keydown.stop="navigate"
    @cancel.prevent="emit('cancel')" @click.self="emit('cancel')">
    <header>
      <Link2/><h2>{{ heading }}</h2>
      <button type="button" title="关闭" @click="emit('cancel')"><X/></button>
    </header>
    <div v-if="editing && !currentTarget" class="missing" role="alert">
      引用目标已失效。请选择新的目标，或删除这处引用。
    </div>
    <div v-if="targets.length" class="controls">
      <label>
        <Search/>
        <input ref="search" v-model="query" type="search" aria-label="查找交叉引用" placeholder="搜索编号、公式、图注或表题"/>
      </label>
      <div class="filters" role="group" aria-label="引用类型">
        <button v-for="kind in filters" :key="kind" type="button" :aria-pressed="filter === kind" @click="filter = kind">
          {{ kind === 'all' ? '全部' : names[kind] }}
        </button>
        <span role="status">{{ matches.length }} 项</span>
      </div>
    </div>
    <div ref="results" class="results">
      <button v-for="t in matches" :key="t.id" type="button" :aria-current="t.id === current ? 'true' : undefined"
        :title="t.description" :aria-label="t.label + ' ' + t.description" @click="emit('choose', t.id)">
        <span class="number"><component :is="icons[t.kind]"/>{{ t.label }}</span>
        <EquationView v-if="t.kind === 'equation'" :value="t.data.value"/>
        <span v-else class="summary">
          <img v-if="t.kind === 'figure'" :key="t.data.asset" v-thumbnail :data-asset="t.data.asset" alt=""/>
          <span class="caption">
            {{ t.data.caption || (t.kind === 'figure' ? '未填写图注' : '未填写表题') }}
            <small v-if="t.kind === 'dataTable'">{{ t.data.cells.length }} × {{ t.data.cells[0].length }}　{{ t.data.cells[0].join(' · ') }}</small>
          </span>
        </span>
        <Check v-if="t.id === current"/><Plus v-else/>
      </button>
      <p v-if="!targets.length">正文还没有可引用的内容<br/>请先插入独立编号公式、图片或表格。</p>
      <p v-else-if="!matches.length">没有匹配项，试试其他关键词或分类。</p>
    </div>
    <div class="hint">选择后，引用编号会随正文顺序自动更新。行内公式不编号。</div>
    <footer v-if="editing">
      <button type="button" class="remove" @click="emit('remove')"><Trash2/>删除这处引用</button>
      <button v-if="currentTarget" type="button" @click="emit('locate')"><Locate/>定位原文</button>
    </footer>
  </dialog>
</template>

<style scoped>
dialog {
  margin: auto; width: min(558px, 94vw); max-width: none; max-height: 92vh; padding: 0;
  border: 1px solid #484b4d; border-radius: 12px; background: #1d2022; color: #f3f4f4;
  box-shadow: 0 16px 65px #0007; font-size: 14px;
}
dialog[open] { display: flex; flex-direction: column; }
dialog::backdrop { background: #0008; }
header, footer, label, .filters, button, .number, .summary { display: flex; align-items: center; gap: 9px; }
header, footer { padding: 12px 19px; flex-shrink: 0; }
header > svg, .results [aria-current] > svg { color: var(--lime); }
header button, .filters span { margin-left: auto; }
h2 { font-size: 16px; margin: 0; font-weight: 600; }
button { padding: 7px; border-radius: 5px; }
button:hover, button:focus-visible { background: #ffffff0f; }
button svg, label svg { width: 16px; height: 16px; }
.missing { padding: 9px 20px; background: #ff986013; color: #ffb39b; font-size: 13px; }
.controls { padding: 4px 20px 8px; }
label { background: #111314; border: 1px solid #46494b; border-radius: 6px; padding: 9px 11px; color: #bbc0c2; }
label:focus-within { border-color: #9eb852; }
input { color: #fff; background: none; border: none; outline: none; padding: 0; min-width: 0; flex: 1; }
.filters { margin-top: 12px; font-size: 13px; gap: 3px; color: #c6cbce; }
.filters button { padding: 5px 10px; }
.filters button[aria-pressed=true] { color: var(--lime); background: #c2ee321a; }
.filters span { font-size: 12px; color: var(--dim); }
.results { overflow: auto; scrollbar-width: thin; max-height: 48vh; min-height: 72px; padding: 0 10px 8px; }
.results button {
  display: grid; grid-template-columns: 102px minmax(0, 1fr) 18px; width: 100%; min-height: 65px;
  padding: 10px 11px; gap: 12px; text-align: left;
}
.results button > svg { color: #939a9d; }
.results :is(button:hover,button:focus-visible) > svg, .results :is(button:hover,button:focus-visible) .number { color: var(--lime); }
.number { color: #dce0e2; font-size: 13px; font-weight: 550; }
.number svg { color: #b7bec0; }
.results :deep(.equation-natural) { margin-left: 0; }
.summary img { width: 62px; height: 43px; flex: none; object-fit: contain; background: #fff; border-radius: 3px; color: #782914; }
.caption, small { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
small { display: block; font-size: 12px; color: var(--dim); margin-top: 5px; }
p { text-align: center; line-height: 1.9; color: #c6cbce; margin: 24px 0; }
.hint { border-top: 1px solid #383c3e; margin: 0; padding: 12px 20px; color: var(--dim); font-size: 12px; }
footer { justify-content: space-between; padding: 0 13px 10px; font-size: 13px; }
.remove { color: #ffb39b; }
@media (max-width: 480px) {
  .results button { grid-template-columns: 75px minmax(0, 1fr) 16px; gap: 7px; }
  .number svg { display: none; }
  .summary img { width: 42px; height: 32px; }
  .filters button { padding-inline: 7px; }
}
</style>
