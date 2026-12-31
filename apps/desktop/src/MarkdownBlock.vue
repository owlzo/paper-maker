<script setup lang="ts">
import { computed, h, ref, type VNode } from 'vue'
import { Check, Copy } from 'lucide-vue-next'
import { latexToMathML, type MathNode } from './latexMath'

const props = defineProps<{
  markdown: string
  kind?: 'heading' | 'text' | 'equation' | 'table' | 'image' | 'list'
  level?: number
  tableRows?: string[][]
  imageUrl?: string
  caption?: string
  interactiveRefs?: boolean
  compact?: boolean
}>()

const emit = defineEmits<{ jump: [blockId: string] }>()
const copiedFormula = ref(false)

function renderMathNode(node: MathNode): VNode {
  if (node.text !== undefined) return h(node.tag, node.attrs || null, node.text)
  return h(node.tag, node.attrs || null, (node.children || []).map(renderMathNode))
}

function mathVNode(tex: string, display: boolean): VNode {
  const ast = latexToMathML(tex, display)
  return h('math', { display: display ? 'block' : 'inline', class: display ? 'pm-math-block' : 'pm-math-inline' }, [
    renderMathNode(ast),
  ])
}

function renderInline(text: string): (string | VNode)[] {
  const out: (string | VNode)[] = []
  // Match inline math ($...$ or \(...\)), block references ([B12]), inline code, bold, italic, or links.
  const pattern = /(\$[^$\n]+?\$|\\\((?:\\.|[^\\)])+?\\\)|\[B\d+(?:,\s*B\d+)*\]|`[^`\n]+`|\*\*\*[^*\n]+?\*\*\*|\*\*[^*\n]+?\*\*|\*(?!\s)[^*\n]+?(?<!\s)\*|\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^)\s]+)\)|[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}|https?:\/\/[^\s<>"`]+|<(?:sup|sub)>[^<>]*<\/(?:sup|sub)>)/g
  let last = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text))) {
    if (match.index > last) out.push(text.slice(last, match.index))
    const token = match[0]
    if (token.startsWith('$') && token.endsWith('$')) {
      out.push(mathVNode(token.slice(1, -1), false))
    } else if (token.startsWith('\\(') && token.endsWith('\\)')) {
      out.push(mathVNode(token.slice(2, -2), false))
    } else if (/^\[B\d+(?:,\s*B\d+)*\]$/.test(token)) {
      const ids = token.slice(1, -1).split(',').map(s => s.trim())
      if (props.interactiveRefs) {
        ids.forEach((id, idx) => {
          if (idx > 0) out.push(' ')
          out.push(h('button', {
            type: 'button',
            class: 'pm-ref-chip',
            title: '跳转到原文块 ' + id,
            onClick: () => emit('jump', id),
          }, id))
        })
      } else {
        out.push(h('span', { class: 'pm-ref-static' }, token))
      }
    } else if (token.startsWith('`') && token.endsWith('`')) {
      out.push(h('code', { class: 'pm-inline-code' }, token.slice(1, -1)))
    } else if (token.startsWith('***') && token.endsWith('***')) {
      out.push(h('strong', [h('em', renderInline(token.slice(3, -3)))]))
    } else if (token.startsWith('**') && token.endsWith('**')) {
      out.push(h('strong', renderInline(token.slice(2, -2))))
    } else if (token.startsWith('*') && token.endsWith('*')) {
      out.push(h('em', renderInline(token.slice(1, -1))))
    } else if (match[2] && match[3]) {
      out.push(h('span', { class: 'pm-link-text', title: match[3] }, match[2]))
    } else if (token.startsWith('<')) {
      out.push(h(token.slice(1, 4), token.slice(5, -6)))
    } else if (token.includes('@') || token.startsWith('http')) {
      out.push(h('span', { class: 'pm-link-text' }, token))
    } else {
      out.push(token)
    }
    last = match.index + token.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

function parsePipeTable(lines: string[]): string[][] {
  const rows: string[][] = []
  for (const line of lines) {
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
    if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue
    rows.push(cells)
  }
  if (!rows.length) return []
  const cols = Math.max(...rows.map(r => r.length))
  return rows.map(r => Array.from({ length: cols }, (_, i) => r[i] ?? ''))
}

function renderTable(rows: string[][]): VNode {
  const [head, ...body] = rows
  return h('div', { class: 'pm-md-table-wrap' }, [
    h('table', { class: 'pm-md-table' }, [
      head ? h('thead', [h('tr', head.map(cell => h('th', renderInline(cell))))]) : null,
      body.length ? h('tbody', body.map(row => h('tr', row.map(cell => h('td', renderInline(cell)))))) : null,
    ]),
  ])
}

const rawEquation = computed(() => {
  const trimmed = props.markdown.trim()
  if (trimmed.startsWith('$$') && trimmed.endsWith('$$')) return trimmed.slice(2, -2).trim()
  if (trimmed.startsWith('\\[') && trimmed.endsWith('\\]')) return trimmed.slice(2, -2).trim()
  return trimmed
})

async function copyEquation() {
  try {
    await navigator.clipboard.writeText(rawEquation.value)
    copiedFormula.value = true
    setTimeout(() => { copiedFormula.value = false }, 1500)
  } catch { /* Clipboard unavailable */ }
}

const Rendered = () => {
  if (props.kind === 'heading') {
    const level = Math.min(4, Math.max(1, props.level || 2))
    const text = props.markdown.replace(/^#+\s*/, '').trim()
    return h('h' + level, { class: 'pm-md-h pm-md-h' + level }, renderInline(text))
  }
  if (props.kind === 'equation') {
    return h('div', { class: 'pm-md-equation' }, [mathVNode(rawEquation.value, true)])
  }
  if (props.kind === 'table' && props.tableRows?.length) {
    return h('div', { class: 'pm-md-table-block' }, [
      props.caption ? h('p', { class: 'pm-md-caption' }, renderInline(props.caption)) : null,
      renderTable(props.tableRows),
    ])
  }
  if (props.kind === 'image' || (props.kind === 'table' && props.imageUrl)) {
    return h('figure', { class: 'pm-md-figure' }, [
      props.imageUrl
        ? h('img', { src: props.imageUrl, alt: props.caption || '论文插图', loading: 'lazy' })
        : h('div', { class: 'pm-md-img-missing' }, '插图未包含在解析结果中'),
      props.caption ? h('figcaption', renderInline(props.caption)) : null,
    ])
  }

  // General multi-block Markdown renderer (used for paragraphs, lists, and streaming AI replies).
  const lines = props.markdown.replace(/\r\n?/g, '\n').split('\n')
  const nodes: VNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) { i++; continue }

    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (heading) {
      const lv = heading[1].length
      nodes.push(h('h' + lv, { class: 'pm-md-h pm-md-h' + lv }, renderInline(heading[2])))
      i++
      continue
    }

    if (trimmed.startsWith('$$')) {
      if (trimmed.length > 4 && trimmed.endsWith('$$')) {
        nodes.push(h('div', { class: 'pm-md-equation' }, [mathVNode(trimmed.slice(2, -2).trim(), true)]))
        i++
        continue
      }
      const eqLines = [trimmed.slice(2)]
      i++
      while (i < lines.length) {
        if (lines[i].trim().endsWith('$$')) {
          eqLines.push(lines[i].trim().slice(0, -2))
          i++
          break
        }
        eqLines.push(lines[i++])
      }
      nodes.push(h('div', { class: 'pm-md-equation' }, [mathVNode(eqLines.join('\n').trim(), true)]))
      continue
    }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith('```')) codeLines.push(lines[i++])
      if (i < lines.length) i++
      nodes.push(h('pre', { class: 'pm-md-pre' }, [h('code', codeLines.join('\n'))]))
      continue
    }

    if (trimmed.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
      const tableLines = [line]
      i++
      while (i < lines.length && lines[i].trim().includes('|')) tableLines.push(lines[i++])
      const rows = parsePipeTable(tableLines)
      if (rows.length) nodes.push(renderTable(rows))
      continue
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      const items: VNode[] = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(h('li', renderInline(lines[i].replace(/^\s*[-*+]\s+/, ''))))
        i++
      }
      nodes.push(h('ul', { class: 'pm-md-list' }, items))
      continue
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: VNode[] = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(h('li', renderInline(lines[i].replace(/^\s*\d+[.)]\s+/, ''))))
        i++
      }
      nodes.push(h('ol', { class: 'pm-md-list' }, items))
      continue
    }

    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''))
        i++
      }
      nodes.push(h('blockquote', { class: 'pm-md-quote' }, renderInline(quoteLines.join('\n'))))
      continue
    }

    const para: string[] = [trimmed]
    i++
    while (i < lines.length) {
      const next = lines[i].trim()
      if (!next || /^#{1,4}\s+/.test(next) || next.startsWith('$$') || next.startsWith('```') ||
        next.startsWith('> ') || /^[-*+]\s+/.test(next) || /^\d+[.)]\s+/.test(next)) break
      para.push(next)
      i++
    }
    nodes.push(h('p', { class: 'pm-md-p' }, renderInline(para.join(' ').replace(/([\u3400-\u9fff]) (?=[\u3400-\u9fff])/g, '$1'))))
  }
  return h('div', { class: ['pm-md-flow', props.compact && 'compact'] }, nodes)
}
</script>

