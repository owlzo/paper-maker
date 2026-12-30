<script setup lang="ts">
import { computed, h, nextTick, onMounted, ref, watch, type VNode } from 'vue'
import { Redo2, Undo2 } from 'lucide-vue-next'
import EquationView from './EquationView.vue'
import { exampleEquation, isEquation, parseEquation, structures, symbols, type Kind, type Row, type Structure } from './equation'

const value = defineModel<string>({ required: true })
const canvas = ref<HTMLElement>()
const palette = ref<keyof typeof symbols>('常用')
const message = ref('')
const content = computed<Row>(() => parseEquation(value.value, true) ?? [''])
const undo = ref<string[]>([])
const redo = ref<string[]>([])
let selected = '0'
let lastEdit = value.value

function field(key = selected) {
  return canvas.value?.querySelector<HTMLInputElement>('input[data-slot="' + key + '"]')
}
function focus(key: string, caret?: number) {
  nextTick(() => {
    const input = field(key) ?? field('0')
    if (!input) return
    input.focus()
    const position = caret ?? input.value.length
    input.setSelectionRange(position, position)
  })
}
onMounted(() => focus('0'))
watch(value, incoming => {
  if (incoming === lastEdit) return
  // A different equation was opened in the same dialog.
  lastEdit = incoming
  selected = '0'
  undo.value = []
  redo.value = []
  message.value = ''
  focus(selected)
})

function commit(next: string) {
  if (next && !parseEquation(next, true)) {
    message.value = '请使用数字、英文字母和上方符号，公式最多 320 个字符、40 个结构和 8 层嵌套。'
    return false
  }
  message.value = ''
  if (next !== value.value) {
    undo.value.push(value.value)
    if (undo.value.length > 80) undo.value.shift()
    redo.value = []
    value.value = lastEdit = next
  }
  return true
}
function history(back: boolean) {
  const next = (back ? undo : redo).value.pop()
  if (next == null) return
  ;(back ? redo : undo).value.push(value.value)
  value.value = lastEdit = next
  message.value = ''
  focus(selected)
}

// Each field has a path through alternating structure and argument indexes.
// Work on a copy so a rejected edit cannot alter the displayed expression.
function edit(key: string, change: (row: Row, index: number, prefix: string) => void) {
  const root: Row = parseEquation(value.value, true) ?? ['']
  const path = key.split('.').map(Number)
  const index = path.pop()!
  let row = root
  for (let i = 0; i < path.length; i += 2) row = (row[path[i]] as Structure)[path[i + 1]] as Row
  change(row, index, key.slice(0, key.lastIndexOf('.') + 1))
  return commit(root.length === 1 && !root[0] ? '' : JSON.stringify(root))
}
function type(event: Event, key: string, old: string) {
  if ((event as InputEvent).isComposing) return
  const input = event.target as HTMLInputElement
  if (!edit(key, (row, i) => { row[i] = input.value })) input.value = old
}
function insert(symbol?: string, kind?: Kind) {
  const target = field() ?? field('0')
  if (!target) return
  const key = target.dataset.slot!
  let start = target.selectionStart ?? target.value.length
  const end = target.selectionEnd ?? start
  let next = key
  if (edit(key, (row, index, prefix) => {
    const text = row[index] as string
    if (!kind) {
      row[index] = text.slice(0, start) + symbol + text.slice(end)
      return
    }
    const node: Structure = [kind, ...structures[kind].slice(2).map((): Row => [''])]
    let base: Row = [text.slice(start, end)]
    if (start === end && (kind === 'sup' || kind === 'sub')) {
      const previous = text.slice(0, start).match(/(?:\d+(?:\.\d+)?|\p{L})$/u)?.[0]
      if (previous) {
        start -= previous.length
        base = [previous]
      } else if (!start && index > 0) {
        // A second script can attach directly to a preceding structure.
        base = ['', row[index - 1], '']
        row.splice(index - 1, 2, node, text.slice(end))
        node[1] = base
        next = prefix + (index - 1) + '.2.0'
        return
      }
    }
    node[1] = base
    row.splice(index, 1, text.slice(0, start), node, text.slice(end))
    const filled = base[0] !== ''
    next = filled && !node[2] ? prefix + (index + 2) : prefix + (index + 1) + (filled ? '.2.0' : '.1.0')
  })) focus(next, symbol ? start + symbol.length : 0)
}
function remove(key: string) {
  let next = '0'
  let caret = 0
  edit(key, (row, i, prefix) => {
    const before = row[i - 1] as string
    caret = before.length
    row.splice(i - 1, 3, before + row[i + 1])
    next = prefix + (i - 1)
  })
  focus(next, caret)
}
function keydown(event: KeyboardEvent, index: number, row: Row, prefix: string) {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
  const input = event.target as HTMLInputElement
  if (event.key === '^' || event.key === '_') {
    event.preventDefault()
    insert(undefined, event.key === '^' ? 'sup' : 'sub')
    return
  }
  if (event.shiftKey || input.selectionStart !== input.selectionEnd) return
  const first = input.selectionStart === 0
  const last = input.selectionEnd === input.value.length
  if (event.key === 'Backspace' && first && index > 0) {
    event.preventDefault()
    remove(prefix + (index - 1))
  } else if (event.key === 'Delete' && last && index < row.length - 1) {
    event.preventDefault()
    remove(prefix + (index + 1))
  } else if ((event.key === 'ArrowLeft' && first) || (event.key === 'ArrowRight' && last)) {
    const fields = [...canvas.value!.querySelectorAll('input')]
    const left = event.key === 'ArrowLeft'
    const target = fields[fields.indexOf(input) + (left ? -1 : 1)]
    if (target) {
      event.preventDefault()
      focus(target.dataset.slot!, left ? target.value.length : 0)
    }
  }
}
function shortcut(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return
  event.preventDefault()
  event.stopPropagation()
  history(!event.shiftKey)
}

