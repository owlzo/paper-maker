<script setup lang="ts">
import { computed, h, nextTick, onMounted, ref, watch } from 'vue'
import ElementBody from './ElementBody.vue'
import { isElement } from './paperElements'
import { missingText, type CrossTarget } from './crossReferences'
import PreviewZoom from './PreviewZoom.vue'
import type { JSONContent } from '@tiptap/vue-3'
import { layouts, type Draft } from './paper'
import type { formatCitations } from './citations'

type References = ReturnType<typeof formatCitations>
const props = defineProps<{
  draft: Draft
  references: References
  targets: Map<string, CrossTarget>
  chinese: boolean
  follow?: number
}>()
const page = ref<HTMLElement>()
const percent = ref(100)
watch(percent, async () => {
  const el = page.value
  if (!el) return
  const top = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)
  const center = (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth
  await nextTick()
  el.scrollTop = top * (el.scrollHeight - el.clientHeight)
  el.scrollLeft = el.scrollWidth * center - el.clientWidth / 2
})
const layout = computed(() => layouts[props.draft.template])
const labels = computed(() => new Map(props.references.map(r => [r.id, r.inline])))
const front = computed(() => props.draft.front)

function followEditor() {
  const el = page.value
  if (el && props.follow != null) el.scrollTop = (el.scrollHeight - el.clientHeight) * props.follow
}
onMounted(followEditor)
watch(() => props.follow, followEditor, { flush: 'post' })

// Only render the marks and nodes supported by the editor. Pasted text stays text.
function parts(runs: References[number]['inline']) {
  return runs.map(run => h(run.superscript ? 'sup' : 'span', {
    style: { fontStyle: run.italic ? 'italic' : undefined, fontWeight: run.bold ? 'bold' : undefined },
  }, run.text))
}
function inline(node: JSONContent) {
  if (node.type === 'crossReference') {
    const target = props.targets.get(node.attrs?.target)
    return h('span', { class: target ? 'cross-text' : 'cross-missing' }, target?.label ?? missingText)
  }
  if (isElement(node)) return h(ElementBody, { kind: node.type, data: node.attrs })
  if (node.type === 'citation') return parts(labels.value.get(node.attrs?.id) ?? [])
  if (node.type === 'hardBreak') return h('br')
  const has = (type: string) => node.marks?.some(mark => mark.type === type)
  return h('span', { style: {
    fontStyle: has('italic') ? 'italic' : undefined,
    fontWeight: has('bold') ? 'bold' : undefined,
  } }, node.text)
}
const Body = () => (props.draft.doc.content ?? []).map(block =>
  isElement(block) ? h(ElementBody, { kind: block.type, data: block.attrs, label: props.targets.get(block.attrs.uid)?.captionLabel })
    : h(block.type === 'heading' ? 'h2' : 'p', (block.content ?? []).map(inline)))
const ReferenceText = (p: { entry: References[number] }) => parts(p.entry.parts)
</script>

<template>
  <div ref="page" class="instant-stage" tabindex="0" aria-label="即时排版">
    <div class="paper-width" :style="{ '--magnification': percent / 100 }">
      <div class="imprint" :class="[draft.template, { columns: layout.columns === 2 }]">
        <h1>{{ draft.title.trim() || 'Untitled' }}</h1>
        <div v-if="front.authors" class="authors">{{ front.authors }}</div>
        <div v-if="front.affiliation && draft.template !== 'ieee-journal'" class="affiliation">{{ front.affiliation }}</div>
        <div class="flow">
          <div v-if="front.abstract || front.keywords" class="preface">
            <div v-if="front.abstract"><b>{{ chinese ? '摘要' : 'Abstract' }}</b>{{ front.abstract }}</div>
            <div v-if="front.keywords"><b>{{ chinese ? '关键词' : layout.bst === 'IEEEtran' ? 'Index Terms' : 'Keywords' }}</b>{{ front.keywords }}</div>
          </div>
          <Body/>
          <div v-if="references.length" class="entries">
            <h2>{{ chinese ? '参考文献' : 'References' }}</h2>
            <div v-for="item in references" :key="item.id"><ReferenceText :entry="item"/></div>
          </div>
        </div>
        <footer v-if="draft.template === 'ieee-journal' && front.affiliation">{{ front.affiliation }}</footer>
      </div>
    </div>
  </div>
  <PreviewZoom v-model="percent" class="instant-zoom"/>
