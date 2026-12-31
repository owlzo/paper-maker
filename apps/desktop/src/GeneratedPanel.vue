<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowUpRight, Check, ChevronDown, CircleCheck, CircleX, Copy, PanelsTopLeft, RotateCcw } from 'lucide-vue-next'
import { initialValues, panelMarkdown, parameterSummary, parsePanel, tableData } from './generativeUI'
import { formatValue, type Values } from './panelMath'
import PanelChart from './PanelChart.vue'
import ChatMath from './ChatMath.vue'
import ChatTable from './ChatTable.vue'
import { useChatCopy } from './useChatCopy'

const props = defineProps<{ raw:string; pending:boolean; sourceIds?:string[]; canFollow?:boolean }>()
const emit = defineEmits<{ jump:[id:string]; follow:[text:string] }>()
const spec = computed(() => props.pending ? null : parsePanel(props.raw))
const values = ref<Values>({})
const selected = ref<Record<number,number>>({})
const expanded = ref<Record<number,number>>({})
const { feedback,copyText } = useChatCopy()
const sources = computed(() => spec.value?.sources.filter(id => props.sourceIds?.includes(id)) || [])

function reset() {
  values.value = spec.value ? initialValues(spec.value) : {}
  selected.value = {}
  expanded.value = {}
  feedback.value = ''
}
watch(spec, reset, { immediate:true })
function snapshot() {
  return spec.value && panelMarkdown({ ...spec.value, sources:sources.value }, values.value)
}
defineExpose({ snapshot })
function follow(text:string) {
  if (!props.canFollow || !spec.value) return
  const params = parameterSummary(spec.value.controls, values.value)
  emit('follow', params ? text+'\n当前参数为 '+params : text)
}
</script>

<template>
  <div v-if="pending" class="panel-wait" role="status"><PanelsTopLeft/>正在生成交互内容…</div>
  <details v-else-if="!spec" class="panel-fallback">
    <summary>交互内容不完整或格式不支持，查看原文</summary>
    <pre>{{ raw }}</pre>
  </details>
  <div v-else class="generated-panel" role="group" :aria-label="spec.title">
    <div class="panel-top">
      <PanelsTopLeft/>
      <span>{{ spec.example ? '示例数据' : '交互回答' }}</span>
      <span class="feedback" role="status">{{ feedback }}</span>
      <button v-if="spec.controls.length || spec.blocks.some(b => b.type === 'quiz' || b.type === 'steps')"
        type="button" title="重置交互" @click="reset"><RotateCcw/></button>
      <button type="button" title="复制当前结果" @click="copyText(snapshot())">
        <Check v-if="feedback === '已复制'"/><Copy v-else/>
      </button>
    </div>
    <div class="panel-intro">
      <b>{{ spec.title }}</b>
      <div v-if="spec.description"><slot :text="spec.description">{{ spec.description }}</slot></div>
    </div>
    <div v-if="spec.controls.length" class="controls">
      <label v-for="c in spec.controls" :key="c.id">
        <span>{{ c.label }}</span>
        <output>{{ formatValue(values[c.id]) }}</output>
        <input v-model.number="values[c.id]" type="range" :min="c.min" :max="c.max"
          :step="c.step" :aria-label="c.label"
          :style="{ '--fill': 100*(values[c.id]-c.min)/(c.max-c.min)+'%' }"/>
        <small>{{ formatValue(c.min) }}</small><small>{{ formatValue(c.max) }}</small>
      </label>
    </div>
    <template v-for="(block,i) in spec.blocks" :key="i">
      <slot v-if="block.type === 'formula'" name="formula" :tex="block.tex">
        <div class="panel-formula" tabindex="0" role="region" aria-label="交互回答中的公式">
          <ChatMath :tex="block.tex" display/>
        </div>
      </slot>
      <div v-else-if="block.type === 'metrics'" class="metrics">
        <div v-for="(m,j) in block.items" :key="j">
          <small>{{ m.label }}</small>
          <b :title="Number.isFinite(m.value(values)) ? undefined : '当前参数下结果未定义'">{{ formatValue(m.value(values),m.unit) }}</b>
        </div>
      </div>
      <PanelChart v-else-if="block.type === 'chart'" :chart="block" :values="values"/>
      <ChatTable v-else-if="block.type === 'table'" :rows="tableData(block,values)" :caption="block.title || '数据表'" v-slot="{text}">
        <slot :text="text">{{ text }}</slot>
      </ChatTable>
      <div v-else-if="block.type === 'steps'" class="steps">
        <div v-for="(step,j) in block.items" :key="j">
          <button type="button" :aria-expanded="(expanded[i] ?? 0) === j"
            @click="expanded[i] = (expanded[i] ?? 0) === j ? -1 : j">
            <span>{{ j+1 }}</span>{{ step.title }}<ChevronDown/>
          </button>
          <div v-if="(expanded[i] ?? 0) === j" class="step-body"><slot :text="step.text">{{ step.text }}</slot></div>
        </div>
      </div>
      <div v-else-if="block.type === 'quiz'" class="quiz" role="group" :aria-label="block.question">
        <b><slot :text="block.question">{{ block.question }}</slot></b>
        <button v-for="(choice,j) in block.choices" :key="j" type="button"
          :aria-pressed="selected[i] === j" :class="{right:selected[i] === j && j === block.answer, wrong:selected[i] === j && j !== block.answer}"
          @click="selected[i] = j">
          <span>{{ String.fromCharCode(65 + j) }}</span>
          <span><slot :text="choice">{{ choice }}</slot></span>
          <CircleCheck v-if="selected[i] === j && j === block.answer"/><CircleX v-else-if="selected[i] === j"/>
        </button>
        <div v-if="selected[i] != null" role="status" class="explanation">
          <b>{{ selected[i] === block.answer ? '答对了。' : '再想想。' }}</b>
          <slot :text="block.explanation">{{ block.explanation }}</slot>
        </div>
      </div>
    </template>
    <div v-if="sources.length" class="sources">核对原文
      <button v-for="id in sources" :key="id" class="chat-citation" type="button"
        :title="'跳转到原文块 ' + id" @click="emit('jump',id)">{{ id }}</button>
    </div>
    <div v-if="spec.followups.length && canFollow" class="followups">
      <button v-for="(question,i) in spec.followups" :key="i" type="button"
        title="填入输入框，确认后发送" @click="follow(question)">{{ question }}<ArrowUpRight/></button>
    </div>
  </div>