function draw(row: Row, prefix: string, label: string): VNode {
  return h('span', { class: 'eq-row' }, row.map((part, index): VNode => {
    const key = prefix + index
    if (typeof part === 'string') {
      const solo = row.length === 1
      const empty = !part && !solo
      const size = empty ? 1.6 : Math.max(part.length + 1.3, solo && !part ? label.length * 1.8 + 2 : 3)
      return h('input', {
        key, value: part, class: { gap: empty }, 'data-slot': key,
        'aria-label': label, placeholder: solo ? label : '', autocomplete: 'off', spellcheck: false, autocapitalize: 'off',
        style: { width: Math.min(size, 52) + 'ch' },
        onFocus: () => { selected = key },
        onInput: (e: Event) => type(e, key, part),
        onCompositionend: (e: Event) => type(e, key, part),
        onKeydown: (e: KeyboardEvent) => keydown(e, index, row, prefix),
      })
    }
    const [kind, ...args] = part
    const [name, symbol, ...labels] = structures[kind]
    const slots = args.map((arg, i) => draw(arg, key + '.' + (i + 1) + '.', labels[i]))
    if (kind === 'sqrt') slots.unshift(h('i', '√'))
    if (kind === 'group') { slots.unshift(h('i', '(')); slots.push(h('i', ')')) }
    if (kind === 'sum' || kind === 'prod' || kind === 'int') slots.splice(1, 0, h('i', symbol))
    return h('span', { key, class: ['eq-node', kind] }, [
      ...slots,
      h('button', {
        type: 'button', tabindex: -1, title: '移除' + name, 'aria-label': '移除' + name,
        onMousedown: (e: Event) => e.preventDefault(), onClick: () => remove(key),
      }, '×'),
    ])
  }))
}
const Fields = () => draw(content.value, '', '公式内容')
</script>

<template>
  <div class="equation-input" @keydown="shortcut">
    <div class="eq-structures" role="group" aria-label="公式结构">
      <button v-for="([name, icon], kind) in structures" :key="kind" type="button" :aria-label="name"
        :title="'插入' + name" @mousedown.prevent @click="insert(undefined, kind)">
        <b>{{ icon }}</b>{{ name }}
      </button>
    </div>
    <div class="eq-line">
      <button v-for="(_, category) in symbols" :key="category" type="button" :aria-pressed="palette === category"
        @mousedown.prevent @click="palette = category">{{ category }}</button>
      <span/>
      <button type="button" title="撤销" aria-label="撤销" :disabled="!undo.length" @mousedown.prevent @click="history(true)"><Undo2/></button>
      <button type="button" title="重做" aria-label="重做" :disabled="!redo.length" @mousedown.prevent @click="history(false)"><Redo2/></button>
      <button v-if="!value" type="button" @click="commit(exampleEquation); focus('0')">试用示例</button>
      <button v-else type="button" @click="commit(''); focus('0')">清空</button>
    </div>
    <div class="eq-symbols" role="group" :aria-label="palette">
      <button v-for="symbol in symbols[palette]" :key="symbol" type="button" :aria-label="'插入 ' + symbol"
        @mousedown.prevent @click="insert(symbol)">{{ symbol }}</button>
    </div>
    <div ref="canvas" class="eq-canvas" role="group" aria-label="编辑公式"><Fields/></div>
    <p :class="{ warning: message }" role="status">{{ message || (value && !isEquation(value) ? '请补全公式中标有方框的位置。' : '选中文字再点结构即可套用，按 Tab 或方向键切换输入位置。') }}</p>
    <div class="eq-preview" aria-label="公式预览">
      <EquationView v-if="value" :value="value"/>
      <span v-else>在上方输入，预览会同步更新</span>
    </div>
  </div>
