<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { ImagePlus, Radical, Table2, X, Trash2 } from 'lucide-vue-next'
import { isEquation } from './equation'
import { isTable } from './table'
import { inspectFigure, readFigure, saveFigure } from './figures'
import { names, type InsertKind, type PaperElement } from './paperElements'
import EquationInput from './EquationInput.vue'
import TableInput from './TableInput.vue'

const props = defineProps<{ kind: InsertKind; item?: PaperElement; file?: File; existing: string[] }>()
const emit = defineEmits<{ apply: [item: PaperElement]; cancel: []; remove: [] }>()
const dialog = ref<HTMLDialogElement>()
const heading = (props.item ? '编辑' : '插入') + names[props.kind]
const caption = ref<string>(props.item?.attrs.caption ?? '')
const width = ref<number>(props.item?.attrs.width ?? 100)
const inline = ref(props.item?.type === 'inlineEquation')
const value = ref<string>(props.item?.attrs.value ?? '')
const cells = ref<string[][]>(props.item?.attrs.cells?.map((row: string[]) => [...row])
  ?? Array.from({ length: 3 }, () => ['', '', '']))
const input = ref<HTMLInputElement>()
const image = shallowRef<File>()
const preview = ref('')
const format = ref('')
const dimensions = ref('')
const issue = ref('')
const busy = ref(false)
const checking = ref(false)
const valid = computed(() => {
  if (busy.value || checking.value) return false
  if (props.kind === 'equation') return isEquation(value.value)
  if (props.kind === 'dataTable') return isTable(cells.value)
  return !!preview.value
})
let revision = 0
function show(blob: Blob) {
  if (preview.value) URL.revokeObjectURL(preview.value)
  preview.value = URL.createObjectURL(blob)
}
async function choose(file?: File) {
  if (!file || busy.value) return
  const current = ++revision
  issue.value = ''
  checking.value = true
  try {
    const info = await inspectFigure(file)
    if (current !== revision) return
    dimensions.value = info.label
    format.value = info.format
    image.value = file
    show(file)
  } catch (e) {
    if (current === revision) issue.value = e instanceof Error ? e.message : '读取图片失败'
  } finally {
    if (current === revision) checking.value = false
  }
}
function browse() {
  if (input.value) { input.value.value = ''; input.value.click() }
}
function paste(event: ClipboardEvent) {
  if (props.kind !== 'figure' || !event.clipboardData?.files.length) return
  event.preventDefault()
  choose(event.clipboardData.files[0])
}
onMounted(async () => {
  dialog.value!.showModal()
  if (props.file) return choose(props.file)
  if (props.item?.type === 'figure') {
    try {
      const blob = await readFigure(props.item.attrs.asset)
      if (!revision) show(blob)
    } catch { if (!revision) issue.value = '本地图片缺失，请重新选图' }
  }
})
onBeforeUnmount(() => {
  revision++
  if (preview.value) URL.revokeObjectURL(preview.value)
  dialog.value?.close()
})
async function apply() {
  if (!valid.value) return
  const text = caption.value.trim()
  if (props.kind === 'equation') return emit('apply', {
    type: inline.value ? 'inlineEquation' : 'equation', attrs: { value: value.value },
  })
  if (props.kind === 'dataTable') return emit('apply', {
    type: 'dataTable', attrs: { cells: cells.value.map(row => [...row]), caption: text },
  })
  busy.value = true
  try {
    const asset = image.value ? await saveFigure(image.value, format.value, props.existing) : props.item?.attrs.asset
    if (dialog.value?.open) emit('apply', { type: 'figure', attrs: { asset, caption: text, width: width.value } })
  } catch (e) {
    issue.value = e instanceof Error && !(e instanceof DOMException) ? e.message : '本地图片保存失败，请检查可用存储空间'
  } finally { busy.value = false }
}
</script>

