<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Minus, Plus, X } from 'lucide-vue-next'
import { CELL_LIMIT, MAX_COLUMNS, MAX_ROWS, MIN_ROWS, isCell, pasteTable, resizeTable } from './table'

const cells = defineModel<string[][]>({ required: true })
const rows = computed(() => cells.value.length)
const columns = computed(() => cells.value[0].length)
const sizes = computed(() => [
  { axis: '行', count: rows.value, min: MIN_ROWS, max: MAX_ROWS },
  { axis: '列', count: columns.value, min: 1, max: MAX_COLUMNS },
])
const grid = ref<HTMLTableElement>()
const error = ref('')
const pending = ref<{ action: string; cells: string[][] }>()
const cancelButton = ref<HTMLButtonElement>()

watch(cells, () => {
  pending.value = undefined
  error.value = ''
})

function focusCell(row: number, column: number) {
  nextTick(() => grid.value?.tBodies[0].rows[row]?.cells[column + 1]?.querySelector('input')?.focus())
}
function confirmChange(action: string, next: string[][]) {
  pending.value = { action, cells: next }
  nextTick(() => cancelButton.value?.focus())
}
function commit() {
  if (pending.value) cells.value = pending.value.cells
  pending.value = undefined
}
function resize(axis: string, count: number, input?: HTMLInputElement) {
  error.value = ''
  const height = axis === '行' ? count : rows.value
  const width = axis === '列' ? count : columns.value
  if (input) input.value = String(axis === '行' ? rows.value : columns.value)
  if (height === rows.value && width === columns.value) return
  try {
    const next = resizeTable(cells.value, height, width)
    const loss = cells.value.some((row, r) => row.some((v, c) => v && (r >= height || c >= width)))
    if (loss) {
      const removed = (axis === '行' ? rows.value : columns.value) - count
      return confirmChange(`末尾 ${removed} ${axis}有内容，确认删除？`, next)
    }
    const addedRow = height > rows.value
    const addedColumn = width > columns.value
    cells.value = next
    if (addedRow) focusCell(height - 1, 0)
    if (addedColumn) focusCell(0, width - 1)
  } catch (e) { error.value = (e as Error).message }
}
function remove(axis: '行' | '列', index: number) {
  error.value = ''
  const row = axis === '行'
  const hasText = row ? cells.value[index].some(Boolean) : cells.value.some(line => line[index])
  const next = row ? cells.value.filter((_, r) => r !== index)
    : cells.value.map(line => line.filter((_, c) => c !== index))
  if (hasText) confirmChange(`第 ${index + 1} ${axis}有内容，确认删除？`, next)
  else cells.value = next
}
function edit(event: Event, row: number, column: number) {
  const input = event.target as HTMLInputElement
  if (!isCell(input.value)) {
    input.value = cells.value[row][column]
    error.value = '单元格中不能包含控制字符'
    return
  }
  error.value = ''
  const next = cells.value.slice()
  next[row] = next[row].slice()
  next[row][column] = input.value
  cells.value = next
}
function paste(event: ClipboardEvent, row: number, column: number) {
  const text = event.clipboardData?.getData('text/plain')
  if (!text) return
  // Keep native paste and caret insertion for ordinary text.
  if (!/[\t\r\n]/.test(text)) {
    const input = event.target as HTMLInputElement
    const selection = (input.selectionEnd ?? 0) - (input.selectionStart ?? 0)
    if (input.value.length - selection + text.length <= CELL_LIMIT) return
    event.preventDefault()
    error.value = `每格最多 ${CELL_LIMIT} 个字符`
    return
  }
  event.preventDefault()
  error.value = ''
  try {
    const result = pasteTable(cells.value, text, row, column)
    if (result.overwritten) confirmChange(`粘贴将覆盖 ${result.overwritten} 个已有内容的单元格，继续？`, result.cells)
    else cells.value = result.cells
  } catch (e) { error.value = (e as Error).message }
}
function navigate(event: KeyboardEvent, row: number, column: number) {
  if (event.isComposing || !['Enter', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
  event.preventDefault()
  const up = event.key === 'ArrowUp' || (event.key === 'Enter' && event.shiftKey)
  focusCell(row + (up ? -1 : 1), column)
}
</script>

<template>
  <section class="table-input" aria-label="表格内容">
    <div class="controls" :inert="!!pending">
      <div v-for="size of sizes" :key="size.axis" class="size">
        <span>{{ size.axis }}</span>
        <div class="stepper">
          <button type="button" :title="'删除最后一' + size.axis" :aria-label="'删除最后一' + size.axis" :disabled="size.count <= size.min"
            @click="resize(size.axis, size.count - 1)"><Minus/></button>
          <input type="number" :aria-label="size.axis + '数'" :min="size.min" :max="size.max" :value="size.count"
            @change="resize(size.axis, ($event.target as HTMLInputElement).valueAsNumber, $event.target as HTMLInputElement)"
            @keydown.enter.prevent="($event.target as HTMLInputElement).blur()">
          <button type="button" :title="'添加一' + size.axis" :aria-label="'添加一' + size.axis" :disabled="size.count >= size.max"
            @click="resize(size.axis, size.count + 1)"><Plus/></button>
        </div>
      </div>
      <span class="tip">首行为表头，可直接粘贴 Excel 数据</span>
    </div>
    <div v-if="pending" class="warning" role="alert" @keydown.esc.stop.prevent="pending = undefined">
      <span>{{ pending.action }}</span>
      <button ref="cancelButton" type="button" @click="pending = undefined">取消</button>
      <button type="button" class="confirm" @click="commit">确认</button>
    </div>
    <p v-else-if="error" class="warning" role="alert">{{ error }}</p>
    <div class="scroll" :inert="!!pending">
      <table ref="grid" :style="{ minWidth: (46 + columns * 110) + 'px' }" aria-label="编辑表格">
        <colgroup><col class="index"><col v-for="c of columns" :key="c"></colgroup>
        <thead>
          <tr>
            <th></th>
            <th v-for="c of columns" :key="c" scope="col">
              <button type="button" class="remove" :disabled="columns === 1" :aria-label="'删除第 ' + c + ' 列'"
                :title="'删除第 ' + c + ' 列'" @click="remove('列', c - 1)"><span>{{ String.fromCharCode(64 + c) }}</span><X/></button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(line, r) in cells" :key="r">
            <th scope="row">
              <span v-if="!r">表头</span>
              <button v-else type="button" class="remove" tabindex="-1" :disabled="rows <= MIN_ROWS"
                :aria-label="'删除第 ' + (r + 1) + ' 行'" :title="'删除第 ' + (r + 1) + ' 行'"
                @click="remove('行', r)"><span>{{ r + 1 }}</span><X/></button>
            </th>
            <td v-for="(value, c) in line" :key="c">
              <input type="text" :value="value" :maxlength="CELL_LIMIT" :title="value" autocomplete="off"
                :aria-label="'第 ' + (r + 1) + ' 行第 ' + (c + 1) + ' 列'" :placeholder="r ? '' : '列名 ' + (c + 1)"
                @input="edit($event, r, c)" @paste="paste($event, r, c)" @keydown="navigate($event, r, c)">
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.table-input { min-width: 0; font-size: 14px; color: #e9ebec; }
.controls, .stepper, .size, .warning, button { display: flex; align-items: center; }
.controls { gap: 16px; flex-wrap: wrap; row-gap: 6px; margin-bottom: 10px; }
.size { gap: 8px; font-variant-numeric: tabular-nums; }
.stepper, .scroll { border: 1px solid #424649; border-radius: 6px; background: #161819; }
button { justify-content: center; border-radius: 4px; color: #c0c5c7; }
button:not(:disabled):hover { color: #fff; background: #ffffff10; }
.stepper button { width: 28px; height: 28px; }
svg { width: 14px; height: 14px; }
input { width: 100%; min-width: 0; display: block; background: transparent; border: none; padding: 0 9px; }
input:focus { outline: 1px solid var(--lime); outline-offset: -1px; background-color: #c2ee3207; }
.stepper input { text-align: center; width: 34px; height: 28px; padding: 0; appearance: textfield; }
.stepper input::-webkit-inner-spin-button, .stepper input::-webkit-outer-spin-button { appearance: none; margin: 0; }
.tip { font-size: 12px; color: var(--dim); margin-left: auto; }
.warning { margin: 0 0 8px; color: #ffb4a9; gap: 8px; font-size: 13px; }
.warning span { margin-right: auto; }
.warning button { padding: 4px 8px; flex: none; }
.warning .confirm { color: #ffb4a9; background-color: #ffb4a915; }
.scroll { overflow: auto; max-height: clamp(160px, 33vh, 340px); scrollbar-width: thin; scroll-padding: 63px 0 0 44px; }
table { width: 100%; border-spacing: 0; table-layout: fixed; }
.index { width: 44px; }
th, td { padding: 0; border-right: 1px solid #373a3c; border-bottom: 1px solid #373a3c; }
tr > :last-child { border-right: 0; }
tbody tr:last-child > * { border-bottom: 0; }
th { color: var(--dim); font-weight: 400; font-size: 12px; background: #242728; }
thead th { height: 26px; position: sticky; top: 0; z-index: 3; }
tbody th { position: sticky; left: 0; z-index: 1; }
thead th:first-child { left: 0; z-index: 4; }
.remove { width: 100%; min-height: 24px; font: inherit; border-radius: 0; }
.remove:disabled { opacity: 1; }
.remove svg, .remove:not(:disabled):hover span { display: none; }
.remove:not(:disabled):hover svg { display: inline; color: #ffb4a9; }
tbody .remove, td input { height: 36px; }
tbody tr:first-child > * { position: sticky; top: 26px; z-index: 1; }
tbody tr:first-child td { background: #222526; font-weight: 550; }
tbody tr:first-child th { z-index: 2; color: #c7ced0; }
input::placeholder { color: #8d9599; font-weight: 400; }
tbody tr:focus-within th { background: #323926; color: var(--lime); }
</style>
