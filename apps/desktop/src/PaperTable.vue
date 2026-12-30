<script setup lang="ts">
defineProps<{ cells: string[][] }>()
</script>

<template>
  <table class="paper-table" :class="{ dense: cells[0].length > 5 }">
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
  border-block: .1em solid currentColor;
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
th { border-bottom: .06em solid currentColor; font-weight: bold; }
tr > :first-child { text-align: left; }
tbody tr:first-child td { padding-top: .42em; }
tbody tr:last-child td { padding-bottom: .42em; }
th:empty::before, td:empty::before { content: '\00a0'; }
</style>
