<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { ArrowLeft, Check, FileUp, FolderOpen, HardDrive, Import, LoaderCircle, Search, X } from 'lucide-vue-next'
import { invoke } from '@tauri-apps/api/core'
import { sampleRecords, missingSamples, loadSampleFiles } from './samplePapers'
import { preferences } from './settings'
import { native, useLibrary } from './library'
import { foldersOf, matches, place } from './catalog'
import { applyPlans, planImport, problem, readInputs, zoteroPages, type Plan } from './imports'
import { annotationScopes, collectionPaths, fromZotero, type ImportSet } from './zotero'

const props = defineProps<{ initial:string; files?:File[]; zotero:boolean }>()
const emit = defineEmits<{ cancel:[]; complete:[ids:string[],project:string,summary:string] }>()
const lib = useLibrary()
const modal = ref<HTMLDialogElement>()
const fileInput = ref<HTMLInputElement>()
const folderInput = ref<HTMLInputElement>()
const target = ref(lib.projects.includes(props.initial) ? props.initial : '未分类')
const source = ref<'files'|'zotero'>(props.zotero ? 'zotero' : 'files')
const paths = shallowRef<Map<string,string>>()
const collection = ref('')
const preserve = ref(preferences.value.preserveCollections)
const copy = ref(false)
const samples = ref(false)
const withPdfs = ref(native)
const downloads = shallowRef<AbortController>()
const busy = ref('')
const saving = ref(false)
const error = ref('')
const warnings = ref<string[]>([])
const plans = ref<Plan[]>([])
const query = ref('')
const onlySimilar = ref(false)
const summary = ref('')
const ids = ref<string[]>([])
const limit = ref(100)
const controller = new AbortController()
const signal = controller.signal
const filtered = computed(()=>plans.value.filter(p=>(!onlySimilar.value || p.choices.length) && matches(p.work,query.value)))
const selected = computed(()=>plans.value.filter(p=>p.enabled && (!p.standalone || !p.files[0]?.zoteroKey || copy.value)))
const missing = computed(() => samples.value ? missingSamples(plans.value,lib.references) : [])
const allChecked = computed(()=>filtered.value.length > 0 && filtered.value.every(p=>p.enabled))
const available = computed(()=>new Set([...selected.value.map(p=>p.work.id),...lib.items.map(w=>w.id)]))
const associated = computed(()=>selected.value.filter(p=>p.target && available.value.has(p.target)).length)
const remotePdfs = computed(()=>plans.value.reduce((n,p)=>n+p.files.filter(f=>f.zoteroKey).length,0))
const needsReview = computed(()=>plans.value.filter(p=>p.choices.length).length)
const canPreview = computed(()=>!!plans.value.length && !summary.value)
const scopes = computed(()=>Array.from(paths.value || []).sort((a,b)=>a[1].localeCompare(b[1],'zh')))
const readProgress = (n:number,total?:number) => {busy.value='正在读取 Zotero · '+n+(total ? ' / '+total : '')}
onMounted(()=>{
  modal.value?.showModal()
  if (props.files?.length) read(props.files)
})
onUnmounted(()=>controller.abort())
function finish() {
  if (saving.value) return
  if (ids.value.length) emit('complete',ids.value,samples.value?'AI 论文':target.value,summary.value)
  else emit('cancel')
}
function reset() {
  samples.value=false
  plans.value=[]
  error.value=query.value=summary.value=''
  warnings.value=[]
  onlySimilar.value=false
  limit.value=100
}
async function preview(batch:ImportSet) {
  warnings.value=batch.warnings
  if (!batch.entries.length) throw Error('没有可导入的文献，请检查文件或更换集合。')
  if (!preserve.value && !samples.value) {
    for (const entry of batch.entries) entry.work=place(entry.work,[target.value])
  }
  busy.value='正在核对题录和附件…'
  plans.value=await planImport(batch,lib)
}
async function read(files:File[], folder=false) {
  if (busy.value || !files.length || !lib.ready) return
  reset()
  busy.value='正在解析文件…'
  try { await preview(await readInputs(files,target.value,folder)) }
  catch(e) { error.value=problem(e) }
  finally {
    busy.value=''
    if (fileInput.value) fileInput.value.value=''
    if (folderInput.value) folderInput.value.value=''
  }
}
async function showSamples() {
  reset()
  samples.value=true
  withPdfs.value=native
  try { await preview(sampleRecords()) }
  catch(e) { error.value=problem(e); samples.value=false }
  finally { busy.value='' }
}
async function connect() {
  reset()
  busy.value='正在连接 Zotero…'
  try { paths.value=collectionPaths(await zoteroPages('collections','',signal,readProgress)); collection.value='' }
  catch(e) { error.value=problem(e); paths.value=undefined }
  finally {busy.value=''}
}
async function loadZotero() {
  reset()
  busy.value='正在读取文献…'
  try {
    const entries=await zoteroPages('items',collection.value,signal,readProgress)
    const pages = collection.value ? annotationScopes(entries) : []
    let incomplete=''
    for (const [i,keys] of pages.entries()) {
      try {
        const records=await zoteroPages('annotations',keys,signal,()=>{busy.value='正在读取批注 · '+(i+1)+' / '+pages.length})
        for (const record of records) entries.push(record)
      } catch (e) {
        signal.throwIfAborted()
        incomplete='部分批注无法读取，其他内容仍可导入。'+problem(e)
        break
      }
    }
    const batch=fromZotero(entries,paths.value!,target.value,true)
    if (incomplete) batch.warnings.push(incomplete)
    await preview(batch)
  } catch(e) { error.value=problem(e) }
  finally {busy.value=''}
}
function toggleAll() {
  const enabled=!allChecked.value
  for (const p of filtered.value) p.enabled=enabled
}
function counts(p:Plan) {
  const groups=foldersOf(p.work)
  return [p.work.year,p.work.author.split(';')[0],groups.join('、'),
    p.files.length ? p.files.length+' 个附件' : '',p.work.extracts?.length ? p.work.extracts.length+' 条笔记或批注' : ''].filter(Boolean).join(' · ')
}
async function submit() {
  if (busy.value || !selected.value.length) return
  saving.value=true
  busy.value='正在保存到本机…'
  error.value=''
  try {
    if (samples.value && native && withPdfs.value && missing.value.length) {
      downloads.value=new AbortController()
      warnings.value.push(...await loadSampleFiles(missing.value,
        arxiv => invoke<ArrayBuffer>('sample_pdf',{arxiv}), status => { busy.value=status },downloads.value.signal))
      downloads.value=undefined
    }
    const r=await applyPlans(plans.value,lib,copy.value,(n,t)=>{busy.value='正在保存到本机 · '+n+' / '+t})
    ids.value=r.ids
    warnings.value.push(...r.errors)
    summary.value=['新增 '+r.added+' 条',r.linked?'关联 '+r.linked+' 条':'',r.copied?'复制 '+r.copied+' 个附件':'',
      r.reused?'复用 '+r.reused+' 个附件':'',r.skipped?'跳过 '+r.skipped+' 条':''].filter(Boolean).join(' · ')
    if (!warnings.value.length) emit('complete',ids.value,samples.value?'AI 论文':target.value,summary.value)
  } catch(e) { error.value=problem(e) }
  finally {downloads.value=undefined; saving.value=false; busy.value=''}
}
</script>