</template>

<style scoped>
.equation-input { color: #eef0f1; font-size: 13px; min-width: 0; }
.equation-input button { display: inline-flex; align-items: center; justify-content: center; border-radius: 5px; }
.eq-structures, .eq-symbols { display: grid; grid-template-columns: repeat(auto-fit, minmax(58px, 1fr)); gap: 4px; }
.eq-structures button { flex-direction: column; gap: 3px; padding: 6px 0; color: #c7cbcd; font-size: 12px; background: #2b2e30; }
.eq-structures b { font: 22px/1.1 math, 'Times New Roman', serif; color: #fff; }
.eq-line { display: flex; align-items: center; gap: 4px; margin: 10px 0 6px; }
.eq-line span { flex: 1; }
.eq-line button { padding: 4px 7px; color: #bdc2c4; }
.eq-line svg { width: 15px; height: 15px; }
.eq-line button[aria-pressed="true"] { background: #c2ee321a; color: var(--accent, #c2ee32); }
.eq-symbols { grid-template-columns: repeat(auto-fit, minmax(30px, 1fr)); }
.eq-symbols button { height: 30px; font: 19px math, 'Times New Roman', serif; background: #ffffff09; }
.equation-input button:hover:enabled { color: #fff; background: #ffffff1f; }
.eq-canvas {
  display: flex; align-items: center; min-height: 112px; margin-top: 13px; padding: 20px 12px;
  background: #151719; border: 1px solid #404447; border-radius: 6px; overflow: auto; scrollbar-width: thin;
}
.eq-canvas :deep(.eq-row), .eq-canvas :deep(.eq-node) { display: inline-flex; flex: none; align-items: center; }
.eq-canvas > :deep(.eq-row) { margin: auto; }
.eq-canvas :deep(input) {
  min-width: 0; flex: none; font: 17px/1.5 ui-monospace, monospace;
  color: #fff; background: #232729; border: 1px solid #45494c; border-radius: 4px;
  outline: 0; padding: 2px 3px; text-align: center;
}
.eq-canvas :deep(input::placeholder) { font: 13px system-ui, sans-serif; color: #9ea5a8; }
.eq-canvas :deep(input.gap) { border-color: transparent; background: #ffffff06; padding: 0; }
.eq-canvas :deep(input:hover) { border-color: #686f74; }
.eq-canvas :deep(input:focus) { border-color: var(--accent, #c2ee32); background: #2d3322; }
.eq-canvas :deep(.eq-node) { position: relative; padding: 4px; }
.eq-canvas :deep(.eq-node > i) { font: 30px/1 math, serif; }
.eq-canvas :deep(.eq-node > button) {
  display: none; position: absolute; top: -10px; right: -7px; border-radius: 50%; width: 18px; height: 18px;
  background: #51575a; color: white; font: 15px/1 system-ui; z-index: 1;
}
.eq-canvas :deep(.eq-node:hover > button), .eq-canvas :deep(.eq-node:focus-within > button) { display: block; }
.eq-canvas :deep(.eq-node > button:hover) { background: #924b3a; }
.eq-canvas :deep(.frac) { flex-direction: column; }
.eq-canvas :deep(.frac > .eq-row) { width: 100%; justify-content: center; padding: 4px 2px; }
.eq-canvas :deep(.frac > .eq-row:first-child) { border-bottom: 1px solid #eee; }
.eq-canvas :deep(.sqrt > .eq-row) { border-top: 1px solid #eee; padding-top: 2px; }
.eq-canvas :deep(:is(.sum,.prod,.int)) { flex-direction: column-reverse; gap: 1px; }
.eq-canvas :deep(.sup > .eq-row:nth-child(2)) { padding-bottom: 25px; }
.eq-canvas :deep(.sub > .eq-row:nth-child(2)) { padding-top: 25px; }
.eq-canvas :deep(:is(.sup,.sub) > .eq-row:nth-child(2) input),
.eq-canvas :deep(:is(.sum,.prod,.int) input) { font-size: 14px; }
.equation-input p { font-size: 12px; line-height: 1.5; margin: 7px 0 12px; color: #abb0b2; }
.equation-input p.warning { color: #f3bc82; }
.eq-preview {
  min-height: 88px; padding: 14px; color: #191918; background: #faf9f5; border-radius: 6px;
  display: grid; grid-template-columns: minmax(0,1fr); align-items: center; text-align: center; font-size: 22px;
}
.eq-preview > span:not(.equation-view) { font-size: 13px; color: #787a76; }
</style>
