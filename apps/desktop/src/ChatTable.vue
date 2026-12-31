<script setup lang="ts">
import { computed } from 'vue'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, Copy } from 'lucide-vue-next'
import { numericColumn, rowOrder, rowsTsv, type Sort } from './chatTable'
import { useChatCopy } from './useChatCopy'

const props = defineProps<{
  rows:string[][]
  align?:('left'|'center'|'right'|null)[]
  caption?:string
}>()
const order = defineModel<Sort | undefined>('order')
const { feedback, copyText } = useChatCopy()
const indices = computed(() => rowOrder(props.rows, order.value))
const alignment = computed(() => props.rows[0].map((_,i) =>
  props.align?.[i] || (numericColumn(props.rows.slice(1).map(row => row[i])) ? 'right' : 'left')))
function sort(column:number) {
  if (order.value?.column !== column) order.value = { column, descending:false }
  else order.value = order.value.descending ? undefined : { column, descending:true }
}
function next(column:number) {
  return order.value?.column !== column ? '升序排列' : order.value.descending ? '恢复原序' : '降序排列'
}
</script>

<template>
  <div v-if="caption" class="table-caption">
    <span>{{ caption }}</span>
    <small role="status">{{ feedback }}</small>
    <button type="button" title="复制表格，可粘贴到电子表格" @click="copyText(rowsTsv(rows,order))">
      <Check v-if="feedback === '已复制'"/><Copy v-else/>
    </button>
  </div>
  <div :class="{'panel-rows':caption}" :tabindex="caption ? 0 : undefined" :role="caption ? 'region' : undefined" :aria-label="caption">
    <table class="chat-table">
      <thead><tr>
        <th v-for="(cell,j) in rows[0]" :key="j" scope="col"
          :aria-sort="order?.column === j ? order.descending ? 'descending' : 'ascending' : undefined"
          :style="{textAlign:alignment[j]}">
          <button v-if="rows.length > 2 && cell" type="button" class="order" :title="cell + ' · ' + next(j)" @click="sort(j)">
            <slot :text="cell" :row="0" :column="j">{{ cell }}</slot>
            <ArrowUpDown v-if="order?.column !== j"/><ArrowDown v-else-if="order.descending"/><ArrowUp v-else/>
          </button>
          <slot v-else :text="cell" :row="0" :column="j">{{ cell }}</slot>
        </th>
      </tr></thead>
      <tbody>
        <tr v-for="i in indices" :key="i">
          <td v-for="(cell,j) in rows[i]" :key="j" :style="{textAlign:alignment[j]}">
            <slot :text="cell" :row="i" :column="j">{{ cell }}</slot>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.table-caption { display:flex; align-items:center; gap:4px; margin-bottom:-5px; font-size:13px; color:#ccd5d3 }
.table-caption small { color:#cced81; margin-left:auto; white-space:nowrap }
.table-caption button { width:25px; height:25px; border-radius:5px; color:#b5bfbf }
.table-caption button:hover { color:white; background:#ffffff10 }
.table-caption svg { height:14px; width:14px }
.panel-rows { overflow:auto; max-height:290px; scrollbar-width:thin; border:1px solid #383e3f; border-radius:7px }
.panel-rows:focus-visible { outline:1px solid var(--lime); outline-offset:2px }
.chat-table {
  width:max-content; min-width:100%; border-spacing:0; font-size:13px; font-variant-numeric:tabular-nums;
  line-height:1.6; text-align:left; color:#e3e7e6;
}
.panel-rows .chat-table { font-size:12.5px }
:is(th,td) {
  padding:8px 12px; max-width:21em; min-width:4.25em; vertical-align:middle;
  word-break:normal; overflow-wrap:normal; border-bottom:1px solid #ffffff12;
}
th {
  position:sticky; top:0; background:#25292a; color:#d8dfdd; font-weight:600; z-index:1;
  white-space:nowrap; box-shadow:inset 0 -1px #3a4142;
}
tbody tr:nth-child(even) { background:#ffffff04 }
tbody tr:hover { background:#ffffff0a }
tbody tr:last-child td { border-bottom:none }
.order { display:block; position:relative; width:100%; text-align:inherit; font:inherit }
.order svg { position:absolute; top:50%; right:-11px; transform:translateY(-50%); height:11px; width:11px; color:#afb8b6; opacity:0 }
.order:hover svg,.order:focus-visible svg,th[aria-sort] .order svg { opacity:1 }
th[aria-sort] .order,th[aria-sort] .order svg { color:#d1ed89 }
@media (min-width:1450px) and (min-height:820px) { .chat-table { font-size:14px } }
</style>
