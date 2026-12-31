<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChartBar, ChartLine, Table2 } from 'lucide-vue-next'
import { chartTable, pointValues, type Chart } from './generativeUI'
import { formatValue, type Values } from './panelMath'
import ChatTable from './ChatTable.vue'

const props = defineProps<{ chart:Chart; values:Values }>()
const modes = [
  { key:'bar', name:'条形图', icon:ChartBar },
  { key:'line', name:'折线图', icon:ChartLine },
  { key:'table', name:'数据表', icon:Table2 },
] as const
const view = ref(props.chart.view)
const colors = ['#c2ee54','#7fc8ec','#ffb77c','#c6afff','#73d5bd','#ff9fac']
const active = ref(props.chart.labels.length - 1)
const rows = computed(() => chartTable(props.chart, props.values))
const data = computed(() => props.chart.series.map(s => pointValues(s, props.values)))
const bounds = computed(() => {
  const all = data.value.flat()
  const low = Math.min(0,...all)
  const high = props.chart.series.every(s => s.softmax) ? 100 : Math.max(0,...all)
  const range = high - low
  return Number.isFinite(range) ? { low, high, range:range || 1 } : null
})
function fraction(value:number) {
  const b = bounds.value
  return b ? (value - b.low) / b.range : 0
}
function bar(value:number) {
  const start = fraction(Math.min(value,0))
  const end = fraction(Math.max(value,0))
  return { left:(100*start)+'%', width:(100*(end-start))+'%' }
}
function x(i:number) {
  const count = props.chart.labels.length
  return count === 1 ? 160 : 5 + i * 310 / (count - 1)
}
const y = (value:number) => 112 - fraction(value)*104
const lines = computed(() => data.value.map(serie => serie.map((v,i) => x(i)+','+y(v)).join(' ')))
const readout = computed(() => {
  const row = rows.value[active.value + 1]
  return [row[0], ...props.chart.series.map((s,i) => s.name+' '+row[i+1])].join('，')
})
function inspect(event:PointerEvent) {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const pos = ((event.clientX - rect.left) / rect.width * 320 - 5) / 310
  active.value = Math.round(Math.max(0,Math.min(1,pos)) * (props.chart.labels.length-1))
}
</script>

<template>
  <div class="panel-chart" role="group" :aria-label="chart.title || chart.series[0].name">
    <div class="chart-head">
      <b>{{ chart.title || chart.series[0].name }}</b>
      <div class="chart-views">
        <button v-for="mode in modes" :key="mode.key" type="button" :title="mode.name"
          :aria-label="mode.name" :aria-pressed="view === mode.key" @click="view = mode.key">
          <component :is="mode.icon"/>
        </button>
      </div>
    </div>
    <ChatTable v-if="view === 'table'" :rows="rows" caption="图表数据"/>
    <div v-else-if="!bounds" class="warning" role="status">当前参数下结果未定义，请调整参数或查看数据表。</div>
    <template v-else>
      <div v-if="chart.series.length > 1" class="legend">
        <span v-for="(s,index) in chart.series" :key="index"><i :style="{background:colors[index]}"/>{{ s.name }}</span>
      </div>
      <div v-if="view === 'bar'" class="bars">
        <div v-for="(label,i) in chart.labels" :key="i" class="bar-group">
          <span class="label" :title="label">{{ label }}</span>
          <div class="series">
            <div v-for="(s,j) in data" :key="j" class="bar">
              <div class="track">
                <div v-if="bounds.low < 0" class="zero" :style="{left:100*fraction(0)+'%'}"></div>
                <div class="fill" :style="{...bar(s[i]), backgroundColor:colors[j]}"></div>
              </div>
              <span :title="chart.series[j].name">{{ rows[i+1][j+1] }}</span>
            </div>
          </div>
        </div>
      </div>
      <div v-else class="line-view">
        <div class="readout">
          <b>{{ chart.labels[active] }}</b>
          <span v-for="(s,i) in data" :key="i" :style="{color:colors[i]}">
            {{ formatValue(s[active],chart.series[i].unit) }}
          </span>
        </div>
        <div class="plot-wrap">
        <div class="scale" aria-hidden="true">
          <span>{{ formatValue(bounds.high) }}</span>
          <span v-if="bounds.high !== bounds.low">{{ formatValue(bounds.low) }}</span>
        </div>
        <div tabindex="0" class="plot" role="slider" aria-label="查看数据点" :aria-valuenow="active+1"
          :aria-valuetext="readout" aria-valuemin="1" :aria-valuemax="chart.labels.length"
          @pointermove="inspect" @pointerdown="inspect"
          @keydown.left.prevent="active = Math.max(0, active - 1)"
          @keydown.right.prevent="active = Math.min(chart.labels.length - 1,active + 1)"
          @keydown.home.prevent="active = 0" @keydown.end.prevent="active = chart.labels.length - 1">
          <svg viewBox="0 0 320 122" aria-hidden="true">
            <line v-for="n in [8,34,60,86,112]" :key="n" x1="5" x2="315" :y1="n" :y2="n" stroke="#34393a" stroke-width="1"/>
            <line v-if="bounds.low < 0" x1="5" x2="315" :y1="y(0)" :y2="y(0)" stroke="#667075" stroke-width="1"/>
            <line :x1="x(active)" :x2="x(active)" y1="5" y2="114" stroke="#9da9ad" stroke-dasharray="3 3" stroke-width="1"/>
            <g v-for="(points,i) in lines" :key="i">
              <polyline fill="none" :points="points" stroke-width="2.2" :stroke="colors[i]" stroke-linecap="round" stroke-linejoin="round"/>
              <circle v-for="(v,j) in data[i]" :key="j" :cx="x(j)" :cy="y(v)" :r="j === active ? 4.4 : 2.2"
                :fill="colors[i]" stroke="#16191a" :stroke-width="j === active ? 1.5 : 0"/>
            </g>
          </svg>
        </div>
        <div class="axis"><span>{{ chart.labels[0] }}</span><span v-if="chart.labels.length > 1">{{ chart.labels.at(-1) }}</span></div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.panel-chart { display:grid; gap:12px; grid-template-columns:minmax(0,1fr); min-width:0; font-size:13px; font-variant-numeric:tabular-nums }
