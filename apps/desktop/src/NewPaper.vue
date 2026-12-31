<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { Check, ChevronDown, Folder, Quote, Sparkles, X } from 'lucide-vue-next'
import { preferences } from './settings'
import { groups, savedStyle, styleIds, styles, type Style } from './citations'
import { layouts, savedTemplate, templateIds, type Template } from './paper'

const props = defineProps<{
  projects: string[]
  initialProject: string
  suggestedName: string
  error: string
  citing?: string
  writingReply?: boolean
}>()
const emit = defineEmits<{
  cancel: []
  create: [paper: { name: string; project: string; template: Template; style: Style }]
}>()
const dialog = ref<HTMLDialogElement>()
const nameField = ref<HTMLInputElement>()
const folderField = ref<HTMLInputElement>()
const name = ref(props.suggestedName)
const initial = props.projects.includes(props.initialProject) ? props.initialProject : props.projects[0] || ''
const folder = ref(initial)
const newFolder = ref('')
const project = computed(() => folder.value || newFolder.value.trim())
const existingFolder = computed(() => !folder.value && props.projects.includes(project.value))
const style = ref<Style>(savedStyle(preferences.value.style))
const template = ref<Template>(savedTemplate(preferences.value.template))
const layout = computed(() => layouts[template.value])
const previews = import.meta.glob('./template-previews/*.webp', { eager: true, import: 'default' }) as Record<string, string>
const options = groups.map(group => ({ group, ids: styleIds.filter(id => styles[id].group === group) })).filter(g=>g.ids.length)

onMounted(() => {
  dialog.value?.showModal()
  nameField.value?.focus()
  nameField.value?.select()
})
onBeforeUnmount(() => dialog.value?.close())

function chooseFolder() {
  if (!folder.value) nextTick(() => folderField.value?.focus())
}
function submit() {
  if (!name.value.trim() || !project.value || existingFolder.value) return
  emit('create', { name: name.value.trim(), project: project.value, template: template.value, style: style.value })
}
</script>

<template>
  <dialog ref="dialog" aria-label="新建论文" @keydown.stop @cancel.prevent="emit('cancel')" @click.self="emit('cancel')">
    <form @submit.prevent="submit">
      <header>
        <h2>新建论文</h2>
        <button class="ico" type="button" aria-label="关闭" @click="emit('cancel')"><X/></button>
      </header>
      <section>
        <p v-if="writingReply" class="citation"><Sparkles/>创建后将这条 AI 回答插入正文</p>
        <p v-if="citing" class="citation"><Quote/><span :title="citing">创建后插入引用「{{ citing }}」</span></p>
        <label class="formrow">论文名称
          <input ref="nameField" v-model="name" autofocus required class="field" placeholder="输入论文名称" autocomplete="off"/>
        </label>
        <div class="settings">
          <div class="formrow">
            <label for="paper-project">所属文件夹</label>
            <div class="choice">
              <Folder/>
              <select id="paper-project" v-model="folder" class="field" @change="chooseFolder">
                <option v-for="item in projects" :key="item" :value="item">{{ item }}</option>
                <option value="">＋ 新建文件夹</option>
              </select>
              <ChevronDown/>
            </div>
            <input v-if="!folder" ref="folderField" v-model="newFolder" class="field" aria-label="新文件夹名称"
              placeholder="输入文件夹名称" maxlength="48" required/>
          </div>
          <div class="formrow">
            <label for="paper-style">引用样式</label>
            <div class="choice">
              <Quote/>
              <select id="paper-style" v-model="style" class="field">
                <optgroup v-for="entry in options" :key="entry.group" :label="entry.group">
                  <option v-for="id in entry.ids" :key="id" :value="id">{{ styles[id].name }}</option>
                </optgroup>
              </select>
              <ChevronDown/>
            </div>
          </div>
        </div>
        <fieldset>
          <legend>论文模板</legend>
          <div class="templates">
            <label v-for="id in templateIds" :key="id" :data-layout="id" :title="layouts[id].detail">
              <input v-model="template" type="radio" name="template" :value="id" :aria-label="layouts[id].name"/>
              <img :src="previews['./template-previews/' + id + '.webp']" alt="" draggable="false"/>
              <span>{{ layouts[id].name }}</span>
              <small>{{ layouts[id].columns === 2 ? '双栏' : '单栏' }}</small>
              <i v-if="template === id"><Check/></i>
            </label>
          </div>
        </fieldset>
        <p class="binding" aria-live="polite">{{ layout.bst
          ? '正文和 Markdown 使用所选引用样式，投稿 PDF 按模板编号。'
          : '正文、参考文献和导出文件均使用所选引用样式。' }}</p>
      </section>
      <footer>
        <p v-if="existingFolder || error" role="alert" class="error">{{ existingFolder ? '文件夹已存在，请从列表选择' : error }}</p>
        <button type="button" class="cancel" @click="emit('cancel')">取消</button>
        <button class="primary" type="submit" :disabled="!name.trim() || !project || existingFolder">创建论文</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
