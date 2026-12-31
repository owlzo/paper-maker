<script setup lang="ts">
import { computed, h, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ElementBody from './ElementBody.vue'
import { isElement } from './paperElements'
import { missingText, type CrossTarget } from './crossReferences'
import PreviewZoom from './PreviewZoom.vue'
import type { JSONContent } from '@tiptap/vue-3'
import { layouts, type Draft } from './paper'
import type { formatCitations } from './citations'
import { effectiveLayout, previewVars } from './layoutTokens'
import { previewRanges, type PreviewSelection } from './selectionSync'

type References = ReturnType<typeof formatCitations>
export type { PreviewSelection }
const props = defineProps<{
  draft: Draft
  references: References
  targets: Map<string, CrossTarget>
  chinese: boolean
  follow?: number
  selection?: PreviewSelection[]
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
const hasCustomLayout = computed(() => Object.keys(props.draft.layout ?? {}).length > 0)
const layoutStyle = computed(() => previewVars(effectiveLayout(props.draft.template, props.draft.layout ?? {})))
type HighlightRegistry = { set: (name: string, value: unknown) => void; delete: (name: string) => void }
const highlightSupport = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined'
let syncing = false
function applyHighlight() {
  if (!highlightSupport || syncing) return
  const root = page.value
  if (!root) return
  const registry = (CSS as unknown as { highlights: HighlightRegistry }).highlights
  const ranges = previewRanges(root, props.selection)
  if (ranges.length) registry.set('pm-sync', new (window as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight(...ranges))
  else registry.delete('pm-sync')
  if (!ranges.length) return
  // Keep the highlighted words at roughly the same height as in the editor:
  // scroll the preview so the first highlight sits about a third into view.
  syncing = true
  try {
    const first = ranges[0].getBoundingClientRect()
    const box = root.getBoundingClientRect()
    if (first.height) {
      const top = first.top - box.top + root.scrollTop - root.clientHeight / 3
      root.scrollTo({ top: Math.max(0, top), behavior: 'auto' })
    }
  } finally { syncing = false }
}
// Only publish when the selection actually changed; rAF drag updates often
// repeat the same block list and must not restart the highlight or scroll.
let lastSelectionKey = ''
let lastDocRef: unknown
watch(() => [props.selection, props.references, props.draft], () => {
  const key = props.selection?.length
    ? props.selection.map(s => [s.block, s.seg ?? '', s.start ?? '', s.end ?? ''].join(':')).join('|')
    : ''
  const docChanged = props.draft !== lastDocRef
  lastDocRef = props.draft
  if (key === lastSelectionKey && !docChanged) return
  lastSelectionKey = key
  nextTick(applyHighlight)
}, { flush: 'post', deep: false })
onMounted(() => nextTick(applyHighlight))
onBeforeUnmount(() => { if (highlightSupport) (CSS as unknown as { highlights: HighlightRegistry }).highlights.delete('pm-sync') })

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
function inline(node: JSONContent, seg: { n: number }) {
  if (node.type === 'crossReference') {
    const target = props.targets.get(node.attrs?.target)
    return h('span', { 'data-seg': seg.n++, class: target ? 'cross-text' : 'cross-missing' }, target?.label ?? missingText)
  }
  if (isElement(node)) return h('span', { 'data-seg': seg.n++ }, [h(ElementBody, { kind: node.type, data: node.attrs })])
  if (node.type === 'citation') {
    return h('span', { 'data-seg': seg.n++ }, parts(labels.value.get(node.attrs?.id) ?? []))
  }
  if (node.type === 'hardBreak') return h('br', { 'data-seg': seg.n++ })
  const has = (type: string) => node.marks?.some(mark => mark.type === type)
  return h('span', { 'data-seg': seg.n++, style: {
    fontStyle: has('italic') ? 'italic' : undefined,
    fontWeight: has('bold') ? 'bold' : undefined,
  } }, node.text)
}
const Body = () => (props.draft.doc.content ?? []).map((block, blockIndex) => {
  const seg = { n: 0 }
  if (isElement(block)) {
    return h('div', { 'data-block': blockIndex, class: 'pm-block' }, [
      h('span', { 'data-seg': 0 }, [h(ElementBody, { kind: block.type, data: block.attrs, label: props.targets.get(block.attrs.uid)?.captionLabel })]),
    ])
  }
  const children = (block.content ?? []).map(node => inline(node, seg))
  if (block.type === 'heading') {
    const level = Math.min(6, Math.max(1, Number(block.attrs?.level) || 2))
    // Keep the preview's original h2 for the top section and add h3-h6 for deeper levels.
    return h('h' + Math.max(2, level), { 'data-block': blockIndex, class: 'level-' + level }, children)
  }
  return h('p', { 'data-block': blockIndex }, children)
})
const ReferenceText = (p: { entry: References[number] }) => parts(p.entry.parts)
</script>

<template>
  <div ref="page" class="instant-stage" tabindex="0" aria-label="即时排版">
    <div class="paper-width" :style="{ '--magnification': percent / 100 }">
      <div class="imprint" :class="[draft.template, { columns: layout.columns === 2, 'custom-layout': hasCustomLayout }]" :style="layoutStyle">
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
  min-height: 141cqw; padding: var(--pm-page-mt, 10%) var(--pm-page-mr, 11%) var(--pm-page-mb, 10%) var(--pm-page-ml, 11%); color: #151515; background: white; box-shadow: 0 2px 9px #0003;
  font: var(--pm-body-size, 2.14cqw)/var(--pm-body-lh, 1.34) "Times New Roman","Songti SC","SimSun",serif;
  font-synthesis: weight style; overflow-wrap: anywhere; text-align: var(--pm-body-align, justify); counter-reset: section subsection subsubsection;
}
.flow :deep(.cross-text) { white-space: nowrap; }
.flow :deep(.cross-missing) { color: #a52e0c; background: #ffe1d1; }
h1 { font-size: var(--pm-title-size, 1.8em); font-weight: var(--pm-title-weight, 400); font-style: var(--pm-title-style, normal); margin: 0 auto var(--pm-title-mb, .58em); text-align: var(--pm-title-align, center); line-height: 1.13; text-wrap: balance; }
.authors, .affiliation { white-space: pre-line; text-align: var(--pm-author-align, center); }
.authors { font-size: var(--pm-author-size, 1.23em); font-style: var(--pm-author-style, normal); }
.affiliation { font-style: italic; }
.flow { margin-top: 2em; }
.preface { margin: 0 0 var(--pm-abstract-mb, 1.5em); font-size: var(--pm-abstract-size, .94em); line-height: var(--pm-abstract-lh, 1.5); white-space: pre-line; }
.preface div + div { margin-top: .5em; }
.preface b { display: block; margin: 0 0 .25em; }
.flow :deep(h2) { font-size: var(--pm-h2-size, 1.18em); font-weight: var(--pm-h2-weight, 400); font-style: var(--pm-h2-style, normal); margin: var(--pm-h2-mt, 1.1em) 0 var(--pm-h2-mb, .55em); text-align: var(--pm-h2-align, left); line-height: 1.2; break-after: avoid; }
.flow :deep(h3) { font-size: var(--pm-h3-size, 1.06em); font-weight: var(--pm-h3-weight, 400); font-style: var(--pm-h3-style, normal); margin: var(--pm-h3-mt, 1em) 0 var(--pm-h3-mb, .45em); text-align: var(--pm-h3-align, left); line-height: 1.25; break-after: avoid; }
.flow :deep(h4) { font-size: var(--pm-h4-size, 1em); font-weight: var(--pm-h4-weight, 400); font-style: var(--pm-h4-style, normal); margin: var(--pm-h4-mt, .95em) 0 var(--pm-h4-mb, .4em); text-align: var(--pm-h4-align, left); line-height: 1.3; break-after: avoid; }
.flow :deep(h5) { font-size: var(--pm-h5-size, .96em); font-weight: var(--pm-h5-weight, 400); font-style: var(--pm-h5-style, normal); margin: var(--pm-h5-mt, .9em) 0 var(--pm-h5-mb, .35em); text-align: var(--pm-h5-align, left); line-height: 1.3; break-after: avoid; }
.flow :deep(h6) { font-size: var(--pm-h6-size, .9em); font-weight: var(--pm-h6-weight, 400); font-style: var(--pm-h6-style, normal); margin: var(--pm-h6-mt, .85em) 0 var(--pm-h6-mb, .3em); text-align: var(--pm-h6-align, left); line-height: 1.3; break-after: avoid; }
.flow :deep(h2:first-child) { margin-top: 0; }
.imprint:not(.plain) .flow > :deep(h2::before) { counter-increment: section; content: counter(section) ". "; }
.imprint:not(.plain) .flow > :deep(h3::before) { counter-increment: subsection; content: counter(section) "." counter(subsection) " "; }
.imprint:not(.plain) .flow :deep(h4::before) { counter-increment: subsubsection; content: counter(section) "." counter(subsection) "." counter(subsubsection) " "; }
.imprint:not(.plain) .flow :deep(h2) { counter-reset: subsection; }
.imprint:not(.plain) .flow :deep(h3) { counter-reset: subsubsection; }
.flow :deep(p) { margin: var(--pm-para-gap, 0) 0; min-height: 1em; }
.flow :deep(p + p) { text-indent: var(--pm-first-indent, 1.5em); }
.flow :deep(.article-figure figcaption), .flow :deep(.article-table figcaption) { font-size: var(--pm-caption-size, .9em); }
.flow :deep(.paper-table) { font-size: var(--pm-table-size, .9em); }
.entries { font-size: var(--pm-ref-size, .88em); line-height: var(--pm-ref-lh, 1.4); margin-top: 1.6em; }
.entries > div { padding-left: 1.65em; text-indent: -1.65em; text-align: left; margin-block: .36em; }
.columns { min-height: 129cqw; padding: var(--pm-page-mt, 7.5%) var(--pm-page-mr, 6.5%) var(--pm-page-mb, 7.5%) var(--pm-page-ml, 6.5%); font-size: var(--pm-body-size, 1.84cqw); line-height: var(--pm-body-lh, 1.17); }
.columns .flow { column-count: 2; column-gap: var(--pm-column-gap, 3.4cqw); }
/* Template-specific looks stay below explicit layout tokens: only apply the
   class-based defaults when the user has not customised the property. */
.columns h1 { font-size: var(--pm-title-size, 2.28em); }
:is(.ieee, .ieee-journal) .preface { font-weight: 700; }
:is(.ieee, .ieee-journal) .preface b { display: inline; font-style: italic; }
:is(.ieee, .ieee-journal) .preface b::after { content: "—"; }
:is(.ieee, .ieee-journal) .flow :deep(h2) { text-align: var(--pm-h2-align, center); font-variant: small-caps; font-weight: var(--pm-h2-weight, normal); font-size: var(--pm-h2-size, 1.06em); }
.imprint:is(.ieee, .ieee-journal) .flow > :deep(h2::before) { content: counter(section, upper-roman) ". "; }
.ieee-journal h1 { font-size: var(--pm-title-size, 2.65em); }
footer { font-size: .85em; width: 48%; border-top: .08em solid; margin-top: 2em; padding-top: .4em; }
.review { line-height: var(--pm-body-lh, 2); font-size: var(--pm-body-size, 2.25cqw); text-align: var(--pm-body-align, left); }
:is(.plain, .review, .lncs) .preface { margin-inline: 5%; }
:is(.plain, .review) .preface b { text-align: center; }
:is(.elsevier, .elsevier-5p) .preface { column-span: all; border-block: .1em solid; padding: .75em 0; }
.elsevier { line-height: var(--pm-body-lh, 1.55); }
.acm h1, .lncs h1 { font-weight: var(--pm-title-weight, bold); }
.acm .flow :deep(h2), .acm .preface b { text-transform: uppercase; }
.lncs { padding: var(--pm-page-mt, 13%) var(--pm-page-mr, 16%) var(--pm-page-mb, 13%) var(--pm-page-ml, 16%); }
.lncs .preface b { display: inline; margin-right: .6em; }
/* Explicit user tokens from the workbench override template-specific looks. */
.custom-layout { padding-top: var(--pm-page-mt, 10%); padding-bottom: var(--pm-page-mb, 10%); padding-left: var(--pm-page-ml, 11%); padding-right: var(--pm-page-mr, 11%); font-size: var(--pm-body-size, 2.14cqw); line-height: var(--pm-body-lh, 1.34); text-align: var(--pm-body-align, justify); }
.custom-layout .flow :deep(h1) { font-size: var(--pm-title-size, 1.8em); }
.custom-layout .columns { font-size: var(--pm-body-size, 1.84cqw); }
</style>
