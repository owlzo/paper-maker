import { Node, VueNodeViewRenderer, type JSONContent } from '@tiptap/vue-3'
import { Plugin } from '@tiptap/pm/state'
import { Mapping } from '@tiptap/pm/transform'
import { watchEffect } from 'vue'
import { equationText } from './equation'
import { isElement, isElementId, kinds } from './paperElements'
import { missingText, prepareElements, type CrossTarget } from './crossReferences'
import ElementNode from './ElementNode.vue'

// One validated representation for storage, paste between manuscripts, and preview.
type FindTarget = (id: string) => CrossTarget | undefined
export function elementNodes(edit: (at: number, event?: MouseEvent) => void, findTarget: FindTarget) {
  return kinds.map(type => {
    const inline = type === 'inlineEquation'
    const tag = inline ? 'span' : 'div'
    const attributes = type === 'figure' ? ['asset', 'width', 'caption'] :
      type === 'dataTable' ? ['cells', 'caption', 'style'] : ['value']
    return Node.create({
      name: type, inline, group: inline ? 'inline' : 'block', atom: true, selectable: true,
      addOptions: () => ({ edit, findTarget }),
      addAttributes: () => Object.fromEntries([...attributes, 'uid'].map(key => [key, { default: null, rendered: false }])),
      parseHTML: () => [{ tag: tag + '[data-pm-element="' + type + '"]', getAttrs(el) {
        try {
          const data = JSON.parse(el.dataset.pmContent || '')
          if (isElement({ type, attrs: data })) return data
        } catch { /* External content has no trusted element data. */ }
        return false
      } }],
      renderHTML({ node }) {
        return [tag, { 'data-pm-element': type, 'data-pm-content': JSON.stringify(node.attrs) },
          node.attrs.value ? equationText(node.attrs.value) : node.attrs.caption]
      },
      addNodeView: () => VueNodeViewRenderer(ElementNode),
    })
  })
}

// Compare the result of a paste/drop with the surviving originals. A move
// (including replacing a selected block with itself) must preserve its links.
const pastedElements = new Plugin({
  appendTransaction(transactions, _old, state) {
    if (!transactions.some(tr => ['paste', 'drop'].includes(tr.getMeta('uiEvent')))) return
    const changes = new Mapping()
    for (const tr of transactions) changes.appendMapping(tr.mapping)
    const before = changes.invert()
    const occupied = new Set<string>()
    const pasted: { pos: number; json: JSONContent }[] = []
    state.doc.descendants((node, pos) => {
      if (node.type.name !== 'crossReference' && !kinds.some(k => node.type.name === k)) return
      if (before.mapResult(pos).deleted) pasted.push({ pos, json: node.toJSON() })
      else if (node.attrs.uid) occupied.add(node.attrs.uid)
    })
    prepareElements(pasted.map(item => item.json), occupied)
    const tr = state.tr
    for (const { pos, json } of pasted) {
      const node = state.doc.nodeAt(pos)!
      const key = json.type === 'crossReference' ? 'target' : 'uid'
      if (node.attrs[key] !== json.attrs?.[key]) tr.setNodeAttribute(pos, key, json.attrs?.[key])
    }
    return tr.docChanged ? tr : null
  },
})

export function crossReferenceNode(findTarget: FindTarget, edit: (at: number, event?: MouseEvent) => void) {
  return Node.create({
    name: 'crossReference', group: 'inline', inline: true, atom: true,
    addProseMirrorPlugins: () => [pastedElements],
    addAttributes: () => ({ target: { default: null, rendered: false } }),
    parseHTML: () => [{ tag: 'span[data-pm-ref]', getAttrs: el =>
      isElementId(el.dataset.pmRef) ? { target: el.dataset.pmRef } : false }],
    renderHTML({ node }) {
      const id = node.attrs.target
      return ['span', { 'data-pm-ref': id }, findTarget(id)?.label ?? missingText]
    },
    renderText({ node }) { return findTarget(node.attrs.target)?.label ?? missingText },
    addNodeView() {
      return ({ node, getPos }) => {
        const dom = document.createElement('button')
        dom.type = 'button'
        dom.className = 'cross-link'
        dom.contentEditable = 'false'
        // Keep selection dragging like ordinary text; only a click without a
        // selected range opens the editor.
        dom.ondragstart = e => e.preventDefault()
        dom.onclick = dom.oncontextmenu = e => {
          e.preventDefault()
          e.stopPropagation()
          if (e.type === 'click' && (window.getSelection()?.toString().trim() || dom.classList.contains('ProseMirror-selectednode'))) return
          const at = getPos()
          if (at != null) edit(at, e.type === 'contextmenu' ? e : undefined)
        }
        const stop = watchEffect(() => {
          const target = findTarget(node.attrs.target)
          dom.classList.toggle('missing', !target)
          dom.textContent = target?.label ?? missingText
          dom.title = target ? target.description + ' · 点击编辑交叉引用' : '目标已删除或不再编号，点击修复'
        })
        return { dom, destroy: stop, stopEvent: (event: Event) => event.type === 'click' || event.type === 'contextmenu', ignoreMutation: () => true }
      }
    },
  })
}
