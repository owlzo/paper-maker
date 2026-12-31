import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import { Fragment, Slice, type Node } from '@tiptap/pm/model'
import { TextSelection } from '@tiptap/pm/state'
import { closeHistory } from '@tiptap/pm/history'
import { equationText } from './equation'
import type { WriteRequest, WritingContext, WritingField } from './assistantWriting'

function targetRange(e: Editor) {
  const { selection, doc } = e.state
  const { from, to, $from, empty } = selection
  if (!empty) return { from, to }
  if ($from.parent.isTextblock) return { from:$from.start(), to:$from.end() }
  return { from:doc.content.size, to:doc.content.size }
}

// Markdown drops leading and trailing spaces. Restore the boundary when
// inserting English prose, without introducing spaces between CJK characters.
function joinSpace(left: string, right: string) {
  return /[a-z0-9,.;:!?%)”’"]$/i.test(left) && /^[a-z0-9(“"]/i.test(right) ? ' ' : ''
}

interface FieldTarget {
  element: HTMLTextAreaElement
  field: WritingField
  value: string
  from: number
  to: number
}

function applyField(target: FieldTarget, context: WritingContext, request: WriteRequest) {
  const { element, field, from, to, value } = target
  if (!element.isConnected || element.value !== value) throw Error('内容已变化，请重新选择写入位置')
  if (request.blocks.some(b => b.type !== 'paragraph' && b.type !== 'heading')) {
    throw Error('这里仅支持文字，请在正文中选择插入位置')
  }
  const replace = request.mode === 'replace'
  const start = replace ? (from === to ? 0 : from) : to
  const end = replace && from === to ? value.length : to
  const text = request.blocks.map(b => b.content?.map(n => n.text || ' ').join('')).join(field === '摘要' ? '\n\n' : ' ')
  const prefix = replace ? context.text.match(/^[ \t]+/)?.[0] || '' : joinSpace(value.slice(0, start), text)
  const suffix = replace ? context.text.match(/[ \t]+$/)?.[0] || '' : joinSpace(text, value.slice(end))
  const content = prefix + text + suffix
  if (content === value.slice(start, end)) return false
  element.focus({preventScroll:true})
  element.setSelectionRange(start, end)
  // Use the native editing transaction so the same undo shortcut works here.
  if (!document.execCommand('insertText', false, content)) throw Error('无法写入' + field + '，请复制需要的文字')
  element.scrollIntoView({block:'nearest'})
  return true
}

// One isolated undo step, including a multi-paragraph reply. Only a still
// current, plain-text target can be replaced. All other writes are additive.
function apply(e: Editor, context: WritingContext, request: WriteRequest) {
  const { state, view } = e
  const { selection, doc, schema } = state
  const { blocks, mode } = request
  let from: number, to: number
  if (mode === 'replace') {
    const range = targetRange(e)
    from = range.from
    to = range.to
  } else if (mode === 'append' || context.insert === '追加到文末') {
    from = to = doc.content.size
    if (doc.lastChild?.type.name === 'paragraph' && !doc.lastChild.content.size) {
      from -= doc.lastChild.nodeSize
    }
  } else if (context.insert === '插入下方') {
    const end = selection.$to
    from = to = end.depth ? end.after(1) : end.pos
  } else {
    from = to = selection.to
  }
  const nodes = blocks.map(block => schema.nodeFromJSON(block))
  const tr = closeHistory(state.tr)
  const start = doc.resolve(from), finish = doc.resolve(to)
  const inline = start.parent.isTextblock && finish.parent.isTextblock
    && blocks[0].type === 'paragraph' && blocks.at(-1)?.type === 'paragraph'
  if (inline) {
    const prefix = mode === 'replace' ? context.text.match(/^[ \t]+/)?.[0]
      : joinSpace(start.nodeBefore?.text || '', nodes[0].textContent)
    const suffix = mode === 'replace' ? context.text.match(/[ \t]+$/)?.[0]
      : joinSpace(nodes[nodes.length - 1].textContent, finish.nodeAfter?.text || '')
    if (prefix) nodes[0] = nodes[0].copy(Fragment.from(schema.text(prefix)).append(nodes[0].content))
    const i = nodes.length - 1
    if (suffix) nodes[i] = nodes[i].copy(nodes[i].content.append(Fragment.from(schema.text(suffix))))
  }
  const open = inline ? 1 : 0
  tr.replaceRange(from, to, new Slice(Fragment.fromArray(nodes), open, open))
  if (!tr.docChanged || tr.doc.eq(doc)) return false
  const end = Math.min(tr.mapping.map(to, 1), tr.doc.content.size)
  tr.setSelection(TextSelection.near(tr.doc.resolve(end), -1)).scrollIntoView()
  view.dispatch(tr)
  view.dispatch(closeHistory(view.state.tr))
  view.focus()
  return true
}

