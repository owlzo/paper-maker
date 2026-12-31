<script setup lang="ts">
import { ref, watchPostEffect } from 'vue'
import katex from 'katex'
import 'katex/dist/katex.css'

const props = defineProps<{ tex: string; display?: boolean }>()
const target = ref<HTMLElement>()
const failed = ref(false)

watchPostEffect(cleanup => {
  const el = target.value
  if (!el) return
  const tex = props.tex
  try {
    if (!tex || tex.length > 12000) throw Error()
    // One isolated macro set per formula. Never opt into URLs, external
    // images, HTML extensions or user-defined CSS from a chat message.
    katex.render(tex.replace(/\\label\{[^{}]*\}/g, ''), el, {
      displayMode: props.display,
      output: 'htmlAndMathml',
      throwOnError: true,
      trust: false,
      strict: 'ignore',
      maxSize: 16,
      maxExpand: 500,
      macros: {
        '\\softmax': '\\operatorname{softmax}',
        '\\argmax': '\\operatorname*{arg\\,max}',
        '\\argmin': '\\operatorname*{arg\\,min}',
        '\\ReLU': '\\operatorname{ReLU}',
        '\\GELU': '\\operatorname{GELU}',
      },
    })
    failed.value = false
    const display = el.querySelector<HTMLElement>('.katex-display')
    if (display && el.parentElement) {
      // Take up a modest amount of slack on narrow sidebars. For a genuinely
      // long derivation keep the notation legible and scroll the block only.
      let width = 0
      let frame = 0
      const observer = new ResizeObserver(([entry]) => {
        if (!entry.contentRect.width || width === entry.contentRect.width) return
        width = entry.contentRect.width
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
          display.style.fontSize = ''
          const natural = display.getBoundingClientRect().width
          if (natural > width) display.style.fontSize = Math.max(.84, (width - 2) / natural) + 'em'
        })
      })
      observer.observe(el.parentElement)
      cleanup(() => { observer.disconnect(); cancelAnimationFrame(frame) })
    }
  } catch {
    // Preserve the original, selectable expression on incomplete/unknown TeX.
    el.textContent = tex
    failed.value = true
  }
})
</script>

<template>
  <span ref="target" class="chat-math" :class="{ display, failed }"
    :title="failed ? '暂时无法排版，已保留 LaTeX 原文' : undefined" />
</template>

<style scoped>
.chat-math { display:inline-block; max-width:100%; vertical-align:middle; overflow-x:auto; overflow-y:hidden; padding:.08em 0; scrollbar-width:thin; color:#f2f5f4 }
.chat-math :deep(.katex) { font-size:1.1em; line-height:1.25; white-space:nowrap; overflow-wrap:normal }
.chat-math:not(.display) :deep(.katex) { display:inline-block; padding-inline:.045em .16em }
.chat-math.display { display:block; max-width:none; min-width:100%; width:max-content; overflow:visible; font-size:1.08em; text-align:center; padding:0 }
.chat-math.display :deep(.katex-display) { margin:0 auto; width:max-content }
.chat-math.display :deep(.katex-html:has(> .katex-tag)) { padding-inline:2.4em }
.chat-math.failed { color:#d3d9db; font: .9em/1.6 ui-monospace,"SF Mono",Consolas,monospace; white-space:pre; background:#ffffff08; border-radius:4px; padding:.05em .3em }
.chat-math.display.failed { text-align:left; padding:0; background:none }
</style>