<template>
  <div class="pm-md-root" :class="{ compact }">
    <Rendered />
    <button v-if="kind === 'equation'" type="button" class="pm-eq-copy" :title="copiedFormula ? '已复制 LaTeX' : '复制 LaTeX'" @click.stop="copyEquation">
      <Check v-if="copiedFormula" /><Copy v-else /><span>{{ copiedFormula ? '已复制' : 'LaTeX' }}</span>
    </button>
  </div>
</template>

<style scoped>
.pm-md-root {
  position: relative;
  min-width: 0;
  color: inherit;
  user-select: text;
  -webkit-user-select: text;
  overflow-wrap: anywhere;
}
.pm-md-root :deep(.pm-md-flow) { display: flex; flex-direction: column; gap: 10px }
.pm-md-root :deep(.pm-md-flow.compact) { gap: 7px }
.pm-md-root :deep(.pm-md-h) { margin: 0; font-weight: 620; line-height: 1.4; color: #f4f6f5 }
.pm-md-root :deep(.pm-md-h1) { font-size: 1.32em; letter-spacing: -.01em }
.pm-md-root :deep(.pm-md-h2) { font-size: 1.16em; padding-top: 4px }
.pm-md-root :deep(.pm-md-h3) { font-size: 1.04em; color: #e2e6e4 }
.pm-md-root :deep(.pm-md-h4) { font-size: .96em; color: #cfd5d3 }
.pm-md-root.compact :deep(.pm-md-h1) { font-size: 1.12em }
.pm-md-root.compact :deep(.pm-md-h2) { font-size: 1.04em }
.pm-md-root :deep(.pm-md-p) { margin: 0; line-height: 1.78 }
.pm-md-root.compact :deep(.pm-md-p) { line-height: 1.7 }
.pm-md-root :deep(.pm-md-list) { margin: 0; padding-left: 1.35em; display: flex; flex-direction: column; gap: 5px; line-height: 1.72 }
.pm-md-root :deep(.pm-md-quote) { margin: 0; padding: 4px 0 4px 12px; border-left: 2px solid #596062; color: #c7ccca; line-height: 1.7 }
.pm-md-root :deep(.pm-inline-code) {
  padding: 1px 5px;
  border-radius: 4px;
  background: #ffffff12;
  font-family: ui-monospace, "SF Mono", Consolas, monospace;
  font-size: .88em;
}
.pm-md-root :deep(.pm-md-pre) {
  margin: 0;
  padding: 10px 12px;
  border-radius: 6px;
  background: #121415;
  border: 1px solid #303436;
  overflow-x: auto;
  font-family: ui-monospace, "SF Mono", Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.6;
}
.pm-md-root :deep(.pm-md-equation) {
  padding: 12px 16px;
  border-radius: 7px;
  background: #141618;
  border: 1px solid #2e3234;
  overflow-x: auto;
  text-align: center;
}
.pm-md-root :deep(.pm-math-block) {
  display: inline-block;
  font-family: math, "Cambria Math", "STIX Two Math", "STIXGeneral", serif;
  font-size: 1.12em;
  line-height: 1.5;
  color: #f0f3f2;
}
.pm-md-root :deep(.pm-math-inline) {
  font-family: math, "Cambria Math", "STIX Two Math", "STIXGeneral", serif;
  font-size: 1.03em;
  vertical-align: baseline;
}
.pm-eq-copy {
  position: absolute;
  top: 7px;
  right: 8px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 7px;
  border-radius: 4px;
  font-size: 11px;
  color: #b4bab9;
  background: #222628cc;
  border: 1px solid #3d4244;
  opacity: 0;
  transition: opacity .15s;
}
.pm-md-root:hover .pm-eq-copy, .pm-eq-copy:focus-visible { opacity: 1 }
.pm-eq-copy:hover { color: #c2ee32; border-color: #6b7b35 }
.pm-eq-copy svg { width: 12px; height: 12px }
.pm-md-root :deep(.pm-md-table-block) { display: flex; flex-direction: column; gap: 8px }
.pm-md-root :deep(.pm-md-caption) { margin: 0; font-size: 13px; color: #b9c0be; line-height: 1.55 }
.pm-md-root :deep(.pm-md-table-wrap) { overflow-x: auto; border: 1px solid #323638; border-radius: 6px; background: #141618 }
.pm-md-root :deep(.pm-md-table) { width: 100%; border-collapse: collapse; font-size: 13px; line-height: 1.55; font-variant-numeric: tabular-nums }
.pm-md-root :deep(.pm-md-table th) { text-align: left; padding: 8px 11px; background: #1d2123; color: #dfe4e2; border-bottom: 1px solid #3c4043; font-weight: 600 }
.pm-md-root :deep(.pm-md-table td) { padding: 7px 11px; border-bottom: 1px solid #292d2f; color: #d5dad8; vertical-align: top }
.pm-md-root :deep(.pm-md-table tr:last-child td) { border-bottom: 0 }
.pm-md-root :deep(.pm-md-figure) { margin: 0; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 10px; border-radius: 7px; background: #141618; border: 1px solid #2d3133 }
.pm-md-root :deep(.pm-md-figure img) { max-width: 100%; max-height: 460px; object-fit: contain; border-radius: 4px; background: #fff }
.pm-md-root :deep(.pm-md-figure figcaption) { font-size: 13px; color: #b8bfbd; line-height: 1.6; text-align: center }
.pm-md-root :deep(.pm-md-img-missing) { font-size: 12px; color: #8c9295; padding: 18px 12px }
.pm-md-root :deep(.pm-link-text) { color: #d1eb7a; text-decoration: underline dotted #8fa93a }
.pm-md-root :deep(.pm-ref-chip) {
  display: inline-flex;
  align-items: center;
  vertical-align: baseline;
  padding: 0 5px;
  margin: 0 1px;
  height: 19px;
  border-radius: 4px;
  border: 1px solid #6b7d31;
  background: #c2ee3218;
  color: #d4f766;
  font-size: 11.5px;
  font-weight: 560;
  font-family: ui-monospace, "SF Mono", Consolas, monospace;
  cursor: pointer;
}
.pm-md-root :deep(.pm-ref-chip:hover) { background: #c2ee3233; color: #eeffaa }
.pm-md-root :deep(.pm-ref-static) {
  font-size: .88em;
  color: #b4bcba;
  font-family: ui-monospace, "SF Mono", Consolas, monospace;
}

/* The reader is printed on a light page. Chat keeps the dark compact theme. */
.pmp-doc .pm-md-root :deep(.pm-md-h) { color: #181f2a; line-height: 1.34; font-weight: 650; padding: 0; text-wrap: pretty }
.pmp-doc .pm-md-root :deep(.pm-md-h1) { font-size: 1.75em; letter-spacing: -.035em; font-weight: 720; line-height: 1.22; text-wrap: balance }
.pmp-doc .pm-md-root :deep(.pm-md-h2) { font-size: 1.27em; letter-spacing: -.015em }
.pmp-doc .pm-md-root :deep(.pm-md-h3) { font-size: 1.12em; letter-spacing: -.01em }
.pmp-doc .pm-md-root :deep(.pm-md-h4) { font-size: 1em }
.pmp-doc .pm-md-root :deep(.pm-md-p) { line-height: 1.73; text-wrap: pretty }
.pmp-doc .pm-md-root :deep(.pm-md-list li::marker) { color: #708097 }
.pmp-doc .pm-md-root :deep(.pm-md-quote) { color: #546073; border-color: #c1cddb; padding: .2em 1em }
.pmp-doc .pm-md-root :deep(.pm-inline-code) { background: #eff2f6; color: #273952 }
.pmp-doc .pm-md-root :deep(.pm-md-pre) { background: #f5f7fa; color: #253049; border-color: #e5eaf0; padding: 1em; font-size: .86em }
.pmp-doc .pm-md-root :deep(.pm-md-equation) { border: none; background: none; padding: .8em .3em; border-radius: 0 }
.pmp-doc .pm-md-root :deep(.pm-math-block) { color: #171b22; font-size: 1.18em }
.pmp-doc .pm-md-root :deep(.pm-md-table-wrap) { background: transparent; border: none; border-radius: 0 }
.pmp-doc .pm-md-root :deep(.pm-md-table) { font-size: .88em; border-block: 1.5px solid #596576 }
.pmp-doc .pm-md-root :deep(.pm-md-table th) { background: #f6f8fa; border-color: #bac4ce; color: #202936 }
.pmp-doc .pm-md-root :deep(.pm-md-table td) { color: inherit; border-color: #e4e9ef }
.pmp-doc .pm-md-root :deep(.pm-md-table :is(th,td)) { min-width: 5em; overflow-wrap: normal; padding: .54em .72em }
.pmp-doc .pm-md-root :deep(.pm-md-figure) { padding: 0; background: transparent; border: none }
.pmp-doc .pm-md-root :deep(:is(figcaption,.pm-md-caption)) { color: #556274; font-size: .88em; line-height: 1.56 }
.pmp-doc .pm-md-root :deep(.pm-md-img-missing) { background: #f6f8fa; color: #657083; width: 100%; text-align: center }
.pmp-doc .pm-md-root :deep(.pm-link-text) { color: #205ec7; text-decoration: none }
.pmp-doc .pm-md-root :deep(.pm-ref-static) { color: #4d647a }
.pmp-doc .pm-md-root .pm-eq-copy { background:#fff; border:1px solid #d9dfe6; color:#475b75; height:24px; top:0; right:0; font-size:11px }
.pmp-doc .pm-md-root .pm-eq-copy:hover { color:#174eac; background:#f0f5ff }
</style>