<template>
  <dialog ref="modal" class="lib-dialog import-library" :class="{wide:canPreview}" aria-label="导入文献"
    @cancel.self.prevent="finish" @click.self="finish" @dragover.stop.prevent @drop.stop.prevent="!canPreview && !summary && read(Array.from($event.dataTransfer?.files||[]))">
    <header>
      <button v-if="canPreview && !busy" class="ico" @click="reset" aria-label="重新选择"><ArrowLeft/></button>
      <h2>{{summary?'导入结果':canPreview?'核对文献':'导入文献'}}</h2>
      <button class="ico" :disabled="saving" aria-label="关闭" @click="finish"><X/></button>
    </header>
    <div v-if="busy" class="working" role="status"><LoaderCircle/>{{busy}}
      <button v-if="downloads" class="quiet" @click="downloads.abort()">跳过剩余下载</button>
    </div>
    <div v-else-if="summary" class="dialog-body">
      <h3>{{summary}}</h3><p class="hint">已保存在 Paper Maker 本地资料库。请核对以下提示。</p>
    </div>
    <div v-else-if="!plans.length" class="dialog-body">
      <nav><button :aria-pressed="source==='files'" @click="source='files';reset()"><FileUp/>从文件导入</button>
        <button :aria-pressed="source==='zotero'" @click="source='zotero';reset()"><HardDrive/>从 Zotero 导入</button></nav>
      <label class="formrow">存放到<select class="field" v-model="target"><option v-for="p of lib.projects" :key="p">{{p}}</option></select></label>
      <input type="file" hidden multiple accept=".pdf,.csv,.ris,.nbib,.enw,.bib,.bibtex,.biblatex,.json,.rdf" ref="fileInput" @change="read(Array.from(fileInput?.files||[]))">
      <input type="file" hidden webkitdirectory multiple ref="folderInput" @change="read(Array.from(folderInput?.files||[]),true)">
      <template v-if="source==='files'">
        <button class="drop-zone" :disabled="!lib.ready" @click="fileInput?.click()">
          <Import/><strong>选择文件或拖放到这里</strong>
          <span>PDF、CSV、RIS、PubMed、EndNote Tagged<br>CSL JSON、BibTeX、BibLaTeX、Zotero RDF</span>
        </button>
        <p class="hint">先预览，再保存到本机。单个附件最大 100 MB，题录文件最大 32 MB。</p>
        <button class="samples" :disabled="!lib.ready" @click="showSamples">
          <strong>导入 AI 示例</strong><span>6 篇论文 · Transformer、BERT、RAG 等</span>
        </button>
      </template>
      <template v-else>
        <article v-if="native">
          <strong>连接此电脑上的 Zotero</strong>
          <p class="hint">打开 Zotero，在「设置 → 高级」允许本机其他应用与 Zotero 通信。只读个人库中的题录、子笔记和批注文字。无需账号或密钥，PDF 可选。</p>
          <button v-if="!paths" class="outlined" :disabled="!lib.ready" @click="connect"><HardDrive/>连接本机 Zotero</button>
          <template v-else>
            <label class="formrow">选择来源<select v-model="collection" class="field"><option value="">我的文库 · 全部文献</option>
              <option v-for="[key,path] of scopes" :key="key" :value="key">{{path}}</option></select></label>
            <div><button class="primary" @click="loadZotero">读取并预览</button><button class="quiet" @click="connect">刷新集合</button></div>
          </template>
        </article>
        <article>
          <strong>导入 Zotero 导出文件夹</strong>
          <p class="hint">在 Zotero 里导出为 Zotero RDF，勾选「导出文件」和「导出笔记」，选择含 .rdf 和 files 的整个文件夹。</p>
          <button class="outlined" @click="folderInput?.click()"><FolderOpen/>选择 RDF 文件夹</button>
          <button class="quiet" @click="fileInput?.click()">仅选题录文件</button>
        </article>
        <p v-if="!native" class="hint">浏览器预览支持文件迁移。直接连接本机 Zotero 请使用桌面版。</p>
      </template>
      <label class="checkline"><input type="checkbox" v-model="preserve">保留 Zotero 集合，子集合按完整路径显示</label>
    </div>
    <template v-else>
      <div class="preview-head">
        <div class="tools">
          <label class="field search-field"><Search/><input v-model="query" placeholder="查找题名、作者或标签" aria-label="筛选待导入文献"></label>
          <label class="checkline"><input type="checkbox" v-model="onlySimilar">仅看相似项 {{needsReview}}</label>
        </div>
        <template v-if="samples">
          <p class="hint">文献将加入「AI 论文」。导入全部六篇后，可在「论文写作」打开英文排版样稿。</p>
          <label v-if="native && missing.length" class="checkline">
            <input type="checkbox" v-model="withPdfs">确认后从 arXiv 下载 {{missing.length}} 篇 PDF 到本机，已有 PDF 会跳过
          </label>
          <p v-else-if="!native" class="hint">浏览器预览仅导入题录。桌面版可同时下载原文。</p>
        </template>
        <p v-else class="hint">{{target==='未分类'?'保留已有归属，无归属的文献放入「未分类」':'同时加入「'+target+'」'}}。关联会补齐空字段和临时题名，合并标签和归属。</p>
        <label v-if="remotePdfs" class="checkline"><input v-model="copy" type="checkbox">同时复制已下载的 PDF 到本机（共 {{remotePdfs}} 个）</label>
      </div>
      <div class="preview-label"><label><input type="checkbox" :checked="allChecked" :indeterminate="!allChecked && filtered.some(p=>p.enabled)" @change="toggleAll"> 选中筛选结果（{{filtered.length}}）</label><span>导入方式</span></div>
      <div class="preview-list">
        <div v-for="p in filtered.slice(0,limit)" :key="p.work.id" class="incoming" :class="{skip:!p.enabled}">
          <label><input type="checkbox" v-model="p.enabled" :disabled="p.standalone && !!p.files[0]?.zoteroKey && !copy">
            <span><strong :title="p.work.title">{{p.work.title}}</strong><small :title="counts(p)">{{counts(p)}}</small>
              <small v-if="p.choices.length" class="similar">{{p.choices[0].reason}} · {{p.choices[0].item.title}}</small>
            </span>
          </label>
          <select v-if="p.choices.length" v-model="p.target" :aria-label="'导入方式 '+p.work.title" :disabled="!p.enabled" :title="p.choices.find(c=>c.item.id===p.target)?.item.title">
            <option value="">保留为独立文献</option>
            <option v-for="c of p.choices" :key="c.item.id" :value="c.item.id" :disabled="!available.has(c.item.id)">{{!available.has(c.item.id)?'新增 · 目标未选中':p.choices.length===1?'关联匹配的文献':'关联 · '+c.item.title}}</option>
          </select>
          <span v-else>{{p.standalone && p.files[0]?.zoteroKey && !copy ? '需勾选复制 PDF' : '新增'}}</span>
        </div>
        <button v-if="filtered.length>limit" @click="limit+=100" class="quiet">再显示 100 条</button>
        <p v-if="!filtered.length" class="hint">没有匹配的文献</p>
      </div>
    </template>
    <div v-if="warnings.length && !busy" class="warnings">{{warnings.join('\n')}}</div>
    <p class="error" v-if="error">{{error}}</p>
    <footer v-if="summary || canPreview" v-show="!busy">
      <button v-if="summary" class="primary" @click="finish">完成</button>
      <template v-else><small>已选 {{selected.length}} 条 · 将关联 {{associated}} 条</small>
        <button class="quiet" @click="finish">取消</button><button class="primary" :disabled="!selected.length" @click="submit"><Check/>确认导入</button>
      </template>
    </footer>
  </dialog>
