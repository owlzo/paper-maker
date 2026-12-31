<script setup lang="ts">
import { computed, h, nextTick, reactive, ref, shallowRef, type VNodeChild } from 'vue'
import type { Token, Tokens } from 'marked'
import { chatTokens, fencedFormula, plainText, replyTokens, tableCells, type Formula } from './chatMarkdown'
import ChatMath from './ChatMath.vue'
import ChatBlock from './ChatBlock.vue'
import ChatTable from './ChatTable.vue'
import { rowsTsv, type Sort } from './chatTable'
import GeneratedPanel from './GeneratedPanel.vue'

const props = defineProps<{
  markdown: string
  streaming?: boolean
  interactiveRefs?: boolean
  panels?: boolean
  sourceIds?: string[]
  canFollow?: boolean
}>()
const emit = defineEmits<{ jump: [id: string]; follow: [text: string] }>()
const tokens = computed(() => replyTokens(props.markdown,props.panels))
const panels = new Map<number,InstanceType<typeof GeneratedPanel>>()
type RichBlock = Formula | Tokens.Table | Tokens.Code
const preview = shallowRef<{ block: RichBlock; source: boolean }>()
const dialog = ref<HTMLDialogElement>()

function asMarkdown() {
  if (!panels.size) return props.markdown
  return tokens.value.map((token,i) => {
    const snapshot = panels.get(i)?.snapshot()
    return snapshot ? snapshot+'\n\n' : token.raw
  }).join('').trimEnd()
}
defineExpose({ asMarkdown })

async function expand(block: RichBlock, source: boolean) {
  preview.value = { block, source }
  await nextTick()
  dialog.value?.showModal()
}

function citation(id: string) {
  return h('button', {
    class: 'chat-citation', type: 'button', title: '跳转到原文块 ' + id,
    onClick: () => {
      dialog.value?.close()
      emit('jump', id)
    },
  }, id)
}

// Render a closed set of Vue elements. In particular, HTML and remote images
// from model output or the PDF never become active elements or network loads.
function inline(parts: Token[] = [], refs = props.interactiveRefs): VNodeChild[] {
  return parts.map(t => {
    switch (t.type) {
      case 'formula': return h(ChatMath, { tex: t.text })
      case 'text': return t.tokens ? inline(t.tokens, refs) : plainText(t.text)
      case 'escape': return t.text
      case 'codespan': return h('code', { class:'chat-inline-code' }, t.text)
      case 'strong': case 'em': case 'del': return h(t.type, inline(t.tokens, refs))
      case 'sub': case 'sup': return h(t.type, t.text)
      case 'br': return h('br')
      case 'html': return /^<br\s*\/?>$/i.test(t.raw) ? h('br') : t.raw
      case 'image': return h('span', { class:'chat-alt' }, t.text || '图片')
      case 'link': return h('span', { class:'chat-link', title: t.href }, inline(t.tokens, refs))
      case 'checkbox': return t.checked ? '☑ ' : '☐ '
      case 'citation': return refs ? t.ids.map((id:string) =>
        !props.sourceIds || props.sourceIds.includes(id) ? citation(id) : '['+id+']') : t.raw
      default: return t.raw
    }
  })
}

const orders = reactive(new Map<string,Sort>())
function renderTable(table: Tokens.Table, rows:string[][]) {
  return h(ChatTable, {
    rows, align:table.align, order:orders.get(table.raw),
    'onUpdate:order': (order?:Sort) => {
      if (order) orders.set(table.raw,order)
      else orders.delete(table.raw)
    },
  }, { default: ({row,column}:{row:number; column:number}) =>
    inline((row === 0 ? table.header : table.rows[row-1])[column].tokens, row !== 0 && props.interactiveRefs),
  })
}

