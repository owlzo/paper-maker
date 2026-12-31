<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, ref, shallowRef, watch, watchEffect } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { EditorContent, Node as EditorNode, useEditor, type Editor, type JSONContent } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import { closeHistory } from '@tiptap/pm/history'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { TextSelection } from '@tiptap/pm/state'
import { useManuscriptAI } from './manuscriptAI'
import type { WriteRequest } from './assistantWriting'
import {
  ArrowDown, ArrowLeft, ArrowUp, Bold, BookOpenText, Check, Eye, LoaderCircle, ChevronDown,
  Download, FileText, Heading1, Heading2, Heading3, Heading4, Heading5, Heading6, Italic, Link2, Locate, Pilcrow, Plus, Quote, Redo2, Search, Undo2,
  X, PanelRight, PenLine, Image as ImageIcon, Radical, SlidersHorizontal, Table2, Pencil, Trash2, TriangleAlert, Sparkles,
} from 'lucide-vue-next'
import type { Entry as Work } from './types'

import { previewSetting } from './settings'
import { matches as searchWork, useLibrary } from './library'
import { resolvedDraft, resolveSources } from './referenceLinks'
import CitationPicker from './CitationPicker.vue'
import { formatCitations, styles, savedStyle, citationAttribution, citationNotices, type Source, type Style } from './citations'
import { blankDraft, exampleDraft, hasExample, source, citationNode, paperTex, layouts, savedTemplate, type Template, type Draft } from './paper'
import {
  LAYOUT_FIELDS, effectiveLayout, editorVars, savedLayout, type LayoutPreset, type LayoutTokens, type LayoutValue,
} from './layoutTokens'
import { mapSelection } from './selectionSync'
import TemplatePicker from './TemplatePicker.vue'
import LivePreview from './LivePreview.vue'
import { renderPaper } from './renderPaper'
import { SetupDeferred } from './pdfSetup'
import { crossReferenceNode, elementNodes } from './elementNodes'
import { chineseLabels, crossReference, crossTargets, newElementId, prepareElements, resolveCrossReference } from './crossReferences'
import { assetsOf, elementMarkdown, isElement, names, type InsertKind, type PaperElement } from './paperElements'
import { packagePaper } from './figures'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
const CrossReferencePicker = defineAsyncComponent(() => import('./CrossReferencePicker.vue'))
const ElementDialog = defineAsyncComponent(() => import('./ElementDialog.vue'))

const ProofView = defineAsyncComponent(() => import('./ProofView.vue'))
const LayoutWorkbench = defineAsyncComponent(() => import('./LayoutWorkbench.vue'))
const native = isTauri()
const props = defineProps<{
  paperId: string; name: string; items: Work[]; pendingId: string; sample: boolean
  aiOpen: boolean; compactAi: boolean; incoming?: WriteRequest
}>()
const emit = defineEmits<{ consumed: []; open: [id: string]; switchDraft: []; ask: []; hideAi: []; written: [] }>()
const lib = useLibrary()
const paperId = props.paperId
// Leave previous editions intact, including local edits to the old sample.
const sampleKey = 'paper-maker.example.en.v4'
const panels = ref<HTMLElement>()
const desk = ref<HTMLElement>()
const previewPreference = previewSetting('preview')
const showPreview = computed(() => previewPreference.value && !props.compactAi)
function togglePreview() {
  if (props.compactAi) emit('hideAi')
  previewPreference.value = !showPreview.value
}
const split = ref(Math.min(64, Math.max(36, Number(localStorage.getItem('paper-maker.preview.width')) || 47)))
const progress = ref(0)
const dragging = ref(false)
function trackScroll() {
  const el = desk.value
  if (!el) return
  progress.value = Math.min(1, Math.max(0, el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)))
}
function setSplit(percent: number) {
  split.value = Math.max(36, Math.min(64, Math.round(percent)))
}
function drag(event: PointerEvent) {
  if (!dragging.value || !panels.value) return
  const area = panels.value.getBoundingClientRect()
  setSplit(100 * (event.clientX - area.left) / area.width)
}
function startDrag(event: PointerEvent) {
  if (event.button !== 0) return
  const grip = event.currentTarget as HTMLElement
  grip.setPointerCapture(event.pointerId)
  dragging.value = true
}
watch(showPreview, () => {
  const before = progress.value
  nextTick(() => {
    const el = desk.value
    if (el) el.scrollTop = before * (el.scrollHeight - el.clientHeight)
    trackScroll()
  })
})
watch([split, dragging], () => {
  if (!dragging.value) {
    localStorage.setItem('paper-maker.preview.width', String(split.value))
    nextTick(trackScroll)
  }
})
const byId = computed(() => lib.references)
const saveError = ref('')
const exporting = ref(false)
const exportError = ref('')
const compiling = ref(false)
const proof = shallowRef<Uint8Array>()
const notices = ref<HTMLDialogElement>()
const exportMenu = ref<HTMLDetailsElement>()
const canSample = computed(() => hasExample(byId.value))
const editorReady = ref(false)
const picker = ref<HTMLDialogElement>()
const search = ref<HTMLInputElement>()
const query = ref('')
const references = ref<HTMLElement>()
const cited = shallowRef<Source[]>([])
const outline = shallowRef<{ pos: number; text: string; level: number }[]>([])
const wordCount = ref(0)
const headingMenu = ref<HTMLDetailsElement>()
const headingOptions = [
  { level: 0, label: '正文', note: '普通段落' },
  { level: 1, label: '一级标题', note: 'H1 · 篇级' },
  { level: 2, label: '二级标题', note: 'H2 · 节' },
  { level: 3, label: '三级标题', note: 'H3 · 小节' },
  { level: 4, label: '四级标题', note: 'H4 · 次小节' },
  { level: 5, label: '五级标题', note: 'H5 · 段落' },
  { level: 6, label: '六级标题', note: 'H6 · 小段落' },
]
const headingIcons = { 0: Pilcrow, 1: Heading1, 2: Heading2, 3: Heading3, 4: Heading4, 5: Heading5, 6: Heading6 }
// Tiptap's editor object is not reactive. A counter bumped on every selection
// or document transaction gives computed states a dependency to recompute on.
const selectionTick = ref(0)
function bumpSelection() { selectionTick.value++ }
function headingLevels(e: Editor) {
  const { from, to, empty } = e.state.selection
  const levels = new Set<number>()
  e.state.doc.nodesBetween(from, empty ? from : to, node => {
    if (node.type.name === 'heading') levels.add(Math.min(6, Math.max(1, Number(node.attrs.level) || 2)))
    return true
  })
  if (!levels.size) {
    const $from = e.state.doc.resolve(from)
    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d)
      if (node.type.name === 'heading') { levels.add(Math.min(6, Math.max(1, Number(node.attrs.level) || 2))); break }
    }
  }
  return levels
}
const activeLevels = computed(() => {
  selectionTick.value
  const e = editor.value
  return e ? headingLevels(e) : new Set<number>()
})
const activeLevel = computed(() => {
  const levels = activeLevels.value
  return levels.size === 1 ? [...levels][0] : -1
})
const levelName = computed(() => activeLevel.value === -1 ? '混合' : activeLevel.value ? 'H' + activeLevel.value : '正文')
const headingIcon = computed(() => headingIcons[(activeLevel.value > 0 ? activeLevel.value : 0) as keyof typeof headingIcons])
const formatState = computed(() => {
  selectionTick.value
  const e = editor.value
  return {
    bold: !!e?.isActive('bold'), italic: !!e?.isActive('italic'),
    canUndo: !!e?.can().undo(), canRedo: !!e?.can().redo(),
  }
})
// The editor selection mirrored onto the instant preview. Only non-empty
// selections inside the document body are published. A drag fires many
// selection updates, so publish at most once per animation frame.
const previewSelection = shallowRef<ReturnType<typeof mapSelection>>([])
let selectionFrame = 0
function publishPreviewSelection() {
  selectionFrame = 0
  const e = editor.value
  if (!e || proof.value) { if (previewSelection.value.length) previewSelection.value = []; return }
  const { from, to, empty } = e.state.selection
  if (empty) { if (previewSelection.value.length) previewSelection.value = []; return }
  // Map straight from the live ProseMirror doc; toJSON() on every frame was
  // needlessly copying the whole manuscript while the user drags.
  previewSelection.value = mapSelection(e.state.doc, from, to)
}
function syncPreviewSelection() {
  if (selectionFrame) return
  selectionFrame = window.requestAnimationFrame(publishPreviewSelection)
}
onBeforeUnmount(() => { if (selectionFrame) window.cancelAnimationFrame(selectionFrame) })

// Chromium/WebView2 keeps the drag's focus at offset 1 when a right-to-left
// drag leaves the paragraph past its first glyph, so the first letter never
// gets selected even though the pointer is far to its left. Once the drag
// ends, extend a selection that stopped at the first character to offset 0.
function repairFirstCharSelection(event: MouseEvent) {
  if (event.button !== 0) return
  const e = editor.value
  const root = e?.view.dom
  if (!root) return
  const selection = window.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return
  const focusNode = selection.focusNode
  if (!focusNode || !root.contains(focusNode)) return
  if (focusNode.nodeType !== Node.TEXT_NODE || selection.focusOffset !== 1) return
  if (selection.anchorOffset <= 1 && selection.anchorNode === focusNode) return
  // The writing-assistant decoration splits the first character into its own
  // text node ("f" + span). Either way, a focus offset of 1 means the first
  // character is just outside the selection.
  const first = document.createRange()
  first.setStart(focusNode, 0)
  first.setEnd(focusNode, 1)
  const box = first.getBoundingClientRect()
  if (!box.width || event.clientX >= box.left + box.width / 2) return
  // Extend to the start of the first character while keeping the anchor.
  selection.setBaseAndExtent(selection.anchorNode!, selection.anchorOffset, focusNode, 0)
  const { anchor, head } = e.state.selection
  // The DOM selection has already moved one step earlier; if ProseMirror
  // processed the mouseup before this listener its head is already at the
  // first character, so only step back when it still points at offset 1.
  const $head = e.state.doc.resolve(Math.min(anchor, head))
  const atFirst = $head.parentOffset === 1
  const start = atFirst ? Math.min(anchor, head) - 1 : Math.min(anchor, head)
  if (start < 0 || start === Math.min(anchor, head)) return
  // Rebuild the selection with the same anchor and the head one position
  // earlier so ProseMirror (and the synced preview highlight) see it too.
  e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, anchor, start)))
}
document.addEventListener('mouseup', repairFirstCharSelection)
onBeforeUnmount(() => document.removeEventListener('mouseup', repairFirstCharSelection))
function closeHeading() {
  if (headingMenu.value) headingMenu.value.open = false
}
function setHeading(level: number) {
  const e = editor.value
  if (!e) return
  closeHeading()
  if (!level) e.chain().focus().setParagraph().run()
  else e.chain().focus().setHeading({ level: level as 1 | 2 | 3 | 4 | 5 | 6 }).run()
}