</template>

<style scoped>
.generated-panel,.panel-wait,.panel-fallback {
  min-width:0; padding:clamp(13px,1.14vw,19px); border:1px solid #3a4242; border-radius:12px;
  background:#1e2223; color:#eaf0ee; font-size:13.5px; line-height:1.65; font-variant-numeric:tabular-nums;
}
.generated-panel { display:grid; grid-template-columns:minmax(0,1fr); gap:16px; padding-top:12px }
.generated-panel svg,.panel-wait svg { width:15px; height:15px; flex:none }
.panel-wait,.panel-top,.sources,.generated-panel button { display:flex; align-items:center; gap:7px }
.panel-wait,.panel-fallback { color:#bfc9c7; font-size:13px }
.panel-wait svg,.panel-top > svg { color:#c8ee6a }
.panel-fallback summary { cursor:pointer }
.panel-fallback pre { max-height:210px; overflow:auto; white-space:pre-wrap; margin-bottom:0; font:12px/1.6 ui-monospace,monospace }
.panel-top { margin:-3px -5px -9px 0; font-size:12px; color:#bbc7c4; gap:5px }
.panel-top button { width:27px; height:27px; color:#acb6b5; border-radius:5px; justify-content:center }
.panel-top button:hover { background:#ffffff0d; color:white }
.feedback { margin-left:auto; color:#d0f580; font-size:11.5px }
.panel-intro { color:#bbc4c3; white-space:pre-line }
.panel-intro > b { display:block; color:#f4f6f6; font-size:17px; line-height:1.42; letter-spacing:-.01em; font-weight:620 }
.panel-intro > div { margin-top:6px }
.controls { display:grid; gap:10px; grid-template-columns:minmax(0,1fr) }
.controls label { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; column-gap:10px; font-size:13px; font-weight:520 }
.controls output { background:#c2ee3212; color:#d6f68b; padding:2px 9px; border-radius:5px; font-size:14px; text-align:center; min-width:43px }
.controls small { color:#a3afae; font-size:11px; line-height:1.25; font-weight:400 }
.controls small:last-child { text-align:right }
.controls input {
  grid-column:1 / -1; appearance:none; -webkit-appearance:none; cursor:pointer; width:100%; min-width:0;
  margin:4px 0 0; height:24px;
  background:linear-gradient(to right,#c2ed56 0 var(--fill), #434b4d var(--fill) 100%) no-repeat 50% 50% / 100% 4px;
}
.controls input::-webkit-slider-thumb {
  appearance:none; -webkit-appearance:none; width:15px; height:15px; border-radius:50%;
  background:#d7fb7e; border:2px solid #242829; box-shadow:0 0 0 1px #c4f251;
}
.controls input:focus-visible,.panel-formula:focus-visible { outline:1px solid var(--lime); outline-offset:2px }
.panel-formula { padding:15px 10px; font-size:14px; background:#16191a; border-radius:8px; overflow:auto; max-height:240px; scrollbar-width:thin }
.metrics { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,106px),1fr)); gap:7px }
.metrics > div { display:grid; align-content:space-between; gap:4px; padding:10px 12px; background:#292f30; border-radius:7px }
.metrics small { color:#b8c3c1; font-size:12px }
.metrics b { font-size:18px; line-height:1.3; font-weight:600 }
.steps { border-block:1px solid #394040 }
.steps > div + div { border-top:1px solid #394040 }
.steps button,.quiz button,.followups button { width:100%; text-align:left; gap:9px; line-height:1.55 }
.steps button { padding:10px 0; font-weight:540 }
.steps button span,.quiz button span:first-child {
  font-size:12px; width:21px; height:21px; flex:none; display:grid; place-items:center; line-height:1;
  background:#333b3c; border-radius:5px; color:#ced7d6;
}
.steps button[aria-expanded=true] span { background:#c2ee3220; color:#d5f77b }
.steps button svg,.quiz button svg,.followups svg { margin-left:auto }
.steps button[aria-expanded=true] svg { transform:rotate(180deg) }
.steps button:hover,.followups button:hover { color:#d4ef91 }
.step-body,.explanation { color:#bfc9c8; white-space:pre-line }
.step-body { padding:0 4px 13px 30px }
.quiz { display:grid; gap:7px; grid-template-columns:minmax(0,1fr) }
.quiz > b { font-weight:560; margin-bottom:3px }
.quiz button { background:#191d1e; border:1px solid #3b4242; border-radius:7px; padding:8px 10px }
.quiz button:hover { border-color:#697371 }
.quiz button.right { color:#ddf4ae; border-color:#7f9b42; background:#bbf54d0d }
.quiz button.wrong { color:#ffc8b9; border-color:#ac705c; background:#ff8e580a }
.explanation { padding:4px 0 0; font-size:13px }
.sources { flex-wrap:wrap; font-size:12px; color:#aeb9ba; gap:4px }
.followups { border-top:1px solid #394040; padding-top:6px; margin-bottom:-5px }
.followups button { color:#cbd7d4; font-size:13px; padding:7px 0 }
</style>
