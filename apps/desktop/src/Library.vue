<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowDownUp, BookOpen, BookmarkPlus, Check, CheckCheck, ChevronDown, Copy, Download, Ellipsis, FilePenLine,
  FolderInput, FolderMinus, FolderOpen, Import, Inbox, Merge, PanelRight, Paperclip, PencilLine, Plus, Quote,
  FileScan, RotateCcw, Search, Star, Tags, Trash2, X,
} from 'lucide-vue-next'
import { preferences } from './settings'
import { sortOrders } from './preferences'
import { native, useLibrary } from './library'
import { useParseQueue } from './useParseQueue'
import { parsedIds } from './parsedStore'
import { category, duplicates, filesOf, filterMatches, foldersOf, inFolder, matches, unique, type LibrarySearch } from './catalog'
import { citedIds } from './referenceLinks'
import { workTypes, type Entry } from './types'
import type { DraftInfo } from './drafts'
import FileIcon from './FileIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import ItemDetails from './ItemDetails.vue'
const LibraryActions = defineAsyncComponent(()=>import('./LibraryActions.vue'))
const emit = defineEmits<{edit:[item?:Entry];cite:[id:string];newPaper:[id:string];importFiles:[zotero:boolean]}>()
const lib=useLibrary()
const parser=useParseQueue()
function pdfStatus(item:Entry) {
  if (item.kind !== 'pdf' || inTrash.value) return ''
  const id = item.blobId || item.id
  const job = parser.jobs.get(id)
  if (job?.state === 'running') return '解析中'
  if (job?.state === 'waiting') return '排队中'
  if (job?.state === 'failed') return '解析失败'
  return parsedIds.has(id) ? '已解析' : ''
}
const state=defineModel<LibrarySearch>('state',{required:true})
const focusId=defineModel<string>('focusId',{required:true})
const sort=ref(preferences.value.sort)
watch(() => preferences.value.sort, value => { sort.value = value })
const mainFilters=['全部','星标','未读','有批注']
const moreFilters=['有 PDF',...(native ? ['待解析','已解析','解析失败'] : []),'缺少全文','待补题录','疑似重复','已引用','未分类','数据表','文献回收站']
const menu=ref<InstanceType<typeof ContextMenu>>()
const catalog=ref<HTMLElement>()
const scroller=ref<HTMLElement>()
const picker=ref<HTMLInputElement>()
const picking=ref<Entry>()
const detailOpen=ref<boolean>()
const wide=ref(false)
const limit=ref(100)
const rowHeight=62
const start=ref(0)
let resize:ResizeObserver
const inTrash=computed(()=>state.value.filter==='文献回收站')
const source=computed(()=>inTrash.value?lib.bin:lib.items)
const similar=computed(()=>duplicates(lib.items))
const usage=computed(()=>{
  const entries=new Map<string, {paper:DraftInfo;count:number}[]>()
  for(const paper of lib.drafts){
    try {
      const ids=citedIds(lib.loadDraft(paper.id),lib.references)
      for(const [id,count] of ids) {
        const list=entries.get(id)||[]
        list.push({paper,count})
        entries.set(id,list)
      }
    } catch { /* A damaged draft has no reliable citation index. */ }
  }
  return entries
})
const tagQuery=ref('')
const tagLimit=ref(100)
watch(tagQuery,()=>{tagLimit.value=100})
const availableTags=computed(()=>unique([...state.value.tags,...source.value.flatMap(item=>item.tags||[])]).sort((a,b)=>a.localeCompare(b,'zh')))
const tagList=computed(()=>availableTags.value.filter(t=>t.toLowerCase().includes(tagQuery.value.toLowerCase())))
const visible=computed(()=>{
  const {query,filter,folder,tags,paperId}=state.value
  const items=source.value.filter(item=>{
    if(folder && !inFolder(item,folder))return false
    if(!tags.every(t=>item.tags?.includes(t)))return false
    if(paperId && !usage.value.get(item.id)?.some(r=>r.paper.id===paperId))return false
    if(filter==='待解析' && (item.kind!=='pdf' || pdfStatus(item)))return false
    if((filter==='已解析' || filter==='解析失败') && pdfStatus(item)!==filter)return false
    return filterMatches(item,filter,lib.notes[item.id],filter==='疑似重复' && similar.value.has(item.id),
      filter==='已引用' && usage.value.has(item.id)) && matches(item,query,lib.notes[item.id])
  })
  switch(sort.value) {
    case '题名': items.sort((a,b)=>a.title.localeCompare(b.title,'zh')); break
    case '文件名': items.sort((a,b)=>a.name.localeCompare(b.name,'zh')); break
    case '作者': items.sort((a,b)=>a.author.localeCompare(b.author,'zh')); break
    case '最近添加': items.sort((a,b)=>b.modified-a.modified);break
    case '发表年份': items.sort((a,b)=>b.year.localeCompare(a.year));break
  }
  if (filter==='疑似重复' && sort.value==='默认排序') items.sort((a,b)=>a.title.localeCompare(b.title,'zh'))
  return items
})
const shown=computed(()=>visible.value.slice(start.value,start.value+limit.value))
const before=computed(()=>start.value*rowHeight)
const after=computed(()=>Math.max(0,visible.value.length-start.value-shown.value.length)*rowHeight)
function scroll() {
  start.value=Math.min(Math.max(0,visible.value.length-limit.value),Math.max(0,Math.floor((scroller.value?.scrollTop||0)/rowHeight)-10))
}
const current=computed(()=>visible.value.find(i=>i.id===focusId.value) || visible.value[0])
const details=computed(()=>(detailOpen.value ?? wide.value) && current.value)
const checked=ref(new Set<string>())
watch(() => parser.added, () => { checked.value.clear(); last.value = '' })
const checkedItems=computed(()=>visible.value.filter(i=>checked.value.has(i.id)))
defineExpose({ checkedItems })
const marked=computed(()=>checkedItems.value.length)
const chosen=computed(()=>checkedItems.value.length ? checkedItems.value : visible.value)
const allChecked=computed(()=>!!visible.value.length && marked.value===visible.value.length)
const last=ref('')
type Action='merge'|'folder'|'tag'|'trash'|'save'|'export'|'copy'
const action=ref<{mode:Action;list:Entry[];reason?:string}>()
function prompt(mode:Action,list:Entry[]=chosen.value,reason?:string) {
  action.value={mode,list,reason}
}
function complete(id?:string){
  if (!['copy','export','save'].includes(action.value!.mode)) checked.value.clear()
  action.value=undefined
  if (id) focusId.value=id
}
function toggleTag(tag:string) {
  const tags=state.value.tags
  if(tags.includes(tag))tags.splice(tags.indexOf(tag),1)
  else tags.push(tag)
}
function clear() {
  state.value={filter:'全部',query:'',folder:'',tags:[]}
}
function select(item:Entry,e:MouseEvent) {
  const value=!checked.value.has(item.id)
  let list=[item]
  if (e.shiftKey && last.value) {
    const i=visible.value.findIndex(w=>w.id===last.value)
    const j=visible.value.indexOf(item)
    if (i>=0) list=visible.value.slice(Math.min(i,j),Math.max(i,j)+1)
  }
  for (const w of list) {
    if(value) checked.value.add(w.id)
    else checked.value.delete(w.id)
  }
  last.value=item.id
}
function toggleAll() {
  if (allChecked.value) checked.value.clear()
  else checked.value=new Set(visible.value.map(i=>i.id))
}
let pendingDetails:number|undefined
function cancelInspect() {
  window.clearTimeout(pendingDetails)
  pendingDetails=undefined
}
function inspect(item:Entry,e?:MouseEvent) {
  cancelInspect()
  if (e && (e.shiftKey||e.ctrlKey||e.metaKey))return select(item,e)
  focusId.value=item.id
  // A narrow window uses a modal side panel. Keep the second click on the
  // original row until a potential double-click has had time to arrive.
  if (e?.detail===1 && !wide.value && !inTrash.value) {
    pendingDetails=window.setTimeout(()=>{detailOpen.value=true},260)
  } else if (!e || e.detail<2 || wide.value) detailOpen.value=true
}
async function open(item:Entry) {
  cancelInspect()
  if (!inTrash.value) {
    focusId.value=item.id
    await lib.open(item.id)
  } else inspect(item)
}
function moveFocus(delta:number) {
  const n=visible.value.indexOf(current.value)
  const next=visible.value[n+delta]
  if (!next||!scroller.value)return
  focusId.value=next.id
  const view=scroller.value
  const top=(n+delta)*rowHeight
  if(top<view.scrollTop) view.scrollTop=top
  else if(top+rowHeight+42>view.scrollTop+view.clientHeight) view.scrollTop=top+rowHeight+42-view.clientHeight
}
function attach(item:Entry){
  picking.value=item
  picker.value?.click()
}
async function attachFiles(){
  const files=Array.from(picker.value?.files||[])
  if(!files.length || !picking.value)return
  let work=picking.value
  let added=0
  const failures:string[]=[]
  for(const file of files){
    try{
      if(file.size>100*1024*1024)throw Error('单个附件最大 100 MB')
      const result=await lib.attach(work,file.name,'pdf',await file.arrayBuffer())
      work=result.work
      if (!result.reused)added++
    } catch(error) {failures.push(file.name+' · '+(error instanceof Error?error.message:'保存失败'))}
  }
  lib.notify(failures.length?failures.join('，'):added?'已添加 '+added+' 个 PDF 附件':'已有关联的相同文件')
  picker.value!.value=''
}
function drag(item:Entry,event:DragEvent) {
  if (!event.dataTransfer || inTrash.value) return
  const list=checked.value.has(item.id)?checkedItems.value:[item]
  event.dataTransfer.effectAllowed='copy'
  event.dataTransfer.setData('application/x-paper-maker-works',list.map(i=>i.id).join(','))
}
function update(todo:Promise<unknown>) { todo.catch(()=>lib.notify('操作未保存，请检查存储空间')) }
function read(list:Entry[]) {
  const markRead=list.some(i=>i.unread)
  update(lib.change(list,item=>({...item,unread:!markRead})))
}
function showMenu(e:MouseEvent|KeyboardEvent,item?:Entry) {
  cancelInspect()
  const list=item && !checked.value.has(item.id)?[item]:checkedItems.value
  if (!list.length)return
  if (item)focusId.value=item.id
  const first=list[0]
  const actions:MenuItem[]=[]
  if (inTrash.value) {
    actions.push({label:'恢复文献',icon:RotateCcw,run:()=>update(lib.recycle(list,true))})
  } else {
    if (list.length===1) {
      actions.push({label:first.kind==='pdf'?'打开 PDF':'打开',icon:BookOpen,run:()=>open(first)},
        {label:'编辑题录',icon:PencilLine,run:()=>emit('edit',first)},
        {label:'引用到论文',icon:Quote,run:()=>emit('cite',first.id)},
        {label:'新建论文并引用',icon:FilePenLine,run:()=>emit('newPaper',first.id)})
      if (first.kind!=='csv') actions.push({label:'添加 PDF 附件',icon:Paperclip,run:()=>attach(first)})
    }
    if (native && list.some(work => filesOf(work).some(file => file.kind === 'pdf'))) {
      actions.push({label:'加入解析队列', icon: FileScan, divider: true, run: () => parser.review(list)})
    }
    actions.push({label:'加入文件夹',divider: true,icon:FolderInput,run:()=>prompt('folder',list)})
    if (state.value.folder && state.value.folder!=='未分类') {
      actions.push({label:'从此文件夹移出',icon:FolderMinus,run:()=>update(lib.removeFromFolder(list,state.value.folder))})
    }
    const star=list.some(i=>!i.star)
    actions.push({label:'管理标签',icon:Tags,run:()=>prompt('tag',list)},
      {label:star?'添加星标':'移除星标',icon:Star,run:()=>update(lib.change(list,w=>({...w,star})))},
      {label:list.some(i=>i.unread)?'标为已读':'标为未读',icon:CheckCheck,run:()=>read(list)})
    if (list.length===2 && list.every(i=>i.kind!=='csv')) actions.push({label:'对比并合并',icon:Merge,run:()=>prompt('merge',list)})
  }
  actions.push({label:'复制参考文献',divider:true,icon:Copy,run:()=>prompt('copy',list)},
    {label:'导出题录',icon:Download,run:()=>prompt('export',list)})
  if (!inTrash.value)actions.push({label:'移入文献回收站',divider:true,danger:true,icon:Trash2,run:()=>prompt('trash',list)})
  menu.value?.open(e,actions)
}
function reveal() {
  if (!focusId.value||!scroller.value)return
  const index=visible.value.findIndex(i=>i.id===focusId.value)
  if (index>=0) {scroller.value.scrollTop=Math.max(0,index*rowHeight-scroller.value.clientHeight/3);scroll()}
}
watch([state,sort],()=>{
  cancelInspect()
  checked.value.clear()
  last.value=''
  start.value=0
  if (scroller.value)scroller.value.scrollTop=0
  if(!wide.value) detailOpen.value=undefined
},{deep:true})
watch(visible,()=>{if (start.value+shown.value.length>=visible.value.length)nextTick(scroll)})
watch(focusId,()=>{if(!shown.value.some(i=>i.id===focusId.value))nextTick(reveal)})
onMounted(()=>{
  // A keyboard search can happen before the first ResizeObserver callback.
  wide.value=catalog.value!.clientWidth>=870
  resize=new ResizeObserver(([e])=>{
    wide.value=e.contentRect.width>=870
    limit.value=Math.max(50,Math.ceil(e.contentRect.height/rowHeight)+26)
    scroll()
  })
  resize.observe(catalog.value!)
  reveal()
})
onBeforeUnmount(()=>{cancelInspect();resize.disconnect()})
</script>

