<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowUpRight, Check, Copy, FilePenLine, Folder, Merge, Paperclip, PencilLine, Plus, Quote, RotateCcw, Star, X } from 'lucide-vue-next'
import { category, fileTab, filesOf, foldersOf, type Duplicate } from './catalog'
import { fileSize, useLibrary } from './library'
import { workTypes, type Entry } from './types'
import type { DraftInfo } from './drafts'
import FileIcon from './FileIcon.vue'

const props = defineProps<{item:Entry; similar:Duplicate[]; usage:{paper: DraftInfo;count:number}[]}>()
const emit = defineEmits<{close:[];edit:[];cite:[];attach:[];folder:[];tag:[];filter:[tag:string];merge:[pair:Duplicate];copy:[]}>()
const lib=useLibrary()
const info=computed(()=>{
  const i=props.item
  return [
    ['年份',i.year],['期刊',i.journal],['会议',i.conference],['会议录 / 书名',i.bookTitle],
    ['卷期', [i.volume,i.issue?'('+i.issue+')':''].filter(Boolean).join(' ')],['页码',i.pageRange],['出版者',i.publisher],
    ['DOI',i.doi],['arXiv',i.arxiv],['PMID',i.pmid],['ISBN',i.isbn],['引用键',i.citekey],['网址',i.source],
  ].filter((pair):pair is [string,string]=>!!pair[1])
})
const folders=computed(()=>foldersOf(props.item))
const files=computed(()=>filesOf(props.item))
const showAuthors=ref(false)
const panel=ref<'detail'|'note'>('detail')
async function copyLink(key:string) {
  try {await navigator.clipboard.writeText('zotero://select/library/items/'+key);lib.notify('已复制 Zotero 定位链接')}
  catch {lib.notify('无法访问剪贴板')}
}
</script>
<template>
  <aside class="work-info" aria-label="文献详情">
    <header>
      <button :aria-pressed="panel==='detail'" @click="panel='detail'">信息</button>
      <button :aria-pressed="panel==='note'" @click="panel='note'">笔记 <small v-if="item.extracts?.length || lib.notes[item.id]?.trim()">{{(item.extracts?.length||0)+Number(!!lib.notes[item.id]?.trim())}}</small></button>
      <button v-if="!item.trashedAt" title="编辑题录" class="ico" @click="emit('edit')"><PencilLine/></button>
      <button class="ico" title="收起详情" @click="emit('close')"><X/></button>
    </header>
    <div class="scroller">
      <div class="kind">{{workTypes[category(item)]}}<span v-if="item.trashedAt">已移入回收站</span></div>
      <h3>{{item.title}}</h3>
      <button v-if="item.author" class="authors" :class="{collapsed:!showAuthors}" @click="showAuthors=!showAuthors" title="展开或收起作者">{{ item.author }}</button>
      <div v-if="!item.trashedAt" class="actions">
        <button class="outlined" @click="emit('cite')"><Quote/>引用到论文</button>
        <button class="ico" title="复制参考文献" @click="emit('copy')"><Copy/></button>
      </div>
      <button v-else class="outlined restore" @click="lib.recycle([item],true).catch(()=>lib.notify('恢复失败'))"><RotateCcw/>恢复文献</button>
      <template v-if="panel==='detail'">
        <section v-if="similar.length && !item.trashedAt" class="possible">
          <h4>疑似重复 · {{similar.length}}</h4>
          <div v-for="pair of similar" :key="pair.item.id">
            <small>{{pair.reason}}</small><p>{{pair.item.title}}</p>
            <button @click="emit('merge',pair)"><Merge/>对比并合并</button>
          </div>
        </section>
        <section>
          <h4>附件 <small>{{files.length}}</small>
            <button v-if="!item.trashedAt" class="ico" title="添加 PDF 附件" @click="emit('attach')"><Plus/></button>
          </h4>
          <button v-if="!files.length && !item.trashedAt" class="add" @click="emit('attach')"><Paperclip/>添加本机 PDF</button>
          <div class="attachment" v-for="(file,i) of files" :key="file.blobId">
            <button @click="lib.open(fileTab(item,file))" :disabled="!!item.trashedAt" :title="file.name">
              <FileIcon :kind="file.kind"/><span>{{file.name}}<small>{{fileSize(file.size)}}{{!i && files.length>1?' · 首选':''}}</small></span><ArrowUpRight/>
            </button>
            <button v-if="i && !item.trashedAt" class="ico" title="设为首选附件" @click="lib.preferFile(item,file).catch(()=>lib.notify('保存失败'))"><Star/></button>
          </div>
        </section>
        <section v-if="info.length || item.zoteroKeys?.length || item.source"><dl><template v-for="[label,value] of info" :key="label"><dt>{{label}}</dt><dd>{{value}}</dd></template></dl>
          <button v-for="key of item.zoteroKeys" class="link" :key="key" title="复制 Zotero 定位链接" @click="copyLink(key)"><Copy/>Zotero · {{key}}</button>
        </section>
        <section>
          <h4>文件夹<button v-if="!item.trashedAt" class="ico" title="加入文件夹" @click="emit('folder')"><Plus/></button></h4>
          <div class="folder" v-for="f of folders" :key="f"><Folder/><span>{{f}}</span>
            <button v-if="!item.trashedAt" class="ico" :title="'从「'+f+'」移出'" @click="lib.removeFromFolder([item],f).catch(()=>lib.notify('保存失败'))"><X/></button>
          </div>
          <p v-if="!folders.length" class="minor">未分类</p>
          <h4>标签<button v-if="!item.trashedAt" class="ico" title="管理标签" @click="emit('tag')"><Plus/></button></h4>
          <div v-if="item.tags?.length" class="labels">
            <button v-for="tag of item.tags" :key="tag" @click="emit('filter',tag)">{{tag}}</button>
          </div>
          <button v-else-if="!item.trashedAt" class="minor" @click="emit('tag')">添加标签</button>
        </section>
        <section v-if="usage.length">
          <h4>引用此文献的论文</h4>
          <button class="paper" v-for="{paper,count} of usage" :key="paper.id" @click="lib.open(paper.id)"><FilePenLine/>{{paper.name}}<small>{{count}} 处</small></button>
        </section>
        <section v-if="item.summary"><h4>摘要</h4><p>{{item.summary}}</p></section>
      </template>
      <template v-else>
        <section>
          <h4>我的笔记<small v-if="!item.trashedAt"><Check/>自动保存</small></h4>
          <textarea v-model="lib.notes[item.id]" aria-label="文献笔记" class="field" rows="7" :readonly="!!item.trashedAt" placeholder="记录想法或从 PDF 摘录…"></textarea>
        </section>
        <section v-for="(extract,i) in item.extracts" :key="i"><h4>{{extract.origin}}<small v-if="extract.page">第 {{extract.page}} 页</small></h4><p>{{extract.text}}</p></section>
      </template>
    </div>
  </aside>