function loadDraft(): Draft {
  try {
    const json = props.sample && localStorage.getItem(sampleKey)
    const saved: Draft = props.sample ? (json ? JSON.parse(json) : exampleDraft(byId.value)) : lib.loadDraft(paperId)
    if (saved.doc?.type === 'doc' && typeof saved.title === 'string') {
      return {
        ...saved, style: savedStyle(saved.style),
        template: savedTemplate(saved.template),
        front: { ...blankDraft().front, ...saved.front },
      }
    }
  } catch { /* Keep the existing data if it cannot be read. */ }
  saveError.value = '未能读取旧稿，请导出备份'
  return blankDraft()
}

const initial = loadDraft()
prepareElements(initial.doc.content ?? [])
const liveDraft = shallowRef(initial)
const previewDraft = computed(()=>resolvedDraft(liveDraft.value,byId.value))
const targets = computed(() => crossTargets(liveDraft.value))
const findTarget = (id: string) => targets.value.get(id)
const brokenCount = computed(() => {
  let count = 0
  for (const block of liveDraft.value.doc.content ?? []) {
    for (const child of block.content ?? []) {
      if (child.type === 'crossReference' && !findTarget(child.attrs?.target)) count++
    }
  }
  return count
})
const hasChinese = ref(false)
const words = ref(0)
const chinese = computed(() => chineseLabels(liveDraft.value))
const count = computed(() => hasChinese.value ? wordCount.value + ' 字' : words.value + ' 词')
const title = ref(initial.title)
const style = ref<Style>(initial.style)
const template = ref(initial.template)
const front = ref(initial.front)
const layout = computed(() => layouts[template.value])
const layoutOverrides = ref<LayoutTokens>(savedLayout(initial.layout))
const workbenchOpen = ref(false)
const layoutStyle = computed(() => editorVars(effectiveLayout(template.value, layoutOverrides.value)))
function updateLayout(key: string, value: LayoutValue) {
  layoutOverrides.value = { ...layoutOverrides.value, [key]: value }
}
function resetLayout(key: string) {
  const next = { ...layoutOverrides.value }
  delete next[key]
  layoutOverrides.value = next
}
function resetAllLayout() {
  layoutOverrides.value = {}
}
function applyLayoutPreset(preset: LayoutPreset) {
  if (!Object.hasOwn(layouts, preset.base)) return
  // Apply the tokens after the template watch has cleared previous overrides.
  const base = preset.base as Template
  if (template.value === base) layoutOverrides.value = savedLayout(preset.tokens)
  else {
    template.value = base
    nextTick(() => { layoutOverrides.value = savedLayout(preset.tokens) })
  }
}
watch(template, (next, previous) => {
  if (previous !== undefined) layoutOverrides.value = {}
})
const layoutPicker = ref<InstanceType<typeof TemplatePicker>>()
const proofTemplate = ref<Template>(initial.template)
const trial = ref(false)
const canSave = !saveError.value
const matches = computed(() => props.items.filter(item => searchWork(item,query.value,lib.notes[item.id])))

const fallback = computed(() => {
  const work = props.items.find(item => item.kind !== 'csv')
  return work ? source(work) : undefined
})
const sources = computed(() => resolveSources(cited.value, byId.value, source))
const bibliography = computed(() => formatCitations(sources.value, style.value)
  .map(item => ({ ...item, missing: !byId.value.has(item.id) || !!byId.value.get(item.id)?.trashedAt })))
const labels = computed(() => {
  const index = new Map(bibliography.value.map(work => [work.id, work]))
  for (const work of bibliography.value) {
    for (const alias of byId.value.get(work.id)?.aliases || []) index.set(alias,work)
  }
  return index
})

// Keep the bibliographic snapshot on local copies, including citation nodes copied between manuscripts.
const sourceFields = ['title', 'author', 'year', 'arxiv', 'journal', 'journalAbbr', 'volume', 'issue', 'pageRange', 'doi',
  'workType','conference','bookTitle','publisher','pmid','isbn','source','authorData'] as const
const attribute = (key: string) => 'data-' + key.replace(/[A-Z]/g, char => '-' + char.toLowerCase())
const Citation = EditorNode.create({
  name: 'citation',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({
    id: { default: '' },
    ...Object.fromEntries(sourceFields.map(key => [key, { default: '' }])),
  }),
  parseHTML: () => [{ tag: 'span[data-pm-source]', getAttrs: el => ({
    id: el.dataset.pmSource,
    ...Object.fromEntries(sourceFields.map(key => [key, el.getAttribute(attribute(key)) || ''])),
  }) }],
  renderHTML({ node }) {
    const { id, title } = node.attrs
    const data = Object.fromEntries(sourceFields.map(key => [attribute(key), node.attrs[key]]))
    return ['span', { 'data-pm-source': id, ...data }, labels.value.get(id)?.label ?? title]
  },
  addNodeView() {
    return ({ node }) => {
      const id = node.attrs.id as string
      const dom = document.createElement('button')
      dom.type = 'button'
      dom.className = 'source-link'
      dom.contentEditable = 'false'
      // Let a drag select the chip text like the surrounding prose; a plain
      // click still opens the item, so reverse selections that cross a citation
      // stay highlighted instead of stopping at the atom.
      dom.onclick = () => {
        if (window.getSelection()?.toString().trim()) return
        if (byId.value.has(id)) emit('open', byId.value.get(id)!.id)
      }
      // A drag that starts on the chip must select text, not start a native
      // link/button drag; mousedown itself is not cancelled so the browser can
      // anchor a selection at the press point.
      dom.ondragstart = e => e.preventDefault()
      const stop = watchEffect(() => {
        const work = labels.value.get(id)
        if (!work) dom.textContent = node.attrs.title
        else dom.replaceChildren(...work.inline.map(part => {
          const span = document.createElement('span')
          span.textContent = part.text
          if (part.italic) span.style.fontStyle = 'italic'
          if (part.bold) span.style.fontWeight = 'bold'
          return span
        }))
        dom.classList.toggle('superscript', !!work?.inline.some(part => part.superscript))
        dom.title = work?.missing ? '文献已移出资料库' : work?.title ?? ''
        dom.disabled = !!work?.missing
      })
      return { dom, destroy: stop, stopEvent: (event: Event) => event.type === 'click' }
    }
  },
})

