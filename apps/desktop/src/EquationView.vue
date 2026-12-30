<script setup lang="ts">
import { computed, h, onBeforeUnmount, onMounted, ref, watch, type VNode } from 'vue'
import { parseEquation, structures, tokens, type Row } from './equation'

const props = defineProps<{ value: string; inline?: boolean }>()
const row = computed(() => parseEquation(props.value, true))

function mathRow(parts: Row): VNode {
  const children: VNode[] = []
  for (const part of parts) {
    if (typeof part === 'string') {
      for (const { tag, value } of tokens(part)) children.push(h(tag, tag === 'mo' ? { stretchy: 'false' } : null, value))
      continue
    }
    const [kind, ...args] = part
    const entries = args.map(mathRow)
    if (kind === 'group') {
      children.push(h('mrow', [h('mo', '('), ...entries, h('mo', ')')]))
    } else if (kind === 'sum' || kind === 'prod' || kind === 'int') {
      const symbol = h('mo', { largeop: 'true' }, structures[kind][1])
      children.push(h(props.inline || kind === 'int' ? 'msubsup' : 'munderover', [symbol, ...entries]))
    } else {
      children.push(h('m' + kind, entries))
    }
  }
  return h('mrow', children.length ? children : [h('mo', '□')])
}
const Formula = () => row.value
  ? h('math', { display: props.inline ? 'inline' : 'block' }, [mathRow(row.value)])
  : h('span', { class: 'unavailable' }, '公式无法显示')

const viewport = ref<HTMLElement>()
const natural = ref<HTMLElement>()
const scale = ref(1)
function fit() {
  const box = viewport.value
  const width = natural.value?.offsetWidth
  if (!box || !width) return
  const available = (props.inline ? box.parentElement : box)?.clientWidth
  // Keep long expressions readable with horizontal scrolling at minimum size.
  if (available) scale.value = Math.max(0.72, Math.min(1, available / width))
}

let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(fit)
  observer.observe(viewport.value!.parentElement ?? viewport.value!)
  observer.observe(natural.value!)
  fit()
})
watch(() => [props.value, props.inline], fit, { flush: 'post' })
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <span ref="viewport" class="equation-view" :class="{ inline }">
    <span ref="natural" class="equation-natural" :style="{ zoom: scale }"><Formula/></span>
  </span>
</template>

<style scoped>
.equation-view {
  display: block;
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
  color: inherit;
  user-select: text;
  -webkit-user-select: text;
}
.equation-view.inline { display: inline-block; vertical-align: middle; }
.equation-natural { display: block; width: max-content; margin: auto; padding: .1em; line-height: normal; }
.equation-natural :deep(math) { font-family: math, 'Cambria Math', 'STIX Two Math', 'STIXGeneral', serif; font-size: 1em; }
.equation-natural :deep(.unavailable) { font: 12px system-ui, sans-serif; opacity: .65; }
</style>
