<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Check, Copy, Download, Trash2, X } from 'lucide-vue-next'
import { useLibrary, fileSize } from './library'
import { filesOf, foldersOf, metaFields, metaKeys, tagsFrom, unique, type LibrarySearch, type MetaField } from './catalog'
import { category } from './catalog'
import { workTypes, type Entry } from './types'
import { formats, exportLibrary, type Format } from './exchange'
import { preferences } from './settings'
import { formatCitations, savedStyle, styles, type Style } from './citations'
import { source } from './paper'
import StyleImport from './StyleImport.vue'
import { problem } from './imports'

type Action = 'merge'|'folder'|'tag'|'trash'|'save'|'export'|'copy'
const props = defineProps<{ mode:Action; list:Entry[]; state:LibrarySearch; reason?:string }>()
const emit=defineEmits<{ close:[]; done:[id?:string] }>()
const lib=useLibrary()
const dialog=ref<HTMLDialogElement>()
const titles = {merge:'合并文献',folder:'加入文件夹',tag:'管理标签',trash:'移入文献回收站',save:'保存搜索',export:'导出题录',copy:'复制参考文献'}
const name=ref(props.mode==='save'?[props.state.folder,...props.state.tags,props.state.query,props.state.filter==='全部'?'':props.state.filter].filter(Boolean).join(' · '):'')
const folders=ref<string[]>([])
const existing=lib.projects.filter(p=>p!=='未分类')
const tags=unique(props.list.flatMap(i=>i.tags||[]))
const removed=ref<string[]>([])
const error=ref('')
const saving=ref(false)
const format=ref<Format>('json')
const pdf=ref(false)
const notes=ref(false)
const files=computed(()=>props.list.flatMap(filesOf))
const pdfs=computed(()=>files.value.filter(f=>f.kind==='pdf'))
const total=computed(()=>pdfs.value.reduce((n,f)=>n+f.size,0))
const hasNotes=computed(()=>props.list.some(item=>lib.notes[item.id]?.trim() || item.extracts?.length))
const style=ref<Style>(savedStyle(preferences.value.style))
const master=ref(0)
const kept=computed(()=>props.list[master.value])
const secondary=computed(()=>props.list[1-master.value])
const preferred=ref<MetaField[]>([])
const differing=computed(()=>metaKeys.filter(key=>kept.value[key] && secondary.value[key] && kept.value[key]!==secondary.value[key]))
const preview=computed(()=>props.mode==='copy' ? formatCitations(props.list.map(source),style.value).map(r=>r.entry).join('\n\n'):'')
const folderList=computed(()=>unique([...folders.value,name.value]).filter(s=>s!=='未分类'))
const canSubmit=computed(()=>{
  if (props.mode==='folder')return !!folderList.value.length
  if (props.mode==='tag')return !!(removed.value.length || tagsFrom(name.value).length)
  if (props.mode==='save')return !!name.value.trim()
  return true
})
function valueFor(item:Entry,key:MetaField) {
  return key==='workType'?workTypes[category(item)]:item[key]
}
onMounted(()=>dialog.value?.showModal())
async function submit(){
  if (saving.value || !canSubmit.value) return
  error.value=''
  saving.value=true
  try {
    const list=props.list
    switch (props.mode) {
      case 'folder':
        await lib.change(list,item=>{
          const all=unique([...foldersOf(item),...folderList.value])
          return {...item,project:all[0],collections:all.slice(1)}
        })
        lib.notify('已将 '+list.length+' 条文献加入 '+folderList.value.length+' 个文件夹')
        break
      case 'tag':
        await lib.change(list,item=>({...item,tags:unique([...(item.tags||[]).filter(t=>!removed.value.includes(t)),...tagsFrom(name.value)])}))
        lib.notify('已更新 '+list.length+' 条文献的标签')
        break
      case 'save': {
        const title=name.value.trim()
        if(lib.searches.some(s=>s.name===title)) throw Error('已有同名搜索，请换个名称')
        const {folder,query,filter,tags,paperId}=props.state
        lib.searches.push({folder,query,filter,paperId,tags:[...tags],name:title})
        lib.notify('已保存到左侧文件树')
        break
      }
      case 'merge':
        await lib.merge(kept.value,secondary.value,preferred.value)
        emit('done',kept.value.id)
        return
      case 'trash':
        await lib.recycle(list)
        break
      case 'export':
        if (!await exportLibrary(list,format.value,{pdf:pdf.value,notes:notes.value ? lib.notes : undefined},lib.readFile)) return
        lib.notify('已导出 '+list.length+' 条 '+formats[format.value]+' 题录')
        break
      case 'copy':
        try { await navigator.clipboard.writeText(preview.value) }
        catch {throw Error('无法访问剪贴板，请选中预览文字手动复制')}
        lib.notify('已复制 '+list.length+' 条参考文献')
        break
    }
    emit('done')
  } catch(e) {error.value=problem(e)}
  finally {saving.value=false}
}
</script>
<template>
  <dialog ref="dialog" class="lib-dialog action" :class="{merging:mode==='merge'}" :aria-label="titles[mode]"
    @cancel.self.prevent="!saving && emit('close')" @click.self="!saving && emit('close')">
    <header><h2>{{titles[mode]}}</h2><button class="ico" aria-label="关闭" @click="emit('close')" :disabled="saving"><X/></button></header>
    <form id="work-action" class="dialog-body" @submit.prevent="submit">
      <template v-if="mode==='folder'">
        <div class="formrow" v-if="existing.length">选择一个或多个文件夹
          <div class="checks"><label v-for="p in existing" :key="p"><input type="checkbox" v-model="folders" :value="p">{{p}}</label></div>
        </div>
        <label class="formrow">新建文件夹<input class="field" v-model.trim="name" maxlength="48" placeholder="输入新文件夹名称"></label>
        <p class="hint">保留现有归属。多个文件夹共享一条文献和同一份附件。</p>
      </template>
      <template v-if="mode==='tag'">
        <label class="formrow">添加标签<input autofocus class="field" v-model="name" placeholder="多个标签用逗号或分号分隔"></label>
        <div class="formrow" v-if="tags.length">勾选要移除的标签
          <div class="checks"><label v-for="t in tags" :key="t"><input type="checkbox" v-model="removed" :value="t">{{t}}</label></div>
        </div>
      </template>
      <template v-if="mode==='save'">
        <label class="formrow">搜索名称<input autofocus class="field" v-model="name" maxlength="80" placeholder="如「待补全文的综述」"></label>
        <p class="hint">保存当前关键词、文件夹、标签与筛选条件。新入库的文献符合条件时会自动出现。</p>
      </template>
      <template v-if="mode==='trash'">
        <strong>将{{list.length===1?'《'+list[0].title+'》':list.length+' 条文献'}}移入回收站？</strong>
        <p class="hint">这会从所有文件夹中移除所选文献。附件、笔记和稿件书目会保留，可以从文献回收站恢复。</p>
      </template>
      <template v-if="mode==='merge'">
        <p class="notice">{{reason || '手动选择了两条文献'}}。请选择保留的主题录，主记录缺少的字段会从另一条补入。</p>
        <div class="masters">
          <label v-for="(item,i) in list" :key="item.id">
            <span><input type="radio" v-model="master" :value="i" @change="preferred=[]"> {{i===master?'主记录':'设为主记录'}}</span>
            <strong>{{item.title}}</strong><small>{{[item.year,item.author].filter(Boolean).join(' · ')}}</small>
            <small>{{item.project}} · {{filesOf(item).length}} 个附件</small>
          </label>
        </div>
        <p class="hint" v-if="differing.length">下列字段有差异。勾选后使用右侧的值。</p>
        <label class="field-pair" v-for="key in differing" :key="key">
          <span>{{metaFields[key]}}</span><span :class="{off:preferred.includes(key)}">{{valueFor(kept,key)}}</span>
          <span><input type="checkbox" v-model="preferred" :value="key">{{valueFor(secondary,key)}}</span>
        </label>
        <p class="hint">合并后保留各自的附件、笔记、文件夹和标签，旧稿引用会指向主记录。暂不支持撤销合并。</p>
      </template>
      <template v-if="mode==='export'">
        <label class="formrow">导出格式<select v-model="format" class="field" :disabled="saving">
          <option v-for="(label,k) in formats" :key="k" :value="k">{{label}} (.{{k==='rdf'?'zip':k}})</option>
        </select></label>
        <template v-if="format==='rdf'">
          <p class="hint">保留题录、标签和文件夹层级。解压 ZIP 后，在 Zotero 选择「文件 → 导入 → 文件」，打开其中的 Paper Maker.rdf。</p>
          <label class="option" v-if="pdfs.length"><input type="checkbox" v-model="pdf" :disabled="saving">包含 {{pdfs.length}} 个 PDF 附件（{{fileSize(total)}}）</label>
          <label class="option" v-if="hasNotes"><input type="checkbox" v-model="notes" :disabled="saving">包含我的笔记和摘录，批注转为文字笔记</label>
          <p class="hint">{{files.length!==pdfs.length?'仅支持 PDF 附件，跳过 '+(files.length-pdfs.length)+' 个其他文件。':''}}每包最多 128 MB。重复导入到 Zotero 可能产生副本。</p>
        </template>
        <p v-else class="hint">在 Zotero 选择「文件 → 导入 → 文件」读取。仅导出题录，集合、附件和批注不会随文件导出。各格式可交换的字段有所不同。</p>
      </template>
      <template v-if="mode==='copy'">
        <div class="copy-style"><strong>引用样式</strong><StyleImport @installed="style=$event;error=''" @error="error=$event"/></div>
        <label class="formrow"><select aria-label="引用样式" v-model="style" class="field"><option v-for="(s,k) of styles" :key="k" :value="k">{{s.name}}</option></select></label>
        <pre>{{preview}}</pre>
      </template>
    </form>
    <p v-if="error" class="error">{{error}}</p>
    <footer><small v-if="mode!=='save'">{{list.length}} 条文献</small>
      <button class="quiet" :disabled="saving" @click="emit('close')">取消</button>
      <button class="primary" :class="{danger:mode==='trash'}" form="work-action" :disabled="saving||!canSubmit">
        <component :is="mode==='export'?Download:mode==='copy'?Copy:mode==='trash'?Trash2:Check"/>
        {{ saving?'正在处理…':{folder:'加入',tag:'应用',merge:'确认合并',trash:'移入回收站',export:'导出',save:'保存搜索',copy:'复制'}[mode] }}
      </button>
    </footer>
  </dialog>
