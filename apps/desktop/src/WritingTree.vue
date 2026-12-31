<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, shallowRef, watch } from 'vue'
import type { WriteRequest } from './assistantWriting'
import {
  BookOpenText, Check, ChevronDown, ChevronRight, Copy, Ellipsis, FilePenLine, Folder,
  FolderInput, FolderPlus, PencilLine, Plus, Quote, RotateCcw, Search, Star, Trash2, Upload, X,
} from 'lucide-vue-next'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import { sampleId, useLibrary } from './library'
import { blankDraft, hasExample, type Template } from './paper'
import type { DraftInfo } from './drafts'
import type { Style } from './citations'
import type { Entry } from './types'

const NewPaper = defineAsyncComponent(() => import('./NewPaper.vue'))
const props = defineProps<{ query: string; papers: DraftInfo[] }>()
const emit = defineEmits<{
  reveal: []
  addFolder: []
  importFiles: [folder: string]
  editRecord: [item: Entry]
  showFolder: [folder: string]
  write: [id: string, request: WriteRequest]
}>()
const lib = useLibrary()
const expanded = ref(true)
const trashOpen = ref(false)
const folded = ref(new Set<string>())
const hasSample = computed(() => hasExample(lib.references))
const groups = computed(() => {
  const result = new Map<string, DraftInfo[]>()
  for (const paper of props.papers) {
    const items = result.get(paper.project) || []
    items.push(paper)
    result.set(paper.project, items)
  }
  // A newly created folder is available for writing before it has its first paper.
  if (!props.query) {
    for (const folder of lib.folders) if (!result.has(folder)) result.set(folder, [])
  }
  // Ungrouped papers appear above folders, so they cannot be mistaken for children of the last folder.
  return [...result].sort(([a],[b]) => Number(b === '未分类') - Number(a === '未分类'))
})
function toggle(project: string) {
  if (!folded.value.delete(project)) folded.value.add(project)
}
const selected = ref<DraftInfo>()
const menu = ref<InstanceType<typeof ContextMenu>>()
const panel = ref<HTMLDialogElement>()
const mode = ref<'rename'|'move'|'trash'|'cite'|'write'>('rename')
const reply = shallowRef<WriteRequest>()
const nameField = ref<HTMLInputElement>()
const name = ref('')
const project = ref('')
const error = ref('')
const creating = ref(false)
const initialProject = ref('')
const citation = ref('')
const work = computed(() => lib.items.find(item => item.id === citation.value))
const suggested = computed(() => {
  const base = '未命名论文'
  const used = new Set(lib.drafts.map(item => item.name))
  let candidate = base
  for (let i = 2; used.has(candidate); i++) candidate = base + ' ' + i
  return candidate
})
const destinations = computed(() => {
  const term = name.value.trim().toLowerCase()
  const list = lib.drafts.filter(d => (d.name + ' ' + d.project).toLowerCase().includes(term))
  const last = list.findIndex(d => d.id === lib.lastDraft)
  if (last > 0) list.unshift(...list.splice(last, 1))
  return list
})
function showError(e: unknown) {
  return e instanceof Error ? e.message : '未能保存，请检查存储空间'
}
function newPaper(source = '', folder?: string, request?: WriteRequest) {
  panel.value?.close()
  reply.value = request
  error.value = ''
  citation.value = source
  initialProject.value = folder || work.value?.project || lib.activeDraft?.project || '未分类'
  creating.value = true
}
function reveal(folder: string) {
  expanded.value = true
  folded.value.delete(folder)
  emit('reveal')
  nextTick(() => document.querySelector('.paper-row.selected')?.scrollIntoView({block:'nearest'}))
}
watch(() => lib.activeDraft?.id, id => {
  if (id && lib.activeDraft) reveal(lib.activeDraft.project)
})
function open(id: string) {
  if (reply.value) emit('write',id,reply.value)
  else if (citation.value) lib.cite(citation.value, id)
  else lib.open(id)
  reply.value = undefined
  citation.value = ''
  panel.value?.close()
}
function create(input: { name: string; project: string; template: Template; style: Style }) {
  try {
    const draft = { ...blankDraft(), title: input.name, template: input.template, style: input.style }
    const paper = lib.addDraft(input.name, input.project, draft)
    creating.value = false
    open(paper.id)
  } catch (e) { error.value = showError(e) }
}
type MenuEvent = MouseEvent | KeyboardEvent
function showTreeMenu(event: MenuEvent, folder?: string, item?: Entry, tabId?:string) {
  const actions: MenuItem[] = []
  if (item) {
    actions.push({ label: '打开', icon: BookOpenText, run: () => lib.open(tabId || item.id) })
    if (lib.drafts.length) actions.push({ label: '引用到论文', icon: Quote, run: () => cite(item.id) })
    actions.push(
      { label: '新建论文并引用', icon: FilePenLine, run: () => newPaper(item.id, item.project) },
      { label: '编辑题录', icon: PencilLine, divider: true, run: () => emit('editRecord', item) },
      { label: item.star ? '移除星标' : '添加星标', icon: Star, run: () => lib.toggleStar(item) },
    )
    if (folder && folder!=='未分类') actions.push({ label:'从此文件夹移出', icon:FolderInput, divider:true, run:()=>lib.removeFromFolder([item],folder).catch(()=>lib.notify('移出失败')) })
  } else {
    if (folder) actions.push({ label:'在文献库中查看', icon:BookOpenText, run:()=>emit('showFolder',folder) })
    actions.push({ label: '新建论文', icon: FilePenLine, run: () => newPaper('', folder) })
    if (!folder) actions.push({ label: '新建文件夹', icon: FolderPlus, run: () => emit('addFolder') })
    actions.push({ label: '导入文献', icon: Upload, run: () => emit('importFiles', folder || '未分类') })
  }
  menu.value?.open(event, actions)
}
function showMenu(event: MenuEvent, paper: DraftInfo) {
  if (paper.deleted) {
    menu.value?.open(event, [{ label: '恢复论文', icon: RotateCcw, run: () => restore(paper.id) }])
    return
  }
  selected.value = paper
  menu.value?.open(event, [
    { label: '打开论文', icon: FilePenLine, run: () => lib.open(paper.id) },
    { label: '在此文件夹新建论文', icon: Plus, run: () => newPaper('', paper.project) },
    { label: '重命名', icon: PencilLine, divider: true, run: () => prompt('rename') },
    { label: '复制论文', icon: Copy, run: copy },
    { label: '移动到…', icon: FolderInput, run: () => prompt('move') },
    { label: '删除论文', icon: Trash2, divider: true, danger: true, run: () => prompt('trash') },
  ])
}
function prompt(action: typeof mode.value) {
  mode.value = action
  error.value = ''
  name.value = action === 'cite' || action === 'write' ? '' : selected.value!.name
  project.value = selected.value?.project || '未分类'
  nextTick(() => {
    panel.value?.showModal()
    nameField.value?.select()
  })
}
function copy() {
  try { lib.copyDraft(selected.value!.id) }
  catch (e) { lib.notify(showError(e)) }
}
function submit() {
  const paper = selected.value
  if (!paper) return
  try {
    const changes = mode.value === 'move' ? { project: project.value }
      : mode.value === 'rename' ? { name: name.value.trim() } : { deleted: true }
    const updated = lib.updateDraft(paper.id, changes)
    panel.value?.close()
    if (updated.deleted) lib.notify('已移入论文回收站')
    else reveal(updated.project)
  } catch (e) { error.value = showError(e) }
}
function restore(id: string) {
  try {
    const paper = lib.updateDraft(id, { deleted: false })
    lib.notify('已恢复「' + paper.name + '」')
  } catch (e) { lib.notify(showError(e)) }
}
function cite(source: string) {
  reply.value = undefined
  if (!lib.drafts.length) return newPaper(source)
  if (lib.drafts.length === 1) return lib.cite(source, lib.drafts[0].id)
  citation.value = source
  prompt('cite')
}
function writeToPaper(request: WriteRequest) {
  if (!lib.drafts.length) return newPaper('', undefined, request)
  if (lib.drafts.length === 1) return emit('write',lib.drafts[0].id,request)
  citation.value = ''
  reply.value = request
  prompt('write')
}
defineExpose({ newPaper, cite, showTreeMenu, writeToPaper })
</script>