<template>
  <section ref="catalog" class="catalog">
    <header class="catalog-head">
      <h2>文献库 <small>{{visible.length}}</small></h2>
      <label class="field search-field"><Search/><input v-model="state.query" placeholder="搜索题名、作者、标签、DOI 或笔记" aria-label="搜索文献库"><button v-if="state.query" class="ico" @click="state.query=''" aria-label="清空搜索"><X/></button></label>
      <div class="head-tools">
        <button class="outlined" @click="emit('edit')" title="手动新建题录"><Plus/><span>新建题录</span></button>
        <button class="outlined zotero" @click="emit('importFiles',true)" title="从 Zotero 导入"><Import/>Zotero</button>
        <button class="outlined" @click="prompt('export')" :disabled="!visible.length" title="导出题录"><Download/><span>导出</span></button>
      </div>
    </header>
    <div class="filters">
      <div class="filter-group"><button v-for="f in mainFilters" :aria-pressed="state.filter===f" @click="state.filter=f" :key="f">{{f}}</button>
        <select aria-label="更多筛选" class="more" :class="{active:moreFilters.includes(state.filter)}" :value="moreFilters.includes(state.filter)?state.filter:''" @change="state.filter=($event.target as HTMLSelectElement).value||'全部'">
          <option value="">更多筛选</option><option v-for="f in moreFilters" :key="f">{{f}}</option>
        </select>
      </div>
      <div class="filter-controls">
        <select v-model="state.folder" aria-label="文件夹" :title="state.folder||'所有文件夹'" :class="{active:state.folder}"><option value="">所有文件夹</option><option v-for="p in lib.projects" :key="p">{{p}}</option></select>
        <button popovertarget="library-tags" title="按标签筛选" :class="{active:state.tags.length}"><Tags/><span>标签</span><ChevronDown/></button>
        <label title="排序方式"><ArrowDownUp/><select v-model="sort" aria-label="排序方式"><option v-for="order in sortOrders" :key="order">{{ order }}</option></select></label>
        <button class="ico" @click="prompt('save',[])" title="保存当前搜索"><BookmarkPlus/></button>
        <button class="ico" @click="detailOpen=!details" :class="{active:!!details}" title="文献详情" :aria-pressed="!!details"><PanelRight/></button>
      </div>
    </div>
    <div popover="auto" id="library-tags" class="tag-pop">
      <label class="field search-field"><Search/><input v-model="tagQuery" placeholder="查找标签"></label>
      <div class="tag-list"><button v-for="tag of tagList.slice(0,tagLimit)" :key="tag" :aria-pressed="state.tags.includes(tag)" @click="toggleTag(tag)">{{tag}}<Check v-if="state.tags.includes(tag)"/></button>
        <button v-if="tagList.length>tagLimit" @click="tagLimit+=100">再显示 100 个标签</button>
      </div>
      <p v-if="!tagList.length">{{availableTags.length?'没有匹配的标签':'从文献详情或右键菜单添加标签'}}</p>
      <button popovertarget="library-tags" class="finish">完成</button>
    </div>
    <div v-if="state.tags.length || state.paperId || state.filter==='已引用'" class="applied">
      <select v-model="state.paperId" aria-label="按引用稿件筛选">
        <option :value="undefined">所有稿件</option><option v-for="paper of lib.drafts" :key="paper.id" :value="paper.id">{{paper.name}}</option>
      </select>
      <button v-for="tag in state.tags" :key="tag" @click="toggleTag(tag)">{{tag}}<X/></button>
      <button class="reset" @click="clear">清空筛选</button>
    </div>
    <div class="frame">
      <div class="list-area">
        <section v-if="marked" class="bulk" aria-label="批量操作">
          <button title="取消选择" @click="checked.clear()"><X/></button><strong>已选 {{marked}} 条</strong>
          <template v-if="!inTrash">
            <button v-if="native" class="parse-action" @click="parser.review(checkedItems)" title="加入解析队列"><FileScan/>后台解析</button>
            <button @click="prompt('folder')" title="加入文件夹"><FolderInput/><span>加入文件夹</span></button>
            <button @click="prompt('tag')" title="管理标签"><Tags/><span>标签</span></button>
            <button v-if="marked===2 && chosen.every(i=>i.kind!=='csv')" @click="prompt('merge')" title="对比并合并"><Merge/>合并</button>
            <button v-else title="切换已读状态" @click="read(chosen)"><CheckCheck/><span>{{chosen.some(i=>i.unread)?'标为已读':'标为未读'}}</span></button>
          </template>
          <button v-else @click="update(lib.recycle(chosen,true))"><RotateCcw/>恢复</button>
          <button @click="prompt('copy')" title="复制参考文献"><Copy/><span>复制书目</span></button>
          <button title="更多批量操作" @click="showMenu($event)"><Ellipsis/></button>
        </section>
        <div v-if="visible.length" ref="scroller" class="table-scroll" tabindex="0" @scroll.passive="scroll"
          @keydown.down.prevent="moveFocus(1)" @keydown.up.prevent="moveFocus(-1)" @keydown.enter.self.prevent="open(current)">
          <table>
            <thead><tr>
              <th><input type="checkbox" :checked="allChecked" :indeterminate="!!marked&&!allChecked" @change="toggleAll" aria-label="全选筛选结果"></th>
              <th></th><th><button @click="sort='题名'">题名 / 文件</button></th>
              <th class="by"><button @click="sort='作者'">作者</button></th>
              <th class="year"><button @click="sort='发表年份'">年份</button></th>
              <th class="folder-col">文件夹</th><th></th>
            </tr></thead>
            <tbody>
              <tr v-if="before" class="spacer"><td colspan="7" :style="{height:before+'px'}"></td></tr>
              <tr v-for="item of shown" :key="item.id" :class="{selected:current===item && !!details,marked:checked.has(item.id)}"
                @click="inspect(item,$event)" @dblclick="open(item)" @contextmenu.prevent="showMenu($event,item)" @keydown.shift.f10.stop.prevent="showMenu($event,item)"
                :draggable="!inTrash" @dragstart="drag(item,$event)">
                <td><input type="checkbox" :aria-label="'选择 '+item.title" :checked="checked.has(item.id)" @click.stop="select(item,$event)" @dblclick.stop></td>
                <td><button class="ico" :class="{star:item.star}" :disabled="inTrash" :title="item.star?'移除星标':'添加星标'" @click.stop="lib.toggleStar(item)" @dblclick.stop><Star/></button></td>
                <td>
                  <button class="name" :title="item.title+' · '+item.name" @keydown.enter.stop.prevent="open(item)">
                    <FileIcon :kind="item.kind"/>
                    <span><strong>{{item.title||item.name}}</strong>
                    <small><i v-if="item.unread" title="未读"/><em v-if="pdfStatus(item)" :data-parse="pdfStatus(item)">{{pdfStatus(item)}}</em>{{item.kind==='record'?workTypes[category(item)]:item.name}}<template v-if="item.attachments?.length"> +{{item.attachments.length}}</template>
                      <template v-if="item.kind==='record'"> · 仅题录</template>
                      <template v-if="item.journal || item.conference"> · {{item.journal || item.conference}}</template>
                      <template v-if="item.tags?.length"> · {{item.tags.slice(0,3).join(' · ')}}</template>
                    </small></span>
                  </button>
                </td>
                <td class="by" :title="item.author">{{item.author.split(';')[0] || '—'}}{{item.author.includes(';')?' 等':''}}</td>
                <td class="year">{{item.year||'—'}}</td>
                <td class="folder-col" :title="foldersOf(item).join('、')">{{item.project}} {{item.collections?.length?'+'+item.collections.length:''}}</td>
                <td class="row-tools" @dblclick.stop>
                  <button v-if="!inTrash" class="ico edit" title="编辑题录" @click.stop="emit('edit',item)"><PencilLine/></button>
                  <button v-if="!inTrash" class="ico cite" title="引用到论文" @click.stop="emit('cite',item.id)"><Quote/></button>
                  <button v-else class="ico" title="恢复文献" @click.stop="update(lib.recycle([item],true))"><RotateCcw/></button>
                  <button class="ico" title="更多操作" @click.stop="showMenu($event,item)"><Ellipsis/></button>
                </td>
              </tr>
              <tr v-if="after" class="spacer"><td colspan="7" :style="{height:after+'px'}"></td></tr>
            </tbody>
          </table>
        </div>
        <div class="empty" v-else><Inbox/>
          <strong>{{inTrash?'文献回收站为空':state.filter==='疑似重复'?'当前没有疑似重复的文献':source.length?'没有符合条件的文献':'还没有文献'}}</strong>
          <button class="outlined" v-if="source.length || inTrash" @click="clear">查看全部文献</button>
          <button v-else class="outlined" @click="emit('importFiles',false)"><Plus/>导入文献</button>
        </div>
        <footer><span>{{inTrash?'回收站':state.folder||'全部文件夹'}} · {{visible.length}} 条</span>
          <span>{{inTrash?'可选择文献恢复':'单击查看详情，双击打开'}}</span></footer>
      </div>
      <button v-if="!wide && details" class="backdrop" aria-label="关闭详情" @click="detailOpen=false"></button>
      <ItemDetails v-if="details" :key="details.id" :item="details" :similar="similar.get(details.id)||[]" :usage="usage.get(details.id)||[]"
        @close="detailOpen=false" @edit="emit('edit',current)" @cite="emit('cite',current.id)" @attach="attach(current)"
        @tag="prompt('tag',[current])" @folder="prompt('folder',[current])" @filter="toggleTag"
        @merge="prompt('merge',[current,$event.item],$event.reason)" @copy="prompt('copy',[current])"/>
    </div>
    <input hidden type="file" ref="picker" accept=".pdf" multiple @change="attachFiles">
    <ContextMenu ref="menu" label="文献操作"/>
    <LibraryActions v-if="action" v-bind="action" :state="state" @close="action=undefined" @done="complete"/>
  </section>