</template>
<style scoped>
.samples{margin-top:16px;border-radius:8px;width:100%;padding:14px;background:#2b3024;color:var(--lime);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.samples span{color:#c1c9b4;font-size:13px}
.samples:hover{background:#343c29}
.import-library.wide{width:min(750px,94vw)}
nav,.working,.checkline,.tools,.preview-label,.incoming,.incoming label{display:flex;align-items:center;gap:10px}
nav{padding:4px;background:#151718;border-radius:8px;margin-bottom:19px;gap:3px}
nav button{flex:1;font-size:14px;padding:9px;color:#b2b8bb;border-radius:5px}
nav svg{width:16px;margin-right:7px}
nav button[aria-pressed=true]{color:#e6f2bf;background:#34392a}
article{padding:16px 17px;border:1px solid #3d4144;background:#1b1d1f;border-radius:9px}
article+article{margin-top:12px}
article .hint{margin-bottom:12px}
article .formrow{gap:6px;margin-top:12px}
.checkline{font-size:13px;margin-top:16px;color:#d7dadb;cursor:pointer}
.working{min-height:160px;justify-content:center}
.working svg{color:var(--lime);animation:spin 1s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.preview-head{padding:15px 22px}
.tools{gap:20px}.tools .checkline{white-space:nowrap;margin:0}
.preview-label{justify-content:space-between;padding:10px 23px;background:#292c2d;color:#bcc1c3;font-size:13px}
.preview-list{padding:0 23px;overflow:auto;min-height:92px;max-height:46vh;scrollbar-width:thin}
.incoming{padding:13px 0;gap:16px;border-bottom:1px solid #373a3d}
.incoming label{min-width:0;flex:1;cursor:pointer}
.incoming label span{min-width:0}
.incoming strong,.incoming small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:450}
.incoming small,.incoming>span{font-size:12px;color:var(--dim);margin-top:5px}
.incoming select{width:171px;font-size:13px;padding:6px 28px 6px 9px;background-color:#292d2f;border:1px solid #484d50;border-radius:5px;text-overflow:ellipsis}
.incoming .similar,.warnings{color:#e4ce98}
.incoming.skip label span{opacity:.45}
.warnings{white-space:pre-line;max-height:16vh;overflow:auto;padding:10px 22px;line-height:1.7;font-size:13px;background:#e9ab3e0c;overflow-wrap:anywhere}
</style>