<template>
  <section v-show="!query || groups.length" class="writing-tree" aria-label="论文写作">
    <div class="folder-line" @contextmenu.stop.prevent="showTreeMenu($event)" @keydown.shift.f10.stop.prevent="showTreeMenu($event)">
      <button class="branch" @click="expanded = !expanded" :aria-expanded="expanded || !!query">
        <component :is="expanded || query ? ChevronDown : ChevronRight"/><Folder/>论文写作
        <small v-if="lib.drafts.length">{{ lib.drafts.length }}</small>
      </button>
      <button class="ico create-paper" aria-label="新建论文" title="新建论文  ⌘ / Ctrl N" @click="newPaper()"><Plus/></button>
    </div>
    <template v-if="expanded || query">
      <template v-for="[folder, papers] in groups" :key="folder">
        <div v-if="folder !== '未分类'" class="folder-line"
          @contextmenu.stop.prevent="showTreeMenu($event, folder)" @keydown.shift.f10.stop.prevent="showTreeMenu($event, folder)">
          <button class="branch nested" @click="toggle(folder)" :aria-expanded="!folded.has(folder) || !!query">
            <component :is="!folded.has(folder) || query ? ChevronDown : ChevronRight"/><Folder/><span>{{ folder }}</span>
          </button>
          <button class="ico add-file" :title="'在「' + folder + '」新建论文'" @click="newPaper('', folder)"><Plus/></button>
        </div>
        <template v-if="folder === '未分类' || !folded.has(folder) || query">
          <button v-if="!papers.length" class="emptyfolder" @click="newPaper('', folder)"
            @contextmenu.stop.prevent="showTreeMenu($event, folder)" @keydown.shift.f10.stop.prevent="showTreeMenu($event, folder)"><Plus/>新建论文</button>
          <div v-for="paper in papers" :key="paper.id" class="paper-row"
            :class="{ selected: lib.active === paper.id, nested: folder !== '未分类' }"
            @contextmenu.stop.prevent="showMenu($event,paper)" @keydown.shift.f10.stop.prevent="showMenu($event,paper)">
            <button class="paper-link" :title="folder + ' / ' + paper.name" @click="lib.open(paper.id)">
              <FilePenLine/><span>{{ paper.name }}</span>
            </button>
            <button class="ico more" aria-haspopup="menu" :aria-label="paper.name + ' 的更多操作'" title="更多操作" @click="showMenu($event,paper)"><Ellipsis/></button>
          </div>
        </template>
      </template>
      <template v-if="!query">
        <button v-if="!lib.drafts.length" class="shortcut start" @click="newPaper()"><FilePenLine/>开始第一篇论文</button>
        <button v-if="hasSample" class="shortcut example" :class="{ selected: lib.active === sampleId }"
          @click="lib.open(sampleId)"><BookOpenText/>英文排版样稿</button>
        <button v-if="lib.trash.length" class="shortcut recycle" @click="trashOpen = !trashOpen" :aria-expanded="trashOpen">
          <Trash2/>论文回收站 <small>{{ lib.trash.length }}</small>
        </button>
        <template v-if="trashOpen">
          <div v-for="paper in lib.trash" :key="paper.id" class="paper-row nested recycled"
            @contextmenu.stop.prevent="showMenu($event,paper)" @keydown.shift.f10.stop.prevent="showMenu($event,paper)">
            <span :title="paper.project + ' / ' + paper.name">{{ paper.name }}</span>
            <button class="ico" :title="'恢复 ' + paper.name" @click="restore(paper.id)"><RotateCcw/></button>
          </div>
        </template>
      </template>
    </template>
  </section>
  <ContextMenu ref="menu" label="文件操作"/>
  <NewPaper v-if="creating" :projects="lib.projects" :initial-project="initialProject" :suggested-name="suggested"
    :error="error" :citing="work?.title || work?.name" :writing-reply="!!reply" @cancel="creating = false; citation = ''; reply = undefined" @create="create" @contextmenu.stop/>
  <dialog ref="panel" class="modal paper-panel" @click.self="panel?.close()" @keydown.stop @contextmenu.stop>
    <div class="inside">
      <button type="button" class="ico dismiss" aria-label="关闭" @click="panel?.close()"><X/></button>
      <template v-if="mode === 'cite' || mode === 'write'">
        <h2>{{ mode === 'write' ? '写入论文' : '引用到论文' }}</h2>
        <p class="reference">{{ mode === 'write' ? '将这条回答追加到所选论文的正文末尾。' : work?.title || work?.name }}</p>
        <label class="field search-field"><Search/><input ref="nameField" v-model="name" placeholder="搜索论文或文件夹"
          @keydown.enter.prevent="!$event.isComposing && destinations[0] && open(destinations[0].id)"></label>
        <div class="hits">
          <button v-for="paper in destinations" :key="paper.id" @click="open(paper.id)">
            <FilePenLine/><span>{{ paper.name }}<small>{{ paper.project }}</small></span>
            <em v-if="paper.id === lib.lastDraft">最近打开</em>
          </button>
          <p v-if="!destinations.length" class="hint">没有匹配的论文</p>
        </div>
        <button class="start create-link" @click="newPaper(citation, undefined, reply)"><Plus/>{{ mode === 'write' ? '新建论文并写入' : '新建论文并引用' }}</button>
      </template>
      <form v-else-if="selected" @submit.prevent="submit">
        <h2>{{ mode === 'rename' ? '重命名论文' : mode === 'move' ? '移动论文' : '删除论文' }}</h2>
        <template v-if="mode === 'rename'">
          <label class="formrow">论文名称<input ref="nameField" class="field" v-model="name" autofocus required/></label>
          <p class="hint">仅更改文件树和标签页中的名称，正文标题保持不变。</p>
        </template>
        <template v-else-if="mode === 'move'">
          <p class="reference">{{ selected.name }}</p>
          <label class="formrow">所属文件夹<select class="field" v-model="project" autofocus><option v-for="f in lib.projects" :key="f">{{ f }}</option></select></label>
        </template>
        <p v-else class="confirm">将「{{ selected.name }}」移到论文回收站？可从侧栏恢复，引用的文献将保留在文献库中。</p>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <div class="form-actions">
          <button class="cancel" type="button" @click="panel?.close()">取消</button>
          <button v-if="mode === 'trash'" class="primary remove">移入回收站</button>
          <button v-else class="primary" :disabled="mode === 'rename' && !name.trim()"><Check/>{{ mode === 'rename' ? '保存' : '移动' }}</button>
        </div>
      </form>
    </div>
  </dialog>
