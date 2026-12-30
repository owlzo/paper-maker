import type { JSONContent } from '@tiptap/vue-3'
import type { Source } from './citations'
import type { Draft } from './paper'
import type { Entry } from './types'

// Keep the IDs embedded in old drafts intact. Only the rendering projection
// follows aliases, so opening and saving never rewrites the citation snapshots.
export function resolveSources(saved:Source[], index:Map<string,Entry>, source:(item:Entry)=>Source) {
  const ordered = new Map<string,Source>()
  for (const work of saved) {
    const current = index.get(work.id)
    const resolved = current ? source(current) : work
    if (!ordered.has(resolved.id)) ordered.set(resolved.id,resolved)
  }
  return Array.from(ordered.values())
}

export function resolvedDraft(draft:Draft, index:Map<string,Entry>) {
  function visit(node:JSONContent):JSONContent {
    if (node.type === 'citation' && node.attrs?.id) {
      const id = index.get(node.attrs.id)?.id
      return id && id !== node.attrs.id ? {...node,attrs:{...node.attrs,id}} : node
    }
    if (!node.content) return node
    const content = node.content.map(visit)
    return content.some((v,i)=>v!==node.content![i]) ? {...node,content} : node
  }
  const doc = visit(draft.doc)
  return doc === draft.doc ? draft : {...draft,doc}
}

export function citedIds(draft:Draft, index:Map<string,Entry>) {
  const counts = new Map<string,number>()
  for (const block of draft.doc.content || []) {
    for (const node of block.content || []) {
      if (node.type !== 'citation') continue
      const id = index.get(node.attrs?.id)?.id
      if (id) counts.set(id,1+(counts.get(id) || 0))
    }
  }
  return counts
}
