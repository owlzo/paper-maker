import { isElement } from './paperElements.ts'
import { isCrossReference } from './crossReferences.ts'
import { savedLayout } from './layoutTokens.ts'
import type { Draft } from './paper'

export interface DraftInfo {
  id: string
  name: string
  project: string
  deleted: boolean
  created: number
}

type DraftPatch = Partial<Pick<DraftInfo, 'name' | 'project' | 'deleted'>>
type RecordData = { info: DraftInfo; draft: Draft }
const prefix = 'paper-maker.manuscript.v2.'
const legacyKey = 'paper-maker.manuscript.v1'
const legacyId = 'draft:legacy'

function normalize(draft: Draft): Draft {
  if (draft?.doc?.type !== 'doc' || (draft.doc.content !== undefined && !Array.isArray(draft.doc.content))
    || (draft.title !== undefined && typeof draft.title !== 'string')
    || (draft.front !== undefined && (!draft.front || typeof draft.front !== 'object' || Array.isArray(draft.front)))) {
    throw Error('论文内容无法读取')
  }
  // Tiptap may silently replace unparseable content with an empty paragraph.
  // Reject broken nodes before the editor can auto-save that fallback.
  for (const block of draft.doc.content ?? []) {
    if (isElement(block) && block.type !== 'inlineEquation') continue
    if (block?.type !== 'paragraph' && block?.type !== 'heading') throw Error('无法读取论文段落')
    if (block.content !== undefined && !Array.isArray(block.content)) throw Error('无法读取论文段落')
    for (const node of block.content ?? []) {
      if (isCrossReference(node)) continue
      if (node?.type === 'inlineEquation' && isElement(node)) continue
      if (node?.type === 'hardBreak') continue
      if (node?.type === 'text' && typeof node.text === 'string' && node.text.length) continue
      if (node?.type === 'citation' && typeof node.attrs?.id === 'string') continue
      throw Error('无法读取正文或引用')
    }
  }
  const { authors = '', affiliation = '', abstract = '', keywords = '' } = draft.front ?? {}
  const front = { authors, affiliation, abstract, keywords }
  if (Object.values(front).some(field => typeof field !== 'string')) throw Error('论文信息无法读取')
  const layout = savedLayout(draft.layout)
  const normalized: Draft = { ...draft, title: draft.title ?? '', style: draft.style ?? 'ieee', template: draft.template ?? 'plain', front }
  if (Object.keys(layout).length) normalized.layout = layout
  else delete normalized.layout
  return normalized
}

function hasContent(draft: Draft) {
  return draft.title.trim() || Object.values(draft.front).some(field => field.trim())
    || draft.doc.content?.some(block => isElement(block) || block.content?.some(node =>
      node.type === 'text' ? node.text?.trim() : node.type !== 'hardBreak'))
}

function uniqueName(list: DraftInfo[], project: string, name: string) {
  const used = new Set(list.filter(item => !item.deleted && item.project === project).map(item => item.name))
  let candidate = name
  for (let n = 2; used.has(candidate); n++) candidate = name + '（' + n + '）'
  return candidate
}

// Keep metadata and content in one atomic write per paper. No separate index
// can get out of sync with a failed save, move or restore.
export class DraftStore {
  private storage: Storage
  warning = ''

  constructor(storage: Storage) {
    this.storage = storage
    // The migrated record doubles as a marker even after a move to Trash.
    // Keep the v1 source intact so a failed write can be retried on startup.
    try {
      if (storage.getItem(prefix + legacyId) !== null) return
      const raw = storage.getItem(legacyKey)
      if (raw === null) return
      const draft = normalize(JSON.parse(raw))
      if (!hasContent(draft)) return
      const project = '未分类'
      const name = uniqueName(this.list(), project, draft.title.trim() || '论文初稿')
      this.write({ id: legacyId, name, project, deleted: false, created: Date.now() }, draft)
    } catch {
      this.warning = '旧初稿未能导入，原始记录已保留，请检查本地存储'
    }
  }

  private read(id: string): RecordData {
    if (!id.startsWith('draft:')) throw Error('论文编号无效')
    let raw: string | null
    try { raw = this.storage.getItem(prefix + id) }
    catch { throw Error('无法读取本地论文，请检查存储权限') }
    if (raw === null) throw Error('找不到这篇论文')
    try {
      const { info, draft }: RecordData = JSON.parse(raw)
      if (info.id !== id || !info.name.trim() || !info.project.trim()
        || typeof info.deleted !== 'boolean' || !Number.isFinite(info.created)) throw Error()
      return { info, draft: normalize(draft) }
    } catch {
      throw Error('论文记录损坏，已保留原始数据')
    }
  }

  private write(info: DraftInfo, draft: Draft) {
    if (!info.name) throw Error('请填写论文名称')
    if (!info.project) throw Error('请选择所属文件夹')
    const record = { info, draft: normalize(draft) }
    try { this.storage.setItem(prefix + info.id, JSON.stringify(record)) }
    catch { throw Error('论文未保存，请检查本地存储空间和权限') }
    return info
  }

  list(): DraftInfo[] {
    const list: DraftInfo[] = []
    try {
      for (let i = 0; i < this.storage.length; i++) {
        const key = this.storage.key(i)
        if (!key?.startsWith(prefix + 'draft:')) continue
        try { list.push(this.read(key.slice(prefix.length)).info) }
        catch { this.warning = '部分论文无法读取，已保留原始记录' }
      }
    } catch {
      throw Error('无法读取论文列表，请检查本地存储权限')
    }
    return list.sort((a, b) => b.created - a.created)
  }

  load(id: string): Draft {
    return this.read(id).draft
  }

  save(id: string, draft: Draft): void {
    // Unmounting the active editor may flush a final snapshot after a move.
    const { info } = this.read(id)
    if (!info.deleted) this.write(info, draft)
  }

  create(name: string, project: string, draft: Draft): DraftInfo {
    return this.insert(name.trim(), project.trim(), draft, false)
  }

  private insert(name: string, project: string, draft: Draft, copy: boolean) {
    const list = this.list()
    const available = uniqueName(list, project, name)
    if (!copy && available !== name) throw Error('该文件夹已有同名论文')
    const id = 'draft:' + crypto.randomUUID()
    const created = Math.max(Date.now(), (list[0]?.created ?? 0) + 1)
    return this.write({ id, name: available, project, deleted: false, created }, draft)
  }

  update(id: string, patch: DraftPatch): DraftInfo {
    const { info, draft } = this.read(id)
    const project = (patch.project ?? info.project).trim()
    let name = (patch.name ?? info.name).trim()
    const deleted = patch.deleted ?? info.deleted
    if (!deleted) {
      const available = uniqueName(this.list().filter(item => item.id !== id), project, name)
      if (!info.deleted && available !== name) throw Error('该文件夹已有同名论文')
      name = available
    }
    return this.write({ ...info, project, name, deleted }, draft)
  }

  duplicate(id: string): DraftInfo {
    const { info, draft } = this.read(id)
    return this.insert(info.name + ' 副本', info.project, draft, true)
  }
}