function richBlock(block: RichBlock, expanded = false): VNodeChild {
  if (block.type === 'formula' && block.incomplete) {
    return props.streaming
      ? h('div', { class: 'chat-math-pending' }, '正在接收公式…')
      : h('code', { class: 'chat-literal' }, block.raw)
  }
  const actions = {
    expanded,
    initialSource: expanded && preview.value?.source,
    onExpand: (source: boolean) => { void expand(block, source) },
    onClose: () => dialog.value?.close(),
  }
  if (block.type === 'formula') {
    return h(ChatBlock, { ...actions, kind:'formula', raw:block.text },
      () => h(ChatMath, { tex:block.text, display:true }))
  }
  if (block.type === 'table') {
    const rows = tableCells(block)
    const tabular = rowsTsv(rows,orders.get(block.raw))
    return h(ChatBlock, { ...actions, kind:'table', raw:block.raw.trim(), tabular }, () => renderTable(block,rows))
  }
  const language = block.lang?.split(/\s+/)[0].slice(0,32)
  return h(ChatBlock, { ...actions, kind:'code', raw:block.text, language })
}

// A model can put a display expression after a colon on the same line.
// Split it out instead of nesting a scrollable figure inside a paragraph.
function paragraph(parts: Token[] = []): VNodeChild[] {
  const out: VNodeChild[] = []
  let pending: Token[] = []
  const flush = () => {
    if (pending.at(-1)?.type === 'br') pending.pop()
    if (pending.length) out.push(h('p', inline(pending)))
    pending = []
  }
  for (const t of parts) {
    if (t.type === 'formula' && t.display) {
      flush()
      out.push(richBlock(t as Formula))
    } else if (pending.length || t.type !== 'br') pending.push(t)
  }
  flush()
  return out
}