</template>
<style scoped>
.option{display:flex;gap:9px;margin:14px 0;align-items:center;cursor:pointer}
.copy-style{display:flex;align-items:center;margin-bottom:9px}.merging{width:min(760px,93vw)}
.masters{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.masters label{border:1px solid #4a4e50;border-radius:8px;padding:13px;display:grid;gap:8px;min-width:0;overflow-wrap:anywhere;cursor:pointer;line-height:1.48}
.masters input{accent-color:var(--lime);vertical-align:middle;margin:0}
.masters label:has(:checked){border-color:#99b64d;background:#2b3122}
.masters label:has(:checked) span,.field-pair:has(:checked) span:last-child{color:var(--lime)}
.masters small{color:var(--dim);font-size:12px}
.field-pair{display:grid;grid-template-columns:80px 1fr 1fr;gap:14px;font-size:13px;line-height:1.5;padding:10px 0;border-bottom:1px solid #3e4143;overflow-wrap:anywhere;cursor:pointer}
.field-pair span:first-child,.off{color:var(--dim)}
.field-pair span:last-child{display:flex;gap:10px}
.field-pair input{margin-top:2px}
.notice{line-height:1.65;margin:0 0 13px}
.danger{background:#ed9d8c;color:#201616}
pre{font:14px/1.65 Georgia,serif;white-space:pre-wrap;overflow-wrap:anywhere;background:#17191b;border-radius:6px;margin:0;padding:15px}
</style>