</template>
<style scoped>
.work-info{background:#1e2022;display:flex;flex-direction:column;width:clamp(282px,23vw,355px);flex:none;border-left:1px solid #383b3e;color:#eff1f2;font-size:13px;position:relative;z-index:2;overflow-wrap:anywhere;min-height:0}
header,.actions,h4,.attachment,.attachment>button,.folder,.paper,.add,.link{display:flex;align-items:center}
header{height:41px;gap:18px;padding:0 12px 0 19px;background:#212325;border-bottom:1px solid #393c3e;flex:none}
header button{position:relative;color:var(--dim);height:100%}
header button:nth-child(2){margin-right:auto}
header button[aria-pressed=true]{color:#ecf1dc}
header button[aria-pressed=true]:after{content:'';position:absolute;inset:auto 0 -1px;background:#bfdf51;height:2px}
header .ico+.ico{margin-left:-12px}
.ico{width:26px;height:26px;color:var(--dim)}
svg,.ico svg{width:15px;height:15px}
.scroller{padding:19px 18px 38px;min-height:0;overflow:auto;scrollbar-width:thin}
.kind{color:#bdd775;font-size:12px}
.kind span{margin-left:9px;color:#deba86}
h3{margin:8px 0;font-size:17px;line-height:1.46;font-weight:590;letter-spacing:-.1px}
.authors{font-size:13px;color:#b7bdc0;text-align:left;line-height:1.65;cursor:default}
.collapsed{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;cursor:pointer}
.actions{gap:8px;margin:16px 0 4px}
.outlined{font-size:13px;height:31px;background:#2b2f2b;border-color:#555e49;color:#d5e99d}
.restore{margin:12px 0}
section{border-top:1px solid #383b3d;margin-top:16px;padding-top:13px}
h4{margin:0 0 7px;gap:7px;font-size:13px;font-weight:550;min-height:22px}
h4 .ico{margin-left:auto}
small,.minor{font-size:12px;color:var(--dim);font-weight:400}
small svg{height:12px}
.attachment{gap:3px}
.attachment>button:first-child{flex:1;min-width:0;text-align:left;gap:10px;background:#25292b;border:1px solid #3a4043;border-radius:6px;padding:9px}
.attachment>button:hover,.add:hover{border-color:#777f7f}
.attachment+.attachment{margin-top:6px}
.attachment span,.folder span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.attachment .file-icon{width:19px;height:21px;color:#e9a9a1}
.attachment small{display:block;margin-top:4px;font-size:11px}
.attachment svg:last-child{color:var(--dim)}
.add{border:1px dashed #51565b;border-radius:6px;padding:10px;width:100%;gap:8px;justify-content:center;color:#c9d0d1}
dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:8px 14px;margin:0;line-height:1.6}
dt{color:#9fa5a9}dd{margin:0;color:#dce0e2}
.link{color:#b5c7ce;gap:7px;font-size:12px;margin-top:12px}
.folder,.paper{gap:9px;color:#c6cccf;min-height:25px}
.folder .ico{opacity:.5}.folder:hover .ico{opacity:1}
.folder+h4,.minor+h4{margin-top:9px}
.labels{display:flex;gap:6px;flex-wrap:wrap}
.labels button{font-size:12px;color:#c4d6db;background:#2d393d;padding:4px 8px;border-radius:4px;overflow-wrap:anywhere;max-width:100%}
.paper{width:100%;text-align:left;line-height:1.6}
.paper small{margin-left:auto;white-space:nowrap}
.paper:hover,.minor:hover,.link:hover{color:var(--lime)}
p{color:#c3c7ca;line-height:1.75;margin:0;white-space:pre-line}
textarea{resize:vertical;line-height:1.7}
.possible{background:#d8ac5010;border:1px solid #e7c87d40;border-radius:7px;padding:11px}
.possible>div+div{margin-top:9px;border-top:1px solid #493f32;padding-top:9px}
.possible button{font-size:13px;color:#e7ce97;display:flex;align-items:center;gap:6px;margin-top:6px}
.possible h4{color:#e7ce97;margin:0}
</style>