function generated(code: Tokens.Code, index:number) {
  const closed = /\n[ \t]*(?:`{3,}|~{3,})[ \t]*\n*$/.test(code.raw)
  return h(GeneratedPanel, {
    key:index,
    ref: (el:unknown) => {
      if (el) panels.set(index,el as InstanceType<typeof GeneratedPanel>)
      else panels.delete(index)
    },
    pending: !!props.streaming && !closed,
    raw: code.text,
    sourceIds: props.sourceIds,
    canFollow: props.canFollow,
    onJump: (id:string) => emit('jump',id),
    onFollow: (text:string) => emit('follow',text),
  }, {
    formula: ({tex}:{tex:string}) => richBlock({ type:'formula',text:tex,raw:tex,display:true }),
    default: ({ text }:{text:string}) => {
      // Descriptions, steps and quizzes may contain inline math. Never create
      // nested panels, buttons or actions from a component's own labels.
      const parts = chatTokens(text)
      return parts.length === 1 && parts[0].type === 'paragraph' ? inline(parts[0].tokens,false) : text
    },
  })
}

function blocks(tokens: Token[] = [], topLevel = false): VNodeChild[] {
  return tokens.map((t,i) => {
    switch (t.type) {
      case 'space': case 'def': return null
      case 'heading': return h('h' + t.depth, inline(t.tokens))
      case 'paragraph': return paragraph(t.tokens)
      case 'text': return t.tokens ? paragraph(t.tokens) : plainText(t.text)
      case 'list': return h(t.ordered ? 'ol' : 'ul', { start: t.ordered ? t.start : undefined },
        t.items.map((item: Tokens.ListItem) => h('li', blocks(item.tokens))))
      case 'blockquote': return h('blockquote', blocks(t.tokens))
      case 'hr': return h('hr')
      case 'code': {
        const code = t as Tokens.Code
        if (topLevel && props.panels && code.lang?.trim().toLowerCase() === 'paper-ui') return generated(code,i)
        return richBlock(fencedFormula(code) || code)
      }
      case 'formula': case 'table': return richBlock(t as RichBlock)
      case 'checkbox': return t.checked ? '☑ ' : '☐ '
      default: return h('span', { class: 'chat-literal' }, t.raw)
    }
  })
}
const Rendered = () => blocks(tokens.value,true)
const Enlarged = () => preview.value && richBlock(preview.value.block, true)
</script>

<template>
  <div class="chat-markdown">
    <Rendered/>
    <dialog v-if="preview" ref="dialog" class="chat-preview" aria-label="放大预览"
      @click.self="dialog?.close()" @close="preview = undefined">
      <Enlarged/>
    </dialog>
  </div>
</template>

<style scoped>
.chat-markdown {
  --light-text:#edf1ef;
  display:flex; flex-direction:column; gap:12px; min-width:0; max-width:100%;
  font-size:14px; color:#dce1e0; line-height:1.8; user-select:text; -webkit-user-select:text;
  overflow-wrap:anywhere; white-space:normal;
}
.chat-markdown :deep(:is(h1,h2,h3,h4,h5,h6)) {
  margin:0; font-size:1.04em; font-weight:620; line-height:1.48; color:var(--light-text);
  text-wrap:pretty;
}
.chat-markdown :deep(h1) { font-size:1.29em; letter-spacing:-.014em }
.chat-markdown :deep(h2) { font-size:1.16em; letter-spacing:-.006em }
.chat-markdown :deep(h3) { font-size:1.12em }
.chat-markdown :deep(:is(h1,h2,h3,h4,h5,h6):not(:first-child)) { margin-top:7px }
.chat-markdown :deep(:is(h1,h2,h3,h4,h5,h6) + p) { margin-top:-6px }
.chat-markdown :deep(p) { min-width:0; margin:0; text-wrap:pretty }
.chat-markdown :deep(strong) { font-weight:640; color:#f7f9f9 }
.chat-markdown :deep(em) { font-style:italic; font-synthesis:style }
.chat-markdown :deep(hr) { width:100%; border:none; border-top:1px solid #353a3b; margin:4px 0 }
.chat-markdown :deep(:is(ol,ul)) { margin:0; padding-inline-start:1.45em }
.chat-markdown :deep(li::marker) { font-size:.92em; color:#a6b48a; font-variant-numeric:tabular-nums }
.chat-markdown :deep(li + li) { margin-top:6px }
.chat-markdown :deep(:is(li,blockquote) > * + *) { margin-top:7px }
.chat-markdown :deep(blockquote) { margin:0; border-left:2px solid #768259; padding:1px 0 1px 12px; color:#bfc8c5 }
.chat-markdown :deep(.chat-inline-code),.chat-markdown :deep(code.chat-literal) {
  padding:.1em .34em; border:1px solid #3a4041; border-radius:4px; color:#dce5e5; background:#262a2b;
  font: .89em/1.6 ui-monospace,"SF Mono",Consolas,monospace;
}
.chat-markdown :deep(.chat-literal) { white-space:pre-wrap }
.chat-markdown :deep(.chat-alt) { color:#a0abaa }
.chat-markdown :deep(.chat-link) { color:#c4df87; text-decoration:underline dotted #819369; text-underline-offset:3px }
.chat-markdown :deep(.chat-citation) {
  display:inline-block; margin-inline:2px; padding:0 5px; vertical-align:1px; border-radius:5px;
  color:#c7e775; background:#c2ee3213; border:1px solid #c2ee3238;
  font: 11.5px/1.52 ui-monospace,"SF Mono",Consolas,monospace;
}
.chat-markdown :deep(.chat-citation:hover) { color:#e2ffa2; background:#c2ee3226 }
.chat-markdown :deep(.chat-math-pending) { color:#abb6b5; font-size:13px; padding:1.15em; text-align:center; background:#141719; border-radius:8px }
.chat-markdown :deep(.chat-table .chat-math) { max-width:none }
.chat-preview {
  width:fit-content; min-width:min(520px,90vw); max-width:92vw; max-height:86vh;
  padding:0; background:#151719; color:#f1f5f3; border:1px solid #424849; border-radius:13px;
  box-shadow:0 22px 80px #0009; font-size:16px;
}
.chat-preview::backdrop { background:#080a0bb8 }
.chat-preview :deep(.chat-table) { font-size:15px }
.chat-preview :deep(.chat-table :is(th,td)) { padding:12px 19px; max-width:33em }
@media (min-width:1450px) and (min-height:820px) {
  .chat-markdown { font-size:15px }
  .chat-preview :deep(.chat-table) { font-size:16px }
}
@media (max-height:650px) {
  .chat-markdown { gap:9px }
}
</style>
