<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronDown, RotateCcw, Save, Search, Trash2, X } from 'lucide-vue-next'
import {
  LAYOUT_FIELDS, LAYOUT_GROUPS, deleteLayoutPreset, isValidLayoutValue, listLayoutPresets, saveLayoutPreset,
  type LayoutField, type LayoutPreset, type LayoutTokens, type LayoutValue,
} from './layoutTokens'
import { layouts, type Template } from './paper'

const props = defineProps<{
  template: Template
  tokens: LayoutTokens          // effective values (template defaults + overrides)
  overrides: LayoutTokens       // only keys changed from the template
  open: boolean
}>()
const emit = defineEmits<{
  update: [key: string, value: LayoutValue]
  reset: [key: string]
  resetAll: []
  applyPreset: [preset: LayoutPreset]
  close: []
}>()

const query = ref('')
const onlyChanged = ref(false)
// First two groups start open; the rest collapse to keep the panel scannable.
const collapsed = ref<Record<string, boolean>>(
  Object.fromEntries(LAYOUT_GROUPS.map((group, index) => [group, index > 1])),
)
const presets = ref<LayoutPreset[]>(listLayoutPresets())
const saveName = ref('')
const message = ref('')
const error = ref('')

const changedCount = computed(() => Object.keys(props.overrides).length)
const filtering = computed(() => !!query.value.trim() || onlyChanged.value)

const groups = computed(() => {
  const needle = query.value.trim().toLowerCase()
  return LAYOUT_GROUPS.map(group => {
    const fields = LAYOUT_FIELDS.filter(field => {
      if (field.group !== group) return false
      if (onlyChanged.value && !(field.key in props.overrides)) return false
      if (needle && !field.label.toLowerCase().includes(needle) && !field.key.toLowerCase().includes(needle)) return false
      return true
    })
    const changed = LAYOUT_FIELDS.filter(field => field.group === group && field.key in props.overrides).length
    return { group, fields, changed }
  }).filter(part => !filtering.value || part.fields.length)
})

function isOpen(group: string) {
  return filtering.value || !collapsed.value[group]
}
function toggleGroup(group: string) {
  if (filtering.value) return
  collapsed.value = { ...collapsed.value, [group]: !collapsed.value[group] }
}
function refreshPresets() { presets.value = listLayoutPresets() }
watch(() => props.open, open => {
  if (open) {
    refreshPresets()
    message.value = ''
    error.value = ''
  }
})

function numberValue(field: LayoutField, event: Event) {
  const input = event.target as HTMLInputElement
  const value = input.valueAsNumber
  if (!isValidLayoutValue(field, value)) { input.value = String(props.tokens[field.key]); return }
  emit('update', field.key, value)
}
function selectValue(field: LayoutField, event: Event) {
  const value = (event.target as HTMLSelectElement).value
  if (isValidLayoutValue(field, value)) emit('update', field.key, value)
}
function toggleValue(field: LayoutField, event: Event) {
  emit('update', field.key, (event.target as HTMLInputElement).checked)
}
function changed(key: string) { return key in props.overrides }
function display(key: string) {
  const value = props.tokens[key]
  return typeof value === 'number' ? Number(value.toFixed(2)) : value
}

function savePreset() {
  error.value = ''
  message.value = ''
  try {
    const preset = saveLayoutPreset(saveName.value, props.template, props.overrides)
    refreshPresets()
    saveName.value = ''
    message.value = '已保存“' + preset.name + '”'
  } catch (e) { error.value = e instanceof Error ? e.message : '保存失败' }
}
function removePreset(id: string) {
  deleteLayoutPreset(id)
  refreshPresets()
  message.value = ''
}
</script>