</template>

<style scoped>
.catalog{min-width:0;flex:1;display:flex;flex-direction:column;background:#191b1d;container:catalog / inline-size}
.catalog-head,.head-tools,.filters,.filter-controls,.filter-group,.filters button,.filters label,.bulk,.bulk button,.applied,.applied button,.list-area footer{display:flex;align-items:center}
.catalog-head{padding:21px 21px 13px;gap:22px;flex:none}
.catalog-head h2{font-size:22px;letter-spacing:.1px;margin:0;white-space:nowrap;font-weight:610}
.catalog-head h2 small{font-size:13px;color:#b6bcbf;vertical-align:middle;margin-left:3px;font-weight:400}
.catalog-head .search-field{max-width:490px;height:35px;background:#141618}
.head-tools{margin-left:auto;gap:8px}
.head-tools button{font-size:13px;padding:0 12px;border-color:#494d50;border-radius:6px;height:34px}
.head-tools svg{width:16px;height:16px}
.head-tools .zotero{color:#dfedc0;background:#303529;border-color:#555d42}
.head-tools .zotero:hover{background:#414832}
.filters{padding:0 17px 13px;gap:6px;border-bottom:1px solid #393c3e;font-size:13px;flex:none;white-space:nowrap;justify-content:space-between}
.filter-group,.filter-controls{gap:4px}
.filters button{height:30px;gap:6px;border-radius:5px;color:#bfc5c8;justify-content:center;padding:0 10px}
.filter-group button{font-size:14px}
.filters label,.filters select,.applied select{background:transparent;cursor:pointer;border:0;color:#c2c6c9;font-size:13px;min-width:0;height:30px;border-radius:4px}
.filters select,.applied select{padding:0 3px;max-width:132px;text-overflow:ellipsis}
.filters button:hover,.filters select:hover,.bulk button:hover,.tag-pop button:hover{background:#ffffff0d}
.filters svg{width:16px;height:16px}
.filters button svg:nth-of-type(2){width:13px}
.filters button[aria-pressed=true],.filters .active{color:var(--lime);background:#303523}
.filters .ico.active{color:#c7d1b4;background:#2f3432}
.filters .ico{width:30px}
.filter-controls label{margin:0 5px}
.applied{padding:7px 20px;flex-wrap:wrap;gap:6px;border-bottom:1px solid #393c3f;background:#1c1f21;font-size:12px}
.applied button{color:#bcd3d8;background:#2a383c;padding:4px 7px;border-radius:4px;gap:6px;max-width:100%;overflow-wrap:anywhere}
.applied svg{width:12px;height:12px}
.applied .reset{color:var(--dim);margin-left:auto;background:none}
.applied select{max-width:50%;background:#272a2b;height:27px}
.tag-pop{position:fixed;inset:calc(var(--top) + 103px) clamp(120px,14vw,252px) auto auto;margin:0;width:270px;padding:12px;border:1px solid #484d51;border-radius:9px;background:#232629;color:#e1e4e4;box-shadow:0 12px 27px #0007;font-size:13px}
.tag-pop p{padding:4px 0;color:#aeb3b5}
.tag-list{margin:6px 0;max-height:45vh;overflow:auto}
.tag-pop button{display:flex;align-items:center;justify-content:space-between;padding:7px 8px;border-radius:5px;gap:8px;width:100%;text-align:left;overflow-wrap:anywhere}
.tag-pop button[aria-pressed=true],.tag-pop .finish{color:var(--lime)}
.tag-pop .finish{justify-content:center;background:#343c25}
.frame{flex:1;min-height:0;display:flex;position:relative;overflow:hidden}
.backdrop{position:absolute;inset:0;z-index:1;background:#09090977}
.list-area{display:flex;min-width:0;flex-direction:column;flex:1;container:results / inline-size}
.table-scroll{overflow:auto;min-height:0;flex:1;outline:none;scrollbar-width:thin;overflow-anchor:none}
table{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;font-size:13px;color:#c1c6ca}
th{font-weight:480;color:#aab0b5;background:#212325;text-align:left;position:sticky;top:0;font-size:13px;z-index:1;height:41px;padding:0;border-bottom:1px solid #393c3e}
th button{font-size:13px}
th button:hover{color:#f3f5f6}
th:first-child{width:38px}
th:nth-child(2){width:40px}
th.by{width:17%}
th.year{width:58px}
th.folder-col{width:14%}
th:last-child{width:98px}
td{height:62px;border-bottom:1px solid #303335;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;padding:0 14px 0 0}
td:first-child,th:first-child{padding:0 0 0 16px}
td:nth-child(2),td:last-child{padding-right:0}
td.year{font-variant-numeric:tabular-nums}
td .ico{color:#a5abaf;width:29px;height:29px}
td .ico svg,.bulk svg{width:16px;height:16px}
td .star svg{fill:#ccd978;color:#ccd978}
tbody tr{cursor:pointer}
tbody tr:hover,tbody tr[data-menu-open]{background:#232628}
tbody tr.selected{background:#262b24}
tbody tr.selected td:first-child{box-shadow:inset 3px 0 #abd64a}
tbody tr.marked{background:#2b3225}
tr.spacer td{padding:0;cursor:default;border:0}
.name{display:flex;gap:11px;align-items:center;width:100%;color:#f0f2f3;text-align:left}
.name .file-icon{color:#e5a99e;width:20px;height:22px}
.name svg.lucide{color:#a0bcc9}
.name span{min-width:0}
.name strong,.name small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:460;font-size:14px;line-height:1.45}
.name small{color:#9fa6a9;font-weight:400;font-size:12px;margin-top:3px}
.name em{font-style:normal;color:#aacae9}
.name em::after{content:" · ";color:#838a90}
.name em[data-parse="已解析"]{color:#bad593}
.name em[data-parse="解析失败"]{color:#eeb198}
.bulk .parse-action{color:#d7f68d;background:#c1ee3210}
.bulk .parse-action:hover{background:#c1ee3223}
.name i{display:inline-block;width:5px;height:5px;border-radius:50%;background:#badd60;vertical-align:middle;margin-right:6px}
.row-tools .edit,.row-tools .cite{visibility:hidden}
tr:is(:hover,:focus-within,.selected,.marked) .row-tools .ico{visibility:visible}
td .ico:hover{color:white}
.list-area footer{background:#181a1c;border-top:1px solid #353839;justify-content:space-between;height:38px;flex:none;font-size:12px;padding:0 19px;color:#9ea5a9;gap:15px}
footer span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bulk{padding:6px 12px;gap:5px;background:#282e22;flex:none;color:#dde7c9;white-space:nowrap;font-size:13px}
.bulk button{gap:5px;border-radius:5px;padding:6px 8px}
.bulk strong{font-weight:500;color:var(--lime);margin-right:7px}
.bulk button:last-child{margin-left:auto}
.empty{padding:40px 16px;flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:17px;color:#bdc3c6}
.empty>svg{width:38px;height:38px;color:#858e92}
.empty strong{font-size:15px;font-weight:440}
@container catalog (width < 910px){
  .catalog-head{gap:14px;padding-inline:16px}
  .catalog-head h2{font-size:20px}
  .head-tools button{padding-inline:9px}
  .filters{padding-inline:11px}.filters button{padding-inline:7px}
  .filter-controls button[popovertarget] span,.filter-controls button svg:nth-of-type(2){display:none}
  .filters select{max-width:112px}
}
@container catalog (width < 870px){
  .frame :deep(.work-info){position:absolute;inset:0 0 0 auto;width:min(358px,86%);box-shadow:-9px 0 22px #0004}
}
@container catalog (width < 745px){
  .head-tools button span,.catalog-head h2 small,.filter-controls label>svg{display:none}
  .filters{gap:4px}.filter-controls,.filter-group{gap:1px}
  .filters button,.filters select,.filters label{font-size:12px}
  .filters button{padding-inline:5px}.filter-controls label{margin:0 2px}
  .filters select{max-width:104px}
  .filters .ico{width:27px}
}
@container catalog (width < 580px){
  .catalog-head{padding-inline:10px;gap:7px}.catalog-head h2{font-size:16px}.head-tools{gap:4px}
  .filters{flex-wrap:wrap;padding-bottom:5px}.filter-controls{width:100%;justify-content:space-between}
  .filters select{max-width:130px}
}
@container results (width < 880px){.folder-col{display:none}.row-tools .edit{display:none}th:last-child{width:68px}th.by{width:18%}}
@container results (width < 750px){.bulk span{display:none}.bulk button{padding:6px}}
@container results (width < 670px){.row-tools .cite{display:none}th:last-child{width:40px}th:first-child{width:32px}th:nth-child(2){width:34px}td:first-child,th:first-child{padding-left:12px}th.year{width:50px}.name{gap:7px}.bulk span{display:none}.bulk button{padding:6px}.name .file-icon{width:17px}}
@container results (width < 550px){.by{display:none}.name strong{font-size:13px}.list-area footer{font-size:11px}}
</style>
