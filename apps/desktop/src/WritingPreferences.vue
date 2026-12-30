<script setup lang="ts">
import { computed } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { savedTemplate, layouts, templateIds } from './paper'
import { savedStyle, groups, styleIds, styles } from './citations'
import { native } from './library'
import type { Preferences } from './preferences'

const draft = defineModel<Preferences>({ required: true })
const template = computed({
  get: () => savedTemplate(draft.value.template),
  set: value => { draft.value.template = value },
})
const style = computed({
  get: () => savedStyle(draft.value.style),
  set: value => { draft.value.style = value },
})
const options = computed(() => groups.map(group => ({ group, ids: styleIds.filter(id => styles[id].group === group) }))
  .filter(group => group.ids.length))
const previews = import.meta.glob('./template-previews/*.webp', { eager: true, import: 'default' }) as Record<string, string>
</script>

<template>
  <p class="description">用于新建论文和复制参考文献。已有稿件保留各自的设置。</p>
  <div class="writing-defaults">
    <div>
      <label>默认论文模板
        <span class="setting-select"><select v-model="template" aria-label="默认论文模板">
          <option v-for="id in templateIds" :key="id" :value="id">{{ layouts[id].name }}</option>
        </select><ChevronDown/></span>
      </label>
      <label>默认引用样式
        <span class="setting-select"><select v-model="style" aria-label="默认引用样式">
          <optgroup v-for="group in options" :key="group.group" :label="group.group">
            <option v-for="id in group.ids" :key="id" :value="id">{{ styles[id].name }}</option>
          </optgroup>
        </select><ChevronDown/></span>
      </label>
    </div>
    <figure :title="layouts[template].detail">
      <img :src="previews['./template-previews/' + template + '.webp']" :alt="layouts[template].name + '版式预览'" draggable="false"/>
      <figcaption>{{ layouts[template].columns === 2 ? '双栏' : '单栏' }}</figcaption>
    </figure>
  </div>
  <label class="option-row"><span>实时预览<small>在编辑区右侧显示排版效果。</small></span>
    <input type="checkbox" role="switch" aria-label="实时预览" v-model="draft.preview">
  </label>
  <label v-if="native" class="option-row"><span>预览模式<small>即时排版，或在暂停输入后编译 PDF。</small></span>
    <span class="setting-select"><select v-model="draft.pdfPreview" aria-label="预览模式" :disabled="!draft.preview">
      <option :value="false">即时</option><option :value="true">PDF</option>
    </select><ChevronDown/></span>
  </label>
  <label class="option-row"><span>跟随编辑区滚动<small>预览区同步显示正在编辑的位置。</small></span>
    <input type="checkbox" role="switch" aria-label="跟随编辑区滚动" v-model="draft.follow" :disabled="!draft.preview">
  </label>
</template>