<template>
  <aside class="workbench" :class="{ open }" :aria-hidden="!open" :inert="!open" aria-label="版式工作台"
    @keydown.esc.stop="emit('close')">
    <header>
      <div class="title">
        <strong>版式工作台</strong>
        <span :title="'基于 ' + layouts[template].name + ' · 边距、字体、字号用于编辑区与即时预览；PDF 仅应用行距、段间距与首行缩进'">基于 {{ layouts[template].name }}</span>
      </div>
      <button class="icon-btn" type="button" title="关闭版式工作台（Esc）" aria-label="关闭版式工作台" @click="emit('close')"><X/></button>
    </header>

    <div class="body">
      <section class="presets">
        <h3>我的模板</h3>
        <ul v-if="presets.length">
          <li v-for="preset in presets" :key="preset.id">
            <button type="button" class="apply-preset" :title="'套用 ' + preset.name"
              @click="emit('applyPreset', preset)">
              <span>{{ preset.name }}</span>
              <small>{{ layouts[preset.base as Template]?.name || preset.base }} · {{ Object.keys(preset.tokens).length }} 项</small>
            </button>
            <button type="button" class="remove-preset" :title="'删除模板 ' + preset.name" aria-label="删除模板" @click="removePreset(preset.id)"><Trash2/></button>
          </li>
        </ul>
        <div class="save-row">
          <input v-model="saveName" type="text" maxlength="40" placeholder="模板名称"
            aria-label="自定义模板名称" @keydown.enter="savePreset"/>
          <button type="button" :disabled="!saveName.trim()" @click="savePreset"><Save/>保存</button>
        </div>
        <p v-if="error" class="err" role="alert">{{ error }}</p>
        <p v-else-if="message" class="ok" role="status">{{ message }}</p>
      </section>

      <div class="filters">
        <label class="search">
          <Search/>
          <input v-model="query" type="search" placeholder="搜索设置项，如“字号”“行距”" aria-label="搜索版式设置"/>
        </label>
        <label class="only-changed"><input v-model="onlyChanged" type="checkbox"/>仅看已修改<span v-if="changedCount">{{ changedCount }}</span></label>
      </div>

      <p v-if="!groups.length" class="empty no-match">没有匹配的设置项</p>
      <section v-for="part in groups" :key="part.group" class="group">
        <button type="button" class="group-head" :aria-expanded="isOpen(part.group)" @click="toggleGroup(part.group)">
          <span class="group-name">{{ part.group }}</span>
          <em v-if="part.changed" class="badge" :title="part.changed + ' 项已修改'">{{ part.changed }}</em>
          <ChevronDown class="chevron" :class="{ open: isOpen(part.group) }"/>
        </button>
        <div v-show="isOpen(part.group)" class="fields">
          <div v-for="field in part.fields" :key="field.key" class="field" :class="{ changed: changed(field.key) }">
            <div class="field-head">
              <span class="label" :title="field.label">{{ field.label }}</span>
              <template v-if="field.type === 'number'">
                <span class="value">
                  <input class="num" type="number" :min="field.min" :max="field.max" :step="field.step"
                    :value="display(field.key)" :aria-label="field.label + '数值'" @change="numberValue(field, $event)"/>
                  <em>{{ field.unit }}</em>
                </span>
              </template>
              <input v-else-if="field.type === 'toggle'" type="checkbox" class="switch" :checked="!!tokens[field.key]"
                :aria-label="field.label" @change="toggleValue(field, $event)"/>
              <button v-if="changed(field.key)" type="button" class="reset-one" title="恢复模板默认值" aria-label="恢复默认值"
                @click="emit('reset', field.key)"><RotateCcw/></button>
            </div>
            <input v-if="field.type === 'number'" class="range" type="range" :min="field.min" :max="field.max"
              :step="field.step" :value="display(field.key)" :aria-label="field.label" @input="numberValue(field, $event)"/>
            <select v-else-if="field.type === 'select'" :value="tokens[field.key]" :aria-label="field.label"
              @change="selectValue(field, $event)">
              <option v-for="option in field.options" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </div>
        </div>
      </section>
    </div>

    <footer>
      <span>{{ changedCount ? changedCount + ' 项已修改' : '模板默认值' }}</span>
      <button type="button" :disabled="!changedCount" @click="emit('resetAll')"><RotateCcw/>全部恢复</button>
    </footer>
  </aside>