type DocumentView = Pick<Editor, 'state' | 'getJSON'>
function indexDocument(view: DocumentView) {
  const order = new Map<string, Source>()
  const headings: typeof outline.value = []
  view.state.doc.descendants((node, pos) => {
    if (node.type.name === 'citation') order.set(node.attrs.id, node.attrs as Source)
    if (node.type.name === 'heading') headings.push({ pos: pos + 1, text: node.textContent || '未命名小节', level: Number(node.attrs.level) || 2 })
  })
  const next = Array.from(order.values())
  if (next.length !== cited.value.length || next.some((item,i) => item !== cited.value[i])) cited.value = next
  outline.value = headings
  const text = view.state.doc.textBetween(0, view.state.doc.content.size, ' ')
  hasChinese.value = /\p{Script=Han}/u.test(text)
  wordCount.value = text.replace(/\s/g, '').length
  words.value = text.match(/[\p{L}\d]+(?:[-'’][\p{L}\d]+)*/gu)?.length ?? 0
}
function snapshot(view: DocumentView): Draft {
  return {
    title: title.value, style: style.value, template: template.value, front: front.value,
    doc: view.getJSON(), cursor: view.state.selection.head,
    layout: Object.keys(layoutOverrides.value).length ? { ...layoutOverrides.value } : undefined,
  }
}
function persist(view: DocumentView) {
  try {
    const draft = snapshot(view)
    liveDraft.value = draft
    if (!canSave) return
    if (props.sample) localStorage.setItem(sampleKey, JSON.stringify(draft))
    else lib.saveDraft(paperId, draft)
    saveError.value = ''
    dirty.value = false
  } catch {
    saveError.value = '本地保存失败，请导出备份'
  }
}
// Typing fires onUpdate per keystroke. The live draft must still update every
// time (the preview reads it), but the localStorage/Dexie write can follow at
// a calmer cadence; a trailing call keeps the final keystroke safe.
const dirty = ref(false)
let persistTimer = 0
function schedulePersist(view: DocumentView) {
  try {
    liveDraft.value = snapshot(view)
  } catch { saveError.value = '本地保存失败，请导出备份'; return }
  dirty.value = true
  if (persistTimer) window.clearTimeout(persistTimer)
  persistTimer = window.setTimeout(() => {
    persistTimer = 0
    if (editor.value) persist(editor.value)
  }, 320)
}
function flushPersist() {
  if (persistTimer) { window.clearTimeout(persistTimer); persistTimer = 0 }
  if (dirty.value && editor.value) persist(editor.value)
}
// Closing the window must not lose the last debounced keystrokes. The store
// write is synchronous localStorage, so flushing on pagehide/beforeunload and
// when the tab becomes hidden is reliable even if unmount never runs.
window.addEventListener('pagehide', flushPersist)
window.addEventListener('beforeunload', flushPersist)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPersist() })
onBeforeUnmount(() => {
  flushPersist()
  window.removeEventListener('pagehide', flushPersist)
  window.removeEventListener('beforeunload', flushPersist)
})

// Persist the insertion point before useEditor disposes its view on unmount.
onBeforeUnmount(() => {
  if (editor.value) persist(editor.value)
  if (desk.value && !proof.value && (props.sample || lib.drafts.some(d => d.id === paperId))) {
    lib.scrollPositions.set(paperId, desk.value.scrollTop)
  }
})
const objectMenu = ref<InstanceType<typeof ContextMenu>>()
const linking = shallowRef<{ at: number; current?: string }>()
function startLink() {
  const e = editor.value
  if (e) linking.value = { at: e.state.selection.to }
}
function locateTarget(id: string) {
  linking.value = undefined
  const el = desk.value?.querySelector<HTMLElement>('[data-target-id="' + id + '"]')
  if (!el) return
  el.scrollIntoView({ block: 'center' })
  el.focus({ preventScroll: true })
}
function editLink(at: number, event?: MouseEvent) {
  const node = editor.value?.state.doc.nodeAt(at)
  if (node?.type.name !== 'crossReference') return
  const current = node.attrs.target
  const edit = () => { linking.value = { at, current } }
  if (!event) return edit()
  objectMenu.value?.open(event, [
    { label: '定位原文', icon: Locate, disabled: !findTarget(current), run: () => locateTarget(current) },
    { label: '编辑交叉引用', icon: Pencil, run: edit },
    { label: '删除这处引用', icon: Trash2, danger: true, run: () => deleteElement(at) },
  ])
}
function repairLink() {
  const e = editor.value
  if (!e) return
  let first: number | undefined
  e.state.doc.descendants((node, pos) => {
    if (first === undefined && node.type.name === 'crossReference' && !findTarget(node.attrs.target)) first = pos
  })
  if (first == null) return
  const el = e.view.nodeDOM(first)
  if (el instanceof HTMLElement) el.scrollIntoView({ block: 'center' })
  editLink(first)
}
function applyLink(id: string) {
  const e = editor.value
  if (!linking.value || !e || !findTarget(id)) return
  const { at, current } = linking.value
  linking.value = undefined
  if (current === id) return
  const range = current ? { from: at, to: at + 1 } : at
  const saved = e.chain().focus().command(({ tr }) => { closeHistory(tr); return true })
    .insertContentAt(range, crossReference(id)).scrollIntoView().run()
  if (!saved) exportError.value = '请在正文段落中选择交叉引用的位置'
}
const editing = shallowRef<{ kind: InsertKind; at: number; item?: PaperElement; file?: File; existing: string[] }>()
const hasFigures = computed(() => liveDraft.value.doc.content?.some(n => n.type === 'figure'))
const insertButtons = [
  { kind: 'equation', icon: Radical }, { kind: 'figure', icon: ImageIcon }, { kind: 'dataTable', icon: Table2 },
] as const
function startInsert(kind: InsertKind, file?: File, pos?: number) {
  const e = editor.value
  if (!e || editing.value || proof.value || compiling.value) return
  editing.value = { kind, at: pos ?? e.state.selection.to, file, existing: assetsOf(liveDraft.value.doc) }
}
function editElement(at: number, event?: MouseEvent) {
  const e = editor.value
  const item = e?.state.doc.nodeAt(at)?.toJSON()
  if (!e || !isElement(item)) return
  const kind = item.type === 'inlineEquation' ? 'equation' : item.type
  const existing: string[] = []
  e.state.doc.forEach((n, pos) => { if (pos !== at && n.type.name === 'figure') existing.push(n.attrs.asset) })
  const edit = () => { editing.value = { at, kind, item, existing } }
  if (!event) return edit()
  const actions: MenuItem[] = [{ label: '编辑' + names[kind], icon: Pencil, run: edit }]
  if (item.type !== 'inlineEquation') {
    const { nodeBefore, nodeAfter } = e.state.doc.resolve(at)
    const next = e.state.doc.resolve(at + 1).nodeAfter
    const move = (to: number) => {
      if (!nodeAfter || e.state.doc.nodeAt(at) !== nodeAfter) return
      e.view.dispatch(closeHistory(e.state.tr).delete(at, at + 1).insert(to, nodeAfter))
      nextTick(() => locateTarget(item.attrs.uid))
    }
    actions.push(
      { label: '在上方插入' + names[kind], icon: Plus, run: () => startInsert(kind, undefined, at) },
      { label: '上移一段', icon: ArrowUp, disabled: !nodeBefore, run: () => move(at - nodeBefore!.nodeSize) },
      { label: '下移一段', icon: ArrowDown, disabled: !next, run: () => move(at + next!.nodeSize) },
    )
  }
  actions.push({ label: '删除' + names[kind], icon: Trash2, danger: true, run: () => deleteElement(at) })
  objectMenu.value?.open(event, actions)
}
function deleteElement(at: number) {
  editing.value = undefined
  linking.value = undefined
  editor.value?.chain().focus().deleteRange({ from: at, to: at + 1 }).run()
}
function applyElement(item: PaperElement) {
  const e = editor.value
  const current = editing.value
  if (!current || !e || !isElement(item)) return
  const { at, item: previous } = current
  editing.value = undefined
  item.attrs.uid = previous?.attrs.uid ?? newElementId()
  // Each element is an atomic node. Inserting at a point preserves selected prose.
  const range = previous ? { from: at, to: at + 1 } : at
  const saved = e.chain().focus().insertContentAt(range, item).scrollIntoView().run()
  if (!saved) exportError.value = '插入失败，请在正文段落中选择插入位置'
}
function pasteImage(event: ClipboardEvent) {
  const file = event.clipboardData?.files[0]
  if (!file?.type.startsWith('image/')) return false
  event.preventDefault()
  startInsert('figure', file)
  return true
}
function dropImage(event: DragEvent) {
  const file = event.dataTransfer?.files[0]
  const e = editor.value
  if (!e || !file?.type.startsWith('image/')) return
  event.preventDefault()
  event.stopPropagation()
  const pos = e.view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
  startInsert('figure', file, pos)
}
const editor = useEditor({
  content: initial.doc,
  extensions: [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] }, link: false, underline: false, strike: false,
      code: false, codeBlock: false, blockquote: false, horizontalRule: false,
      bulletList: false, orderedList: false, listItem: false, listKeymap: false,
    }),
    Citation, crossReferenceNode(findTarget, editLink), ...elementNodes(editElement, findTarget),
  ],
  editorProps: {
    attributes: { 'aria-label': '手稿正文', spellcheck: 'false' },
    decorations: ({doc, selection}) => selection.empty ? null : DecorationSet.create(doc, [
      Decoration.inline(selection.from, selection.to, { class:'pm-writing-selection' }),
    ]),
    handlePaste: (_, event) => pasteImage(event),
    handleKeyDown: (_, event) => {
      if (event.isComposing) return false
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        if (editor.value) persist(editor.value)
        return true
      }
      // Ctrl+Alt+1…6 sets a heading level; Ctrl+Alt+0 returns to body text.
      if ((event.ctrlKey || event.metaKey) && event.altKey && /^[0-6]$/.test(event.key)) {
        setHeading(Number(event.key))
        return true
      }
      return false
    },
  },
  onCreate: () => {
    if (desk.value && !props.pendingId) desk.value.scrollTop = lib.scrollPositions.get(paperId) || 0
    editorReady.value = true
    trackScroll()
    bumpSelection()
  },
  onUpdate: ({ editor: e }) => {
    indexDocument(e)
    schedulePersist(e)
    bumpSelection()
  },
  onSelectionUpdate: () => { bumpSelection(); syncPreviewSelection() },
  onTransaction: () => bumpSelection(),
})

const { context: writingContext, selection: hasSelection, trackField, write } = useManuscriptAI(
  editor, () => !compiling.value && !proof.value && canSave,
  () => [title.value,front.value.abstract,front.value.keywords],
  id => labels.value.get(id)?.label || '', id => findTarget(id)?.label || '',
)
function applyReply(request: WriteRequest) {
  if (lib.active !== paperId) return
  try {
    const field = request.mode === 'append' ? undefined : writingContext.value?.field
    const changed = write(request)
    if (saveError.value) lib.notify(saveError.value)
    else if (!changed) lib.notify('回复与原文相同，已保留原文')
    else lib.notify((request.mode === 'replace' ? '已替换原文' : field ? '已插入' + field : '已插入正文') +
      (navigator.platform.includes('Mac') ? ' · ⌘Z 撤销' : ' · Ctrl+Z 撤销'))
  } catch (e) {
    lib.notify(e instanceof Error ? e.message : '无法写入，请重新选择正文位置')
  }
}
defineExpose({ paperId, writingContext, applyReply, title })
watch([editorReady, () => props.incoming], ([ready, request]) => {
  if (ready && request) {
    applyReply(request)
    emit('written')
  }
}, {flush:'post'})

watch(editor, e => {
  if (!e) return
  indexDocument(e)
  const docEnd = e.state.doc.content.size - 1
  const lastChar = e.state.doc.textContent.slice(-1)
  const cursor = /[。！？.?!]/.test(lastChar) ? docEnd - 1 : docEnd
  e.commands.setTextSelection(initial.cursor ?? cursor)
  if (!saveError.value) persist(e)
})
watch([title, style, template, front, layoutOverrides], () => {
  if (editor.value) persist(editor.value)
  exportError.value = ''
}, { deep: true })

function onTitleEnter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  editor.value?.commands.focus('start')
}

