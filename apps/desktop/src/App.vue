<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { ChatItem, WriteRequest } from './assistantWriting'
import {
  Bookmark, CheckCircle2, ChevronDown, ChevronRight, CopyX, FilePenLine, FileText, Files, Folder, FolderPlus,
  HardDrive, History, Settings, PanelRightClose, Plus, Search, SquareX, Upload, X, ListChecks, Pause, Play, CircleAlert,
  FileQuestion, Trash2, ListFilter, Paperclip, Sparkles, LoaderCircle,
} from 'lucide-vue-next'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { fileSize, isManuscript, matches, native, sampleId, useLibrary } from './library'
import { useParseQueue } from './useParseQueue'
import { pdfSetup } from './pdfSetup'
import type { SettingsPage } from './preferences'
import type { Entry } from './types'
import { foldersOf, filesOf, fileTab, type LibrarySearch } from './catalog'
const LibraryImport = defineAsyncComponent(()=>import('./LibraryImport.vue'))
const RecordDialog = defineAsyncComponent(()=>import('./RecordDialog.vue'))
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import FileIcon from './FileIcon.vue'
import Reader from './Reader.vue'
import Library from './Library.vue'
import WritingTree from './WritingTree.vue'
const Manuscript = defineAsyncComponent(()=>import('./Manuscript.vue'))
const SettingsDialog = defineAsyncComponent(()=>import('./SettingsDialog.vue'))
const ParseQueueDialog = defineAsyncComponent(()=>import('./ParseQueueDialog.vue'))
const PdfSetupDialog = defineAsyncComponent(()=>import('./PdfSetupDialog.vue'))
const Assistant = defineAsyncComponent(()=>import('./Assistant.vue'))

