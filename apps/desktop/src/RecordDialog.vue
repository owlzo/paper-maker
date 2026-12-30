<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Check, Plus, X } from 'lucide-vue-next'
import { useLibrary } from './library'
import { category, cleanDoi, foldersOf, newWork, place, tagsFrom, unique } from './catalog'
import { workTypes, type Entry } from './types'

const props = defineProps<{ item?:Entry; project:string }>()
const emit = defineEmits<{ cancel:[]; saved:[work:Entry] }>()
const lib = useLibrary()
const dialog = ref<HTMLDialogElement>()
const title = ref<HTMLInputElement>()
const item = ref<Entry>(props.item ? {...props.item,workType:category(props.item)} : newWork(props.project,'','article-journal'))
const folders = ref(foldersOf(item.value))
const options = computed(()=>unique([...lib.projects.filter(p=>p!=='未分类'),...folders.value]))
const newFolder = ref('')
const tags = ref((item.value.tags || []).join('；'))
const error = ref('')
const saving = ref(false)
const journal = computed(()=>item.value.workType === 'article-journal')
const conference = computed(()=>item.value.workType === 'paper-conference')
onMounted(()=>{dialog.value?.showModal(); title.value?.focus()})
function addFolder() {
  const name=newFolder.value.trim()
  if (name && name!=='未分类' && !folders.value.includes(name)) folders.value.push(name)
  newFolder.value=''
}
async function submit() {
  if (saving.value) return
  addFolder()
  const work=place(item.value,folders.value)
  if (!work.title.trim()) { error.value='请填写题名'; return }
  if (work.title!==props.item?.title) work.inferredTitle=undefined
  if (work.kind==='record') work.name=work.title
  if (work.author !== props.item?.author) work.authorData=undefined
  work.doi=cleanDoi(work.doi)
  work.pmid=work.pmid?.replace(/^PMID[:\s]*/i,'')
  work.arxiv=work.arxiv?.replace(/^arxiv[:\s]*/i,'')
  work.tags=tagsFrom(tags.value)
  saving.value=true
  try { await lib.edit(work); emit('saved',work) }
  catch {error.value='保存失败，请检查本机存储空间'}
  finally {saving.value=false}
}
</script>
<template>
  <dialog ref="dialog" class="lib-dialog record" :aria-label="props.item?'编辑题录':'新建题录'" @click.self="!saving && emit('cancel')" @cancel.prevent="!saving && emit('cancel')">
    <header><h2>{{props.item?'编辑题录':'新建题录'}}</h2><button class="ico" aria-label="关闭" @click="emit('cancel')" :disabled="saving"><X/></button></header>
    <form id="edit-work" class="dialog-body" @submit.prevent="submit">
      <label class="formrow">题名<input v-model.trim="item.title" ref="title" required class="field" placeholder="文献题名"></label>
      <div class="cols">
        <label class="formrow">文献类型<select class="field" v-model="item.workType"><option v-for="(name,k) in workTypes" :key="k" :value="k">{{name}}</option></select></label>
        <label class="formrow">年份<input v-model.trim="item.year" pattern="[0-9]{4}" placeholder="YYYY" class="field"></label>
        <label class="formrow">引用键<input v-model.trim="item.citekey" class="field" placeholder="BibTeX key"></label>
      </div>
      <label class="formrow">作者<input v-model.trim="item.author" class="field" placeholder="姓, 名；姓, 名（多位作者用分号分隔）"></label>
      <div v-if="conference || journal" class="pair">
        <template v-if="journal">
          <label class="formrow">期刊名<input v-model.trim="item.journal" class="field"></label>
          <label class="formrow">刊名缩写<input v-model.trim="item.journalAbbr" class="field"></label>
        </template>
        <template v-else>
          <label class="formrow">会议名称<input v-model.trim="item.conference" class="field"></label>
          <label class="formrow">会议录名称<input v-model.trim="item.bookTitle" class="field"></label>
        </template>
      </div>
      <label v-if="item.workType==='chapter'" class="formrow">书名<input v-model.trim="item.bookTitle" class="field"></label>
      <div class="pair">
        <label class="formrow">DOI<input v-model.trim="item.doi" class="field" placeholder="10.…"></label>
        <label class="formrow">arXiv ID<input v-model.trim="item.arxiv" class="field" placeholder="1706.03762v7"></label>
      </div>
      <details :open="!!(item.pmid || item.publisher || item.volume || item.isbn)">
        <summary>卷期、页码、出版者及其他标识符</summary>
        <div class="issue-fields">
          <label class="formrow">卷<input v-model.trim="item.volume" class="field"></label>
          <label class="formrow">期<input v-model.trim="item.issue" class="field"></label>
          <label class="formrow">页码或文章号<input v-model.trim="item.pageRange" class="field"></label>
        </div>
        <div class="cols">
          <label class="formrow">出版者<input v-model.trim="item.publisher" class="field"></label>
          <label class="formrow">PMID<input v-model.trim="item.pmid" class="field"></label>
          <label class="formrow">ISBN<input v-model.trim="item.isbn" class="field"></label>
        </div>
        <label class="formrow">来源网址<input v-model.trim="item.source" class="field" placeholder="https://"></label>
      </details>
      <div class="formrow">所属文件夹 <small>可多选，留空归入「未分类」</small>
        <div class="checks" v-if="options.length">
          <label v-for="p in options" :key="p"><input type="checkbox" v-model="folders" :value="p">{{p}}</label>
        </div>
        <div class="new-folder"><input class="field" v-model="newFolder" maxlength="48" placeholder="新建文件夹" @keydown.enter.prevent="!$event.isComposing && addFolder()"><button class="ico" type="button" title="加入新文件夹" @click="addFolder"><Plus/></button></div>
      </div>
      <label class="formrow">标签<input v-model="tags" class="field" placeholder="标签之间用逗号或分号分隔"></label>
      <label class="formrow">摘要<textarea rows="3" v-model="item.summary" class="field"></textarea></label>
    </form>
    <p class="error" v-if="error">{{error}}</p>
    <footer><button class="quiet" @click="emit('cancel')" :disabled="saving">取消</button><button class="primary" form="edit-work" :disabled="saving"><Check/>保存</button></footer>
  </dialog>
</template>
<style scoped>
.record{width:min(650px,92vw)}
.pair,.cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.cols{grid-template-columns:1.3fr .8fr 1.2fr}
.cols .formrow,.pair .formrow,.issue-fields .formrow{margin-bottom:15px}
summary{color:#ced2c5;cursor:pointer}
details{border-block:1px solid #3b3e40;padding:12px 0;margin:0 0 14px}
details[open] summary{margin-bottom:14px}
small{color:var(--dim);font-size:12px}
.checks{max-height:108px;overflow:auto}
.new-folder{display:flex;align-items:center;gap:7px;max-width:270px}
.new-folder input{font-size:13px;padding-block:5px}
</style>