function insert(item: Work) {
  picker.value?.close()
  const e = editor.value
  if (!e) return
  e.chain().focus().insertContentAt(e.state.selection.to, citationNode(item)).scrollIntoView().run()
}
watch([editorReady, () => props.pendingId, byId], ([ready, id, items]) => {
  if (!ready || !id || !canSave || lib.active !== paperId) return
  const work = items.get(id)
  if (!work) return
  insert(work)
  emit('consumed')
}, { flush: 'post' })

function showPicker() {
  query.value = ''
  picker.value?.showModal()
  nextTick(() => search.value?.focus())
}
function goTo(pos: number) {
  const e = editor.value
  if (!e) return
  e.chain().focus().setTextSelection(pos).run()
  const heading = e.view.domAtPos(pos).node
  if (heading instanceof HTMLElement) heading.scrollIntoView({ block: 'start', behavior: 'smooth' })
}

function markdownCsl(parts: ReturnType<typeof formatCitations>[number]['parts']) {
  return parts.map(part => {
    let text = part.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    if (part.italic) text = '<em>' + text + '</em>'
    if (part.bold) text = '<strong>' + text + '</strong>'
    if (part.superscript) text = '<sup>' + text + '</sup>'
    return text
  }).join('')
}

function markdown(node: JSONContent, figures = { count: 0 }): string {
  if (isElement(node)) return elementMarkdown(node, node.type === 'figure' ? ++figures.count : figures.count,
    findTarget(node.attrs.uid)?.captionLabel)
  if (node.type === 'crossReference') return resolveCrossReference(node, targets.value).label
  if (node.type === 'citation') return markdownCsl(labels.value.get(node.attrs?.id)?.inline ?? [])
  if (node.type === 'hardBreak') return '  \n'
  if (node.type === 'text') {
    let body = (node.text ?? '').replace(/([\\*_\[\]])/g, '\\$1')
    for (const mark of node.marks ?? []) {
      const token = mark.type === 'bold' ? '**' : mark.type === 'italic' ? '*' : ''
      body = token + body + token
    }
    return body
  }
  const body = (node.content ?? []).map(child => markdown(child, figures)).join(node.type === 'doc' ? '\n\n' : '')
  if (node.type === 'heading') {
    const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 2))
    return '#'.repeat(level) + ' ' + body
  }
  return body
}

function paperText() {
  const {authors, affiliation, abstract, keywords} = front.value
  const lines = ['# ' + (title.value.trim() || '未命名手稿')]
  if (authors) lines.push(authors)
  if (affiliation) lines.push(affiliation)
  if (abstract) lines.push((chinese.value ? '**摘要**　' : '**Abstract** ') + abstract)
  if (keywords) lines.push((chinese.value ? '**关键词**　' : '**Keywords** ') + keywords)
  lines.push(markdown(editor.value!.getJSON()))
  if (bibliography.value.length) lines.push(chinese.value ? '## 参考文献' : '## References', ...bibliography.value.map(r => markdownCsl(r.parts)))
  return lines.join('\n\n') + '\n'
}

function tex(id = template.value) {
  return paperTex(resolvedDraft({ ...snapshot(editor.value!), template: id },byId.value), sources.value, bibliography.value)
}
function closeMenu() {
  if (exportMenu.value) exportMenu.value.open = false
}
function closeOutside(event: Event) {
  if (exportMenu.value?.open && !exportMenu.value.contains(event.target as Node)) closeMenu()
  if (headingMenu.value?.open && !headingMenu.value.contains(event.target as Node)) closeHeading()
}
document.addEventListener('pointerdown', closeOutside)
document.addEventListener('focusin', closeOutside)
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', closeOutside)
  document.removeEventListener('focusin', closeOutside)
})

async function exportDraft(ext: 'md' | 'tex' | 'pdf') {
  closeMenu()
  if (!editor.value || exporting.value) return
  if (brokenCount.value && ext !== 'pdf') return repairLink()
  const suffix = ext === 'md' ? '' : '-' + layouts[ext === 'pdf' ? proofTemplate.value : template.value].name
  const name = (props.sample ? title.value.trim() || '排版样稿' : props.name).replace(/[\\/:*?"<>|\n\r]/g, '_').slice(0, 70) + suffix + '.' + ext
  exportError.value = ''
  exporting.value = true
  try {
    if (ext === 'pdf') {
      if (proof.value) await invoke<boolean>('save_pdf', { name, bytes: Array.from(proof.value) })
      return
    }
    const text = ext === 'tex' ? tex() : paperText()
    const ids = assetsOf(editor.value.getJSON())
    const filename = ids.length ? name + '.zip' : name
    let blob: Blob
    if (ids.length) {
      const archive = await packagePaper(ext, text, ids)
      if (native) {
        const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(filename)))
        await invoke('save_archive', archive, { headers: { 'x-paper-name': encoded } })
        return
      }
      blob = new Blob([new Uint8Array(archive)], { type: 'application/zip' })
    } else {
      if (native) {
        await invoke<boolean>('export_text', { name, text })
        return
      }
      blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
    }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = filename
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 15000)
  } catch (e) {
    exportError.value = e instanceof Error ? e.message : '导出失败，请检查保存目录后重试'
  } finally {
    exporting.value = false
  }
}

async function typeset(candidate?: Template) {
  closeMenu()
  if (!editor.value || compiling.value) return
  if (brokenCount.value) return repairLink()
  compiling.value = true
  exportError.value = ''
  try {
    const id = candidate ?? template.value
    const bytes = await renderPaper(tex(id), editor.value.getJSON(), () => !!editor.value && !editor.value.isDestroyed)
    if (!bytes) return
    proofTemplate.value = id
    trial.value = !!candidate
    proof.value = bytes
  } catch (e) {
    if (e instanceof SetupDeferred) {
      if (candidate) nextTick(() => layoutPicker.value?.open(candidate))
      return
    }
    exportError.value = e instanceof Error ? e.message : String(e)
  } finally {
    compiling.value = false
  }
}
function backToEdit(apply = false) {
  proof.value = undefined
  exportError.value = ''
  if (trial.value) {
    if (apply) template.value = proofTemplate.value
    else nextTick(() => layoutPicker.value?.open(proofTemplate.value))
  }
}
</script>