const lib = useLibrary()
const parser = useParseQueue()
const showQueue = computed(() => native && (!!parser.jobs.size || !!parser.error))
function queueSettings() {
  settingsPage.value = 'mineru'
  dialog.value = 'settings'
}
const library = ref<InstanceType<typeof Library>>()
const manuscript = ref<InstanceType<typeof Manuscript>>()
const reader = ref<InstanceType<typeof Reader>>()
const writing = ref<InstanceType<typeof WritingTree>>()
const reading = computed(()=>!isManuscript(lib.active) && lib.active !== 'library')
const expanded = ref(new Set<string>())
const rootOpen = ref(true)
const sideOpen = ref(true)
const smartOpen = ref(true)
const dropFolder = ref('')
const savedOpen = ref(true)
const searching = ref(false)
const searchBox = ref<HTMLInputElement>()
const query = ref('')
const searchState = ref<LibrarySearch>({filter:'全部',query:'',folder:'',tags:[]})
const focusedWork = ref('')
const dialog = ref<''|'import'|'settings'|'edit'|'folder'|'search'>('')
const settingsPage = ref<SettingsPage>('ai')
function openSettings(page: SettingsPage = 'ai') {
  if (dialog.value || document.querySelector('dialog[open],:popover-open')) return
  settingsPage.value = page
  dialog.value = 'settings'
}
const target = ref('未分类')
const importFiles = ref<File[]>()
const zotero = ref(false)
const formError = ref('')
const newName = ref('')
const editing = ref<Entry>()
const assistant = ref<'ask'|'translate'>()
const focusChat = ref(0)
const generating = ref(new Set<string>())
function setGenerating(id: string, busy: boolean) {
  if (busy) generating.value.add(id)
  else generating.value.delete(id)
}
const readerSelection = ref('')
const windowWidth = ref(window.innerWidth)
const resize = () => { windowWidth.value = window.innerWidth }
const isWriting = computed(() => isManuscript(lib.active))
const currentWriter = computed(() => manuscript.value?.paperId === lib.active ? manuscript.value : undefined)
const overlayTree = computed(() => !!assistant.value && windowWidth.value < (isWriting.value ? 1600 : 1190))
const treePopup = ref(false)
const treeVisible = computed(() => overlayTree.value ? treePopup.value : sideOpen.value)
function toggleTree() {
  if (overlayTree.value) treePopup.value = !treePopup.value
  else sideOpen.value = !sideOpen.value
}
watch(overlayTree, () => { treePopup.value = false })
const chatItem = computed<ChatItem | undefined>(() => {
  if (reading.value) return lib.current
  if (isWriting.value) return { id:lib.active, kind:'draft', title:currentWriter.value?.title || '',
    name:lib.activeDraft?.name || '排版样稿', summary:'' }
  return { id:'workspace:library', kind:'library', name:'文献库', title:'', summary:'' }
})
const chatBusy = computed(() => !!chatItem.value && generating.value.has(chatItem.value.id))
const aiShortcut = navigator.platform.includes('Mac') ? '⌘L' : 'Ctrl+L'
const incoming = shallowRef<{target:string; request:WriteRequest}>()
function transfer(target: string, request: WriteRequest) {
  if (!lib.drafts.some(d => d.id === target)) return lib.notify('目标论文已移出，请重新选择')
  incoming.value = {target,request}
  void lib.open(target)
}
function writeReply(id: string, request: WriteRequest) {
  if (chatItem.value?.id !== id) return
  if (isWriting.value) currentWriter.value?.applyReply(request)
  else writing.value?.writeToPaper(request)
}
function appendAssistantExcerpt(text: string) {
  const work = lib.currentWork
  if (!work) return
  const prev = lib.notes[work.id] || ''
  lib.notes[work.id] = (prev ? prev.trimEnd() + '\n\n' : '') + text.trim() + '\n'
  lib.notify('已存入文献批注')
}
const tabStrip = ref<HTMLElement>()
const tabList = ref<HTMLElement>()
const tabMenu = ref<InstanceType<typeof ContextMenu>>()
function wheelTabs(event: WheelEvent) {
  const el = tabStrip.value!
  if (event.deltaX || !event.deltaY || el.scrollWidth <= el.clientWidth) return
  event.preventDefault()
  el.scrollLeft += event.deltaY * (event.deltaMode ? 32 : 1)
}
const searchInput = ref<HTMLInputElement>()
const topSearch = ref('')
const dragging = ref(false)
const treeLimit = 150
function openAllResults(folder:string, search:string) {
  restoreView({folder,query:search,filter:'全部',tags:[]})
  closeModal()
}
function treeEntries(entries:Entry[]) {
  if (entries.length<=treeLimit) return entries
  const list=entries.slice(0,treeLimit)
  const active=lib.currentWork
  if (active && !list.includes(active) && entries.includes(active)) list.push(active)
  return list
}
const groups = computed(()=>{
  const groups = new Map(lib.projects.map(name=>[name,[] as Entry[]]))
  for (const item of lib.items) {
    if (!matches(item,query.value,lib.notes[item.id])) continue
    const names=foldersOf(item)
    for (const name of names.length ? names : ['未分类']) groups.get(name)?.push(item)
  }
  return [...groups].filter(([name,entries])=>entries.length || (!query.value && lib.folders.includes(name)))
    .map(([name,entries])=>({name,entries:entries.sort((a,b)=>Number(a.kind!=='pdf')-Number(b.kind!=='pdf'))}))
})
const attachments = computed(()=>lib.items.flatMap(filesOf))
const storage = computed(()=>fileSize(attachments.value.reduce((sum,s)=>sum+s.size,0)))
const visiblePapers = computed(() => lib.drafts.filter(d =>
  query.value.trim().toLowerCase().split(/\s+/).every(t => (d.name + ' ' + d.project).toLowerCase().includes(t))))
const results = computed(()=>lib.items.filter(i=>matches(i,topSearch.value,lib.notes[i.id])))
const paperResults = computed(() => lib.drafts.filter(d =>
  (d.name + ' ' + d.project).toLowerCase().includes(topSearch.value.trim().toLowerCase())))