export function useManuscriptAI(
  editor: Ref<Editor | undefined>, editable: () => boolean,
  frontMatter: () => string[], citation: (id: string) => string, reference: (id: string) => string,
) {
  const anchor = shallowRef(Symbol())
  const positioned = ref(false)
  const selection = ref(false)
  const field = shallowRef<FieldTarget>()
  // Only the three manuscript fields below are eligible. Focusing an author
  // or affiliation clears the previous target without attaching those values.
  function trackField(event: Event) {
    const el = event.target
    if (!(el instanceof HTMLTextAreaElement) || el !== document.activeElement) return
    const label = el.dataset.aiField
    const current = field.value
    if (current && current.element === el && current.value === el.value &&
        current.from === el.selectionStart && current.to === el.selectionEnd) return
    anchor.value = Symbol()
    positioned.value = selection.value = false
    field.value = label === '标题' || label === '摘要' || label === '关键词'
      ? {element:el, field:label, value:el.value, from:el.selectionStart, to:el.selectionEnd} : undefined
  }
  function update() {
    if (field.value) return
    anchor.value = Symbol()
    selection.value = !!editor.value && !editor.value.state.selection.empty
  }
  function place() {
    if (!positioned.value) {
      field.value = undefined
      positioned.value = true
      update()
    }
  }
  watch(editor, (e, _before, cleanup) => {
    if (!e) return
    update()
    e.on('focus', place).on('selectionUpdate', update).on('update', update)
    cleanup(() => { e.off('focus', place).off('selectionUpdate', update).off('update', update) })
  })
  function leaf(node: Node) {
    const a = node.attrs
    switch (node.type.name) {
      case 'citation': return citation(a.id) || '[引用]'
      case 'crossReference': return reference(a.target) || '[交叉引用]'
      case 'inlineEquation': case 'equation': return equationText(a.value)
      case 'figure': return a.caption || '[图片]'
      case 'dataTable': return [a.caption, ...a.cells.map((row:string[]) => row.join(' | '))].filter(Boolean).join('\n')
      case 'hardBreak': return '\n'
      default: return ''
    }
  }
  // This accessor is only evaluated if "本篇稿件" is explicitly chosen.
  function paper() {
    const doc = editor.value?.state.doc
    if (!doc) return ''
    return [...frontMatter(), doc.textBetween(0, doc.content.size, '\n\n', leaf)].filter(Boolean).join('\n\n')
  }
  const context = computed<WritingContext | undefined>(() => {
    const e = editor.value
    if (!e || e.isDestroyed) return
    if (field.value) {
      const { field:label, value, from, to } = field.value
      return {
        field:label, anchor:anchor.value, selection:from !== to, text:from === to ? value : value.slice(from, to),
        protected:false, editable:editable(), paper, insert:`插入${label}`,
      }
    }
    if (!positioned.value && !selection.value) {
      return { anchor:anchor.value, selection:false, text:'', protected:false, editable:editable(), paper, insert:'追加到文末' }
    }
    const { doc } = e.state
    const { from, to } = targetRange(e)
    let protectedContent = false
    doc.nodesBetween(from, to, node => {
      if (!node.isTextblock && !node.isText && node.type.name !== 'hardBreak') protectedContent = true
    })
    return {
      anchor:anchor.value, selection:selection.value, text:doc.textBetween(from, to, '\n\n', leaf),
      protected:protectedContent, editable:editable(), paper,
      insert:selection.value ? '插入下方' : '插入光标处',
    }
  })
  function write(request: WriteRequest) {
    const e = editor.value
    const target = context.value
    if (!e || !target || e.isDestroyed) throw Error('请等待编辑器加载后再试')
    if (!request.blocks.length || !target.editable) throw Error('请先返回编辑，再插入回复')
    if (request.mode === 'replace' && (request.anchor !== target.anchor || target.protected || !target.text.trim())) {
      throw Error('原文或选区已变化，请重新选择要修改的内容')
    }
    return field.value && request.mode !== 'append' ? applyField(field.value, target, request) : apply(e, target, request)
  }
  return { context, selection, trackField, write }
}