<template>
  <section class="manuscript" :class="{ 'with-assistant': aiOpen }">
    <div v-if="proof" class="writing-tools proof-tools">
      <button type="button" @click="backToEdit()"><ArrowLeft/> {{ trial ? '返回模板' : '返回编辑' }}</button>
      <span>{{ layouts[proofTemplate].name }} · {{ trial ? '本稿试排' : 'PDF 预览' }}</span>
      <button v-if="trial" type="button" @click="backToEdit(true)"><Check/> 应用模板</button>
      <button class="primary-action" :disabled="exporting" @click="exportDraft('pdf')"><Download/> 保存 PDF</button>
    </div>
    <div v-if="editor && !proof" class="writing-tools" :inert="compiling">
      <div class="format-actions" aria-label="手稿工具栏">
        <button type="button" title="撤销" :disabled="!formatState.canUndo" @click="editor.chain().focus().undo().run()"><Undo2 /></button>
        <button type="button" title="重做" :disabled="!formatState.canRedo" @click="editor.chain().focus().redo().run()"><Redo2 /></button>
        <i />
        <details ref="headingMenu" class="heading-menu" @keydown.esc="closeHeading">
          <summary title="段落样式" aria-label="段落样式">
            <component :is="headingIcon" :class="'level-icon-' + activeLevel"/>
            <span v-if="activeLevel <= 0" class="level-text">{{ levelName }}</span>
            <ChevronDown/>
          </summary>
          <div>
            <button v-for="item in headingOptions" :key="item.level" type="button" :aria-pressed="activeLevel === item.level"
              :class="'heading-' + item.level" @mousedown.prevent @click="setHeading(item.level)">
              <span>{{ item.label }}</span><small>{{ item.note }}</small><Check v-if="activeLevel === item.level"/>
            </button>
          </div>
        </details>
        <button type="button" title="加粗" :aria-pressed="formatState.bold" @click="editor.chain().focus().toggleBold().run()"><Bold /></button>
        <button type="button" title="斜体" :aria-pressed="formatState.italic" @click="editor.chain().focus().toggleItalic().run()"><Italic /></button>
        <i />
        <button type="button" class="cite-action" title="插入引用" aria-label="插入引用" @click="showPicker"><Quote /> <span>引用</span></button>
        <button v-for="b in insertButtons" :key="b.kind" class="insert-element" type="button"
          :title="'插入' + names[b.kind]" :aria-label="'插入' + names[b.kind]" @click="startInsert(b.kind)">
          <component :is="b.icon"/><span>{{ names[b.kind] }}</span>
        </button>
        <button type="button" class="insert-link" title="插入交叉引用 · 公式、图片、表格" aria-label="插入交叉引用"
          @mousedown.prevent @click="startLink"><Link2/><span>交叉引用</span></button>
      </div>
      <div class="output-actions">
        <CitationPicker v-model="style" :sources="sources" :fallback="fallback" :bst="layout.bst" />
        <TemplatePicker ref="layoutPicker" v-model="template" :native="native" :citation-name="styles[style].short" @preview="typeset"/>
        <button type="button" class="workbench-toggle" :aria-pressed="workbenchOpen" aria-label="版式工作台"
          :title="workbenchOpen ? '收起版式工作台' : '打开版式工作台，调整字体、字号、行距与页边距'" @click="workbenchOpen = !workbenchOpen">
          <SlidersHorizontal/><span>版式</span><i v-if="Object.keys(layoutOverrides).length">{{ Object.keys(layoutOverrides).length }}</i>
        </button>
        <button type="button" class="toggle-preview" :aria-pressed="showPreview" aria-label="实时预览"
          :title="showPreview ? '收起实时预览' : compactAi ? '收起 AI 助手并打开实时预览' : '打开实时预览'" @click="togglePreview"><PanelRight/><span>实时预览</span></button>
        <details ref="exportMenu" class="export-menu" @keydown.esc="closeMenu">
          <summary title="导出手稿" aria-label="导出手稿"><Download/><span>导出</span><ChevronDown/></summary>
          <div>
            <button v-if="native" type="button" @click="typeset()"><Eye/>预览并保存 PDF</button>
            <button type="button" @click="exportDraft('md')"><Download/>Markdown {{ hasFigures ? '含图片 (.zip)' : '(.md)' }}</button>
            <button type="button" @click="exportDraft('tex')"><Download/>LaTeX {{ hasFigures ? '含图片 (.zip)' : '(.tex)' }}</button>
          </div>
        </details>
      </div>
    </div>
    <aside v-if="exportError" role="alert" class="write-issue">{{ exportError }}<button title="关闭" @click="exportError = ''"><X/></button></aside>
    <aside v-if="brokenCount && !proof" class="write-issue" role="alert">
      <TriangleAlert/>{{ brokenCount }} 处交叉引用失效，请在导出前修复
      <button class="repair" @click="repairLink">定位并修复</button>
    </aside>
    <ProofView v-if="proof" :bytes="proof" @error="exportError = $event"/>
    <div v-show="!proof" ref="panels" class="panels" :class="{ paired: showPreview || aiOpen, solo: aiOpen && !showPreview, dragging }"
      :style="{ '--split': split + '%' }" :inert="compiling">
      <div class="editor-panel">
        <div class="draft-context">
          <span class="draft-info"><PenLine/><b :title="name">{{ sample ? '英文样稿' : name }}</b><span> · {{ count }} · {{ bibliography.length }} 篇引用</span></span>
          <button v-if="hasSelection" type="button" class="ask-selection" title="就选区提问  ⌘ / Ctrl L" @mousedown.prevent @click="emit('ask')">
            <Sparkles/>询问 AI
          </button>
          <button v-else-if="sample || canSample" type="button" :disabled="!!saveError || exporting" @click="emit('switchDraft')">
            <component :is="sample ? ArrowLeft : BookOpenText"/>{{ sample ? (lib.drafts.length ? '返回论文' : '新建论文') : '体验排版样稿' }}
          </button>
        </div>
        <div ref="desk" class="writing-desk" @scroll.passive="trackScroll" @drop.capture="dropImage">
          <article class="sheet" :class="{ conference: !showPreview && !aiOpen && layout.columns === 2, 'custom-layout': Object.keys(layoutOverrides).length > 0 }"
            :data-template="template" :style="layoutStyle"
            @focusin="trackField" @input="trackField" @select.capture="trackField" @keyup="trackField" @mouseup="trackField">
            <div class="draft-title" :data-mirror="title + ' '">
              <textarea v-model="title" data-ai-field="标题" aria-label="手稿标题" rows="1" placeholder="未命名手稿" @keydown.enter="onTitleEnter" />
            </div>
            <div class="byline">
              <label class="auto-field" :data-mirror="front.authors + ' '"><textarea v-model="front.authors" aria-label="作者" placeholder="作者姓名" rows="1" /></label>
              <label class="auto-field affiliation" :data-mirror="front.affiliation + ' '"><textarea v-model="front.affiliation" aria-label="作者单位" placeholder="单位 · 邮箱" rows="1" /></label>
            </div>
            <div class="paper-flow">
              <div class="paper-meta">
                <div>
                  <div class="lead"><strong>{{ chinese ? '摘要' : 'Abstract' }}</strong></div>
                  <label class="auto-field" :data-mirror="front.abstract + ' '"><textarea v-model="front.abstract" data-ai-field="摘要" aria-label="摘要" placeholder="输入摘要" rows="1"/></label>
                </div>
                <div>
                  <div class="lead"><strong>{{ chinese ? '关键词' : layout.bst === 'IEEEtran' ? 'Index Terms' : 'Keywords' }}</strong></div>
                  <label class="auto-field" :data-mirror="front.keywords + ' '"><textarea v-model="front.keywords" data-ai-field="关键词" aria-label="关键词" placeholder="输入关键词" rows="1"/></label>
                </div>
              </div>
              <EditorContent class="draft-body" :editor="editor" :class="{ empty: editor?.isEmpty, 'selected-text':hasSelection }" />
              <div v-if="bibliography.length" ref="references" class="bibliography" :class="{ 'author-date': styles[style].example === '作者年份' }">
                <h2>{{ chinese ? '参考文献' : 'References' }}</h2>
                <button v-for="item in bibliography" :key="item.id" type="button" :disabled="item.missing"
                  :title="item.missing ? '文献已移出资料库' : '打开文献'" @click="emit('open', item.id)">
                  <span v-for="(part,i) of item.parts" :key="i" :class="{italic: part.italic, bold: part.bold, superscript: part.superscript}">{{ part.text }}</span> <small v-if="item.missing">原文献已移出资料库</small>
                </button>
              </div>
            </div>
          </article>
          <button class="credits" @click="notices?.showModal()">{{ citationAttribution }}</button>
        </div>
      </div>
      <template v-if="showPreview">
        <div class="grip" role="separator" aria-label="调整编辑区宽度" tabindex="0" aria-orientation="vertical"
          :aria-valuenow="split" :aria-valuemin="36" :aria-valuemax="64" title="拖动调整宽度，双击重置"
          @pointerdown.prevent="startDrag" @pointermove="drag" @lostpointercapture="dragging = false"
          @dblclick="setSplit(47)" @keydown.left.prevent="setSplit(split - 2)" @keydown.right.prevent="setSplit(split + 2)"
          @keydown.home.prevent="setSplit(36)" @keydown.end.prevent="setSplit(64)"/>
        <LivePreview :draft="previewDraft" :sources="sources" :references="bibliography" :chinese="chinese"
          :targets="targets" :broken="!!brokenCount"
          :progress="progress" :paused="!!proof || compiling" :selection="previewSelection" @expand="typeset()"/>
      </template>
      <LayoutWorkbench v-if="!proof" :open="workbenchOpen" :template="template"
        :tokens="effectiveLayout(template, layoutOverrides)" :overrides="layoutOverrides"
        @update="updateLayout" @reset="resetLayout" @reset-all="resetAllLayout" @apply-preset="applyLayoutPreset"
        @close="workbenchOpen = false"/>
    </div>
    <div v-if="compiling" class="compile-mask" role="status"><LoaderCircle/> 正在本机排版…</div>    <div v-if="!proof" class="writing-status" :inert="compiling">
      <div class="section-list" aria-label="手稿大纲">
        <button v-for="heading in outline" :key="heading.pos" type="button" :data-level="heading.level"
          :title="heading.level === 1 ? '一级标题' : heading.level === 2 ? '二级标题' : heading.level === 3 ? '三级标题' : heading.level === 4 ? '四级标题' : heading.level === 5 ? '五级标题' : '六级标题'"
          @click="goTo(heading.pos)">{{ heading.text }}</button>
        <button v-if="bibliography.length" type="button" @click="references?.scrollIntoView({ behavior: 'smooth' })">参考文献</button>
      </div>
      <span class="layout-note">{{ layout.bst ? '投稿 PDF 按模板编号' : 'PDF 沿用当前引用样式' }}</span>
      <span class="save-state" role="status" :class="{ error: saveError, pending: dirty && !saveError }">
        <LoaderCircle v-if="dirty && !saveError" class="saving"/><Check v-else-if="!saveError" />
        {{ saveError || (dirty ? '保存中…' : sample ? '样稿单独保存' : '已保存到本机') }}
      </span>
    </div>
    <ContextMenu ref="objectMenu" label="公式与图表操作"/>
    <CrossReferencePicker v-if="linking" :targets="[...targets.values()]" :current="linking.current"
      @cancel="linking = undefined" @choose="applyLink" @locate="locateTarget(linking.current!)"
      @remove="deleteElement(linking.at)"/>
    <ElementDialog v-if="editing" :kind="editing.kind" :item="editing.item" :file="editing.file" :existing="editing.existing"
      @apply="applyElement" @cancel="editing = undefined" @remove="deleteElement(editing.at)"/>
    <dialog ref="notices" class="source-picker credits-dialog" aria-label="引用处理器及许可" @click.self="notices?.close()">
      <div class="picker-head"><strong>引用处理器及许可</strong><button title="关闭" @click="notices?.close()"><X/></button></div>
      <pre>{{ citationNotices }}</pre>
    </dialog>

    <dialog ref="picker" class="source-picker" aria-label="插入引用" @click.self="picker?.close()">
      <div>
        <div class="picker-head">
          <strong>插入引用</strong>
          <button type="button" title="关闭" @click="picker?.close()"><X /></button>
        </div>
        <label class="source-query">
          <Search />
          <input ref="search" v-model="query" type="search" placeholder="题名、作者、标签、DOI 或 PMID" aria-label="查找文献"
            @keydown.enter.prevent="!$event.isComposing && matches[0] && insert(matches[0])" />
        </label>
        <div class="source-results">
          <button v-for="item in matches" :key="item.id" type="button" @click="insert(item)">
            <FileText />
            <span>
              <strong>{{ item.title || item.name }}</strong>
              <small>{{ [item.author, item.year, item.project].filter(Boolean).join(' · ') }}</small>
            </span>
            <Plus />
          </button>
          <p v-if="!matches.length">{{ items.length ? '没有匹配的文献，试试其他关键词' : '请先向文献库导入文献' }}</p>
        </div>
      </div>
    </dialog>
  </section>
</template>

