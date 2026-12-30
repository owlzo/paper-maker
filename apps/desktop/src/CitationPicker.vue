<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Search, X } from 'lucide-vue-next'
import StyleImport from './StyleImport.vue'
import { builtinCount, formatCitations, groups, styleIds, styles, type Source, type Style } from './citations'

const props = defineProps<{ sources: Source[]; fallback?: Source; bst: string }>()
const importError=ref('')
const selected = defineModel<Style>({ required: true })
const dialog = ref<HTMLDialogElement>()
const search = ref<HTMLInputElement>()
const active = ref(false)
const trial = ref(selected.value)
const index = ref(0)
const query = ref('')
const group = ref<typeof groups[number] | ''>('')
const results = computed(() => {
  const terms = query.value.toLowerCase().trim().split(/\s+/)
  return styleIds.filter(id => {
    const s = styles[id]
    if (group.value && group.value !== s.group) return false
    const keywords = [id.replaceAll('-', ' '), s.name, s.short, s.group, s.keywords, s.example].join(' ').toLowerCase()
    return terms.every(term => keywords.includes(term))
  })
})
const examples = computed(() => props.sources.length ? props.sources : props.fallback ? [props.fallback] : [])
const preview = computed(() => {
  const work = examples.value[index.value]
  return active.value && work && results.value.length ? formatCitations([work], trial.value)[0] : undefined
})
function revealTrial() {
  nextTick(() => dialog.value?.querySelector('.choice[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' }))
}
watch(results, list => {
  if (list.length && !list.includes(trial.value)) trial.value = list[0]
  revealTrial()
})
function step(direction: number) {
  const list = results.value
  if (!list.length) return
  trial.value = list[(list.indexOf(trial.value) + direction + list.length) % list.length]
  revealTrial()
}
function installed(id:Style) {
  query.value=group.value=importError.value=''
  trial.value=id
  revealTrial()
}
function open() {
  importError.value=''
  trial.value = selected.value
  query.value = group.value = ''
  index.value = 0
  active.value = true
  dialog.value?.showModal()
  nextTick(() => search.value?.focus())
  revealTrial()
}
function filter(category: typeof group.value) {
  group.value = category
  query.value = ''
  search.value?.focus()
}
function apply() {
  selected.value = trial.value
  dialog.value?.close()
}
</script>

<template>
  <button type="button" class="style-trigger" aria-label="引文样式" aria-haspopup="dialog" :aria-expanded="active"
    :title="'引用样式 · ' + styles[selected].name" @click="open">
    <span>{{ styles[selected].short }}</span><ChevronDown/>
  </button>
  <dialog ref="dialog" aria-label="引用样式" @click.self="dialog?.close()" @close="active = false">
    <div v-if="active" class="catalog">
      <header>
        <h2>引用样式</h2><span>{{ builtinCount }} 种内置样式<span v-if="styleIds.length>builtinCount"> · 已导入 {{styleIds.length-builtinCount}}</span></span>
        <StyleImport @installed="installed" @error="importError=$event"/>
        <button title="关闭" @click="dialog?.close()"><X/></button>
      </header>
      <p class="import-error" v-if="importError">{{importError}}</p>
      <label class="filter">
        <Search/><input ref="search" v-model="query" type="search" placeholder="搜索期刊、缩写或样式，如 Nature、TPAMI、国标"
          aria-label="搜索引用样式" @input="group = ''" @keydown.enter.prevent="!$event.isComposing && results.length && apply()"
          @keydown.down.prevent="!$event.isComposing && step(1)" @keydown.up.prevent="!$event.isComposing && step(-1)">
      </label>
      <nav aria-label="按领域筛选">
        <button :aria-pressed="group === ''" @click="filter('')">全部</button>
        <button v-for="g in groups.filter(g=>g!=='本地导入'||styleIds.length>builtinCount)"  :key="g" :aria-pressed="group === g" @click="filter(g)">{{ g }}</button>
      </nav>
      <div class="content">
        <div class="options">
          <button v-for="id in results" :key="id" type="button" class="choice" :aria-pressed="trial === id"
            :title="styles[id].name" @click="trial = id" @dblclick="apply">
            <Check v-if="selected === id"/><span>{{ styles[id].name }}</span>
            <small>{{ styles[id].example }}</small>
          </button>
          <p v-if="!results.length" class="no-results">没有匹配的样式</p>
        </div>
        <div class="view" v-if="results.length">
          <strong>{{ styles[trial].name }}</strong>
          <div class="sample" v-if="preview">
            <div class="eyebrow">文中引用</div>
            <div class="example">See related work<span class="inline"><span v-for="(part, i) in preview.inline" :key="i" :class="{
              sup: part.superscript, italic: part.italic, bold: part.bold }">{{ part.text }}</span></span>.</div>
            <div class="eyebrow">参考文献</div>
            <div class="example"><span v-for="(part, i) in preview.parts" :key="i"
              :class="{ sup: part.superscript, italic: part.italic, bold: part.bold }">{{ part.text }}</span></div>
          </div>
          <p v-else>插入文献后可查看引文与书目示例。</p>
          <div v-if="preview" class="switcher">
            {{ sources.length ? '单篇示例' : '取自文献库' }}
            <template v-if="examples.length > 1">
              <button title="上一篇" :disabled="!index" @click="index--"><ChevronLeft/></button>
              {{ index + 1 }} / {{ examples.length }}
              <button title="下一篇" :disabled="index >= examples.length - 1" @click="index++"><ChevronRight/></button>
            </template>
          </div>
        </div>
        <div v-else class="view"><p class="no-results">试试刊名缩写，或切换上方分类。</p></div>
      </div>
      <footer>
        <span>{{ bst ? '应用到正文和 Markdown，投稿 PDF 按模板编号。' : '正文、参考文献和导出文件均使用所选样式。' }}</span>
        <button @click="dialog?.close()">取消</button>
        <button class="apply" :disabled="!results.includes(trial)" @click="apply">应用样式</button>
      </footer>
    </div>
  </dialog>
