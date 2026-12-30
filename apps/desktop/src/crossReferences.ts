import type { JSONContent } from '@tiptap/vue-3'
import type { Draft } from './paper'
import { equationText } from './equation.ts'
import { elementKey, isElement, isElementId, type InsertKind } from './paperElements.ts'

export interface CrossTarget {
  id: string
  kind: InsertKind
  label: string
  captionLabel: string
  description: string
  data: Record<string, any>
  tex: string
}

export const missingText = '引用失效'
export const missingError = '有失效的交叉引用，请重新选择目标或移除引用后导出'
export const newElementId = () => crypto.randomUUID().replaceAll('-', '')
export const crossReference = (target: string): JSONContent => ({ type: 'crossReference', attrs: { target } })
export function isCrossReference(node: JSONContent) {
  return node?.type === 'crossReference' && isElementId(node.attrs?.target) && !node.content?.length && node.text == null
}

// Only touch detached JSON (a loaded draft or clipboard fragment). A cut keeps
// its identity. A copy receives a new ID along with any references copied with it.
export function prepareElements(blocks: JSONContent[], occupied = new Set<string>()) {
  const copies = new Map<string, string>()
  const refs: JSONContent[] = []
  function visit(node: JSONContent) {
    if (isElement(node)) {
      const { uid } = node.attrs
      if (!uid && node.type === 'inlineEquation') return
      if (!uid || occupied.has(uid)) {
        node.attrs = { ...node.attrs, uid: newElementId() }
        if (uid && !copies.has(uid)) copies.set(uid, node.attrs.uid)
      }
      occupied.add(node.attrs.uid)
    } else if (isCrossReference(node)) refs.push(node)
    else node.content?.forEach(visit)
  }
  blocks.forEach(visit)
  for (const ref of refs) {
    const replacement = copies.get(ref.attrs!.target)
    if (replacement) ref.attrs = { target: replacement }
  }
}

function roman(n: number) {
  let s = ''
  for (const [value, letter] of [[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],
    [50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']] as const) {
    while (n >= value) { s += letter; n -= value }
  }
  return s
}

export function chineseLabels({ doc, template, title, front }: Draft) {
  const han = (s: string) => /\p{Script=Han}/u.test(s)
  return (template === 'plain' || template === 'review') && (han(title + front.abstract)
    || !!doc.content?.some(b => b.content?.some(n => han(n.text ?? ''))))
}

// Resolve the entire manuscript before reading any links. In particular,
// a sentence can point to a float placed several paragraphs later.
export function crossTargets(draft: Draft) {
  const { doc, template } = draft
  const targets = new Map<string, CrossTarget>()
  const counts = { equation: 0, figure: 0, dataTable: 0 }
  const ieee = template === 'ieee' || template === 'ieee-journal'
  const prefix = chineseLabels(draft) ? { figure: '图', dataTable: '表', equation: '式' } :
    { figure: ieee || template === 'lncs' ? 'Fig.' : 'Figure', dataTable: 'Table', equation: 'Eq.' }
  for (const node of doc.content ?? []) {
    if (!isElement(node) || node.type === 'inlineEquation') continue
    const kind = node.type
    const data = node.attrs
    const id = data.uid
    const ordinal = ++counts[kind]
    if (!id) continue // Legacy exports without any links.
    if (targets.has(id)) throw Error('图表或公式的交叉引用编号重复')
    const number = ieee && kind === 'dataTable' ? roman(ordinal) : String(ordinal)
    const format = (s: string) => kind === 'equation' ? '(' + s + ')' : s
    const label = prefix[kind] + ' ' + format(number)
    const description = kind === 'equation' ? equationText(data.value) :
      data.caption || (kind === 'figure' ? '未填写图注' : data.cells[0].join(' · '))
    targets.set(id, {
      id, kind, label, description, data,
      captionLabel: kind === 'equation' ? format(number) : label,
      tex: prefix[kind] + '~' + format('\\ref{' + elementKey(kind, id) + '}'),
    })
  }
  return targets
}

export function resolveCrossReference(node: JSONContent, targets: Map<string, CrossTarget>) {
  const target = targets.get(node.attrs?.target)
  if (!target || !isCrossReference(node)) throw Error(missingError)
  return target
}