</template>

<style scoped>
.instant-stage {
  min-height: 0; flex: 1; overflow: auto; padding: 14px 3% 62px; scrollbar-width: thin;
  scrollbar-color: #55595c transparent; user-select: text; -webkit-user-select: text; overflow-anchor: none;
}
.paper-width { width: calc(min(100%, 880px) * var(--magnification)); margin: auto; container-type: inline-size; }
.instant-zoom { opacity: 0; transition: opacity 120ms ease; }
.instant-stage:hover + .instant-zoom, .instant-zoom:hover, .instant-zoom:focus-within,
.instant-stage:focus-visible + .instant-zoom { opacity: 1; }
@media (hover: none) { .instant-zoom { opacity: 1; } }
.imprint {
  min-height: 141cqw; padding: 10% 11%; color: #151515; background: white; box-shadow: 0 2px 9px #0003;
  font: 2.14cqw/1.34 "Times New Roman","Songti SC","SimSun",serif;
  font-synthesis: weight style; overflow-wrap: anywhere; text-align: justify; counter-reset: section;
}
.flow :deep(.cross-text) { white-space: nowrap; }
.flow :deep(.cross-missing) { color: #a52e0c; background: #ffe1d1; }
h1 { font-size: 1.8em; margin: 0 auto .58em; text-align: center; font-weight: normal; line-height: 1.13; text-wrap: balance; }
.authors, .affiliation { white-space: pre-line; text-align: center; }
.authors { font-size: 1.23em; }
.affiliation { font-style: italic; }
.flow { margin-top: 2em; }
.preface { margin: 0 0 1.5em; font-size: .94em; white-space: pre-line; }
.preface div + div { margin-top: .5em; }
.preface b { display: block; margin: 0 0 .25em; }
.flow :deep(h2) { font-size: 1.18em; margin: 1.1em 0 .55em; line-height: 1.2; text-align: left; break-after: avoid; }
.flow :deep(h2:first-child) { margin-top: 0; }
.imprint:not(.plain) .flow > :deep(h2::before) { counter-increment: section; content: counter(section) ". "; }
.flow :deep(p) { margin: 0; min-height: 1em; }
.flow :deep(p + p) { text-indent: 1.5em; }
.entries { font-size: .88em; margin-top: 1.6em; }
.entries > div { padding-left: 1.65em; text-indent: -1.65em; text-align: left; margin-block: .36em; }
.columns { min-height: 129cqw; padding: 7.5% 6.5%; font-size: 1.84cqw; line-height: 1.17; }
.columns .flow { column-count: 2; column-gap: 3.4cqw; }
.columns h1 { font-size: 2.28em; }
:is(.ieee, .ieee-journal) .preface { font-weight: 700; }
:is(.ieee, .ieee-journal) .preface b { display: inline; font-style: italic; }
:is(.ieee, .ieee-journal) .preface b::after { content: "—"; }
:is(.ieee, .ieee-journal) .flow :deep(h2) { text-align: center; font-variant: small-caps; font-weight: normal; font-size: 1.06em; }
.imprint:is(.ieee, .ieee-journal) .flow > :deep(h2::before) { content: counter(section, upper-roman) ". "; }
.ieee-journal h1 { font-size: 2.65em; }
footer { font-size: .85em; width: 48%; border-top: .08em solid; margin-top: 2em; padding-top: .4em; }
.review { line-height: 2; font-size: 2.25cqw; text-align: left; }
:is(.plain, .review, .lncs) .preface { margin-inline: 5%; }
:is(.plain, .review) .preface b { text-align: center; }
:is(.elsevier, .elsevier-5p) .preface { column-span: all; border-block: .1em solid; padding: .75em 0; }
.elsevier { line-height: 1.55; }
.acm h1, .lncs h1 { font-weight: bold; }
.acm .flow :deep(h2), .acm .preface b { text-transform: uppercase; }
.lncs { padding: 13% 16%; }
.lncs .preface b { display: inline; margin-right: .6em; }
</style>