</template>

<style scoped>
.workbench {
  position: absolute;
  top: 0; right: 0; bottom: 0;
  z-index: 8;
  width: min(352px, 100%);
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: #1b1e20;
  border-left: 1px solid #3c4043;
  box-shadow: -14px 0 34px #000a;
  color: #e4e7e8;
  font-size: 12.5px;
  transform: translateX(102%);
  visibility: hidden;
  transition: transform .18s ease, visibility 0s linear .18s;
}
.workbench.open {
  transform: none;
  visibility: visible;
  transition: transform .18s ease, visibility 0s;
}
header {
  display: flex; align-items: center; gap: 8px;
  padding: 11px 10px 11px 14px;
  border-bottom: 1px solid #2e3134;
  flex: none;
}
.title { display: flex; flex-direction: column; min-width: 0; margin-right: auto; gap: 1px; }
.title strong { font-size: 14px; font-weight: 600; }
.title span { color: #8f9496; font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.icon-btn {
  flex: none; width: 28px; height: 28px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 5px; color: #c6c9cb;
}
.icon-btn:hover { background: #ffffff14; color: #fff; }
svg { width: 14px; height: 14px; flex: none; }

.body {
  flex: 1; min-height: 0; min-width: 0;
  overflow-y: auto; overflow-x: hidden;
  padding: 12px 12px 18px;
  scrollbar-width: thin;
  scrollbar-color: #4d5154 transparent;
}
/* The workbench body is a vertical stack; full-width children must stretch
   instead of shrinking to their content. */
.workbench .body { display: flex; flex-direction: column; align-items: stretch; }
.workbench .body > * { width: 100%; min-width: 0; flex: none; }

.presets { padding-bottom: 12px; border-bottom: 1px solid #2e3134; margin-bottom: 10px; }
h3 { margin: 0 0 7px; font-size: 12px; font-weight: 600; color: #b8bcbe; letter-spacing: .02em; }
.empty { margin: 0 0 8px; color: #8b9092; line-height: 1.6; }
.no-match { padding: 14px 4px; text-align: center; }
.presets ul { list-style: none; margin: 0 0 8px; padding: 0; display: grid; gap: 5px; }
.presets li { display: flex; align-items: stretch; border-radius: 6px; background: #222628; border: 1px solid #2f3336; overflow: hidden; }
.presets li > button { border: 0; background: none; color: inherit; border-radius: 0; }
.apply-preset {
  flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start;
  text-align: left; padding: 7px 9px; gap: 2px; cursor: pointer;
}
.apply-preset:hover { background: #2c3134; }
.apply-preset span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #e4e7e8; }
.apply-preset small { color: #8f9496; font-size: 10.5px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.remove-preset { flex: none; width: 32px; display: inline-flex; align-items: center; justify-content: center; color: #c58f7e; cursor: pointer; }
.remove-preset:hover { background: #3a2823; color: #ffb39b; }
.save-row { display: flex; gap: 6px; min-width: 0; }
.save-row input {
  flex: 1; min-width: 0; height: 30px; padding: 0 8px;
  border: 1px solid #404447; border-radius: 5px; background: #121415; color: #e4e7e8; outline: none; font-size: 12.5px;
}
.save-row input::placeholder { color: #767b7d; }
.save-row input:focus { border-color: #9eb852; }
.save-row button {
  flex: none; height: 30px; padding: 0 10px; display: inline-flex; align-items: center; gap: 5px;
  border-radius: 5px; background: #c2ee321c; color: #c2ee32; font-size: 12px; cursor: pointer;
}
.save-row button:hover:enabled { background: #c2ee322e; }
.save-row button:disabled { opacity: .4; cursor: default; }
.err { color: #ffb39b; margin: 6px 0 0; line-height: 1.5; }
.ok { color: #b9d962; margin: 6px 0 0; line-height: 1.5; }

.filters { display: flex; flex-direction: column; gap: 6px; margin-bottom: 6px; }
.search {
  display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 8px;
  border: 1px solid #34383b; border-radius: 5px; background: #131516; color: #858a8c;
}
.search:focus-within { border-color: #9eb852; }
.search svg { width: 13px; height: 13px; }
.search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: #e4e7e8; font-size: 12.5px; }
.search input::placeholder { color: #767b7d; }
.only-changed { display: flex; align-items: center; gap: 6px; color: #a7acad; cursor: pointer; user-select: none; }
.only-changed input { accent-color: #c2ee32; margin: 0; }
.only-changed span { min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; background: #c2ee32; color: #1c220e; font-size: 10.5px; display: inline-flex; align-items: center; justify-content: center; font-weight: 600; }

.group { border-bottom: 1px solid #2a2d30; padding: 2px 0 4px; }
.group-head {
  width: 100%; display: flex; align-items: center; gap: 6px;
  padding: 8px 4px; background: none; border: 0; color: #cfd3d4;
  font-size: 12.5px; font-weight: 600; cursor: pointer; border-radius: 4px;
}
.group-head:hover { background: #ffffff0c; }
.group-name { margin-right: auto; }
.badge { font-style: normal; font-size: 10.5px; font-weight: 600; min-width: 17px; height: 17px; padding: 0 4px; border-radius: 9px; background: #c2ee32; color: #1c220e; display: inline-flex; align-items: center; justify-content: center; }
.chevron { color: #858a8c; transition: transform .15s ease; }
.chevron.open { transform: rotate(0deg); }
.chevron:not(.open) { transform: rotate(-90deg); }

.fields { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; padding: 2px 0 6px; width: 100%; min-width: 0; }
.fields > * { min-width: 0; }
.field {
  display: flex; flex-direction: column; gap: 6px; min-width: 0;
  padding: 8px 9px 9px; border-radius: 7px; border: 1px solid #2c3033; background: #202426;
}
.field.changed { border-color: #c2ee3255; background: #222819; }
.field-head { display: flex; align-items: center; gap: 6px; min-width: 0; min-height: 22px; }
.label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #c3c7c9; }
.field.changed .label { color: #d8f78c; }
.value { display: inline-flex; align-items: center; gap: 4px; flex: none; }
.value em { font-style: normal; color: #858a8c; font-size: 10.5px; min-width: 14px; text-align: left; }
.num {
  width: 58px; height: 25px; padding: 0 5px; text-align: right;
  border: 1px solid #3d4144; border-radius: 4px; background: #141617; color: #e4e7e8;
  font-variant-numeric: tabular-nums; font-size: 12px; outline: none;
}
.num:focus { border-color: #9eb852; }
.num::-webkit-inner-spin-button { appearance: none; margin: 0; }
.range { width: 100%; min-width: 0; height: 18px; margin: 0; accent-color: #c2ee32; cursor: pointer; }
select {
  width: 100%; min-width: 0; height: 29px; padding: 0 6px;
  border: 1px solid #3d4144; border-radius: 4px; background: #141617; color: #e4e7e8; outline: none; font-size: 12px;
}
select:focus { border-color: #9eb852; }
.switch { accent-color: #c2ee32; width: 16px; height: 16px; margin: 0; }
.reset-one {
  flex: none; width: 22px; height: 22px; padding: 0;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 4px; color: #b9d962; background: none; border: 0; cursor: pointer;
}
.reset-one:hover { background: #ffffff14; }
.reset-one svg { width: 12px; height: 12px; }
.note { color: #83888a; font-size: 11px; line-height: 1.65; margin: 12px 2px 0; }

footer {
  flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 8px 12px; border-top: 1px solid #2e3134; color: #8f9496; font-size: 11.5px; background: #181a1c;
}
footer button {
  display: inline-flex; align-items: center; gap: 4px; height: 27px; padding: 0 9px;
  border: 0; border-radius: 4px; background: #ffffff10; color: #dadcdc; cursor: pointer; font-size: 11.5px;
}
footer button:hover:enabled { background: #ffffff1c; }
footer button:disabled { opacity: .4; cursor: default; }
</style>