.chart-head,.chart-views,.legend,.legend span,.axis,.readout { display:flex; align-items:center }
.chart-head,.axis { justify-content:space-between; gap:8px }
.chart-head b { font-weight:560; color:#e1e7e7 }
.chart-views { flex:none; gap:2px; padding:2px; border:1px solid #373d3e; border-radius:7px; background:#151819 }
.chart-views button { width:28px; height:24px; border-radius:4px; color:#9da8a8 }
.chart-views button:hover { background:#ffffff0e; color:#dde2e2 }
.chart-views button[aria-pressed=true] { background:#353b3b; color:#f2f5f6 }
.chart-views svg { width:15px; height:15px }
.legend { gap:4px 14px; flex-wrap:wrap; color:#b6bebe; font-size:12px }
.legend span { gap:5px }
.legend i { width:7px; height:7px; border-radius:2px; flex:none }
.bars { display:grid; gap:11px; grid-template-columns:fit-content(29%) minmax(0,1fr); align-items:center; max-height:310px; overflow-y:auto; scrollbar-width:thin }
.bar-group { display:contents }
.label { color:#c3cccb; line-height:1.4 }
.series { display:grid; gap:3px }
.bar { display:grid; grid-template-columns:minmax(0,1fr) minmax(4.6em,auto); gap:9px; align-items:center; text-align:right; line-height:1.5; font-size:12.5px; color:#e2e8e7 }
.bar span { max-width:9em }
.track { border-radius:3px; height:9px; background:#333a3b; position:relative }
.zero { position:absolute; top:-3px; bottom:-3px; width:1px; background:#828c8b }
.fill { height:100%; border-radius:3px; position:absolute }
.plot-wrap { display:grid; grid-template-columns:auto minmax(0,1fr); gap:0 5px }
.scale { display:flex; flex-direction:column; justify-content:space-between; text-align:right; font-size:11px; color:#aeb8bb }
.scale span:only-child { margin-top:auto }
.plot { cursor:crosshair; touch-action:pan-y }
.plot:focus-visible { outline:1px solid var(--lime); outline-offset:2px }
.plot svg { display:block; width:100%; height:auto }
.readout { flex-wrap:wrap; gap:4px 12px; line-height:1.5; font-size:13px; margin-bottom:6px }
.readout b { margin-right:auto; font-weight:500 }
.axis { grid-column:2; font-size:11.5px; color:#aeb8bb; padding-inline:3px }
.warning { color:#e8bd85 }
</style>
