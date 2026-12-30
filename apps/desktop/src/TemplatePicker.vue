<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Check, ChevronDown, Columns2, Eye, LayoutTemplate, X } from 'lucide-vue-next'
import { layouts, templateIds, type Template } from './paper'

defineProps<{ native: boolean; citationName: string }>()
const selected = defineModel<Template>({ required: true })
const emit = defineEmits<{ preview: [id: Template] }>()
const dialog = ref<HTMLDialogElement>()
const trial = ref(selected.value)
const active = computed(() => layouts[trial.value])
const previews = import.meta.glob('./template-previews/*.webp', { eager: true, import: 'default' }) as Record<string, string>

function open(id = selected.value) {
  trial.value = id
  dialog.value?.showModal()
  nextTick(() => dialog.value?.querySelector<HTMLButtonElement>('button[aria-pressed=true]')?.focus())
}
function move(event: KeyboardEvent) {
  const delta = ({ ArrowLeft: -1, ArrowRight: 1, ArrowDown: 4, ArrowUp: -4 } as Record<string, number>)[event.key]
  if (!delta) return
  event.preventDefault()
  const index = templateIds.indexOf(trial.value) + delta
  if (templateIds[index]) {
    trial.value = templateIds[index]
    dialog.value?.querySelectorAll<HTMLButtonElement>('.option')[index]?.focus()
  }
}
function apply() {
  selected.value = trial.value
  dialog.value?.close()
}
function preview() {
  dialog.value?.close()
  emit('preview', trial.value)
}
defineExpose({ open })
</script>

<template>
  <button class="template-trigger" type="button" aria-haspopup="dialog" aria-label="投稿模板"
    :title="'投稿模板 · ' + layouts[selected].name" @click="open()">
    <component :is="layouts[selected].columns === 2 ? Columns2 : LayoutTemplate"/>
    <span>{{ layouts[selected].name }}</span><ChevronDown/>
  </button>
  <dialog ref="dialog" aria-label="论文模板" @click.self="dialog?.close()">
    <div class="formats">
      <header>
        <h2>论文模板</h2><span>用同一篇样稿对比首页版式</span>
        <button title="关闭" @click="dialog?.close()"><X/></button>
      </header>
      <div class="grid" @keydown="move">
        <button v-for="id in templateIds" :key="id" type="button" class="option"
          :aria-pressed="id === trial" :data-layout="id"
          @click="trial = id" @dblclick="apply">
          <img :src="previews['./template-previews/' + id + '.webp']" alt="" draggable="false"/>
          <strong>{{ layouts[id].name }}</strong>
          <small>{{ layouts[id].columns === 2 ? '双栏' : '单栏' }}{{ id === selected ? ' · 当前使用' : '' }}</small>
          <i v-if="id === trial"><Check/></i>
        </button>
      </div>
      <footer>
        <div>
          <p>{{ active.detail }}</p>
          <span>{{ active.bst ? '投稿 PDF 的参考文献按模板编号' : 'PDF 沿用当前引用样式 · ' + citationName }}</span>
        </div>
        <button @click="dialog?.close()">取消</button>
        <button v-if="native" class="preview" @click="preview"><Eye/>用本稿预览</button>
        <button class="apply" @click="apply">应用模板</button>
      </footer>
    </div>
  </dialog>
</template>

<style scoped>
button { display:inline-flex; align-items:center; justify-content:center; gap:6px; border-radius:5px; white-space:nowrap; }
button:hover { background:#ffffff0e; }
svg { width:17px; height:17px; }
button.template-trigger {
  flex:none; height:32px; background:#232627; border:1px solid #3d4143; color:#dbdcdc;
  font-size:13px; padding:0 8px 0 10px; width:158px;
}
button.template-trigger:hover { background:#303436; }
.template-trigger span { overflow:hidden; text-overflow:ellipsis; margin-right:auto; }
.template-trigger svg:last-child { width:14px; color:#aaa; }
dialog { margin:auto; padding:0; width:min(810px,95vw); max-width:none; max-height:95vh; border:1px solid #474a4c; border-radius:12px; color:#edeff1; background:#1d2022; box-shadow:0 16px 64px #0008; }
dialog::backdrop { background:#0009; }
.formats { display:flex; flex-direction:column; max-height:93vh; font-size:14px; }
header, footer { display:flex; align-items:center; gap:10px; padding:15px 22px; }
header h2 { margin:0; font-size:17px; font-weight:600; }
header button { margin-left:auto; width:28px; height:28px; }
header span,footer span, small { color:#b5b9ba; font-size:12px; }
.grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; padding:18px 22px; background:#17191a; border-block:1px solid #373a3b; overflow:auto; scrollbar-width:thin; }
.option { position:relative; flex-direction:column; background:#222527; border:1px solid #393d3f; border-radius:8px; padding:12px 5px 10px; gap:3px; }
.option:hover { background:#2b2f31; border-color:#5b6061; }
.option img { height:clamp(100px,20vh,176px); max-width:90%; object-fit:contain; margin-bottom:7px; box-shadow:0 2px 9px #0004; }
.option strong { font-size:14px; font-weight:530; }
.option[aria-pressed=true] { background:#292e20; border-color:#c2ee32; }
.option[aria-pressed=true] strong { color:#c2ee32; }
.option i { position:absolute; top:7px; right:7px; display:grid; place-items:center; width:20px; height:20px; border-radius:50%; background:#c2ee32; color:#202512; }
.option i svg { width:14px; stroke-width:2.6; }
footer div { flex:1; line-height:1.45; }
footer p { margin:0 0 3px; font-size:13px; }
footer button { min-height:33px; padding:0 12px; }
footer button.preview { border:1px solid #53595c; }
footer button.apply { background:#c2ee32; color:#202512; font-weight:600; }
footer button.apply:hover { background:#d4fb5a; }
@container (max-width:800px) { button.template-trigger {width:144px;} }
@media (max-height:700px) { .grid { gap:8px; padding-block:12px; } header, footer { padding-block:10px; } }
</style>