dialog {
  margin:auto; padding:0; width:min(774px,94vw); max-width:none; max-height:96vh;
  background:#1d2022; color:#edeff1; border:1px solid #484b4d; border-radius:12px; box-shadow:0 18px 70px #0009;
}
dialog::backdrop { background:#0009; }
form { display:flex; flex-direction:column; max-height:94vh; }
header,footer,.citation { display:flex; align-items:center; gap:10px; }
header,footer { flex:none; padding:14px 22px; }
header { justify-content:space-between; border-bottom:1px solid var(--border); }
h2 { font-size:18px; font-weight:600; margin:0; }
header button { color:#c4c8c8; width:29px; height:29px; }
section { padding:18px 22px 15px; overflow:auto; scrollbar-width:thin; }
.citation { font-size:13px; margin:0 0 14px; color:#ced1d2; }
.citation svg { width:15px; color:var(--lime); }
.citation span { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.settings { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
.formrow { min-width:0; }
.field { height:38px; padding-block:7px; }
.choice { position:relative; }
.choice select { appearance:none; padding-inline:36px 32px; cursor:pointer; text-overflow:ellipsis; }
.choice svg { position:absolute; top:50%; transform:translateY(-50%); pointer-events:none; width:16px; color:#b7bcbd; }
.choice svg:first-child { left:12px; }
.choice svg:last-child { right:10px; }
fieldset,legend { border:0; padding:0; margin:0; min-width:0; font-size:14px; color:#d6d9db; }
.templates { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; margin-top:8px; }
.templates label {
  display:flex; position:relative; flex-direction:column; align-items:center; gap:3px;
  padding:10px 5px 8px; color:#ebecee; background:#242729; border:1px solid #3e4244;
  border-radius:7px; cursor:pointer; user-select:none; -webkit-user-select:none;
}
.templates label:hover { border-color:#606568; background:#2b2f31; }
.templates label:has(:checked) { background:#292f1f; border-color:var(--lime); color:var(--lime); }
.templates label:has(:focus-visible) { outline:1px solid var(--lime); outline-offset:2px; }
.templates input { position:absolute; width:1px; height:1px; opacity:0; }
.templates img { height:clamp(72px,13vh,120px); margin-bottom:4px; box-shadow:0 2px 9px #0005; }
.templates small { color:var(--dim); font-size:12px; }
.templates i { position:absolute; top:7px; right:7px; display:grid; place-items:center; width:18px; height:18px; background:var(--lime); color:#202512; border-radius:50%; }
.templates i svg { width:13px; height:13px; stroke-width:2.6; }
.binding { margin:12px 0 0; color:var(--dim); font-size:13px; line-height:1.5; }
footer { justify-content:flex-end; border-top:1px solid var(--border); }
footer p { margin:0 auto 0 0; max-height:60px; overflow:auto; }
footer button { height:35px; padding-inline:16px; flex:none; font-size:14px; border-radius:5px; }
.cancel:hover { background:var(--hover); }
@media (max-height:700px) {
  header,footer { padding-block:10px; }
  section { padding-block:12px; }
  .formrow { margin-bottom:10px; }
  .templates label { padding:7px 4px; flex-flow:row wrap; justify-content:center; gap:6px; font-size:13px; }
  .templates img { width:100%; object-fit:contain; height:clamp(56px,11vh,75px); box-shadow:none; margin:0; }
  .binding { margin-top:8px; }
}
</style>