</template>

<style scoped>
button { display:inline-flex; align-items:center; justify-content:center; gap:6px; border-radius:5px; white-space:nowrap; text-align:left; }
button:enabled:hover { background:#ffffff0d; }
button[aria-pressed=true], button[aria-pressed=true]:hover { color:#c2ee32; background:#c2ee321a; }
button.style-trigger:hover:enabled { background:#303436; }
svg { width:17px; height:17px; }

button.style-trigger {
  flex: none; width: 155px; height:32px; background:#232627; border:1px solid #3d4143; color:#dbdcdc;
  font-size:13px; padding:0 8px 0 11px; justify-content:space-between;
}
.style-trigger span { min-width:0; overflow:hidden; text-overflow:ellipsis; }
.style-trigger svg { width:14px; color:#aaa; }
dialog { margin:auto; padding:0; width:min(780px,94vw); max-width:none; max-height:94vh; border:1px solid #474a4c; border-radius:12px; color:#edeff1; background:#1d2022; box-shadow:0 16px 64px #0008; }
dialog::backdrop { background:#0008; }
.catalog { display:flex; flex-direction:column; height:min(560px,91vh); text-align:left; font-size:14px; }
header,footer,.filter,nav,.switcher { display:flex; align-items:center; }
header { padding:15px 20px 12px; gap:12px; }
h2 { margin:0; font-size:18px; font-weight:580; }
header span,footer span,small,.eyebrow,.switcher,.no-results { color:#b0b6b7; font-size:12px; }
.import-error{color:#ffbcaa;margin:0 20px 10px;overflow-wrap:anywhere}
.view strong,.choice span{overflow-wrap:anywhere}
header button { width:26px; height:26px; }
.filter { margin:0 20px; background:#121416; border:1px solid #3e4244; gap:9px; border-radius:6px; color:#bfc5c6; padding:8px 12px; }
.filter:focus-within { border-color:#adce41; }
.filter input { background:none; color:white; border:0; outline:0; flex:1; min-width:0; }
nav { margin:10px 20px; gap:8px;overflow:auto;flex:none; }
nav button { padding:5px 12px; font-size:13px; color:#c8cbcc; }
.content { display:grid; grid-template-columns:46% minmax(0,1fr); flex:1; min-height:0; border-block:1px solid #373a3b; }
.options,.sample { overflow:auto; scrollbar-width:thin; scrollbar-color:#535656 transparent; }
.options { padding:8px 9px; }
button.choice { width:100%; padding:10px 10px 10px 31px; min-height:40px; justify-content:space-between; position:relative; white-space:normal; line-height:1.35; }
.choice svg { position:absolute; left:8px; width:15px; color:#c2ee32; }
.choice small { white-space:nowrap; }
.no-results { text-align:center; padding-top:20px; }
.view { display:flex; flex-direction:column; min-height:0; border-left:1px solid #373a3b; padding:18px 20px 12px; gap:12px; background:#191b1d; }
.view strong { font-weight:570; font-size:16px; }
.sample { flex:1; border-radius:5px; background:#fffefa; padding:18px 20px; color:#20211f; user-select:text; -webkit-user-select:text; }
.eyebrow { color:#686a65; margin:0 0 6px; }
.eyebrow:not(:first-child) { border-top:1px solid #dedfd9; margin-top:15px; padding-top:14px; }
.example { font:16px/1.45 "Times New Roman","Songti SC",serif; overflow-wrap:anywhere; }
.inline { margin-left:.2em; background:#e9f5b2; border-radius:2px; padding:1px 3px; }
.italic{font-style:italic}.bold{font-weight:700}.sup{vertical-align:super;font-size:.78em}
.switcher { height:21px; gap:6px; font-variant-numeric:tabular-nums; }
.switcher button { width:23px; height:23px; }
.switcher button:first-child { margin-left:auto; }
footer { gap:9px; padding:13px 20px; }
footer span { margin-right:auto; }
footer button { height:32px; padding:0 14px; }
footer button.apply { background:#c2ee32; color:#202512; font-weight:600; }
footer button.apply:hover:enabled { background:#d4fb5a; }
@container (max-width: 800px) {
  button.style-trigger { width:139px; }
}
</style>