</template>

<style scoped>
.branch small,.shortcut small { color:var(--dim); font-size:12px; font-variant-numeric:tabular-nums; }
.example { color:var(--dim); margin-left:calc(var(--indent) * 1.65); width:calc(100% - var(--indent) * 1.65); }
.example.selected { color:var(--lime); background:#292f1a; }
.example svg { width:18px; }
.create-paper { color:var(--lime); position:absolute; right:6px; width:27px; height:27px; }
.create-paper:hover { background:#c2ee321c; }
.paper-row,.paper-link,.create-link { display:flex; align-items:center; }
.paper-row { margin-left:calc(var(--indent) * 1.65); height:var(--row); position:relative; border-radius:4px; padding-right:5px; }
.paper-row.nested { margin-left:calc(var(--indent) * 2.7); }
.paper-row:hover { background:var(--hover); }
.paper-row:has(.more[data-menu-open]),.emptyfolder[data-menu-open] { box-shadow:inset 0 0 0 1px #ffffff35; background-color:#282b2c; }
.paper-row.selected { background:#292f1a; }
.paper-row.selected:before { content:''; position:absolute; left:0; top:0; bottom:0; border-left:3px solid var(--lime); border-radius:3px; }
.paper-link { min-width:0; padding-left:calc(var(--indent) * 1.8); text-align:left; flex:1; gap:clamp(7px,.8vw,13px); height:100%; }
.paper-row span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.paper-link svg { color:#bbbec2; width:18px; }
.selected .paper-link svg, .start, .hits em { color:var(--lime); }
.paper-row .ico { width:28px; height:27px; color:var(--dim); }
.paper-row .ico:hover { color:white; }
.recycled { padding-left:calc(var(--indent) * 1.8); color:var(--dim); font-size:14px; }
.recycled span { flex:1; }
.recycled svg,.recycle svg { width:16px; }
.recycle { color:var(--dim); }
.cancel:hover,.create-link:hover { background:var(--hover); }
.paper-panel { margin:auto; color:#eee; padding:0; }
.paper-panel::backdrop { background:#080a0b99; }
.inside { padding:25px; }
.reference { margin:-8px 0 18px; line-height:1.5; overflow-wrap:anywhere; max-height:4.5em; overflow:auto; color:#c9cbce; font-size:14px; }
.confirm { line-height:1.65; overflow-wrap:anywhere; }
.cancel { padding:0 13px; border-radius:5px; }
.remove { background:#ffb4a9; color:#302123; }
.hits { max-height:min(40vh,320px); }
.hits em { font-style:normal; font-size:12px; white-space:nowrap; margin-left:auto; }
.create-link { gap:10px; margin-top:20px; font-size:14px; width:100%; border-radius:5px; padding:10px; }
</style>