const tabs = computed(() => lib.tabs.map(id => {
  const paper = lib.drafts.find(d => d.id === id)
  const name = id === sampleId ? '排版样稿' : paper?.name || lib.viewFor(id)?.name
  return { id, name, project: paper?.project }
}))
function revealWriting() {
  query.value = ''
  searching.value = false
  sideOpen.value = true
}
function newPaper(project?: string) {
  revealWriting()
  writing.value?.newPaper('', project)
}
function showTabMenu(event: MouseEvent | KeyboardEvent, id?: string) {
  const project = id ? lib.drafts.find(d => d.id === id)?.project || lib.workFor(id)?.project : undefined
  const actions: MenuItem[] = [
    { label: '新建论文', icon: FilePenLine, run: () => newPaper(project) },
    { label: '新建文件夹', icon: FolderPlus, run: addProject },
    { label: '导入文献', icon: Upload, run: () => { target.value = project || '未分类'; openImport() } },
  ]
  if (id) {
    actions.push(
      { label: '关闭标签页', icon: X, divider: true, run: () => lib.close(id) },
      { label: '关闭其他标签页', icon: CopyX, disabled: lib.tabs.length < 2, run: () => lib.close(id, 'others') },
      { label: '关闭右侧标签页', icon: PanelRightClose, disabled: lib.tabs.at(-1) === id, run: () => lib.close(id, 'right') },
    )
  }
  actions.push(
    { label: '关闭全部标签页', icon: SquareX, divider: !id, disabled: !lib.tabs.length, run: () => lib.close('library', 'all') },
    { label: '重新打开关闭的标签页', icon: History, divider: true, disabled: !lib.canReopen, run: lib.reopen },
  )
  tabMenu.value?.open(event, actions)
  if (tabList.value?.matches(':popover-open')) tabList.value.hidePopover()
}
function cite(id: string) {
  revealWriting()
  writing.value?.cite(id)
}
function switchSample() {
  if (lib.active !== sampleId) lib.open(sampleId)
  else if (lib.drafts.some(d => d.id === lib.lastDraft)) lib.open(lib.lastDraft)
  else if (lib.drafts.length) lib.open(lib.drafts[0].id)
  else newPaper()
}
const quickGroups = [
  { name:'缺少全文', icon:Paperclip }, {name:'待补题录',icon:FileQuestion}, {name:'疑似重复',icon:Files},
  {name:'文献回收站',icon:Trash2},
]
function toggle(set:Set<string>,key:string) { if (set.has(key)) set.delete(key); else set.add(key) }
async function dropItems(event:DragEvent,folder:string) {
  dropFolder.value=''
  const ids=event.dataTransfer?.getData('application/x-paper-maker-works')
  if (!ids || folder==='未分类') return
  event.stopPropagation()
  const values=new Set(ids.split(','))
  const entries=lib.items.filter(item=>values.has(item.id))
  if (!entries.length) return
  try {await lib.addToFolder(entries,folder); expanded.value.add(folder)}
  catch {lib.notify('保存文件夹失败')}
}
function folderOver(event:DragEvent,folder:string) {
  if (!event.dataTransfer?.types.includes('application/x-paper-maker-works') || folder==='未分类') return
  event.preventDefault()
  event.dataTransfer.dropEffect='copy'
  dropFolder.value=folder
}
function visitFolder(name:string) {
  if (lib.active==='library') {
    if (name===searchState.value.folder) showLibrary()
    else {expanded.value.add(name);showLibrary('全部',name)}
  } else toggle(expanded.value,name)
}
async function focusTree(){
  searching.value=!searching.value
  query.value=''
  await nextTick()
  searchBox.value?.focus()
}
function showLibrary(filter='全部',folder=''){
  searchState.value={filter,folder,query:'',tags:[]}
  focusedWork.value=''
  lib.open('library')
}
function restoreView(state:LibrarySearch) {
  searchState.value={...state,tags:[...state.tags]}
  focusedWork.value=''
  lib.open('library')
}
function showAssistant(mode:'ask'|'translate', forceOpen = false){
  if (!forceOpen && assistant.value === mode) {
    assistant.value = undefined
    return
  }
  readerSelection.value = reading.value ? reader.value?.selectedText || '' : ''
  assistant.value = mode
  if (mode === 'ask') focusChat.value++
}
watch(() => reader.value?.pageNumber, () => { readerSelection.value = '' })
watch(() => reader.value?.selectedText, text => {
  if (text && reading.value && assistant.value) readerSelection.value = text
})
watch(()=>lib.active, async()=>{
  if (assistant.value === 'translate') assistant.value = undefined
  readerSelection.value = ''
  treePopup.value = false
  if (incoming.value?.target !== lib.active) incoming.value = undefined
  if(reading.value && lib.current){expanded.value.add(lib.current.project);rootOpen.value=true}
  await nextTick()
  tabStrip.value?.querySelector('.active')?.scrollIntoView({block:'nearest',inline:'nearest'})
  if(reading.value) document.querySelector('.tree-file.selected')?.scrollIntoView({block:'nearest'})
})
function closeModal(){dialog.value=''}
function openImport(useZotero=false, files?:File[]){
  if(dialog.value) return
  importFiles.value=files
  zotero.value=useZotero
  if(!lib.projects.includes(target.value)) target.value='未分类'
  dialog.value='import'
}
function completed(ids:string[], project:string, summary:string) {
  dialog.value=''
  target.value=project
  importFiles.value=undefined
  rootOpen.value=true
  expanded.value.add(project)
  query.value=''
  showLibrary()
  focusedWork.value=ids[0] || ''
  lib.notify(summary)
}
function addProject(){
  formError.value=''
  newName.value=''
  dialog.value='folder'
}
function createProject(){
  const name=newName.value.trim()
  if (!name || lib.projects.includes(name)) { formError.value='请输入不重复的文件夹名称';return }
  revealWriting()
  lib.folders.push(name)
  target.value=name
  rootOpen.value=true
  expanded.value.add(name)
  dialog.value=''
  lib.notify('已新建「'+name+'」，可以在其中新建论文或导入文献')
}
function editRecord(item?:Entry) {
  editing.value=item
  dialog.value='edit'
}
function savedRecord(item:Entry) {
  dialog.value=''
  expanded.value.add(item.project)
  if(!editing.value) showLibrary()
  focusedWork.value=item.id
  lib.notify(editing.value?'题录已更新':'已新建题录')
}
function dropped(e:DragEvent) {
  dragging.value=false
  if(!e.dataTransfer?.files.length || document.querySelector('dialog[open]') || dialog.value)return
  target.value=searchState.value.folder || target.value
  openImport(false,Array.from(e.dataTransfer.files))
}
function dragOver(e:DragEvent) {
  if(!e.dataTransfer?.types.includes('Files'))return
  e.preventDefault()
  if (isManuscript(lib.active) && Array.from(e.dataTransfer.items).some(i => i.type.startsWith('image/'))) {
    dragging.value=false
    return
  }
  if(!document.querySelector('dialog[open]') && !dialog.value)dragging.value=true
}
function search(){
  topSearch.value=''
  dialog.value='search'
  nextTick(()=>searchInput.value?.focus())
}
function openResult(item: { id: string }){
  closeModal()
  sideOpen.value=true
  query.value=''
  lib.open(item.id)
}
function keydown(e:KeyboardEvent){
  if (e.isComposing || document.querySelector('dialog[open],:popover-open')) return
  if(e.key==='Escape') {
    if(dialog.value && dialog.value!=='import' && dialog.value!=='edit') closeModal()
    else if (treePopup.value) treePopup.value = false
    else if(assistant.value) assistant.value=undefined
    else if(searching.value) focusTree()
  }
  if((e.metaKey||e.ctrlKey) && !dialog.value){
    if (!e.altKey && !e.shiftKey && e.key.toLowerCase()==='l') { e.preventDefault(); showAssistant('ask',true) }
    if (!e.altKey && !e.shiftKey && (e.key === ',' || e.code === 'Comma')) { e.preventDefault(); openSettings() }
    if(e.key.toLowerCase()==='n'){e.preventDefault();newPaper()}
    if(e.key.toLowerCase()==='k'){e.preventDefault();search()}
    if(e.key.toLowerCase()==='o'){e.preventDefault();target.value=searchState.value.folder || target.value;openImport()}
  }
}
let unlistenSettings: Promise<UnlistenFn> | undefined
onMounted(() => {
  lib.init()
  window.addEventListener('resize', resize)
  window.addEventListener('keydown', keydown)
  if (native && navigator.platform.includes('Mac')) {
    unlistenSettings = listen('open-settings', () => openSettings()).catch(() => () => {})
  }
})
onUnmounted(() => {
  window.removeEventListener('resize', resize)
  window.removeEventListener('keydown', keydown)
  void unlistenSettings?.then(stop => stop())
})
</script>