<style scoped>
.manuscript {
  --ink: #191918;
  --accent: #c2ee32;
  --edge: #393c3e;
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  width: 100%;
  height: 100%;
  color: #f4f4f4;
  background: #17191a;
  overflow: hidden;
  container-type: inline-size;
  font-size: 14px;
}
.manuscript *, .manuscript *::after { box-sizing: border-box; }
.manuscript button {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  justify-content: center;
  text-align: left;
  font: inherit;
  color: inherit;
  border: 0;
  border-radius: 4px;
  background: none;
  cursor: pointer;
  white-space: nowrap;
}
.manuscript button:disabled { opacity: .42; cursor: default; }
.manuscript button:hover:enabled { background: #ffffff11; }
.manuscript button[aria-pressed=true] { background: #c2ee321c; color: var(--accent); }
.writing-tools button.workbench-toggle { font-size: 13px; background: #232627; border: 1px solid #3d4143; }
.writing-tools button.workbench-toggle[aria-pressed=true] { background: #c2ee3215; border-color: #c2ee3245; color: var(--accent); }
.workbench-toggle i { font-style: normal; font-size: 11px; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; background: var(--accent); color: #1c220e; display: inline-flex; align-items: center; justify-content: center; }
/* Layout tokens set from the workbench drive the editor sheet. */
.sheet.custom-layout { font-family: var(--pm-body-font, "Times New Roman", "Songti SC", "STSong", "SimSun", serif); font-size: var(--pm-body-size, 16px); line-height: var(--pm-body-lh, 1.95); }
.sheet.custom-layout .draft-title textarea, .sheet.custom-layout .draft-title::after {
  font-size: var(--pm-title-size, clamp(23px, 3.5cqw, 32px)); font-weight: var(--pm-title-weight, 700); font-style: var(--pm-title-style, normal); text-align: var(--pm-title-align, left); margin-bottom: var(--pm-title-mb, 12px);
}
.sheet.custom-layout .byline { font-size: var(--pm-author-size, 1.08em); text-align: var(--pm-author-align, left); font-style: var(--pm-author-style, normal); margin-bottom: var(--pm-author-mb, 18px); }
.sheet.custom-layout .preface, .sheet.custom-layout .paper-meta { font-size: var(--pm-abstract-size, .96em); line-height: var(--pm-abstract-lh, 1.5); margin-bottom: var(--pm-abstract-mb, 18px); }
.sheet.custom-layout .draft-body :deep(.tiptap p) { margin: var(--pm-para-gap, .55em) 0; text-align: var(--pm-body-align, justify); text-indent: var(--pm-first-indent, 0); }
.sheet.custom-layout .bibliography { font-size: var(--pm-ref-size, 15px); line-height: var(--pm-ref-lh, 1.55); }
.sheet.custom-layout :deep(.article-figure figcaption), .sheet.custom-layout :deep(.article-table figcaption) { font-size: var(--pm-caption-size, .9em); }
.sheet.custom-layout :deep(.paper-table) { font-size: var(--pm-table-size, .9em); }
.sheet.custom-layout .draft-body :deep(.tiptap h1) { font-size: var(--pm-h1-size, 1.5em); font-weight: var(--pm-h1-weight, 700); font-style: var(--pm-h1-style, normal); margin: var(--pm-h1-mt, 1.1em) 0 var(--pm-h1-mb, .35em); text-align: var(--pm-h1-align, left); }
.sheet.custom-layout .draft-body :deep(.tiptap h2) { font-size: var(--pm-h2-size, 1.27em); font-weight: var(--pm-h2-weight, 700); font-style: var(--pm-h2-style, normal); margin: var(--pm-h2-mt, 1.25em) 0 var(--pm-h2-mb, .35em); text-align: var(--pm-h2-align, left); }
.sheet.custom-layout .draft-body :deep(.tiptap h3) { font-size: var(--pm-h3-size, 1.12em); font-weight: var(--pm-h3-weight, 700); font-style: var(--pm-h3-style, normal); margin: var(--pm-h3-mt, 1.1em) 0 var(--pm-h3-mb, .35em); text-align: var(--pm-h3-align, left); }
.sheet.custom-layout .draft-body :deep(.tiptap h4) { font-size: var(--pm-h4-size, 1em); font-weight: var(--pm-h4-weight, 700); font-style: var(--pm-h4-style, normal); margin: var(--pm-h4-mt, 1.1em) 0 var(--pm-h4-mb, .35em); text-align: var(--pm-h4-align, left); }
.sheet.custom-layout .draft-body :deep(.tiptap h5) { font-size: var(--pm-h5-size, .95em); font-weight: var(--pm-h5-weight, 700); font-style: var(--pm-h5-style, normal); margin: var(--pm-h5-mt, 1.1em) 0 var(--pm-h5-mb, .35em); text-align: var(--pm-h5-align, left); }
.sheet.custom-layout .draft-body :deep(.tiptap h6) { font-size: var(--pm-h6-size, .9em); font-weight: var(--pm-h6-weight, 700); font-style: var(--pm-h6-style, normal); margin: var(--pm-h6-mt, 1.1em) 0 var(--pm-h6-mb, .35em); text-align: var(--pm-h6-align, left); }
.sheet.custom-layout { padding-top: var(--pm-page-mt, clamp(40px, 5cqw, 64px)); padding-bottom: var(--pm-page-mb, clamp(48px, 8cqw, 108px)); padding-left: var(--pm-page-ml, clamp(36px, 7cqw, 90px)); padding-right: var(--pm-page-mr, clamp(36px, 7cqw, 90px)); }
.manuscript button:focus-visible { outline: 1px solid var(--accent); }
.manuscript svg { flex-shrink: 0; width: 17px; height: 17px; stroke-width: 1.7; }
.writing-tools, .format-actions, .writing-status, .section-list, .save-state {
  display: flex;
  align-items: center;
}
.writing-tools, .writing-status {
  flex: none;
  justify-content: space-between;
  padding: 0 18px;
  background: #141617;
}
.writing-tools { min-height: 50px; border-bottom: 1px solid var(--edge); flex-wrap: wrap; gap: 6px; padding-block: 7px; }
.format-actions { gap: 3px; }
.format-actions i { border-left: 1px solid #484b4c; height: 18px; margin: 0 9px; }
.writing-tools button { padding: 0 8px; height: 32px; }

.writing-status {
  min-height: 40px;
  border-top: 1px solid var(--edge);
  gap: 12px;
  color: #ced0d1;
  font-size: 12px;
}
.section-list { flex: 1; min-width: 0; overflow-x: auto; gap: 4px; scrollbar-width: thin; }
.section-list button {
  display: block;
  padding: 5px 9px;
  max-width: 168px;
  flex: none;
  text-overflow: ellipsis;
  overflow: hidden;
}
.section-list button[data-level="1"] { font-weight: 700; }
.section-list button[data-level="2"] { font-weight: 600; }
.section-list button[data-level="3"] { padding-left: 18px; }
.section-list button[data-level="4"] { padding-left: 27px; }
.section-list button[data-level="5"] { padding-left: 36px; }
.section-list button[data-level="6"] { padding-left: 45px; font-style: italic; }
.save-state { gap: 5px; white-space: nowrap; }
.save-state svg { width: 15px; color: var(--accent); }
.save-state.error { color: #ffb18d; }
.save-state.pending { color: #b9c2c4; }
.save-state.pending svg { color: #9da1a2; animation: turning 1s linear infinite; }

.writing-desk {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 clamp(14px, 4cqw, 54px) 12px;
  scrollbar-width: thin;
  scrollbar-color: #535657 transparent;
}
.sheet {
  user-select: text;
  -webkit-user-select: text;
  margin: 0 auto;
  width: min(100%, 910px);
  min-height: calc(100% - 34px);
  padding: clamp(40px, 5cqw, 64px) clamp(36px, 7cqw, 90px) clamp(48px, 8cqw, 108px);
  color: var(--ink);
  background: #fffefa;
  box-shadow: 0 3px 13px #0004;
  font: 16px/1.95 "Times New Roman", "Songti SC", "STSong", "SimSun", serif;
  color-scheme: light;
}
.draft-title, .auto-field { display: grid; min-width: 0; }
.auto-field textarea, .auto-field::after, .draft-title textarea, .draft-title::after {
  grid-area: 1/1;
  min-width: 0;
  width: 100%;
  height: 100%;
  padding: 0;
  border: 0;
  margin: 0;
  resize: none;
  background: transparent;
  color: #111;
  outline: 0;
  overflow: hidden;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: bold clamp(23px, 3.5cqw, 32px)/1.42 "Times New Roman", "Songti SC", "STSong", "SimSun", serif;
  letter-spacing: .02em;
}
.auto-field::after, .draft-title::after { content: attr(data-mirror); visibility: hidden; }
.draft-body :deep(.tiptap) { outline: none; min-height: 15em; caret-color: #262726; user-select: text; -webkit-user-select: text; }
.draft-body :deep(.tiptap p) { margin: .55em 0; text-align: justify; }
.draft-body :deep(.tiptap h2), .bibliography h2 {
  font: 700 1.27em/1.5 "Times New Roman", "Songti SC", "STSong", "SimSun", serif;
  margin: 1.25em 0 .35em;
  scroll-margin-top: 26px;
}
.draft-body :deep(.tiptap h1), .draft-body :deep(.tiptap h3),
.draft-body :deep(.tiptap h4), .draft-body :deep(.tiptap h5),
.draft-body :deep(.tiptap h6) {
  font-family: "Times New Roman", "Songti SC", "STSong", "SimSun", serif;
  margin: 1.1em 0 .35em;
  line-height: 1.45;
  scroll-margin-top: 26px;
}
.draft-body :deep(.tiptap h1) { font-size: 1.5em; font-weight: 700; }
.draft-body :deep(.tiptap h3) { font-size: 1.12em; font-weight: 700; }
.draft-body :deep(.tiptap h4) { font-size: 1em; font-weight: 700; }
.draft-body :deep(.tiptap h5) { font-size: .95em; font-weight: 700; }
.draft-body :deep(.tiptap h6) { font-size: .9em; font-weight: 700; font-style: italic; }
.draft-body :deep(.source-link) {
  appearance: none;
  font: 600 .88em/1.15 "Times New Roman", "Songti SC", "SimSun", serif;
  margin: 0 .12em;
  padding: 1px 3px;
  color: #263107;
  border: 0;
  border-radius: 2px;
  background: #e9f5b2;
  vertical-align: .12em;
  cursor: pointer;
  user-select: text;
  -webkit-user-select: text;
}
.draft-body :deep(.source-link:hover), .draft-body :deep(.source-link.ProseMirror-selectednode) { background: var(--accent); }
.draft-body :deep(.source-link:disabled) { color: #713614; background: #ffe3ce; }
/* Paper selection and highlight styles are deliberately unscoped in
   style.css so they also reach ProseMirror's dynamically rendered nodes. */
.bibliography { font-size: 15px; margin-top: 26px; padding-top: 17px; border-top: 1px solid #b1b3ab; }
.bibliography h2 { margin-top: 0; }
.bibliography button {
  display: block;
  padding: 4px 0;
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.55;
}
.bibliography button:hover:enabled { background: transparent; text-decoration: underline; text-decoration-color: #80952a; }
.bibliography small { color: #993b0f; }
.source-picker {
  width: min(525px, 90vw);
  padding: 0;
  background: #202324;
  border: 1px solid #484b4d;
  border-radius: 9px;
  color: #eee;
  box-shadow: 0 20px 80px #0006;
  margin: auto;
  font-size: 14px;
}
.source-picker::backdrop { background: #0007; }
.picker-head, .source-query { display: flex; align-items: center; }
.picker-head { justify-content: space-between; padding: 14px 16px 12px 21px; font-size: 16px; }
.picker-head button { width: 30px; height: 30px; }
.source-query {
  margin: 0 18px 14px;
  background: #131516;
  padding: 10px;
  color: #bbb;
  border: 1px solid #3d4043;
  border-radius: 5px;
  gap: 9px;
}
.source-query:focus-within { border-color: var(--accent); }
.source-query input { color: #fff; padding: 0; width: 100%; font: inherit; border: 0; outline: 0; background: transparent; }
.source-results { max-height: 44vh; overflow-y: auto; padding: 0 8px 10px; }
.source-results button { width: 100%; justify-content: start; gap: 12px; padding: 12px; }
.source-results button:hover { color: var(--accent); }
.source-results span { min-width: 0; flex: 1; }
.source-results strong, .source-results small { display: block; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
.source-results small { margin-top: 5px; color: #abb0b2; }
.source-results p { text-align: center; margin: 22px; color: #bbb; }
@container (max-width: 680px) {
  .writing-tools, .writing-status { padding: 0 8px; }
  .format-actions i { margin: 0 2px; }
  .format-actions { gap: 0; }
  .sheet { padding: 20px 6cqw 36px; }
}

.output-actions, .draft-context, .export-menu summary, .write-issue {
  display: flex;
  align-items: center;
  gap: 8px;
}
.output-actions { margin-left: auto; }
.writing-tools .primary-action { background: var(--accent); color: #1d2113; font-weight: 600; padding: 0 13px; }
.writing-tools .primary-action:hover:enabled { background: #d1fb46; }
.proof-tools span { font-size: 13px; color: #c6c8cc; }
.export-menu { position: relative; z-index: 4; }
.export-menu summary { cursor: pointer; list-style: none; border-radius: 5px; padding: 6px 8px; }
.export-menu summary::-webkit-details-marker { display: none; }
.export-menu summary:hover, .export-menu[open] summary { background: #ffffff12; }
.export-menu summary svg:last-child { width: 13px; }
.export-menu div { position: absolute; top: 37px; right: 0; background: #232628; padding: 6px; border: 1px solid #484b4d; box-shadow: 0 12px 36px #0006; border-radius: 8px; }
.export-menu button { justify-content: start; width: 100%; padding: 0 12px; }
.heading-menu { position: relative; z-index: 4; }
.heading-menu summary { cursor: pointer; list-style: none; border-radius: 5px; padding: 4px 6px; display: inline-flex; align-items: center; gap: 4px; height: 32px; font: inherit; color: inherit; }
.heading-menu summary::-webkit-details-marker { display: none; }
.heading-menu summary:hover, .heading-menu[open] summary { background: #ffffff12; }
.heading-menu summary svg:first-child { width: 17px; height: 17px; stroke-width: 1.7; }
.heading-menu summary svg:last-child { width: 13px; height: 13px; }
.heading-menu summary span { font-size: 12px; }
.heading-menu > div { position: absolute; top: 37px; left: 0; min-width: 186px; background: #232628; padding: 6px; border: 1px solid #484b4d; box-shadow: 0 12px 36px #0006; border-radius: 8px; display: grid; gap: 2px; }
.heading-menu button { justify-content: start; width: 100%; padding: 7px 10px; height: auto; }
.heading-menu button small { color: #9da1a2; font-size: 11px; margin-left: auto; }
.heading-menu button[aria-pressed=true] { color: var(--accent); }
.heading-menu button.heading-0 span { font-weight: 400; }
.heading-menu button.heading-1 span { font-size: 18px; font-weight: 700; }
.heading-menu button.heading-2 span { font-size: 16px; font-weight: 700; }
.heading-menu button.heading-3 span { font-size: 15px; font-weight: 700; }
.heading-menu button.heading-4 span { font-size: 14px; font-weight: 700; }
.heading-menu button.heading-5 span { font-size: 13px; font-weight: 700; }
.heading-menu button.heading-6 span { font-size: 12px; font-weight: 700; font-style: italic; }
.heading-menu button svg { width: 14px; height: 14px; color: var(--accent); }
.write-issue { justify-content: space-between; font-size: 13px; color: #ffe5ce; padding: 8px 18px; background: #482e24; }
.draft-context { width: min(92%, 910px); flex: none; align-self: center; min-height: 42px; justify-content: space-between; color: #b1b5b6; font-size: 12px; }
.draft-info { min-width:0; white-space:nowrap; display:flex; align-items:center; gap:5px; }
.draft-context b { min-width:0; max-width:min(24cqw,220px); display:inline-block; vertical-align:bottom; overflow:hidden; text-overflow:ellipsis; font-weight: 500; color: #e2e4e4; }
.draft-context button { color: var(--accent); padding: 5px 8px; margin-right: -6px; }
.draft-context svg { width: 15px; }
.byline { margin: 12px 0 24px; font-size: 1.08em; }
.byline .affiliation { font-size: .91em; font-style: italic; }
.auto-field textarea, .auto-field::after { font: inherit; text-align: inherit; letter-spacing: inherit; }
.auto-field textarea:focus { background: #f4f8e9; }
.paper-meta { margin: 0 0 1.2em; font-size: .96em; break-inside: avoid; }
.paper-meta .lead { margin: .65em 0 .15em; }
.paper-meta > div:first-child .lead { margin-top: 0; }
.paper-meta .lead strong { font-style: italic; }
.draft-body.empty :deep(.tiptap p:first-child:empty::before),
.draft-body.empty :deep(.tiptap p:first-child:has(> br:only-child)::before) {
  content: "在这里撰写正文…"; color: #888a85; float:left; height:0; pointer-events:none;
}
.draft-body :deep(.tiptap) { overflow-wrap: anywhere; }
.draft-body :deep(.source-link.superscript), .conference .draft-body :deep(.source-link.superscript), .bibliography .superscript {
  font-size: .78em; vertical-align: super; line-height: 1;
}
.bibliography .bold { font-weight: 700; }
.bibliography .italic { font-style: italic; }
.bibliography button { width: 100%; text-indent: -1.7em; padding-left: 1.7em; break-inside: avoid; }
.bibliography.author-date button { text-indent: -2em; padding-left: 2em; }
.conference {
  padding: clamp(32px, 4.5cqw, 56px) clamp(25px, 5cqw, 64px) 64px;
  font-size: clamp(14px,1.45cqw,16px);
  line-height: 1.53;
}
.conference .draft-title textarea, .conference .draft-title::after {
  text-align: center; font-weight: 500; letter-spacing: normal; font-size: clamp(23px,2.68cqw,30px);
}
.conference .byline { text-align: center; margin: 14px 0 26px; }
/* WebKit keeps an editable root together if its parent owns the columns. */
.conference .paper-flow { --column-gap: clamp(20px, 3cqw, 32px); counter-reset: section; }
.conference .draft-body :deep(.tiptap), .conference .bibliography {
  column-count: 2;
  column-gap: var(--column-gap);
  column-fill: balance;
}
.conference .paper-meta {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  gap: var(--column-gap);
  margin-bottom: 1.7em;
  font-size: .93em;
  line-height: 1.5;
}
.conference .paper-meta .lead { margin: 0 0 .15em; }
.conference .draft-body :deep(.tiptap) { min-height: 0; }
.conference .draft-body.empty :deep(.tiptap) { min-height: 8em; }
.conference .draft-body :deep(.tiptap p) { margin: 0; text-indent: 1.5em; orphans: 2; widows: 2; }
.conference .draft-body :deep(.tiptap h2), .conference .bibliography h2 {
  font-size: 1.04em; font-weight: 500; text-align: center; font-variant: small-caps;
  margin: 1.05em 0 .45em; break-after: avoid;
}
.conference .draft-body :deep(.tiptap h2::before) { counter-increment: section; content: counter(section, upper-roman) ". "; }
.conference .bibliography { border: 0; padding: 0; font-size: .88em; margin-top: 1.2em; }
.conference .draft-body :deep(.tiptap h2:first-child) { margin-top: 0; }
.conference .bibliography h2 { font-size: 1.2em; column-span: all; }
.conference .bibliography button { line-height: 1.35; padding-block: 3px; }
.conference .draft-body :deep(.source-link) { white-space: normal; text-indent: 0; display: inline; }
.manuscript .credits { margin: 10px auto 0; display: block; font-size: 11px; color: #acafb2; padding: 3px; white-space: normal; }
.credits-dialog pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; padding: 15px 20px; font: 13px/1.6 system-ui; max-height: 60vh; overflow: auto; }
.compile-mask { position: absolute; inset: 0; background: #151719d6; display: flex; align-items: center; justify-content: center; gap: 10px; z-index: 6; }
.compile-mask svg { color: var(--accent); animation: turning 1s linear infinite; }
@keyframes turning { to { transform: rotate(360deg) } }
@container (max-width: 900px) {
  .writing-tools { padding-inline: 10px; }
  .format-actions i { margin: 0 3px; }
  .format-actions button { padding-inline: 6px; }
  .output-actions { gap: 4px; }
  .export-menu summary span { display: none; }
  .layout-note { font-size: 11px; }
}
@container (max-width: 780px) {
  .cite-action span { display: none; }
  .writing-tools { justify-content: center; }
  .output-actions { margin: 0 auto; }
  .draft-context { width: 94%; }
  .writing-desk { padding-inline: 3cqw; }
  .layout-note { display: none; }
}
@container (max-width: 620px) {
  .layout-note { display:none; }
  .proof-tools { justify-content:space-between; }
}
</style>
<style scoped src="./paper-layouts.css"></style>

<style scoped>
.panels { flex: 1; display: flex; min-height: 0; position: relative; }
.editor-panel { min-width: 0; flex: 1; display: flex; flex-direction: column; container-type: inline-size; }
.paired .editor-panel { flex: 0 0 calc(var(--split) - 4px); }
.paired.solo .editor-panel { flex:1 }
.with-assistant .draft-body.selected-text :deep(.tiptap:not(.ProseMirror-focused) .pm-writing-selection) {
  background:#e1efb7; color:#171918;
}
.paired .live-preview { flex: 1; }
.paired .draft-context { width: 100%; padding: 0 16px; }
.paired .draft-context b { max-width: 48cqw; }
.layout-note { color: #9da1a2; font-size: 11px; }
.grip { flex: 0 0 8px; cursor: col-resize; position: relative; touch-action: none; background: #151719; }
.grip::before { content: ""; position: absolute; width: 2px; top: calc(50% - 18px); height: 36px; left: 3px; border-radius: 2px; background: #575a5c; }
.grip:hover::before, .dragging .grip::before, .grip:focus-visible::before { background: var(--accent); }
.grip:focus-visible { outline: 1px solid #c2ee3277; }
.dragging { cursor: col-resize; }
.dragging :is(.editor-panel,.live-preview) { pointer-events: none; user-select: none; -webkit-user-select: none; }
.writing-tools button.toggle-preview { font-size: 13px; background: #232627; border: 1px solid #3d4143; }
.writing-tools button.toggle-preview[aria-pressed=true] { background: #c2ee3215; border-color: #c2ee3245; color: var(--accent); }
.paired .writing-desk { padding: 0; background: #fffefa; }
.paired .sheet[data-template] {
  max-width: 740px; min-height: 100%; box-shadow: none; padding: clamp(23px,6cqw,42px) clamp(21px,7cqw,56px) 48px;
  font-size: clamp(15px,3.45cqw,17px); line-height: 1.58; text-align: left;
}
.paired .sheet[data-template] .draft-title, .paired .sheet[data-template] .draft-title textarea,
.paired .sheet[data-template] .draft-title::after {
  font: 700 clamp(21px,5.5cqw,28px)/1.22 "Times New Roman","Songti SC","SimSun",serif;
  letter-spacing: -.012em; text-align: left; text-wrap: balance;
}
.paired .sheet[data-template] .byline { margin: 1em 0 1.35em; font-size: 1em; text-align: left; line-height: 1.45; }
.paired .sheet[data-template] .affiliation { font-size: .92em; font-style: italic; }
.paired .sheet[data-template] .affiliation textarea { color: #595b56; }
.paired .sheet[data-template] .paper-meta { border: 0; padding: 0; margin: 1em 0 1.3em; font-size: .98em; font-weight: 400; }
.paired .sheet[data-template] .paper-meta .lead strong { font-style: normal; text-transform: none; }
.paired .sheet[data-template] .draft-body :deep(.tiptap h2::before) { content: none; }
.paired .sheet[data-template] .draft-body :deep(.tiptap h2), .paired .sheet[data-template] .bibliography h2 {
  font-size: 1.19em; text-transform: none; text-align: left; font-weight: 700; line-height: 1.35;
}
.paired .sheet[data-template] .draft-body :deep(.tiptap p) { text-align: left; margin: .7em 0; text-indent: 0; }
/* The paired editor pane is narrower; keep user tokens in force there too. */
.paired .sheet.custom-layout { font-size: var(--pm-body-size, clamp(15px, 3.45cqw, 17px)); line-height: var(--pm-body-lh, 1.58); }
.paired .sheet.custom-layout .draft-title, .paired .sheet.custom-layout .draft-title textarea, .paired .sheet.custom-layout .draft-title::after {
  font-size: var(--pm-title-size, clamp(21px, 5.5cqw, 28px)); font-weight: var(--pm-title-weight, 700);
  font-style: var(--pm-title-style, normal); text-align: var(--pm-title-align, left);
}
.paired .sheet.custom-layout .byline { text-align: var(--pm-author-align, left); font-size: var(--pm-author-size, 1em); }
.paired .sheet.custom-layout .paper-meta { font-size: var(--pm-abstract-size, .98em); line-height: var(--pm-abstract-lh, 1.5); }
.paired .sheet.custom-layout .draft-body :deep(.tiptap p) { margin: var(--pm-para-gap, .7em) 0; text-align: var(--pm-body-align, left); text-indent: var(--pm-first-indent, 0); }
.paired .sheet.custom-layout .draft-body :deep(.tiptap h2) { font-size: var(--pm-h2-size, 1.19em); font-weight: var(--pm-h2-weight, 700); font-style: var(--pm-h2-style, normal); text-align: var(--pm-h2-align, left); }
.paired .sheet.custom-layout .draft-body :deep(.tiptap h3) { font-size: var(--pm-h3-size, 1.12em); font-weight: var(--pm-h3-weight, 700); font-style: var(--pm-h3-style, normal); text-align: var(--pm-h3-align, left); }
.paired .sheet.custom-layout .bibliography { font-size: var(--pm-ref-size, 15px); line-height: var(--pm-ref-lh, 1.55); }
.paired .sheet[data-template] .draft-body :deep(.source-link) { white-space: normal; display: inline; }
.paired .credits { color: #737773; padding: 10px; }
@container (width < 870px) {
  .toggle-preview span { display: none; }
  .writing-tools .output-actions :deep(.template-trigger),
  .writing-tools .output-actions :deep(.style-trigger) { width: 136px; }
}
@container (width < 710px) {
  .writing-tools .output-actions :deep(.template-trigger),
  .writing-tools .output-actions :deep(.style-trigger) { width: 110px; }
  .writing-tools { gap: 2px; padding-inline: 6px; }
  .writing-tools .format-actions button { padding-inline: 4px; }
}
@container (width < 365px) {
  .paired .draft-info > span, .paired .draft-context button svg { display: none; }
  .paired .draft-context { padding-inline: 10px; }
}
</style>

<style scoped>
.draft-body :deep(.cross-link) {
  display: inline; font: inherit; cursor: pointer; color: #185451; background: #def2ec;
  white-space: nowrap; padding: 0 .18em; border-radius: 3px; line-height: 1.2; vertical-align: baseline;
  user-select: text; -webkit-user-select: text;
}
.draft-body :deep(.cross-link:is(:hover,:focus-visible,.ProseMirror-selectednode)) { outline: 1px solid #368d81; }
.draft-body :deep(.cross-link.missing) { background: #ffe1d1; color: #a52e0c; }
.write-issue:has(.repair) { justify-content: start; }
.write-issue button.repair { margin-left: auto; text-decoration: underline; text-underline-offset: 3px; }
.writing-tools :is(.insert-element,.cite-action,.insert-link) { font-size: 13px; gap: 5px; }
@container (width < 1150px) {
  .writing-tools { padding-inline: 10px; }
  .writing-tools .format-actions i { margin-inline: 4px; }
  .writing-tools .format-actions button { padding-inline: 6px; }
  .export-menu summary span { display: none; }
}
@container (width < 1070px) {
  .writing-tools .output-actions :deep(.template-trigger), .writing-tools .output-actions :deep(.style-trigger) { width: 132px; }
  .writing-tools .format-actions { gap: 1px; }
}
@container (width < 1000px) {
  .writing-tools .insert-element span, .writing-tools .cite-action span { display: none; }
}
@container (width < 876px) {
  .writing-tools .format-actions { gap: 1px; }
  .writing-tools .format-actions button { padding-inline: 4px; }
  .writing-tools .output-actions { margin: 0 0 0 auto; }
  .writing-tools .output-actions :deep(.template-trigger), .writing-tools .output-actions :deep(.style-trigger) { width: 110px; }
}
@container (width < 710px) {
  .writing-tools .insert-link span { display: none; }
  .writing-tools .output-actions :deep(.template-trigger), .writing-tools .output-actions :deep(.style-trigger) { width: 94px; }
  .writing-tools .format-actions i { margin-inline: 2px; }
}
@container (width < 640px) {
  .writing-tools { gap: 5px; padding-inline: 7px; }
  .writing-tools .format-actions { gap: 0; }
  .writing-tools .format-actions button { padding-inline: 3px; width: 23px; }
  .writing-tools .output-actions { gap: 3px; }
  .writing-tools .output-actions :deep(.style-trigger) { width: 78px; }
  .writing-tools .output-actions :deep(.template-trigger) { width: 87px; }
  .writing-tools .export-menu summary { padding-inline: 5px; }
  .writing-tools .export-menu summary svg:last-child { display: none; }
}
</style>
