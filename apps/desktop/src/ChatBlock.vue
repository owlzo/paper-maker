<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, CodeXml, Copy, Eye, Maximize2, Sigma, Table2, X } from 'lucide-vue-next'
import { useChatCopy } from './useChatCopy'

const props = defineProps<{
  kind: 'formula' | 'table' | 'code'
  raw: string
  language?: string
  tabular?: string
  expanded?: boolean
  initialSource?: boolean
}>()
const emit = defineEmits<{ expand: [source: boolean]; close: [] }>()
const source = ref(!!props.initialSource)
const { feedback,copyText } = useChatCopy()
const label = computed(() => props.kind === 'formula' ? '公式' : props.kind === 'table' ? '表格' : '代码')
const sourceType = computed(() => props.kind === 'formula' ? 'LaTeX' : props.raw.startsWith('<table') ? 'HTML' : 'Markdown')
const copyLabel = computed(() => {
  if (props.kind === 'code') return '复制代码'
  if (props.kind === 'table' && !source.value) return '复制表格，可粘贴到电子表格'
  return '复制 ' + sourceType.value
})
function copy() {
  void copyText(props.kind === 'table' && !source.value ? props.tabular : props.raw)
}
</script>

<template>
  <div class="chat-block" :class="[kind, { expanded, source }]" role="group" :aria-label="label">
    <div class="block-tools">
      <Sigma v-if="kind === 'formula'" /><Table2 v-else-if="kind === 'table'" /><CodeXml v-else />
      <span class="block-name">{{ kind === 'code' ? language || label : source ? sourceType : label }}</span>
      <span class="block-status" role="status">{{ feedback }}</span>
      <button v-if="kind !== 'code'" type="button" :aria-pressed="source"
        :title="source ? '预览' + label : '查看 ' + sourceType + ' 源码'"
        @click="source = !source; feedback = ''">
        <Eye v-if="source"/><CodeXml v-else/>
      </button>
      <button type="button" :title="copyLabel" @click="copy">
        <Check v-if="feedback === '已复制'" class="copied"/><Copy v-else/>
      </button>
      <button v-if="expanded" type="button" title="关闭预览" autofocus @click="emit('close')"><X/></button>
      <button v-else type="button" :title="'放大' + label" aria-haspopup="dialog" @click="emit('expand', source)"><Maximize2/></button>
    </div>
    <div class="block-viewport" :aria-label="source ? sourceType + ' 源码' : label + '内容'" role="region" tabindex="0">
      <pre v-if="source || kind === 'code'"><code>{{ raw }}</code></pre>
      <slot v-else/>
    </div>
  </div>
</template>

<style scoped>
.chat-block {
  --chat-rule:#353a3b;
  display:flex; flex-direction:column; overflow:hidden; min-width:0; max-width:100%;
  border:1px solid var(--chat-rule); border-radius:9px; background:#131516; color:#ecefee;
  font-size:14px; line-height:1.55;
}
.block-tools {
  display:flex; flex:none; align-items:center; padding:3px 5px 3px 11px; gap:1px;
  color:#aeb6b7; background:#202324; font-size:12px; user-select:none; -webkit-user-select:none;
}
.block-name { font-weight:500; margin:0 4px 0 5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap }
.block-status { margin-left:auto; color:#cced81; font-size:11px; white-space:nowrap }
.block-tools svg { width:14px; height:14px; stroke-width:1.8 }
.block-tools > svg { color:#aeb8ba }
.block-tools button { display:inline-flex; align-items:center; justify-content:center; height:26px; width:27px; flex:none; border-radius:5px; color:#aeb6b8 }
.block-tools button:hover { color:#f3f6f6; background:#ffffff10 }
.block-tools button:active { transform:scale(.96) }
.block-tools button[aria-pressed=true],.copied { color:#c8ec68 }
.block-viewport {
  min-width:0; overflow:auto; overscroll-behavior-x:contain; max-height:clamp(180px,43vh,400px);
  scrollbar-width:thin; scrollbar-color:#52595c transparent; overflow-wrap:normal;
}
.block-viewport:focus-visible { outline:1px solid var(--lime); outline-offset:-1px }
.formula:not(.source) .block-viewport { padding:17px 13px }
@media (max-width:1080px) {
  .formula:not(.expanded,.source) .block-viewport { padding-inline:8px }
}
pre {
  margin:0; padding:13px 14px; tab-size:4; white-space:pre; width:max-content; min-width:100%;
  color:#dce4e6; font:12.5px/1.7 ui-monospace,"SF Mono",Consolas,monospace;
}
code { font:inherit }
.expanded { max-height:85vh; font-size:17px; border:0; border-radius:0; --chat-rule:#3c4244 }
.expanded .block-viewport { max-height:none }
.expanded .block-tools { padding:8px 12px 8px 17px; gap:4px; font-size:14px }
.expanded .block-tools svg { width:16px; height:16px }
.expanded .block-tools button { width:30px; height:30px }
.expanded.formula:not(.source) .block-viewport { font-size:20px; padding:clamp(30px,7vh,72px) 30px }
.expanded pre { font-size:14px; padding:22px 24px }
</style>