<template>
  <div class="shell" @dragover="dragOver" @drop.prevent="dropped" @dragleave="!$event.relatedTarget && (dragging=false)">
    <header class="top" @contextmenu.prevent="showTabMenu($event)" @keydown.shift.f10.prevent="showTabMenu($event)">
      <button class="brand" @click="toggleTree" :aria-label="treeVisible?'隐藏文件树':'显示文件树'" :title="treeVisible?'隐藏文件树':'显示文件树'">
        <img src="/mark.svg" alt="">Paper Maker
      </button>
      <button class="tab lib-tab" :class="{active:lib.active==='library'}" @click="lib.open('library')">文献库</button>
      <div class="tabs" ref="tabStrip" @wheel="wheelTabs">
        <div v-for="tab in tabs" :key="tab.id" class="tab" :class="{active:lib.active===tab.id}"
          @contextmenu.stop.prevent="showTabMenu($event,tab.id)" @keydown.shift.f10.stop.prevent="showTabMenu($event,tab.id)"
          @auxclick.middle.prevent="lib.close(tab.id)">
          <button class="tabname" @click="lib.open(tab.id)" :title="tab.project ? tab.project + ' / ' + tab.name : tab.name"><FilePenLine v-if="isManuscript(tab.id)"/>{{ tab.name }}</button>
          <button class="close-tab" :aria-label="'关闭 '+tab.name" @click="lib.close(tab.id)"><X/></button>
        </div>
      </div>
      <button v-if="tabs.length > 3" class="ico" title="所有打开的标签页" popovertarget="all-tabs"><ChevronDown/></button>
      <div ref="tabList" id="all-tabs" class="tab-list" popover="auto">
        <button v-for="tab in tabs" :key="tab.id" :class="{current:tab.id===lib.active}" @click="tabList?.hidePopover(); lib.open(tab.id)"
          @contextmenu.stop.prevent="showTabMenu($event,tab.id)" @keydown.shift.f10.stop.prevent="showTabMenu($event,tab.id)">
          <component :is="isManuscript(tab.id)?FilePenLine:FileText"/>
          <span>{{ tab.name }}<small v-if="tab.project">{{ tab.project }}</small></span>
        </button>
      </div>
      <div class="top-actions">
        <button v-if="showQueue && !treeVisible" class="ico" title="查看解析队列" @click="parser.panel='queue'"><ListChecks/></button>
        <button class="ico" title="搜索文献和论文  ⌘ / Ctrl K" aria-label="搜索文献和论文" @click="search"><Search/></button>
        <span></span><button class="outlined" @click="target=searchState.folder||target;openImport()"><Upload/>导入</button>
        <button class="open-assistant" aria-label="AI 助手" :aria-expanded="assistant === 'ask'" :aria-busy="chatBusy"
          :title="(chatBusy ? 'AI 正在回复  ' : 'AI 助手  ') + aiShortcut"
          aria-keyshortcuts="Meta+L Control+L" @mousedown.prevent @click="showAssistant('ask')">
          <LoaderCircle v-if="chatBusy"/><Sparkles v-else/>AI 助手
        </button>
        <button class="open-settings" title="设置  ⌘, / Ctrl+," aria-haspopup="dialog" aria-keyshortcuts="Meta+, Control+," @click="openSettings()"><Settings/>设置</button>
      </div>
    </header>
    <ContextMenu ref="tabMenu" label="标签页操作"/>
    <div class="body" :class="{ 'tree-overlay':overlayTree }">
      <button v-if="overlayTree && treePopup" aria-label="收起文件树" class="tree-shade" @click="treePopup=false"/>
      <aside class="sidebar" v-show="treeVisible">
        <div class="side-heading">
          <template v-if="!searching">
            <h1>本地文件</h1>
            <button class="ico new-folder" title="新建文件夹" aria-label="新建文件夹" @click="addProject"><FolderPlus/></button>
            <button class="ico" title="筛选本地文件" aria-label="筛选本地文件" @click="focusTree"><Search/></button>
          </template>
          <label v-else class="field search-field"><Search/><input v-model="query" placeholder="筛选本地文件" ref="searchBox"><button class="ico" @click="focusTree" aria-label="退出筛选"><X/></button></label>
        </div>
        <nav class="tree" aria-label="本地文件"
          @contextmenu.prevent="writing?.showTreeMenu($event)" @keydown.shift.f10.prevent="writing?.showTreeMenu($event)">
          <button class="branch" @click="rootOpen=!rootOpen" :aria-expanded="rootOpen">
            <component :is="rootOpen?ChevronDown:ChevronRight"/><Folder/>研究资料
          </button>
          <template v-if="rootOpen || query">
            <section v-for="group of groups" :key="group.name">
              <div class="folder-line" :class="{drop:dropFolder===group.name, browsing:lib.active==='library' && searchState.folder===group.name}"
                @dragover="folderOver($event,group.name)" @dragleave="dropFolder=''" @drop.prevent="dropItems($event,group.name)"
                @contextmenu.stop.prevent="writing?.showTreeMenu($event,group.name)"
                @keydown.shift.f10.stop.prevent="writing?.showTreeMenu($event,group.name)">
                <button class="branch nested" :title="group.name" @click="visitFolder(group.name)" :aria-expanded="expanded.has(group.name)">
                  <component :is="expanded.has(group.name)||query?ChevronDown:ChevronRight" @click.stop="toggle(expanded,group.name)"/><Folder/><span>{{ group.name }}</span><small class="number">{{group.entries.length}}</small>
                </button>
                <button class="ico add-file" :title="'导入到'+group.name" @click="target=group.name;openImport()"><Plus/></button>
              </div>
              <template v-if="expanded.has(group.name)||query">
                <template v-for="item of treeEntries(group.entries)" :key="item.id">
                <button class="tree-file" :title="item.title+' · '+item.name" draggable="true"
                  @dragstart="$event.dataTransfer?.setData('application/x-paper-maker-works',item.id)" @dragend="dropFolder=''" :class="{selected:lib.active===item.id}" @click="lib.open(item.id)"
                  @contextmenu.stop.prevent="writing?.showTreeMenu($event,group.name,item)"
                  @keydown.shift.f10.stop.prevent="writing?.showTreeMenu($event,group.name,item)">
                  <FileIcon :kind="item.kind"/><span>{{ item.name }}</span>
                </button>
                <button v-for="file of item.attachments" :key="file.blobId" class="tree-file subfile" :title="item.title+' · '+file.name"
                  :class="{selected:lib.active===fileTab(item,file)}" @click="lib.open(fileTab(item,file))"
                  @contextmenu.stop.prevent="writing?.showTreeMenu($event,group.name,item,fileTab(item,file))"
                  @keydown.shift.f10.stop.prevent="writing?.showTreeMenu($event,group.name,item,fileTab(item,file))">
                  <FileIcon :kind="file.kind"/><span>{{file.name}}</span>
                </button>
                </template>
                <button v-if="group.entries.length>treeLimit" class="emptyfolder" @click="openAllResults(group.name,query)">查看全部 {{group.entries.length}} 条</button>
                <button v-if="!group.entries.length" class="emptyfolder" @click="target=group.name;openImport()"
                  @contextmenu.stop.prevent="writing?.showTreeMenu($event,group.name)"
                  @keydown.shift.f10.stop.prevent="writing?.showTreeMenu($event,group.name)"><Plus/>导入文件</button>
              </template>
            </section>
            <div v-if="!groups.length && !visiblePapers.length" class="no-match">未找到匹配文件</div>
          </template>
          <WritingTree ref="writing" :papers="visiblePapers" :query="query" @reveal="revealWriting" @write="transfer"
            @add-folder="addProject" @import-files="target=$event;openImport()" @edit-record="editRecord" @show-folder="showLibrary('全部',$event)"/>
          <template v-if="!query">
            <section>
              <button class="branch" @click="smartOpen=!smartOpen" :aria-expanded="smartOpen">
                <component :is="smartOpen?ChevronDown:ChevronRight"/><ListFilter/>文献整理
              </button>
              <template v-if="smartOpen">
                <button class="shortcut" v-for="f in quickGroups" :key="f.name" @click="showLibrary(f.name)" :class="{current:lib.active==='library' && f.name===searchState.filter}">
                  <component :is="f.icon"/>{{f.name}}<small class="number" v-if="f.name==='文献回收站' && lib.bin.length">{{lib.bin.length}}</small>
                </button>
              </template>
            </section>
            <section v-if="lib.searches.length">
              <button class="branch" @click="savedOpen=!savedOpen" :aria-expanded="savedOpen">
                <component :is="savedOpen?ChevronDown:ChevronRight"/><Bookmark/>已保存的搜索
              </button>
              <template v-if="savedOpen">
                <div class="folder-line" v-for="(state,index) of lib.searches" :key="state.name">
                  <button class="shortcut saved-search" @click="restoreView(state)"><Search/><span>{{state.name}}</span></button>
                  <button class="ico add-file" title="移除已保存的搜索" @click="lib.searches.splice(index,1)"><X/></button>
                </div>
              </template>
            </section>
          </template>
        </nav>
        <div v-if="showQueue" class="parse-dock">
          <button class="parse-dock-open" title="查看解析队列" :aria-label="'解析队列 · '+parser.status" @click="parser.panel='queue'">
            <CircleAlert v-if="parser.error || parser.summary.failed" class="attention"/><ListChecks v-else/>
            <span>{{parser.status}}</span>
            <small v-if="parser.jobs.size">{{parser.summary.done}} / {{parser.jobs.size}}</small>
          </button>
          <button v-if="parser.pending && !parser.error" class="ico" :title="parser.ledger.paused ? '继续解析' : '暂停后续解析'"
            @click="parser.pause(!parser.ledger.paused)"><Play v-if="parser.ledger.paused"/><Pause v-else/></button>
          <progress v-if="parser.pending" :value="parser.summary.done" :max="parser.jobs.size" aria-label="已完成解析"/>
        </div>
        <button class="storage" title="查看本地存储" @click="openSettings('storage')">
          <CheckCircle2 v-if="lib.ready"/><HardDrive v-else/>本地存储<span>{{attachments.length}} 个文件 · {{ storage }}</span>
        </button>
      </aside>
      <main class="workspace">
        <Library ref="library" v-if="lib.active==='library'" v-model:state="searchState" v-model:focus-id="focusedWork" @edit="editRecord" @cite="cite"
          @new-paper="writing?.newPaper($event)" @import-files="target=searchState.folder||'未分类';openImport($event)"/>
        <Reader v-if="lib.current && lib.currentWork" v-show="reading" ref="reader" :item="lib.current" :note="lib.notes[lib.currentWork.id]||''" @close="lib.open('library')"
          @note="lib.notes[lib.currentWork!.id]=$event" @cite="cite(lib.currentWork.id)" @ask="showAssistant('ask', $event)" @translate="showAssistant('translate')"
          @settings="openSettings($event || 'ai')" @notify="lib.notify($event)"/>
        <Manuscript ref="manuscript" v-if="lib.activeDraft || lib.active === sampleId" :key="lib.active"
          :paper-id="lib.active" :name="lib.activeDraft?.name || '排版样稿'" :sample="lib.active === sampleId"
          :items="lib.items" :pending-id="lib.pending?.target === lib.active ? lib.pending.source : ''"
          :ai-open="!!assistant" :compact-ai="!!assistant && windowWidth < 1090"
          :incoming="incoming?.target === lib.active ? incoming.request : undefined" @written="incoming=undefined"
          @ask="showAssistant('ask',true)" @hide-ai="assistant=undefined"
          @consumed="lib.pending = undefined" @switch-draft="switchSample" @open="lib.open"/>
        <KeepAlive :max="4">
          <Assistant v-if="assistant && chatItem" :key="chatItem.id" :item="chatItem" :mode="assistant" :focus-id="focusChat"
            :writer="currentWriter?.writingContext" :records="library?.checkedItems || []"
            :destination="!lib.drafts.length ? '新建论文并写入' : lib.drafts.length === 1 ? '写入「'+lib.drafts[0].name+'」' : '写入论文…'"
            :page="reader?.pageNumber || 1" :selected="reading && !!(reader?.selectedText || readerSelection)"
            :context="reading ? reader?.selectedText || readerSelection || reader?.pageText || '' : ''"
            :chunks="reading && assistant === 'ask' ? reader?.selectedChunks || [] : []"
            :has-parsed="reading && !!reader?.hasParsed && !readerSelection && !reader?.selectedText && assistant === 'ask'"
            @settings="openSettings('ai')" @write="writeReply" @activity="setGenerating"
            @jump="reader?.jumpToBlock($event)" @uncheck="reader?.uncheckBlock($event)"
            @clear-checked="reader?.clearChecked()" @excerpt="appendAssistantExcerpt" @close="assistant=undefined"/>
        </KeepAlive>
      </main>
    </div>

    <ParseQueueDialog v-if="parser.panel && !dialog" @configure="queueSettings"/>
    <SettingsDialog v-if="dialog==='settings'" :initial="settingsPage" :file-count="attachments.length" :size="storage"
      @cancel="closeModal" @saved="closeModal();lib.notify('设置已保存')" @library="closeModal();showLibrary()"/>
    <LibraryImport v-else-if="dialog==='import'" :initial="target" :files="importFiles" :zotero="zotero" @cancel="importFiles=undefined;closeModal()" @complete="completed"/>
    <RecordDialog v-else-if="dialog==='edit'" :item="editing" :project="searchState.folder||'未分类'" @cancel="closeModal" @saved="savedRecord"/>
    <div v-else-if="dialog" class="veil" @click.self="closeModal">
      <section class="modal" role="dialog" aria-modal="true">
        <button class="ico dismiss" aria-label="关闭" @click="closeModal"><X/></button>
        <form v-if="dialog==='folder'" @submit.prevent="createProject">
          <h2>新建文件夹</h2>
          <label class="formrow">文件夹名称<input class="field" v-model="newName" maxlength="48" placeholder="文件夹名称" required></label>
          <p class="hint">新建的文件夹可用于存放文献和论文。</p>
          <p class="error" v-if="formError">{{ formError }}</p>
          <div class="form-actions"><button class="primary">创建</button></div>
        </form>
        <template v-if="dialog==='search'">
          <h2>搜索文献和论文</h2>
          <label class="field search-field"><Search/><input v-model="topSearch" ref="searchInput" placeholder="文献、论文名称、作者、文件夹或年份" @keydown.enter="!$event.isComposing && (paperResults[0] || results[0]) && openResult(paperResults[0] || results[0])"></label>
          <div class="hits">
            <button v-for="paper in paperResults" :key="paper.id" @click="openResult(paper)"><FilePenLine/><span>{{ paper.name }}<small>论文写作 · {{ paper.project }}</small></span></button>
            <button v-for="item of results.slice(0,treeLimit)" :key="item.id" @click="openResult(item)"><FileIcon :kind="item.kind"/><span>{{item.name}}<small>{{ [item.project,item.author,item.year].filter(Boolean).join(' · ') }}</small></span></button>
            <button v-if="results.length>treeLimit" @click="openAllResults('',topSearch)">在文献库查看全部 {{results.length}} 条</button>
            <p class="hint" v-if="!results.length && !paperResults.length">未找到匹配结果</p>
          </div>
        </template>
      </section>
    </div>
    <PdfSetupDialog v-if="pdfSetup" :request="pdfSetup"/>
    <div class="drag-mask" v-if="dragging"><Upload/>松开以预览导入文件</div>
    <div class="toast" v-if="lib.message" role="status">{{lib.message}}</div>
  </div>
</template>