<template>
  <dialog ref="dialog" :aria-label="heading" class="element-dialog" @keydown.stop
    @cancel.prevent="!busy && emit('cancel')" @paste="paste">
    <header>
      <component :is="kind === 'figure' ? ImagePlus : kind === 'dataTable' ? Table2 : Radical"/>
      <h2>{{ heading }}</h2>
      <div v-if="kind === 'equation'" class="placement" aria-label="公式位置">
        <button type="button" :aria-pressed="!inline" @click="inline = false">独立编号</button>
        <button type="button" :aria-pressed="inline" @click="inline = true">行内</button>
      </div>
      <button class="close" type="button" title="关闭" :disabled="busy" @click="emit('cancel')"><X/></button>
    </header>
    <div class="inputs">
      <EquationInput v-if="kind === 'equation'" v-model="value"/>
      <template v-else>
        <TableInput v-if="kind === 'dataTable'" v-model="cells"/>
        <template v-else>
          <input ref="input" type="file" accept="image/png,image/jpeg" aria-label="图片文件" hidden @change="choose(input?.files?.[0])"/>
          <button type="button" class="image-choose" :class="{ filled: preview }" aria-label="选择本地图片"
            @click="browse" @dragover.prevent.stop @drop.stop.prevent="choose($event.dataTransfer?.files[0])">
            <img v-if="preview" :src="preview" alt="插图预览" :style="{ width: width + '%' }"/>
            <template v-else><ImagePlus/>选择、拖入或粘贴图片<small>PNG / JPEG · 单张不超过 4 MB</small></template>
          </button>
          <div v-if="preview" class="image-info">
            <span>{{ image?.name || '当前图片' }}</span>{{ dimensions }}
            <button type="button" @click="browse">更换图片</button>
          </div>
          <label class="width">占栏宽度<input type="range" min="10" max="100" step="5" v-model.number="width" aria-label="占栏宽度"/><output>{{ width }}%</output></label>
        </template>
        <label class="caption">{{ kind === 'figure' ? '图注' : '表题' }}
          <input type="text" maxlength="500" v-model="caption" :aria-label="kind === 'figure' ? '图注' : '表题'"
            :placeholder="kind === 'figure' ? '描述图片内容，图号自动生成' : '输入表格标题，表号自动生成'"/>
        </label>
      </template>
      <p v-if="issue" role="alert">{{ issue }}</p>
    </div>
    <footer>
      <button v-if="item" class="delete" type="button" :disabled="busy" @click="emit('remove')"><Trash2/>删除{{ names[kind] }}</button>
      <span/>
      <button type="button" :disabled="busy" @click="emit('cancel')">取消</button>
      <button type="button" class="apply" :disabled="!valid" @click="apply">{{ busy ? '保存中…' : item ? '保存修改' : '插入' + names[kind] }}</button>
    </footer>
  </dialog>
</template>

<style scoped>
dialog {
  margin: auto; width: min(658px,94vw); padding: 0; max-height: min(94vh,880px); max-width: none;
  border: 1px solid #484b4d; border-radius: 12px; background: #1d2022; color: #f3f4f4;
  box-shadow: 0 16px 65px #0007; font-size: 14px;
}
dialog[open] { display: flex; flex-direction: column; }
dialog::backdrop { background: #0008; }
header, footer, label, .placement, .image-info, button { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
header, footer { padding: 14px 22px; }
header { border-bottom: 1px solid #383c3e; }
header > svg { color: var(--lime); }
h2 { font-size: 16px; margin: 0; font-weight: 600; }
button { justify-content: center; padding: 8px 12px; border-radius: 5px; gap: 6px; }
button:hover:enabled { background: #ffffff0f; }
button svg { width: 16px; height: 16px; }
.close { margin-left: auto; padding: 6px; }
.placement { padding: 3px; border-radius: 6px; margin-left: 10px; background: #101213; gap: 2px; }
.placement button { font-size: 12px; padding: 5px 10px; color: #bfc1c3; }
.placement [aria-pressed=true] { background: #35393b; color: var(--lime); }
.inputs { min-height: 0; padding: 18px 22px; overflow: auto; scrollbar-width: thin; }
label { margin-top: 17px; font-size: 13px; }
input { min-width: 0; flex: 1; accent-color: var(--lime); }
input[type=text] { background: #111314; border-radius: 5px; border: 1px solid #46494b; padding: 9px 10px; outline: none; }
input:focus { border-color: var(--lime); }
output { min-width: 42px; text-align: right; }
.image-choose { flex-direction: column; color: #e4e8ea; min-height: 204px; width: 100%; border: 1px dashed #596064; background: #161819; }
.image-choose.filled, .image-choose.filled:hover { background: white; border-color: transparent; }
.image-choose img { max-height: 32vh; object-fit: contain; }
.image-choose svg { width: 32px; height: 32px; color: var(--lime); }
.image-choose small, .image-info { font-size: 12px; color: #aeb3b5; }
.image-info { margin-top: 4px; }
.image-info span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.image-info button { margin-left: auto; color: var(--lime); }
footer { border-top: 1px solid #383c3e; font-size: 13px; }
footer span { flex: 1; }
.delete, p[role=alert] { color: #ffb39b; }
footer .apply { background: var(--lime); padding: 9px 18px; font-weight: 600; color: #202612; }
footer .apply:hover:enabled { background: #d4fa5e; }
</style>
