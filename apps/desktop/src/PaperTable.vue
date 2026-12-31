<script setup lang="ts">
import { computed } from 'vue'
import { tableStyleOf, type TableStyle } from './table'

const props = defineProps<{ cells: string[][]; style?: Partial<TableStyle>; compact?: boolean }>()
// Resolve defaults so older drafts (without a style attr) and the dialog's
// live preview render the same three-line table.
const s = computed<TableStyle>(() => tableStyleOf(props.style))
const vars = computed(() => ({
  '--outer-rule': s.value.outer + 'pt',
  '--inner-rule': s.value.inner + 'pt',
}))
const classes = computed(() => ({
  dense: props.cells[0].length > 5 || props.compact,
  [`lines-${s.value.lines}`]: true,
  [`align-${s.value.align}`]: true,
  'header-bold': s.value.headerBold,
}))
</script>

<template>
  <table class="paper-table" :class="classes" :style="vars">
    <thead>
      <tr><th v-for="(value, c) in cells[0]" :key="c" scope="col">{{ value }}</th></tr>
    </thead>
    <tbody>
      <tr v-for="(row, r) in cells.slice(1)" :key="r">
        <td v-for="(value, c) in row" :key="c">{{ value }}</td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.paper-table {
  width: 100%;
  table-layout: fixed;
  break-inside: avoid;
  border-collapse: collapse;
  color: inherit;
  font: .9em/1.32 "Times New Roman", "Songti SC", "SimSun", serif;
  font-variant-numeric: tabular-nums;
  font-synthesis: weight style;
  text-indent: 0;
}
.dense { font-size: .78em; }
th, td {
  text-align: center;
  vertical-align: middle;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  padding: .26em .34em;
}
.align-left th, .align-left td { text-align: left; }
th { font-weight: normal; border-bottom: var(--inner-rule, .06em) solid currentColor; }
.header-bold th { font-weight: bold; }
tr > :first-child { text-align: left; }
.align-center tr > :first-child { text-align: center; }
tbody tr:first-child td { padding-top: .42em; }
tbody tr:last-child td { padding-bottom: .42em; }
th:empty::before, td:empty::before { content: '\00a0'; }

/* three-line table: heavy top/bottom rules, lighter rule under the header */
.lines-three { border-block: var(--outer-rule, .1em) solid currentColor; }
/* grid and rule modes reuse the outer weight for the top and bottom edges */
.lines-grid, .lines-rule { border-block: var(--outer-rule, .1em) solid currentColor; }
.lines-grid th, .lines-grid td { border: var(--inner-rule, .06em) solid currentColor; }
.lines-grid th { border-top: 0; }
.lines-grid tr > :first-child { border-left: 0; }
.lines-grid tr > :last-child { border-right: 0; }
.lines-rule td, .lines-rule th { border-bottom: var(--inner-rule, .06em) solid currentColor; }
.lines-rule th { border-bottom-width: var(--inner-rule, .06em); }
.lines-rule tbody tr:last-child td { border-bottom: 0; }
</style>
